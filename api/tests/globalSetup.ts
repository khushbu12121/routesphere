export default async function () {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://routesphere:routesphere@localhost:5432/routesphere_test";
  const { migrate } = await import("../db/migrate.js");
  const { seed } = await import("../db/seed.js");
  const { pool } = await import("../src/db.js");
  await migrate(true);
  await seed();
  await pool.end();
}
