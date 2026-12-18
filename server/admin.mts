import { pool, migrate, tx, invite } from "./db.mts";
import { readFile, writeFile } from "node:fs/promises";
const db = pool();
const [action, file] = process.argv.slice(2);
try {
  await migrate(db);
  if (action === "invite")
    console.log(await tx(db, (c) => invite(c, null, "owner")));
  else if (action === "backup") {
    const snapshot = await tx(db, async (c) => {
      await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      return {
        version: 1,
        homes: (await c.query("SELECT * FROM households")).rows,
        people: (await c.query("SELECT * FROM members")).rows,
        receipts: (await c.query("SELECT * FROM receipts")).rows,
      };
    });
    await writeFile(file, JSON.stringify(snapshot), {
      flag: "wx",
      mode: 0o600,
    });
  } else if (action === "restore") {
    const data = JSON.parse(await readFile(file, "utf8"));
    if (data.version !== 1) throw Error("备份版本不匹配");
    await tx(db, async (c) => {
      await c.query("LOCK households,members,tickets IN ACCESS EXCLUSIVE MODE");
      if (
        (
          await c.query(
            "SELECT 1 FROM households UNION ALL SELECT 1 FROM tickets",
          )
        ).rowCount
      )
        throw Error("只允许恢复到空库");
      for (const [table, rows] of [
        ["households", data.homes],
        ["members", data.people],
        ["receipts", data.receipts],
      ]) {
        await c.query(
          "INSERT INTO " +
            table +
            " SELECT * FROM jsonb_populate_recordset(null::" +
            table +
            ",$1)",
          [JSON.stringify(rows)],
        );
      }
    });
  } else if (action !== "migrate")
    throw Error("invite | migrate | backup FILE | restore FILE");
} finally {
  await db.end();
}
