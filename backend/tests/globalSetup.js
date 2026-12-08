// Runs once before all test files: rebuild the TEST database from scratch with migrations.
// (npm test sets NODE_ENV=test, so config points at TEST_DATABASE_URL — never the dev DB.)
const { Client } = require("pg");

module.exports = async () => {
  process.env.NODE_ENV = "test";
  const config = require("../src/config");
  if (!/ticketing_test/.test(config.databaseUrl)) {
    throw new Error(`Refusing to reset a non-test database: ${config.databaseUrl}`);
  }
  const client = new Client({ connectionString: config.databaseUrl });
  await client.connect();
  await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await client.end();

  const { migrate } = require("../src/db/migrate");
  await migrate("up", { log: () => {} });
  const { pool } = require("../src/db/pool");
  await pool.end();
};
