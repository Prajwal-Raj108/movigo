// Runs database migrations: `node src/db/migrate.js up` (or `down` to undo the last one).
// A migration is a versioned script that changes the schema. node-pg-migrate records which
// ones already ran in the `pgmigrations` table, so each runs exactly once per database.
const path = require("path");
const { runner } = require("node-pg-migrate");
const config = require("../config");

async function migrate(direction = "up", { log = console.log } = {}) {
  await runner({
    databaseUrl: config.databaseUrl,
    dir: path.join(__dirname, "migrations"),
    direction,
    count: direction === "down" ? 1 : Infinity,
    migrationsTable: "pgmigrations",
    log,
  });
}

if (require.main === module) {
  const direction = process.argv[2] || "up";
  migrate(direction)
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { migrate };
