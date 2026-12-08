// Dev-only test page logic: plain JS, talks to our API exactly like the real frontend will.
const $ = (id) => document.getElementById(id);
const state = { token: sessionStorage.getItem("token"), selected: new Set(), booking: null, showId: null };
const rupees = (p) => `₹${(p / 100).toFixed(2)}`;

function log(label, data) {
  $("log").textContent = `[${new Date().toLocaleTimeString()}] ${label}\n${
    typeof data === "string" ? data : JSON.stringify(data, null, 2)
  }\n\n` + $("log").textContent;
}

async function api(method, path, body, extraHeaders = {}) {
  const headers = { "Content-Type": "application/json", ...extraHeaders };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    log(`${method} ${path} → ${res.status}`, data);
    throw new Error(data?.error?.message || res.statusText);
  }
  return data;
}

$("loginBtn").onclick = async () => {
  const { token, user } = await api("POST", "/api/auth/login", { email: $("email").value, password: $("password").value });
  state.token = token;
  sessionStorage.setItem("token", token);
  $("who").textContent = `Logged in as ${user.email}`;
  refreshBookings();
};

async function loadMovies() {
  const { movies } = await api("GET", "/api/movies");
  $("movie").innerHTML = movies.map((m) => `<option value="${m.id}">${m.title} (${m.language})</option>`).join("");
  loadShows();
}
async function loadShows() {
  const { shows } = await api("GET", `/api/movies/${$("movie").value}/shows`);
  $("show").innerHTML = shows
    .map((s) => `<option value="${s.id}">${new Date(s.startsAt).toLocaleString("en-IN")} · ${s.theatre.name}, ${s.theatre.city} · ${s.availableSeats} free</option>`)
    .join("");
}
$("movie").onchange = loadShows;

$("loadSeats").onclick = async () => {
  state.showId = Number($("show").value);
  state.selected.clear();
  const { seats } = await api("GET", `/api/shows/${state.showId}/seats`);
  $("seats").innerHTML = "";
  for (const s of seats) {
    const b = document.createElement("button");
    b.className = `seat ${s.category} ${s.status}`;
    b.textContent = `${s.row}${s.number}`;
    b.title = `${s.category} ${rupees(s.pricePaise)} — ${s.status}`;
    b.disabled = s.status !== "AVAILABLE";
    // Design B: clicking only highlights locally. No request until "Proceed".
    b.onclick = () => {
      state.selected.has(s.id) ? state.selected.delete(s.id) : state.selected.add(s.id);
      b.classList.toggle("selected");
      $("selected").textContent = [...state.selected].length ? [...state.selected].join(", ") : "none";
    };
    $("seats").appendChild(b);
  }
};

$("holdBtn").onclick = async () => {
  // One idempotency key per user ACTION; a retry of this click would resend the same key.
  const key = crypto.randomUUID();
  const { booking } = await api("POST", `/api/shows/${state.showId}/holds`, { seatIds: [...state.selected] }, { "Idempotency-Key": key });
  state.booking = booking;
  log("Hold created", booking);
  $("holdInfo").textContent = `Booking ${booking.id.slice(0, 8)}… ${rupees(booking.amountPaise)}, hold until ${new Date(booking.expiresAt).toLocaleTimeString()}`;
  $("payBtn").disabled = false;
  $("releaseBtn").disabled = false;
};

$("releaseBtn").onclick = async () => {
  const { booking } = await api("DELETE", `/api/bookings/${state.booking.id}/hold`);
  log("Hold released", booking);
  $("payBtn").disabled = $("releaseBtn").disabled = true;
  refreshBookings();
};

$("payBtn").onclick = () => payBooking(state.booking.id);

// Works for a fresh hold AND for a pending booking after the user closed everything and
// came back: the server returns the SAME Razorpay order for the booking (one order per booking).
async function payBooking(bookingId) {
  const { order } = await api("POST", `/api/bookings/${bookingId}/payment-order`, null, { "Idempotency-Key": crypto.randomUUID() });
  log("Order created (amount computed by the server)", order);
  const rzp = new Razorpay({
    key: order.keyId, // public Key ID only — the secret never reaches the browser
    order_id: order.orderId,
    amount: order.amountPaise,
    currency: order.currency,
    name: "Ticket Booking (test)",
    description: `Booking ${order.bookingId.slice(0, 8)}`,
    prefill: { email: $("email").value },
    // ASK Razorpay to show a UPI-ID ("collect") block first, so test IDs like success@razorpay
    // can be typed. Razorpay decides per account whether collect is enabled; on accounts
    // where it isn't, this block is silently ignored and UPI shows only the QR (which real
    // UPI apps can't pay in test mode). Other methods stay available below.
    config: {
      display: {
        blocks: {
          upiId: { name: "Pay with UPI ID", instruments: [{ method: "upi", flows: ["collect"] }] },
        },
        sequence: ["block.upiId"],
        preferences: { show_default_blocks: true },
      },
    },
    // Browser path: Razorpay hands us order id + payment id + signature; the SERVER verifies.
    handler: async (response) => {
      log("Checkout success handler (unverified until the server checks it)", response);
      const result = await api("POST", "/api/payments/verify", response);
      log(`Server verified → ${result.outcome}`, result.booking);
      $("payBtn").disabled = $("releaseBtn").disabled = true;
      refreshBookings();
    },
    modal: { ondismiss: () => log("Checkout closed", "Popup closed without completing payment") },
  });
  rzp.on("payment.failed", (r) => log("Payment failed (hold is kept, you can retry)", r.error));
  rzp.open();
}

async function refreshBookings() {
  if (!state.token) return;
  const { bookings } = await api("GET", "/api/bookings");
  $("bookings").innerHTML = bookings
    .map(
      (b) => `<tr><td>${b.id.slice(0, 8)}…</td><td>${b.status}</td><td>${b.show.movieTitle}<br>${new Date(b.show.startsAt).toLocaleString("en-IN")}</td>
      <td>${b.seats.map((s) => s.row + s.number).join(", ")}</td><td>${rupees(b.amountPaise)}</td>
      <td>${b.status === "CONFIRMED" ? `<button data-cancel="${b.id}">Cancel + refund</button>` : ""}${
        b.status === "PAYMENT_PENDING"
          ? `<button data-pay="${b.id}">Pay</button> <button data-release="${b.id}">Release</button><br><small>hold until ${new Date(b.expiresAt).toLocaleTimeString()}</small>`
          : ""
      }</td></tr>`
    )
    .join("");
  document.querySelectorAll("[data-cancel]").forEach((btn) => {
    btn.onclick = async () => {
      const { booking } = await api("POST", `/api/bookings/${btn.dataset.cancel}/cancel`);
      log("Cancelled (refund requested)", booking);
      refreshBookings();
    };
  });
  document.querySelectorAll("[data-pay]").forEach((btn) => (btn.onclick = () => payBooking(btn.dataset.pay)));
  document.querySelectorAll("[data-release]").forEach((btn) => {
    btn.onclick = async () => {
      const { booking } = await api("DELETE", `/api/bookings/${btn.dataset.release}/hold`);
      log("Hold released", booking);
      refreshBookings();
    };
  });
}
$("refreshBookings").onclick = refreshBookings;

loadMovies();
if (state.token) refreshBookings();
