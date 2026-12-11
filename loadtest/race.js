// RACE TEST: many different users try to hold the SAME seats at the SAME moment.
//   k6 run -e VUS=300 loadtest/race.js            (then run check-double-bookings.sql)
//
// Every virtual user is a different logged-in user and sends exactly ONE hold request; all
// start together. Users are split into three groups (concepts §43):
//   single  → all want seat S0                    expected: exactly 1 winner
//   set     → all want S1+S2+S3                   expected: 1 winner gets all 3 (all or none)
//   overlap → random pairs from S4..S9, in random click order
//                                                 expected: no deadlock, no seat twice
// A 409 "seat taken" is the CORRECT answer for the losers, so it's not counted as an error.
import { check } from "k6";
import { Counter } from "k6/metrics";
import { hold, pickShow, registerUsers, shuffle } from "./lib.js";

const VUS = Number(__ENV.VUS || 300);
const wins = new Counter("seat_holds_won");
const unexpected = new Counter("unexpected_responses");

export const options = {
  setupTimeout: "5m",
  scenarios: {
    race: { executor: "per-vu-iterations", vus: VUS, iterations: 1, maxDuration: "2m" },
  },
  thresholds: {
    unexpected_responses: ["count==0"], // only 201 or 409 allowed
    "http_req_duration{name:hold}": ["p(95)<2000"],
  },
};

export function setup() {
  const show = pickShow();
  const s = show.freeSeatIds;
  if (s.length < 10) throw new Error("not enough free seats in the chosen show");
  console.log(`Race on show ${show.showId}: single=[${s[0]}] set=[${s.slice(1, 4)}] overlap pool=[${s.slice(4, 10)}]`);
  return { showId: show.showId, single: [s[0]], set: s.slice(1, 4), pool: s.slice(4, 10), tokens: registerUsers(VUS, "race") };
}

export default function (data) {
  const me = __VU - 1; // 0-based virtual user number → my own user
  const group = ["single", "set", "overlap"][me % 3];
  let seats;
  if (group === "single") seats = data.single;
  else if (group === "set") seats = shuffle(data.set); // click order doesn't matter
  else seats = shuffle(data.pool).slice(0, 2); // 2 random seats, random order

  const res = hold(data.tokens[me], data.showId, seats, group);
  const ok = check(res, { "201 won or 409 taken": (r) => r.status === 201 || r.status === 409 });
  if (!ok) {
    unexpected.add(1);
    console.error(`${group}: unexpected ${res.status} ${res.body}`);
  }
  if (res.status === 201) wins.add(1, { variant: group });
}

export function teardown(data) {
  console.log(`Now prove it in the database: show_id = ${data.showId} (see loadtest/check-double-bookings.sql)`);
}
