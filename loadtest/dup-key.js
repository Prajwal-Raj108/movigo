// STAGE 5 — DUPLICATE REQUEST RACE (D-008, D-070). ONE user sends the SAME hold request with the
// SAME Idempotency-Key COPIES times at the same instant (a double-click / retry storm).
//
//   k6 run -e BASE_URL=http://localhost:3100 -e SUMMARY=out.json loadtest/dup-key.js
//
// Pass: exactly ONE booking is created. Every answer is either 201 (the first one, or a replay of
// it: same booking id) or 409 REQUEST_IN_PROGRESS (a copy that arrived while the first was still
// running). Nothing else. The runner then checks the database: 1 booking for this user,
// 1 idempotency key row, and the SQL double-booking proof.
import http from "k6/http";
import { Counter } from "k6/metrics";
import { uuid } from "./lib.js";

const BASE_URL = __ENV.BASE_URL || "http://localhost:8080";
const COPIES = Number(__ENV.COPIES || 50);
const result = new Counter("dup_result"); // result = created_or_replayed | in_progress | other

export const options = {
  scenarios: { dup: { executor: "per-vu-iterations", vus: COPIES, iterations: 1, maxDuration: "1m" } },
  thresholds: {
    "dup_result{result:created_or_replayed}": ["count>=1"],
    "dup_result{result:in_progress}": ["count>=0"],
    "dup_result{result:other}": ["count==0"],
    "http_req_duration{name:hold}": ["max>=0"],
  },
  setupTimeout: "1m",
  summaryTrendStats: ["avg", "min", "med", "p(95)", "p(99)", "max"],
};

const JSON_HEADERS = { "Content-Type": "application/json" };

export function setup() {
  const run = `s5dup-${Date.now()}`;
  const email = `${run}@loadtest.example`;
  const reg = http.post(`${BASE_URL}/api/auth/register`, JSON.stringify({ name: "Dup Test", email, password: `pw-${run}` }), {
    headers: JSON_HEADERS,
  });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${reg.body}`);
  // A show starting at least 6 h from now with free seats; take its first two free seats.
  let target = null;
  for (const m of http.get(`${BASE_URL}/api/movies`).json("movies")) {
    for (const s of http.get(`${BASE_URL}/api/movies/${m.id}/shows`).json("shows")) {
      if (Date.parse(s.startsAt) > Date.now() + 6 * 3600 * 1000 && s.availableSeats >= 2 && (!target || s.id < target.id)) target = s;
    }
  }
  if (!target) throw new Error("no suitable show");
  const free = http.get(`${BASE_URL}/api/shows/${target.id}/seats`).json("seats").filter((x) => x.status === "AVAILABLE").map((x) => x.id);
  const body = JSON.stringify({ seatIds: free.slice(0, 2) });
  const key = uuid();
  console.log(`DUP_SETUP email=${email} show=${target.id} seats=${free.slice(0, 2)} key=${key} copies=${COPIES}`);
  return { token: reg.json("token"), email, showId: target.id, body, key };
}

export default function (data) {
  const res = http.post(`${BASE_URL}/api/shows/${data.showId}/holds`, data.body, {
    headers: { ...JSON_HEADERS, Authorization: `Bearer ${data.token}`, "Idempotency-Key": data.key },
    tags: { name: "hold" },
    responseCallback: http.expectedStatuses(201, 409),
  });
  let r = "other";
  let id = "";
  if (res.status === 201) {
    r = "created_or_replayed";
    id = res.json("booking.id");
  } else if (res.status === 409 && res.json("error.code") === "REQUEST_IN_PROGRESS") r = "in_progress";
  result.add(1, { result: r });
  console.log(`DUP_RESULT status=${res.status} result=${r} bookingId=${id} replayed=${res.headers["Idempotent-Replayed"] || "false"}`);
}

export function teardown(data) {
  const mine = http.get(`${BASE_URL}/api/bookings`, { headers: { Authorization: `Bearer ${data.token}` } }).json("bookings");
  console.log(`DUP_BOOKINGS count=${mine.length} ids=${mine.map((b) => b.id).join(",")}`);
}

export function handleSummary(data) {
  const out = { stdout: `summary written to ${__ENV.SUMMARY || "(nowhere)"}\n` };
  // Never write the test user's login token into the saved summary (it is in setup_data).
  if (data.setup_data && data.setup_data.token) data.setup_data = { ...data.setup_data, token: "REDACTED-JWT" };
  if (__ENV.SUMMARY) out[__ENV.SUMMARY] = JSON.stringify(data, null, 1);
  return out;
}
