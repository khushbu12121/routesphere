import { readdirSync, readFileSync } from "node:fs";
import { pool } from "../src/db.js";

/** Forward-only SQL migrations tracked in schema_migrations. `--reset` drops everything first (dev only). */
export async function migrate(reset = false) {
  if (reset) await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await pool.query("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
  const dir = new URL("./migrations/", import.meta.url);
  const applied = new Set((await pool.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (applied.has(file)) continue;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(readFileSync(new URL(file, dir), "utf8"));
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`applied ${file}`);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }
}

if (process.argv[1]?.endsWith("migrate.ts")) {
  migrate(process.argv.includes("--reset")).then(() => pool.end()).catch((e) => { console.error(e); process.exit(1); });
}
