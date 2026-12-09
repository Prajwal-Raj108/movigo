// Checkout for a PAYMENT_PENDING booking: hold timer, server-computed amount, Razorpay popup.
// Works for a fresh hold AND when the user comes back later (My tickets → Pay): the server
// returns the same Razorpay order for the booking (one order per booking, D-041).
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { api, friendly, newKey } from "../lib/api.js";
import { loadRazorpay } from "../lib/razorpay.js";
import { istDay, istTime, rupees, seatList, titleCase } from "../lib/format.js";
import { useApi } from "../lib/useApi.js";
import { useStore } from "../store.jsx";
import { Icon, Popcorn, Poster } from "../components/Cinema.jsx";
import { ConfirmDialog, ErrorState, Loading } from "../components/Feedback.jsx";

const METHODS = [["upi", "UPI"], ["card", "Cards"], ["bank", "Net banking"], ["wallet", "Wallets"]];

export default function Checkout() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, showToast } = useStore();
  const { data: booking, error, loading, reload } = useApi(
    () => api("GET", `/api/bookings/${id}`, { retries: 2 }).then((r) => r.booking),
    [id]
  );
  const [now, setNow] = useState(Date.now());
  const [stage, setStage] = useState("idle"); // idle | order | popup | confirming
  const [askRelease, setAskRelease] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [holdExpired, setHoldExpired] = useState(false);
  const orderKey = useRef(null); // one Idempotency-Key per "pay for this booking" intent

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  // If the payment completes some other way (webhook, another tab), notice it.
  useEffect(() => {
    if (stage !== "idle") return undefined;
    const t = setInterval(() => reload({ quiet: true }), 10000);
    return () => clearInterval(t);
  }, [stage, reload]);

  if (loading) return <Loading label="Loading your booking…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (booking.status !== "PAYMENT_PENDING") return <Navigate to={`/booking/${booking.id}`} replace />;

  const left = Math.max(0, new Date(booking.expiresAt).getTime() - now);
  const expired = holdExpired || left === 0;
  const mm = Math.floor(left / 60000);
  const ss = String(Math.floor((left % 60000) / 1000)).padStart(2, "0");
  const movie = { id: booking.show.movieId, title: booking.show.movieTitle };
  const seatsTo = `/show/${booking.show.id}/seats`;

  async function verify(response) {
    setStage("confirming");
    try {
      // Browser path: the server checks the HMAC signature, then confirms (same function the
      // webhook uses, so whichever arrives first wins and the other is a no-op).
      const { outcome } = await api("POST", "/api/payments/verify", { body: response, retries: 3 });
      navigate(`/booking/${booking.id}`, { replace: true, state: { celebrate: outcome === "CONFIRMED" || outcome === "ALREADY_PROCESSED" } });
    } catch {
      // Outcome unknown here — the webhook can still confirm it. The booking page polls.
      navigate(`/booking/${booking.id}`, { replace: true, state: { confirming: true } });
    }
  }

  async function pay() {
    if (stage !== "idle" || expired) return;
    setStage("order");
    orderKey.current ??= newKey();
    try {
      const [{ order }, Razorpay] = await Promise.all([
        api("POST", `/api/bookings/${booking.id}/payment-order`, { idempotencyKey: orderKey.current, retries: 3 }),
        loadRazorpay(),
      ]);
      orderKey.current = null; // definite answer: a later click is a new attempt (same order anyway)
      const rzp = new Razorpay({
        key: order.keyId, // public Key ID only; the secret stays on the server
        order_id: order.orderId,
        amount: order.amountPaise, // computed by the server from the held seats
        currency: order.currency,
        name: "marquee.",
        description: `${booking.show.movieTitle} · ${seatList(booking.seats)}`,
        prefill: { name: user.name, email: user.email },
        notes: { bookingId: booking.id },
        theme: { color: "#e11d2e" },
        handler: verify,
        modal: {
          ondismiss: () => setStage((s) => (s === "popup" ? "idle" : s)),
          confirm_close: true,
        },
      });
      // A failed attempt keeps the hold (D-019): the popup lets the user retry right there.
      rzp.on("payment.failed", (r) => {
        showToast(`Payment failed${r?.error?.description ? `: ${r.error.description}` : ""}. Your seats are still held, so you can try again.`);
      });
      setStage("popup");
      rzp.open();
    } catch (e) {
      setStage("idle");
      if (e.status >= 400 && e.status < 500) orderKey.current = null;
      if (e.code === "HOLD_EXPIRED") setHoldExpired(true);
      else if (e.code === "INVALID_STATE") reload(); // e.g. already confirmed by the webhook
      else if (e.status !== 401) showToast(friendly(e));
    }
  }

  async function release() {
    setReleasing(true);
    try {
      await api("DELETE", `/api/bookings/${booking.id}/hold`, { retries: 2 });
      showToast("Seats released.", "ok");
      navigate(seatsTo, { replace: true });
    } catch (e) {
      setAskRelease(false);
      if (e.code === "INVALID_STATE") reload();
      else showToast(friendly(e));
    } finally {
      setReleasing(false);
    }
  }

  const byCat = ["REGULAR", "PREMIUM"].map((cat) => booking.seats.filter((s) => s.category === cat)).filter((l) => l.length);

  return (
    <div className="container checkout">
      <div className="panel">
        <div className="panel-head">
          <h2>Booking summary</h2>
          {!expired && <span className={`timer ${left < 60000 ? "low" : ""}`} aria-live="off"><Icon name="clock" size={16} /> {mm}:{ss} left</span>}
        </div>
        <div className="mini-movie">
          <Poster movie={movie} compact />
          <div>
            <div style={{ fontWeight: 600, fontSize: 17 }}>{booking.show.movieTitle}</div>
            <div className="muted" style={{ fontSize: 13 }}>{booking.show.theatre}, {booking.show.city}</div>
            <div className="muted" style={{ fontSize: 13 }}>{booking.show.screen}</div>
          </div>
        </div>
        <div className="line"><span>Date & time</span><b>{istDay(booking.show.startsAt)} · {istTime(booking.show.startsAt)}</b></div>
        <div className="line"><span>Seats</span><b>{seatList(booking.seats)}</b></div>
        {byCat.map((list) => (
          <div key={list[0].category} className="line">
            <span>{titleCase(list[0].category)} × {list.length}</span>
            <b>{rupees(list.reduce((a, s) => a + s.pricePaise, 0))}</b>
          </div>
        ))}
        <div className="total"><span className="muted">Amount payable</span><span>{rupees(booking.amountPaise)}</span></div>
        <p className="muted" style={{ fontSize: 12, margin: 0 }}>
          Your seats are held until the timer runs out. The amount is calculated by our server from the held seats.
        </p>
      </div>

      <div className="panel">
        <h2>Payment</h2>
        {expired ? (
          <div className="expired">
            <Popcorn animate={false} label="TIME!" size={0.7} glow={false} />
            <p><b>Your 5-minute hold ran out</b> and the seats were released for others.</p>
            <p className="muted" style={{ fontSize: 13 }}>If you had already paid, don't worry: the payment is still confirmed if the seats are free, or refunded in full.</p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <Link className="btn btn-red" to={seatsTo}>Pick seats again</Link>
              <Link className="btn btn-glass" to={`/booking/${booking.id}`}>View booking</Link>
            </div>
          </div>
        ) : (
          <>
            <div className="methods" aria-label="Accepted payment methods">
              {METHODS.map(([icon, label]) => (
                <div key={icon} className="method"><span className="mi"><Icon name={icon} size={18} /></span>{label}</div>
              ))}
            </div>
            <p className="muted" style={{ fontSize: 13, display: "flex", gap: 8, alignItems: "center", marginTop: 0 }}>
              <Icon name="shield" size={16} /> You choose the method in Razorpay's secure window.
            </p>
            <button className="btn btn-red" style={{ width: "100%" }} onClick={pay} disabled={stage !== "idle"}>
              {stage === "order" && <span className="spinner sm" aria-hidden="true" />}
              {stage === "order" ? "Opening payment…" : stage === "popup" ? "Complete payment in the window" : `Pay ${rupees(booking.amountPaise)}`}
            </button>
            <button className="btn btn-link" onClick={() => setAskRelease(true)} disabled={stage !== "idle"}>
              Release seats
            </button>
            {import.meta.env.DEV && (
              <p className="note">Test mode: card <b>4100 2800 0000 1007</b>, any future expiry, any CVV. Or Net banking → any bank → Success.</p>
            )}
          </>
        )}
      </div>

      {stage === "confirming" && (
        <div className="overlay">
          <div className="modal processing" role="status">
            <div className="count-art" style={{ height: 150 }}><Popcorn label="PAYING" /></div>
            <h3>Confirming payment</h3>
            <p className="muted" style={{ margin: 0 }}>Popping your seats into a booking…</p>
            <div className="bar"><i /></div>
            <p className="muted" style={{ fontSize: 12, margin: 0 }}>Please don&apos;t close this window.</p>
          </div>
        </div>
      )}

      {askRelease && (
        <ConfirmDialog title="Release these seats?" confirmLabel="Release seats" danger busy={releasing}
          onClose={() => setAskRelease(false)} onConfirm={release}>
          {seatList(booking.seats)} will be free for others to book. Nothing has been charged.
        </ConfirmDialog>
      )}
    </div>
  );
}
