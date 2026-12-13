// BROWSE TEST: many users browsing (movies → showtimes → seat map), the read-heavy traffic a
// blockbuster opening causes. Run it with the cache ON and OFF and compare p95 + requests/s
// (k6's requests/s is an average over the whole run, ramp-up and ramp-down included):
//   k6 run -e VUS=200 loadtest/browse.js
//   k6 run -e VUS=100 -e THINK=0 loadtest/browse.js   ← no pauses: a heavy FIXED load. Not a stress
//     test (users ramp up to VUS and stay there; never pushed higher), so its requests/s is not the
//     server's maximum.
// Also used for the FAILOVER test: stop one API mid-run and see how many requests fail.
import { check, sleep } from "k6";
import { get } from "./lib.js";

const VUS = Number(__ENV.VUS || 200);
const DURATION = __ENV.DURATION || "60s";
const THINK = __ENV.THINK !== "0"; // pause like a real user between clicks (default) or not

export const options = {
  scenarios: {
    browse: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "10s", target: VUS }, // ramp up
        { duration: DURATION, target: VUS }, // steady: read the numbers from this part
        { duration: "5s", target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"], // under 1% errors
    "http_req_duration{name:seatmap}": ["p(95)<500"],
  },
  summaryTrendStats: ["avg", "med", "p(95)", "p(99)", "max"],
};

export function setup() {
  // Collect real ids once, so every virtual user browses existing movies and shows.
  const movies = get("/api/movies").json("movies").map((m) => m.id);
  const shows = [];
  for (const id of movies) for (const s of get(`/api/movies/${id}/shows`).json("shows")) shows.push({ movieId: id, showId: s.id });
  if (!shows.length) throw new Error("no upcoming shows: re-run the seed");
  return { movies, shows };
}

export default function (data) {
  const pick = data.shows[Math.floor(Math.random() * data.shows.length)];
  const r1 = get("/api/movies", { name: "movies" });
  const r2 = get(`/api/movies/${pick.movieId}/shows`, { name: "showtimes" });
  const r3 = get(`/api/shows/${pick.showId}`, { name: "show" });
  const r4 = get(`/api/shows/${pick.showId}/seats`, { name: "seatmap" });
  check(r4, { "seat map 200": (r) => r.status === 200 });
  for (const r of [r1, r2, r3]) check(r, { "200": (x) => x.status === 200 });
  if (THINK) sleep(Math.random() * 0.5 + 0.25); // a real user pauses between clicks
}
