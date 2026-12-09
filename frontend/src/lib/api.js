// The ONE place the frontend talks to the backend.
//
// - Adds the JWT (`Authorization: Bearer ...`) when the user is signed in.
// - Turns every failure into an ApiError { status, code, message, details } — the backend's
//   error format is `{ error: { code, message, details? } }` (docs/api.md).
// - A 401 on a request that sent a token means the session expired: it tells the app
//   (event "auth:expired") so the login modal opens and the user stays on the same page.
// - `retries` re-sends the SAME request (same Idempotency-Key) when the outcome is unknown:
//   network error, 5xx, or 409 REQUEST_IN_PROGRESS. Only safe for idempotent requests.

export const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3000";

const TOKEN_KEY = "marquee.token";
export const getToken = () => sessionStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY));

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status; // 0 = no response (network down / server not running)
    this.code = code;
    this.details = details;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Outcome unknown or "try again shortly" → retrying with the same key is safe.
const isRetryable = (e) => e.status === 0 || e.status >= 500 || e.code === "REQUEST_IN_PROGRESS";

async function once(method, path, { body, idempotencyKey, auth = true } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const token = auth ? getToken() : null;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  let res;
  try {
    res = await fetch(API_URL + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "Can't reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (res.ok) return data;

  const err = data?.error ?? {};
  const apiError = new ApiError(res.status, err.code ?? "HTTP_" + res.status, err.message ?? res.statusText, err.details);
  if (res.status === 401 && token) {
    setToken(null);
    window.dispatchEvent(new CustomEvent("auth:expired"));
  }
  throw apiError;
}

export async function api(method, path, { retries = 0, ...opts } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await once(method, path, opts);
    } catch (e) {
      if (attempt >= retries || !isRetryable(e)) throw e;
      await sleep(400 * 2 ** attempt + Math.random() * 200); // backoff with jitter
    }
  }
}

export const newKey = () => crypto.randomUUID();

// Friendly text for codes the user can hit. Anything else falls back to the server's message.
const FRIENDLY = {
  NETWORK_ERROR: "Can't reach the server. Check your connection and try again.",
  RATE_LIMITED: "Too many attempts. Please wait a minute and try again.",
  HOLD_EXPIRED: "Your 5-minute hold ran out and the seats were released.",
  SHOW_STARTED: "This show has already started.",
  TOO_MANY_SEATS: "You can book at most 10 seats at a time.",
  CANCELLATION_CLOSED: "Cancellations close 60 minutes before the show.",
  PAYMENTS_NOT_CONFIGURED: "Payments aren't set up on the server yet.",
  INVALID_SIGNATURE: "We couldn't verify that payment. If money was taken, it will be confirmed or refunded automatically.",
};
export const friendly = (e) => FRIENDLY[e?.code] ?? e?.message ?? "Something went wrong. Please try again.";
