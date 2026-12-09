// My tickets: pending holds (pay / release, with a live timer), upcoming, and past/cancelled.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, friendly } from "../lib/api.js";
import { STATUS, noteTone, istDay, istTime, refundNote, rupees, seatList } from "../lib/format.js";
import { useApi } from "../lib/useApi.js";
import { useStore } from "../store.jsx";
import { Icon, Popcorn, Poster } from "../components/Cinema.jsx";
import { ConfirmDialog, ErrorState, Loading } from "../components/Feedback.jsx";
import { CANCEL_CUTOFF_MIN, canCancel } from "./Booking.jsx";

function Countdown({ until }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, new Date(until).getTime() - now);
  if (!left) return <span className="timer sm">Hold expired</span>;
  return <span className={`timer sm ${left < 60000 ? "low" : ""}`}><Icon name="clock" size={13} /> {Math.floor(left / 60000)}:{String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}</span>;
}

export default function Bookings() {
  const { showToast } = useStore();
  const { data, error, loading, reload } = useApi(() => api("GET", "/api/bookings", { retries: 2 }).then((r) => r.bookings), []);
  const [tab, setTab] = useState("upcoming");
  const [action, setAction] = useState(null); // { type: "cancel" | "release", booking }
  const [busy, setBusy] = useState(false);

  // Pending holds can expire / refunds can complete while the page is open.
  useEffect(() => {
    const t = setInterval(() => reload({ quiet: true }), 15000);
    return () => clearInterval(t);
  }, [reload]);

  if (loading) return <Loading label="Loading your tickets…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const now = Date.now();
  const pending = data.filter((b) => b.status === "PAYMENT_PENDING" && new Date(b.expiresAt).getTime() > now);
  const upcoming = data.filter((b) => b.status === "CONFIRMED" && new Date(b.show.startsAt).getTime() > now);
  const past = data.filter((b) => !pending.includes(b) && !upcoming.includes(b));
  const list = tab === "upcoming" ? upcoming : past;

  async function run() {
    const { type, booking } = action;
    setBusy(true);
    try {
      if (type === "cancel") {
        const res = await api("POST", `/api/bookings/${booking.id}/cancel`, { retries: 2 });
        showToast(res.booking.paymentStatus === "REFUNDED" ? "Booking cancelled. Refund issued." : "Booking cancelled. Your refund is on its way.", "ok");
      } else {
        await api("DELETE", `/api/bookings/${booking.id}/hold`, { retries: 2 });
        showToast("Seats released.", "ok");
      }
    } catch (e) {
      showToast(friendly(e));
    } finally {
      setBusy(false);
      setAction(null);
      reload({ quiet: true });
    }
  }

  const row = (b) => {
    const isStale = b.status === "PAYMENT_PENDING" && !pending.includes(b); // hold ran out, cleanup not run yet
    const st = isStale ? STATUS.EXPIRED : STATUS[b.status] ?? { label: b.status, tone: "muted" };
    const note = isStale ? "Hold ran out before payment" : refundNote(b);
    const isPending = b.status === "PAYMENT_PENDING" && pending.includes(b);
    return (
      <div key={b.id} className={`booking ${isPending ? "pending" : ""}`}>
        <Poster movie={{ id: b.show.movieId, title: b.show.movieTitle }} compact />
        <div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span className={`status ${st.tone}`}>{st.label}</span>
            {isPending && <Countdown until={b.expiresAt} />}
          </div>
          <div style={{ fontWeight: 600, fontSize: 17, marginTop: 6 }}>{b.show.movieTitle}</div>
          <div className="muted" style={{ fontSize: 13 }}>{b.show.theatre}, {b.show.city} · {istDay(b.show.startsAt)}, {istTime(b.show.startsAt)}</div>
          <div className="muted" style={{ fontSize: 13 }}>Seats {seatList(b.seats)} · {rupees(b.amountPaise)}</div>
          {note && <div className={`status-note inline ${noteTone(b)}`}>{note}</div>}
        </div>
        <div className="actions">
          {isPending ? (
            <>
              <Link to={`/checkout/${b.id}`} className="btn btn-red btn-sm">Pay {rupees(b.amountPaise)}</Link>
              <button className="btn btn-glass btn-sm" onClick={() => setAction({ type: "release", booking: b })}>Release</button>
            </>
          ) : (
            <>
              <Link to={`/booking/${b.id}`} className="btn btn-glass btn-sm">{b.status === "CONFIRMED" ? "View ticket" : "Details"}</Link>
              {canCancel(b) && (
                <button className="btn btn-glass btn-sm danger-text" onClick={() => setAction({ type: "cancel", booking: b })}>Cancel</button>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <section className="section container">
      <div className="section-head">
        <div>
          <span className="kicker">Your tickets</span>
          <h2>My bookings</h2>
        </div>
        <button className="icon-btn" onClick={() => reload({ quiet: true })} aria-label="Refresh" title="Refresh"><Icon name="refresh" size={18} /></button>
      </div>

      {pending.length > 0 && (
        <div className="pending-block">
          <h3><Icon name="clock" size={18} /> Waiting for payment</h3>
          {pending.map(row)}
        </div>
      )}

      <div className="seg tabs" role="tablist">
        <button role="tab" aria-selected={tab === "upcoming"} className={tab === "upcoming" ? "on" : ""} onClick={() => setTab("upcoming")}>
          Upcoming <span className="count-pill">{upcoming.length}</span>
        </button>
        <button role="tab" aria-selected={tab === "past"} className={tab === "past" ? "on" : ""} onClick={() => setTab("past")}>
          Past & cancelled <span className="count-pill">{past.length}</span>
        </button>
      </div>

      {list.length === 0 && (
        <div className="empty">
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 14 }}><Popcorn animate={false} label="EMPTY" size={0.8} glow={false} /></div>
          {tab === "upcoming" ? <>No upcoming shows. <Link to="/" style={{ color: "var(--red-hot)" }}>Find a movie</Link></> : "Nothing here yet."}
        </div>
      )}
      {list.map(row)}
      {tab === "upcoming" && upcoming.length > 0 && <p className="muted small">You can cancel for a full refund up to {CANCEL_CUTOFF_MIN} minutes before the show.</p>}

      {action && (
        <ConfirmDialog
          title={action.type === "cancel" ? "Cancel this booking?" : "Release these seats?"}
          confirmLabel={action.type === "cancel" ? "Cancel & refund" : "Release seats"}
          danger busy={busy} onClose={() => setAction(null)} onConfirm={run}
        >
          {action.type === "cancel"
            ? <>Seats {seatList(action.booking.seats)} will be released and <b style={{ color: "#fff" }}>{rupees(action.booking.amountPaise)}</b> refunded in full.</>
            : <>{seatList(action.booking.seats)} will be free for others to book. Nothing has been charged.</>}
        </ConfirmDialog>
      )}
    </section>
  );
}
