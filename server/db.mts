import pg from "pg";
import { randomBytes, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
export const token = () => randomBytes(32).toString("base64url");
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export type DB = pg.PoolClient;
export function pool(url = process.env.DATABASE_URL) {
  if (!url) throw Error("请配置 DATABASE_URL");
  return new pg.Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
}
export async function tx<T>(db: pg.Pool, job: (c: DB) => Promise<T>) {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const result = await job(c);
    await c.query("COMMIT");
    return result;
  } catch (err) {
    await c.query("ROLLBACK");
    throw err;
  } finally {
    c.release();
  }
}
export async function migrate(db: pg.Pool) {
  await tx(db, async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(978203)");
    await c.query(
      "CREATE TABLE IF NOT EXISTS migrations(version int PRIMARY KEY)",
    );
    if (!(await c.query("SELECT 1 FROM migrations WHERE version=1")).rowCount) {
      await c.query(
        await readFile(new URL("001.sql", import.meta.url), "utf8"),
      );
      await c.query("INSERT INTO migrations VALUES(1)");
    }
  });
}
export async function invite(c: DB, home: string | null, role: string) {
  const code = token();
  await c.query(
    "INSERT INTO tickets VALUES ($1,$2,$3,now()+interval '24 hours')",
    [hash(code), home, role],
  );
  return code;
}
