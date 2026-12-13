// STAGE 5 — LITTLE'S LAW CHECK (D-070). Shows that "users = requests/s × (response time + pause)"
// holds on OUR app, so the real-user estimate from the capacity test is backed by a real run.
//
//   k6 run -e BASE_URL=http://localhost:3100 -e SUMMARY=out.json loadtest/littles-law.js
//
// VUS users (default 1,000). Each one: send ONE browse request, wait for the answer, pause exactly
// PAUSE_SEC (default 5 s), repeat. First iteration starts after a random 0–PAUSE_SEC delay so the
// users don't all fire in the same second. The first WARMUP_SEC (30 s) are not counted; then
// MEASURE_SEC (180 s) are measured (tag phase=measure).
// Prediction:  requests/s ≈ VUS ÷ (average response time + PAUSE_SEC)
// Measured:    count{phase:measure} ÷ MEASURE_SEC          → the runner compares the two (pass: ±5%).
import http from "k6/http";
import { sleep } from "k6";

const BASE_URL = __ENV.BASE_URL || "http://localhost:8080";
const VUS = Number(__ENV.VUS || 1000);
const PAUSE = Number(__ENV.PAUSE_SEC || 5);
const WARMUP = Number(__ENV.WARMUP_SEC || 30);
const MEASURE = Number(__ENV.MEASURE_SEC || 180);
const TIMEOUT = "10s";

export const options = {
  scenarios: {
    users: { executor: "constant-vus", vus: VUS, duration: `${WARMUP + MEASURE}s`, gracefulStop: "0s" },
  },
  thresholds: {
    "http_req_duration{phase:measure}": ["max>=0"],
    "http_reqs{phase:measure}": ["count>=0"],
    "http_req_failed{phase:measure}": ["rate<0.01"],
  },
  setupTimeout: "2m",
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  discardResponseBodies: true,
};

export function setup() {
  const get = (p) => http.get(`${BASE_URL}${p}`, { responseType: "text", tags: { name: "setup" } }).json();
  const shows = [];
  for (const m of get("/api/movies").movies) for (const s of get(`/api/movies/${m.id}/shows`).shows) shows.push({ movieId: m.id, showId: s.id });
  if (!shows.length) throw new Error("no upcoming shows");
  const t0 = Date.now();
  console.log(`T0=${t0} VUS=${VUS} PAUSE=${PAUSE}`);
  return { shows, t0 };
}

let started = false;

export default function (data) {
  if (!started) {
    started = true;
    sleep(Math.random() * PAUSE); // spread the first requests over one pause length
  }
  const phase = (Date.now() - data.t0) / 1000 >= WARMUP ? "measure" : "warmup";
  const pick = data.shows[Math.floor(Math.random() * data.shows.length)];
  const r = Math.floor(Math.random() * 4);
  const path = ["/api/movies", `/api/movies/${pick.movieId}/shows`, `/api/shows/${pick.showId}`, `/api/shows/${pick.showId}/seats`][r];
  http.get(`${BASE_URL}${path}`, {
    tags: { phase, name: ["movies", "showtimes", "show", "seatmap"][r] },
    timeout: TIMEOUT,
    responseCallback: http.expectedStatuses(200),
  });
  sleep(PAUSE);
}

export function handleSummary(data) {
  const out = { stdout: `summary written to ${__ENV.SUMMARY || "(nowhere)"}\n` };
  if (__ENV.SUMMARY) out[__ENV.SUMMARY] = JSON.stringify(data, null, 1);
  return out;
}
