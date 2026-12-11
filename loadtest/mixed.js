// MIXED TEST: a realistic blockbuster opening — 90% of users browse, 10% book at the same time.
//   k6 run -e VUS=300 loadtest/mixed.js
// Bookers hold 1–4 random seats they saw as free, then release them (so seats keep cycling and
// the race never runs out of seats). 409 "taken" is a correct, expected answer.
import { check, sleep } from "k6";
import { Counter } from "k6/metrics";
import { get, hold, pickShow, registerUsers, release } from "./lib.js";

const VUS = Number(__ENV.VUS || 300);
const BOOKERS = Math.max(1, Math.round(VUS * 0.1));
const BROWSERS = VUS - BOOKERS;
const DURATION = __ENV.DURATION || "60s";
const unexpected = new Counter("unexpected_responses");

export const options = {
  setupTimeout: "5m",
  scenarios: {
    browsers: { executor: "constant-vus", vus: BROWSERS, duration: DURATION, exec: "browse" },
    bookers: { executor: "constant-vus", vus: BOOKERS, duration: DURATION, exec: "book" },
  },
  thresholds: {
    unexpected_responses: ["count==0"],
    "http_req_duration{name:seatmap}": ["p(95)<500"],
    "http_req_duration{name:hold}": ["p(95)<1000"],
  },
  summaryTrendStats: ["avg", "med", "p(95)", "p(99)", "max"],
};

export function setup() {
  const show = pickShow(); // everyone fights over this one show
  return { ...show, tokens: registerUsers(BOOKERS, "mixed") };
}

export function browse(data) {
  get("/api/movies", { name: "movies" });
  get(`/api/movies/${data.movieId}/shows`, { name: "showtimes" });
  const r = get(`/api/shows/${data.showId}/seats`, { name: "seatmap" });
  check(r, { "seat map 200": (x) => x.status === 200 });
  sleep(Math.random() * 0.5 + 0.25);
}

export function book(data) {
  // Booker k uses its own account (one pending hold per user per show).
  const token = data.tokens[(__VU - 1) % data.tokens.length];
  const map = get(`/api/shows/${data.showId}/seats`, { name: "seatmap" }).json("seats");
  const free = map.filter((s) => s.status === "AVAILABLE").map((s) => s.id);
  if (!free.length) return sleep(1);
  const want = [];
  const n = 1 + Math.floor(Math.random() * 4);
  for (let i = 0; i < n; i++) want.push(free[Math.floor(Math.random() * free.length)]);
  const res = hold(token, data.showId, [...new Set(want)], "mixed");
  if (!check(res, { "201 or 409": (r) => r.status === 201 || r.status === 409 })) {
    unexpected.add(1);
    console.error(`unexpected ${res.status} ${res.body}`);
  }
  if (res.status === 201) {
    sleep(Math.random() * 2); // "looking at the checkout page"
    const rel = release(token, res.json("booking.id"));
    if (rel.status !== 200) unexpected.add(1);
  }
  sleep(Math.random() * 0.5);
}
