// One booking: the ticket when CONFIRMED, otherwise what happened and what to do next.
// After payment, if the browser-path confirm failed or is slow, this page polls the booking
// until the webhook path confirms (or refunds) it.
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { api, friendly } from "../lib/api.js";
import { STATUS, noteTone, istDay, istTime, refundNote, rupees, seatList } from "../lib/format.js";
import { useApi } from "../lib/useApi.js";
import { useStore } from "../store.jsx";
import { Barcode, Icon, Popcorn, Poster } from "../components/Cinema.jsx";
import { ConfirmDialog, ErrorState, Loading } from "../components/Feedback.jsx";

const POLL_MS = 2000;
const POLL_FOR_MS = 60000;
export const CANCEL_CUTOFF_MIN = 60; // backend rule (CANCELLATION_CUTOFF_MINUTES); server enforces it

export const canCancel = (b) =>
  b.status === "CONFIRMED" && new Date(b.show.startsAt).getTime() - Date.now() > CANCEL_CUTOFF_MIN * 60000;

export default function Booking() {
  const { id } = useParams();
  const { state } = useLocation();
  const navigate = useNavigate();
  const { showToast } = useStore();
  const [confirming, setConfirming] = useState(Boolean(state?.confirming));
  const [celebrate, setCelebrate] = useState(Boolean(state?.celebrate));
  const [askCancel, setAskCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const { data, error, loading, reload } = useApi(async () => {
    const { booking } = await api("GET", `/api/bookings/${id}`, { retries: 2 });
    const movie = await api("GET", `/api/movies/${booking.show.movieId}`, { retries: 1 })
      .then((r) => r.movie)
      .catch(() => ({ id: booking.show.movieId, title: booking.show.movieTitle }));
    return { booking, movie };
  }, [id]);
  const booking = data?.booking;

  // Poll while the payment's outcome is unknown.
  useEffect(() => {
    if (!confirming) return undefined;
    if (booking && booking.status !== "PAYMENT_PENDING") {
      setConfirming(false);
      if (booking.status === "CONFIRMED") setCelebrate(true);
      return undefined;
    }
    const started = Date.now();
    const t = setInterval(() => {
      if (Date.now() - started > POLL_FOR_MS) { clearInterval(t); setConfirming("slow"); return; }
      reload({ quiet: true });
    }, POLL_MS);
    return () => clearInterval(t);
  }, [confirming, booking, reload]);

  if (loading) return <Loading label="Loading your booking…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const { movie } = data;
  const b = booking;
  const status = STATUS[b.status] ?? { label: b.status, tone: "muted" };
  const note = refundNote(b);

  async function cancel() {
    setCancelling(true);
    try {
      const res = await api("POST", `/api/bookings/${b.id}/cancel`, { retries: 2 });
      setAskCancel(false);
      showToast(res.booking.paymentStatus === "REFUNDED" ? "Booking cancelled. Refund issued." : "Booking cancelled. Your refund is on its way.", "ok");
      reload({ quiet: true });
    } catch (e) {
      setAskCancel(false);
      showToast(friendly(e));
      reload({ quiet: true });
    } finally {
      setCancelling(false);
    }
  }

  let kicker, title, text;
  if (b.status === "PAYMENT_PENDING" && confirming) {
    kicker = "Almost there";
    title = confirming === "slow" ? "Still confirming…" : "Confirming your payment";
    text = confirming === "slow"
      ? "Your bank is taking longer than usual. It's safe to leave this page: the booking is confirmed automatically when the payment arrives, or refunded in full."
      : "We're waiting for the payment confirmation. This usually takes a few seconds.";
  } else if (b.status === "CONFIRMED") {
    kicker = "You're all set";
    title = "Booking confirmed";
    text = "Show this ticket at the entrance.";
  } else if (b.status === "PAYMENT_PENDING") {
    kicker = status.label;
    title = "Seats on hold";
    text = "Finish the payment before the hold runs out.";
  } else if (b.status === "REFUNDED") {
    kicker = status.label;
    title = "Payment refunded";
    text = "Your payment arrived after the hold ran out and the seats were no longer free (or the show had started), so we refunded it in full.";
  } else if (b.status === "CANCELLED") {
    kicker = status.label;
    title = "Booking cancelled";
    text = note;
  } else {
    kicker = status.label;
    title = b.status === "EXPIRED" ? "Hold expired" : "Booking failed";
    text = b.status === "EXPIRED" ? "The 5-minute hold ran out before payment, so the seats were released." : "This booking didn't go through. Nothing was charged.";
  }

  const live = b.status === "CONFIRMED";
  return (
    <div className="container" style={{ paddingBottom: 50 }}>
      <div className="confirm">
        {(celebrate && live) && <div style={{ display: "flex", justifyContent: "center" }}><Popcorn label="ENJOY!" /></div>}
        {confirming && b.status === "PAYMENT_PENDING" && <div style={{ display: "flex", justifyContent: "center" }}><Popcorn label="PAYING" /></div>}
        <span className="kicker">{kicker}</span>
        <h1>{title}</h1>
        {text && <p className="muted" style={{ margin: "6px auto 0", maxWidth: 460 }}>{text}</p>}
        {note && b.status !== "CANCELLED" && <p className={`status-note ${noteTone(b)}`}>{note}</p>}
      </div>

      <div className="ticket-wrap">
        <div className={`ticket ${live ? "" : "dim"}`}>
          <Poster movie={movie} className="t-poster" />
          <div className="t-body">
            <span className={`status ${status.tone}`}>{status.label}</span>
            <div className="t-grid">
              <div><small>Cinema</small><b>{b.show.theatre}</b></div>
              <div><small>Screen</small><b>{b.show.screen}</b></div>
              <div><small>Date</small><b>{istDay(b.show.startsAt)}</b></div>
              <div><small>Time</small><b>{istTime(b.show.startsAt)}</b></div>
              <div><small>Seats</small><b>{seatList(b.seats)}</b></div>
              <div><small>{live ? "Paid" : "Amount"}</small><b>{rupees(b.amountPaise)}</b></div>
            </div>
          </div>
          <div className="cut"><i /><i /></div>
          <div className="t-code">
            {live ? <Barcode seed={b.id} /> : <div className="void">{status.label.toUpperCase()}</div>}
            <small>BOOKING ID · {b.id.slice(0, 8).toUpperCase()}</small>
          </div>
        </div>
      </div>

      <div className="ticket-actions">
        {b.status === "PAYMENT_PENDING" && !confirming && <Link to={`/checkout/${b.id}`} className="btn btn-red">Continue to payment</Link>}
        {confirming === "slow" && <button className="btn btn-glass" onClick={() => { setConfirming(true); reload({ quiet: true }); }}><Icon name="refresh" size={16} /> Check again</button>}
        <Link to="/bookings" className="btn btn-glass">My tickets</Link>
        {live && canCancel(b) && <button className="btn btn-glass danger-text" onClick={() => setAskCancel(true)}>Cancel booking</button>}
        {!live && b.status !== "PAYMENT_PENDING" && <button className="btn btn-red" onClick={() => navigate(`/movie/${b.show.movieId}/shows`)}>Book again</button>}
      </div>
      {live && !canCancel(b) && <p className="muted center small">Cancellation closed {CANCEL_CUTOFF_MIN} minutes before the show.</p>}

      {askCancel && (
        <ConfirmDialog title="Cancel this booking?" confirmLabel="Cancel & refund" danger busy={cancelling}
          onClose={() => setAskCancel(false)} onConfirm={cancel}>
          Seats {seatList(b.seats)} for {b.show.movieTitle} on {istDay(b.show.startsAt)} will be released, and{" "}
          <b style={{ color: "#fff" }}>{rupees(b.amountPaise)}</b> will be refunded in full to your payment method.
        </ConfirmDialog>
      )}
    </div>
  );
}
