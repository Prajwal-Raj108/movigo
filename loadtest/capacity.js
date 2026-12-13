// STAGE 5 — FIXED-RATE load (open model): k6 sends a SET NUMBER OF REQUESTS PER SECOND, whatever
// the server does. Used for (D-070):
//   - one CAPACITY STEP (the step runner calls this once per step, raising RATE each time)
//   - FIXED-RATE COMPARISONS (cache on vs off at the same RATE)
//   - the SOAK and FAILOVER runs (long fixed rate, results per time window)
//
//   k6 run -e MODE=browse -e RATE=2000 -e SUMMARY=out.json loadtest/capacity.js
//
// Env:
//   BASE_URL     http://localhost:3100 (one server) or http://localhost:8080 (Docker), default 8080
//   MODE         browse | mixed
//   RATE         target requests/s (browse) or actions/s (mixed: 90% browse requests, 10% booking attempts)
//   WARMUP_SEC   warm-up at the same rate, NOT counted (default 15)
//   MEASURE_SEC  measured part (default 60)
//   WINDOW_SEC   optional: also tag results per time window of this length (soak: 300, failover: 10)
//   TOKENS       mixed only: absolute path of a JSON array of JWTs (made by tools/tokens.mjs)
//   SUMMARY      where to write the k6 summary JSON (the runner reads it)
//   MAX_VUS      upper limit of VUs k6 may use (default 1000)
//
// Every request carries the tag phase=warmup|measure; results are read from phase=measure only.
// Request kinds: read (movies, showtimes, show, seat map), hold, release.
// Correct answers: reads 200; hold 201 (won) or 409 (seat taken / user already holds seats for this
// show); release 200. Anything else, a network error or > 10 s = an error.
import http from "k6/http";
import { Counter } from "k6/metrics";
import { SharedArray } from "k6/data";
import { uuid } from "./lib.js";

const BASE_URL = __ENV.BASE_URL || "http://localhost:8080";
const MODE = __ENV.MODE || "browse";
const RATE = Number(__ENV.RATE || 100);
const WARMUP = Number(__ENV.WARMUP_SEC || 15);
const MEASURE = Number(__ENV.MEASURE_SEC || 60);
const WINDOW = Number(__ENV.WINDOW_SEC || 0);
const MAX_VUS = Number(__ENV.MAX_VUS || 1000);
const TIMEOUT = "10s";
if (!["browse", "mixed"].includes(MODE)) throw new Error("MODE must be browse or mixed");

const tokens = MODE === "mixed" ? new SharedArray("tokens", () => JSON.parse(open(__ENV.TOKENS))) : [];
const holdResult = new Counter("hold_result"); // tag result = won | taken | active_hold | other

// Mixed: 90% of actions are browse requests, 10% are booking attempts (hold, then release if won).
const browseRate = MODE === "mixed" ? Math.round(RATE * 0.9) : RATE;
const bookRate = MODE === "mixed" ? Math.max(1, Math.round(RATE * 0.1)) : 0;

function scenario(exec, rate, phase, startSec, durationSec, maxVUs) {
  return {
    executor: "constant-arrival-rate",
    exec,
    rate,
    timeUnit: "1s",
    duration: `${durationSec}s`,
    startTime: `${startSec}s`,
    preAllocatedVUs: Math.min(maxVUs, Math.max(20, Math.ceil(rate * 0.02))),
    maxVUs,
    gracefulStop: "10s",
    tags: { phase },
  };
}

const scenarios = {
  warmup_browse: scenario("browse", browseRate, "warmup", 0, WARMUP, MAX_VUS),
  measure_browse: scenario("browse", browseRate, "measure", WARMUP, MEASURE, MAX_VUS),
};
if (MODE === "mixed") {
  const bookVUs = Math.max(50, Math.ceil(MAX_VUS / 4));
  scenarios.warmup_book = scenario("book", bookRate, "warmup", 0, WARMUP, bookVUs);
  scenarios.measure_book = scenario("book", bookRate, "measure", WARMUP, MEASURE, bookVUs);
}

// Thresholds = the targets (§3 of the report) + extra entries that only make k6 keep the numbers
// we report (a "count>=0" / "max>=0" threshold always passes).
const M = "phase:measure";
const thresholds = {
  [`http_req_duration{${M},kind:read}`]: ["p(95)<200"],
  [`http_req_failed{${M}}`]: ["rate<0.01"],
  [`http_reqs{${M}}`]: ["count>=0"],
  [`http_reqs{${M},kind:read}`]: ["count>=0"],
  [`iterations{${M}}`]: ["count>=0"],
  "dropped_iterations{scenario:measure_browse}": ["count>=0"],
  "iterations{scenario:measure_browse}": ["count>=0"],
};
for (const name of ["movies", "showtimes", "show", "seatmap"]) {
  thresholds[`http_req_duration{${M},name:${name}}`] = ["max>=0"];
}
if (MODE === "mixed") {
  thresholds[`http_req_duration{${M},kind:hold}`] = ["p(95)<500"];
  thresholds[`http_req_duration{${M},kind:release}`] = ["max>=0"];
  thresholds[`http_reqs{${M},kind:hold}`] = ["count>=0"];
  thresholds[`http_reqs{${M},kind:release}`] = ["count>=0"];
  thresholds["dropped_iterations{scenario:measure_book}"] = ["count>=0"];
  thresholds["iterations{scenario:measure_book}"] = ["count>=0"];
  for (const r of ["won", "taken", "active_hold", "other"]) thresholds[`hold_result{${M},result:${r}}`] = ["count>=0"];
}
const windows = WINDOW > 0 ? Math.ceil(MEASURE / WINDOW) : 0;
for (let w = 0; w < windows; w++) {
  thresholds[`http_req_duration{${M},kind:read,win:${w}}`] = ["max>=0"];
  thresholds[`http_req_failed{${M},win:${w}}`] = ["rate>=0"];
  thresholds[`http_reqs{${M},win:${w}}`] = ["count>=0"];
  if (MODE === "mixed") thresholds[`http_req_duration{${M},kind:hold,win:${w}}`] = ["max>=0"];
}

