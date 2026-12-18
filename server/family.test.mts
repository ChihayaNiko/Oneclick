import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pool, tx, migrate, invite } from "./db.mts";
import { execute } from "./family.mts";
test("PostgreSQL household lifecycle", async (t) => {
  const root = pool(),
    schemas = ["live", "restore"].map(
      (n) => "test_" + n + "_" + randomUUID().replaceAll("-", ""),
    );
  const urls = schemas.map((s) => {
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set("options", "-c search_path=" + s);
    return url.href;
  });
  const db = pool(urls[0]),
    copy = pool(urls[1]),
    folder = await mkdtemp(join(tmpdir(), "oneclick-"));
  const api = (sid: string, b: object) => tx(db, (c) => execute(c, sid, b));
  const login = async (code: string, name: string) =>
    (await api("", { action: "join", code, name })).key!;
  const fresh = async (name: string) =>
    login(await tx(db, (c) => invite(c, null, "owner")), name);
  const state = (sid: string) => api(sid, { action: "state" });
  const add = (version: number, name = "饮用水") => ({
    version,
    request: randomUUID(),
    action: "add",
    items: [{ name, qty: 2, price: 1500 }],
  });
  try {
    for (const schema of schemas) await root.query("CREATE SCHEMA " + schema);
    await migrate(db);
    await migrate(db);
    const a = await fresh("甲"),
      b = await fresh("乙");
    const code = (await api(a, { action: "invite", role: "buyer" })).code!;
    const user = await login(code, "采购员"),
      member = (await state(user)).me.id;
    await t.test("one-time invite & tenant isolation", async () => {
      await assert.rejects(login(code, "其他"), /邀请码/);
      await api(a, add(0));
      assert.equal((await state(b)).items!.length, 0);
      const id = (await state(a)).items![0].id;
      await assert.rejects(
        api(b, {
          action: "item",
          version: 0,
          request: randomUUID(),
          id,
          op: "remove",
        }),
        /未找到/,
      );
      await assert.rejects(api(b, { action: "revoke", id: member }), /不存在/);
      await assert.rejects(
        api(user, { action: "invite", role: "buyer" }),
        /管理员/,
      );
    });
    await t.test("parallel edits, reject stale version, claim", async () => {
      const results = await Promise.allSettled([
        api(a, add(1)),
        api(user, add(1)),
      ]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      const second = await state(a);
      assert.equal(second.version, 2);
      await api(user, {
        action: "item",
        id: second.items![0].id,
        op: "claim",
        version: 2,
        request: randomUUID(),
      });
      assert.equal((await state(a)).items![0].claimed, member);
    });
    await t.test("budget, blocked items and atomic retry", async () => {
      const settings = {
        budget: 100,
        blocked: ["禁买"],
        substitute: true,
        pause: "2030-01-01",
      };
      await api(a, {
        action: "rules",
        settings,
        version: 3,
        request: randomUUID(),
      });
      assert.equal((await state(user)).over, true);
      const batch = add(4);
      batch.items.push({ name: "禁买", qty: 1, price: 1 });
      await assert.rejects(api(a, batch), /禁买/);
      assert.equal((await state(a)).items!.length, 2);
      const ok = add(4);
      await api(user, ok);
      assert.equal((await api(user, { ...ok, version: 5 })).replayed, true);
      assert.equal((await state(a)).items!.length, 3);
      await assert.rejects(
        api(user, {
          ...ok,
          items: [{ name: "水", qty: 1, price: 1, orderId: "private" }],
        }),
        /orderId/,
      );
    });
    await t.test(
      "revocation invalidates session, invitations and claims",
      async () => {
        const pending = (await api(a, { action: "invite", role: "member" }))
          .code!;
        await api(a, { action: "revoke", id: member });
        await assert.rejects(state(user), /请登录/);
        await assert.rejects(api(user, add(6)), /请登录/);
        await assert.rejects(login(pending, "小明"), /邀请码/);
        assert.equal((await state(a)).items![0].claimed, null);
      },
    );
    await t.test(
      "consistent backup and clean restore without session replay",
      async () => {
        const cli = (action: string, i: number) =>
          execFileSync(
            process.execPath,
            ["server/admin.mts", action, join(folder, "copy.json")],
            { env: { ...process.env, DATABASE_URL: urls[i] }, stdio: "pipe" },
          );
        cli("backup", 0);
        cli("restore", 1);
        for (const table of ["households", "members", "receipts"]) {
          const query = "SELECT * FROM " + table + " ORDER BY 1,2";
          assert.deepEqual(
            (await db.query(query)).rows,
            (await copy.query(query)).rows,
          );
        }
        assert.equal((await copy.query("SELECT * FROM sessions")).rowCount, 0);
        assert.throws(() => cli("restore", 1));
      },
    );
    await t.test(
      "owner deletion cascades and unrelated household survives",
      async () => {
        await api(a, { action: "delete", confirm: "删除" });
        await assert.rejects(state(a), /请登录/);
        assert.equal((await state(b)).version, 0);
        assert.equal((await db.query("SELECT * FROM households")).rowCount, 1);
      },
    );
  } finally {
    await db.end();
    await copy.end();
    for (const schema of schemas)
      await root.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await root.end();
    await rm(folder, { recursive: true, force: true });
  }
});
