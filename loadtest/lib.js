// Shared helpers for the k6 scripts (concepts §43).
// BASE_URL: http://localhost:8080 = Docker (Nginx + 3 APIs); http://localhost:3100 = one local server.
import http from "k6/http";

export const BASE_URL = __ENV.BASE_URL || "http://localhost:8080";
const JSON_HEADERS = { "Content-Type": "application/json" };

export const get = (path, tags = {}) => http.get(`${BASE_URL}${path}`, { tags });

/** Registers `count` new users in parallel batches and returns their JWTs. */
export function registerUsers(count, label) {
  const run = `${label}-${Date.now()}`;
  const tokens = [];
  for (let start = 0; start < count; start += 25) {
    const batch = [];
    for (let i = start; i < Math.min(start + 25, count); i++) {
      batch.push({
        method: "POST",
        url: `${BASE_URL}/api/auth/register`,
        body: JSON.stringify({ name: `Load ${i}`, email: `${run}-${i}@loadtest.example`, password: `pw-${run}-${i}` }),
        params: { headers: JSON_HEADERS, tags: { name: "register" } },
      });
    }
    for (const res of http.batch(batch)) {
      if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.body}`);
      tokens.push(res.json("token"));
    }
  }
  return tokens;
}

/** The upcoming show with the most free seats, and its free seats sorted by id. */
export function pickShow() {
  let best = null;
  for (const movie of get("/api/movies").json("movies")) {
    for (const show of get(`/api/movies/${movie.id}/shows`).json("shows")) {
      if (!best || show.availableSeats > best.availableSeats) best = { ...show, movieId: movie.id };
    }
  }
  if (!best) throw new Error("no upcoming shows: re-run the seed");
  const free = get(`/api/shows/${best.id}/seats`).json("seats").filter((s) => s.status === "AVAILABLE");
  return { showId: best.id, movieId: best.movieId, freeSeatIds: free.map((s) => s.id).sort((a, b) => a - b) };
}

/** POST a hold. 201 = got the seats, 409 = someone else was first (a CORRECT answer). */
export function hold(token, showId, seatIds, tag) {
  return http.post(`${BASE_URL}/api/shows/${showId}/holds`, JSON.stringify({ seatIds }), {
    headers: { ...JSON_HEADERS, Authorization: `Bearer ${token}`, "Idempotency-Key": uuid() },
    tags: { name: "hold", variant: tag },
    responseCallback: http.expectedStatuses(201, 409),
  });
}

export function release(token, bookingId) {
  return http.del(`${BASE_URL}/api/bookings/${bookingId}/hold`, null, {
    headers: { Authorization: `Bearer ${token}` },
    tags: { name: "release" },
  });
}

export function uuid() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
