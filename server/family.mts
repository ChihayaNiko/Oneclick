import { z } from "zod";
import { randomUUID } from "node:crypto";
import { invite, hash, token, type DB } from "./db.mts";
export function fail(status: number, message: string): never {
  throw Object.assign(Error(message), { status });
}
const label = z.string().trim().min(1).max(160);
const money = z.int().min(0).max(100000000);
const settings = z.object({
  budget: money,
  blocked: z.array(label).max(50),
  substitute: z.boolean(),
  pause: z.union([z.literal(""), z.iso.date()]),
});
const entry = z
  .object({ name: label, qty: z.int().min(1).max(10000), price: money })
  .strict();
const mutation = { version: z.int().min(0), request: z.uuid() };
const command = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("join"),
    code: z.string().max(100),
    name: z.string().trim().min(1).max(24),
  }),
  z.object({ action: z.literal("state") }),
  z.object({ action: z.literal("logout") }),
  z.object({ action: z.literal("invite"), role: z.enum(["buyer", "member"]) }),
  z.object({ action: z.literal("delete"), confirm: z.literal("删除") }),
  z.object({ action: z.literal("revoke"), id: z.uuid() }),
  z.object({ action: z.literal("rules"), ...mutation, settings }),
  z.object({
    action: z.literal("add"),
    ...mutation,
    items: z.array(entry).min(1).max(50),
  }),
  z.object({
    action: z.literal("item"),
    ...mutation,
    id: z.uuid(),
    op: z.enum(["claim", "release", "remove", "done", "edit"]),
    qty: entry.shape.qty.optional(),
    price: money.optional(),
  }),
]);
type Item = z.infer<typeof entry> & {
  id: string;
  by: string | null;
  claimed: string | null;
  done: boolean;
};
export async function execute(
  c: DB,
  session: string,
  input: unknown,
  identity?: string,
) {
  const b = command.parse(input);
  if (b.action === "join") {
    let user = identity
      ? (
          await c.query("SELECT id FROM members WHERE identity_hash=$1", [
            identity,
          ])
        ).rows[0]?.id
      : null;
    if (!user) {
      const ticket = (
        await c.query(
          "DELETE FROM tickets WHERE digest=$1 AND expires>now() RETURNING *",
          [hash(b.code)],
        )
      ).rows[0];
      if (!ticket) fail(403, "邀请码无效或已过期");
      const home = ticket.home || randomUUID();
      if (!ticket.home)
        await c.query("INSERT INTO households(id) VALUES($1)", [home]);
      user = randomUUID();
      await c.query("INSERT INTO members VALUES($1,$2,$3,$4,$5)", [
        user,
        home,
        b.name,
        ticket.role,
        identity || null,
      ]);
    }
    const key = token();
    await c.query(
      "INSERT INTO sessions VALUES($1,$2,now()+interval '7 days')",
      [hash(key), user],
    );
    return { key };
  }
  const digest = hash(session);
  const h = (
    await c.query(
      "SELECT h.* FROM households h JOIN members m ON m.home=h.id JOIN sessions s ON s.member=m.id WHERE s.digest=$1 AND s.expires>now() FOR UPDATE OF h",
      [digest],
    )
  ).rows[0];
  if (!h) fail(401, "请登录");
  const me = (
    await c.query(
      "SELECT m.id,m.role FROM members m JOIN sessions s ON s.member=m.id WHERE s.digest=$1 AND m.home=$2",
      [digest, h.id],
    )
  ).rows[0];
  if (!me) fail(401, "登录已失效");
  const owner = me.role === "owner",
    buyer = me.role !== "member",
    items: Item[] = h.items,
    rules: z.infer<typeof settings> = h.settings;
  if (b.action === "logout") {
    await c.query("DELETE FROM sessions WHERE digest=$1", [digest]);
    return {};
  }
  if (b.action === "state") {
    const members = (
      await c.query(
        "SELECT id,nickname,role FROM members WHERE home=$1 ORDER BY nickname,id",
        [h.id],
      )
    ).rows;
    const total = items.reduce((sum, i) => sum + i.price * i.qty, 0);
    return {
      me,
      members,
      items,
      settings: rules,
      version: h.version,
      total,
      over: rules.budget > 0 && total > rules.budget,
      unknown: items.some((i) => !i.price),
    };
  }
  if (b.action === "invite") {
    if (!owner) fail(403, "仅管理员可邀请");
    return { code: await invite(c, h.id, b.role) };
  }
  if (b.action === "delete" || b.action === "revoke") {
    const target = b.action === "delete" ? me.id : b.id;
    if (b.action === "revoke" && (!owner || target === me.id))
      fail(403, "无权移除");
    if (owner && target === me.id) {
      await c.query("DELETE FROM households WHERE id=$1", [h.id]);
      return {};
    }
    if (
      !(
        await c.query("DELETE FROM members WHERE home=$1 AND id=$2", [
          h.id,
          target,
        ])
      ).rowCount
    )
      fail(404, "成员不存在");
    for (const item of items) {
      if (item.claimed === target) item.claimed = null;
      if (item.by === target) item.by = null;
    }
    await c.query("DELETE FROM tickets WHERE home=$1", [h.id]);
  } else {
    const fingerprint = hash(JSON.stringify({ ...b, version: undefined }));
    const receipt = (
      await c.query(
        "SELECT fingerprint FROM receipts WHERE member=$1 AND request_id=$2",
        [me.id, b.request],
      )
    ).rows[0];
    if (receipt) {
      if (receipt.fingerprint !== fingerprint) fail(409, "请求内容已变化");
      return { replayed: true };
    }
    if (b.version !== h.version) fail(409, "家庭清单已更新，请刷新核对后重试");
    const check = (name: string) => {
      if (
        rules.blocked.some((term) =>
          name.toLowerCase().includes(term.toLowerCase()),
        )
      )
        fail(422, "商品命中家庭禁买规则");
    };
    if (b.action === "rules") {
      if (!owner) fail(403, "仅管理员可修改规则");
      h.settings = b.settings;
    } else if (b.action === "add") {
      if (items.length + b.items.length > 500)
        fail(422, "清单最多 500 项，请清理已完成商品");
      for (const i of b.items) {
        check(i.name);
        items.push({
          ...i,
          id: randomUUID(),
          by: me.id,
          claimed: null,
          done: false,
        });
      }
    } else {
      const i = items.findIndex((row) => row.id === b.id),
        item = items[i];
      if (!item) fail(404, "未找到清单项");
      if (!owner && item.claimed && item.claimed !== me.id)
        fail(403, "其他成员已认领");
      if (b.op === "remove") {
        if (!owner && item.by !== me.id) fail(403, "只能删除自己添加的商品");
        items.splice(i, 1);
      } else if (item.done) fail(422, "已完成的商品不可修改");
      else if (b.op === "edit") {
        if (!buyer && item.by !== me.id) fail(403, "无权修改");
        item.price = b.price ?? item.price;
        item.qty = b.qty ?? item.qty;
      } else {
        if (!buyer) fail(403, "需要采购员或管理员权限");
        if (b.op !== "release") check(item.name);
        if (b.op === "done") {
          item.done = true;
          item.claimed = me.id;
        } else item.claimed = b.op === "claim" ? me.id : null;
      }
    }
    await c.query("INSERT INTO receipts VALUES($1,$2,$3)", [
      me.id,
      b.request,
      fingerprint,
    ]);
  }
  await c.query(
    "UPDATE households SET items=$1,settings=$2,version=version+1 WHERE id=$3",
    [JSON.stringify(items), h.settings, h.id],
  );
  return { version: h.version + 1 };
}
