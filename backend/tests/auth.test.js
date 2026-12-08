// Accounts: register, login, me — and that errors don't leak which emails exist.
const { startServer, resetDb, pool } = require("./helpers");

let server, api;
beforeAll(async () => ({ server, api } = await startServer()));
afterAll(async () => {
  server.close();
  await pool.end();
});
beforeEach(resetDb);

const asha = { name: "Asha", email: "Asha@Example.com", password: "secret123" };

test("register → token works for /me; email stored lowercase; password hashed", async () => {
  const res = await api.post("/api/auth/register").send(asha);
  expect(res.status).toBe(201);
  expect(res.body.user.email).toBe("asha@example.com");
  const me = await api.get("/api/auth/me").set("Authorization", `Bearer ${res.body.token}`);
  expect(me.body.user.id).toBe(res.body.user.id);
  const row = await pool.query("SELECT password_hash FROM users WHERE id = $1", [res.body.user.id]);
  expect(row.rows[0].password_hash).toMatch(/^\$2b\$/);
  expect(row.rows[0].password_hash).not.toContain("secret123");
});

test("duplicate email (any case) → 409 EMAIL_TAKEN", async () => {
  await api.post("/api/auth/register").send(asha);
  const res = await api.post("/api/auth/register").send({ ...asha, email: "ASHA@example.com" });
  expect(res.status).toBe(409);
  expect(res.body.error.code).toBe("EMAIL_TAKEN");
});

test("invalid input → 400 with details", async () => {
  const res = await api.post("/api/auth/register").send({ name: "", email: "nope", password: "1" });
  expect(res.status).toBe(400);
  expect(res.body.error.details.map((d) => d.path).sort()).toEqual(["email", "name", "password"]);
});

test("login: wrong password and unknown email give the identical answer", async () => {
  await api.post("/api/auth/register").send(asha);
  const ok = await api.post("/api/auth/login").send({ email: "asha@example.com", password: "secret123" });
  expect(ok.status).toBe(200);
  const wrongPw = await api.post("/api/auth/login").send({ email: "asha@example.com", password: "wrong-pass" });
  const noUser = await api.post("/api/auth/login").send({ email: "ghost@example.com", password: "wrong-pass" });
  expect(wrongPw.status).toBe(401);
  expect(noUser.status).toBe(401);
  expect(wrongPw.body).toEqual(noUser.body);
});

test("missing, malformed or tampered token → 401", async () => {
  const { body } = await api.post("/api/auth/register").send(asha);
  expect((await api.get("/api/auth/me")).status).toBe(401);
  expect((await api.get("/api/auth/me").set("Authorization", "Bearer abc")).status).toBe(401);
  // Change one character of the payload → signature no longer matches.
  const [h, p, s] = body.token.split(".");
  const tampered = `${h}.${p.slice(0, -1)}${p.slice(-1) === "A" ? "B" : "A"}.${s}`;
  expect((await api.get("/api/auth/me").set("Authorization", `Bearer ${tampered}`)).status).toBe(401);
});
