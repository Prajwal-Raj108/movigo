// Container start-up (docker-compose "setup" service): migrate, then seed ONLY if the database
// is empty. Runs once before the API servers start, so 3 servers never migrate the same tables
// at the same time, and restarting the stack never wipes data.
const { migrate } = require("./migrate");
const { pool } = require("./pool");
const { seed, clearCache } = require("./seed");

async function setup() {
  await migrate("up");
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM movies");
  if (rows[0].n === 0) {
    await seed();
    await clearCache();
  } else {
    console.log("Database already has data; skipping seed");
  }
}

setup()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error(err);
    await pool.end();
    process.exit(1);
  });
