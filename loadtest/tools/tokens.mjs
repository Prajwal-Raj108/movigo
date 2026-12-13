// Stage 5 helper: makes sure COUNT booking test users exist and writes a FRESH JWT for each to OUT.
// JWTs expire after 1 h, so the runner calls this before every mixed test (outside measured time).
//
//   node loadtest/tools/tokens.mjs http://localhost:3100 1000 /path/tokens.json
//
// Users: s5-user-<i>@loadtest.example (registered the first time, logged in after that).
const [baseUrl, countArg, out] = process.argv.slice(2);
if (!baseUrl || !countArg || !out) {
  console.error("usage: node tokens.mjs BASE_URL COUNT OUT_FILE");
  process.exit(2);
}
const count = Number(countArg);
const PARALLEL = 20;
const { writeFileSync } = await import("node:fs");

async function post(path, body) {
  const r = await fetch(`${baseUrl}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

async function tokenFor(i) {
  const email = `s5-user-${i}@loadtest.example`;
  const password = `s5-password-${i}`;
  const login = await post("/api/auth/login", { email, password });
  if (login.status === 200) return login.json.token;
  const reg = await post("/api/auth/register", { name: `S5 User ${i}`, email, password });
  if (reg.status === 201) return reg.json.token;
  throw new Error(`user ${i}: login ${login.status}, register ${reg.status} ${JSON.stringify(reg.json)}`);
}

const tokens = new Array(count);
let next = 0;
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    while (next < count) {
      const i = next++;
      tokens[i] = await tokenFor(i);
    }
  })
);
if (tokens.some((t) => typeof t !== "string" || t.split(".").length !== 3)) throw new Error("a token is missing");
writeFileSync(out, JSON.stringify(tokens));
console.log(`tokens: ${count} written to ${out}`);
