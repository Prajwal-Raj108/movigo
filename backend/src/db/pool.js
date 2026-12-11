// One shared connection pool for the whole process.
// Opening a Postgres connection is slow (~ms + memory on the DB side), so we keep a
// small set open and lend them out per query. Default max = 10 connections (DB_POOL_MAX).
const { Pool } = require("pg");
const config = require("../config");

const pool = new Pool({ connectionString: config.databaseUrl, max: config.dbPoolMax });

// Runs `fn` inside a transaction on ONE dedicated connection.
// BEGIN ... COMMIT if fn succeeds, ROLLBACK if it throws. All statements in a
// transaction must use the same client (connection) — that's why we pass it in.
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release(); // give the connection back to the pool
  }
}

module.exports = { pool, query: (text, params) => pool.query(text, params), withTransaction };