export const options = {
  scenarios,
  thresholds,
  setupTimeout: "2m",
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  discardResponseBodies: true, // bodies are read only where needed (responseType: "text" below)
};

function getJson(path) {
  const r = http.get(`${BASE_URL}${path}`, { responseType: "text", tags: { name: "setup" }, timeout: TIMEOUT });
  if (r.status !== 200) throw new Error(`setup GET ${path} → ${r.status}`);
  return r.json();
}

export function setup() {
  const movies = getJson("/api/movies").movies.map((m) => m.id);
  const shows = [];
  for (const movieId of movies) for (const s of getJson(`/api/movies/${movieId}/shows`).shows) shows.push({ movieId, ...s });
  if (!shows.length) throw new Error("no upcoming shows: re-run the seed");
  let hot = null;
  if (MODE === "mixed") {
    // The "popular show": starts at least 6 h from now (holds are refused once a show starts),
    // most free seats; ties → lowest id. Everyone books this one show.
    const later = shows.filter((s) => Date.parse(s.startsAt) > Date.now() + 6 * 3600 * 1000);
    later.sort((a, b) => b.availableSeats - a.availableSeats || a.id - b.id);
    if (!later.length) throw new Error("no show starting 6 h or more from now");
    const h = later[0];
    const seatIds = getJson(`/api/shows/${h.id}/seats`).seats.map((s) => s.id);
    hot = { showId: h.id, movieId: h.movieId, seatIds };
    if (!tokens.length) throw new Error("mixed needs TOKENS");
  }
  const t0 = Date.now();
  console.log(`T0=${t0} MODE=${MODE} RATE=${RATE} browseRate=${browseRate} bookRate=${bookRate}` + (hot ? ` hotShow=${hot.showId}` : ""));
  return { movies, shows: shows.map((s) => ({ showId: s.id, movieId: s.movieId })), hot, t0 };
}

function tagsFor(data, extra) {
  const tags = { ...extra };
  if (WINDOW > 0) {
    const sinceMeasure = (Date.now() - data.t0) / 1000 - WARMUP;
    if (sinceMeasure >= 0) tags.win = String(Math.min(windows - 1, Math.floor(sinceMeasure / WINDOW)));
  }
  return tags;
}

const READ_STATUS = http.expectedStatuses(200);

function read(data, path, name) {
  return http.get(`${BASE_URL}${path}`, { tags: tagsFor(data, { kind: "read", name }), timeout: TIMEOUT, responseCallback: READ_STATUS });
}

// One browse request: movies / showtimes / show / seat map, 25% each.
export function browse(data) {
  const pick = data.hot || data.shows[Math.floor(Math.random() * data.shows.length)];
  const r = Math.floor(Math.random() * 4);
  if (r === 0) read(data, "/api/movies", "movies");
  else if (r === 1) read(data, `/api/movies/${pick.movieId}/shows`, "showtimes");
  else if (r === 2) read(data, `/api/shows/${pick.showId}`, "show");
  else read(data, `/api/shows/${pick.showId}/seats`, "seatmap");
}

// One booking attempt on the popular show: hold 1–4 random seats, release at once if won.
export function book(data) {
  const token = tokens[Math.floor(Math.random() * tokens.length)];
  const want = new Set();
  const n = 1 + Math.floor(Math.random() * 4);
  while (want.size < n) want.add(data.hot.seatIds[Math.floor(Math.random() * data.hot.seatIds.length)]);
  const res = http.post(`${BASE_URL}/api/shows/${data.hot.showId}/holds`, JSON.stringify({ seatIds: [...want] }), {
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "Idempotency-Key": uuid() },
    tags: tagsFor(data, { kind: "hold", name: "hold" }),
    timeout: TIMEOUT,
    responseType: "text",
    responseCallback: http.expectedStatuses(201, 409),
  });
  let result = "other";
  if (res.status === 201) result = "won";
  else if (res.status === 409) {
    const code = res.json("error.code");
    result = code === "SEATS_TAKEN" ? "taken" : code === "ACTIVE_HOLD_EXISTS" ? "active_hold" : "other";
  }
  holdResult.add(1, tagsFor(data, { result }));
  if (res.status === 201) {
    http.del(`${BASE_URL}/api/bookings/${res.json("booking.id")}/hold`, null, {
      headers: { Authorization: `Bearer ${token}` },
      tags: tagsFor(data, { kind: "release", name: "release" }),
      timeout: TIMEOUT,
      responseCallback: http.expectedStatuses(200),
    });
  }
}

export function handleSummary(data) {
  const out = {};
  if (__ENV.SUMMARY) out[__ENV.SUMMARY] = JSON.stringify(data, null, 1);
  out.stdout = `summary written to ${__ENV.SUMMARY || "(nowhere: SUMMARY not set)"}\n`;
  return out;
}
