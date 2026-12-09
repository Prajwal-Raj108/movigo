// Booking summary + 5:00 hold timer + mock payment (stands in for the Razorpay popup).
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { findShow, rupees } from "../data.js";
import { FilmLeader } from "../components/Cinema.jsx";
import { useStore } from "../store.jsx";

export default function Checkout() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const { addBooking, user } = useStore();
  const [left, setLeft] = useState(() => (state ? Math.max(0, state.expiresAt - Date.now()) : 0));
  const [method, setMethod] = useState("card");
  const [paying, setPaying] = useState(false);

  useEffect(() => {
    if (!state) return;
    const t = setInterval(() => setLeft(Math.max(0, state.expiresAt - Date.now())), 250);
    return () => clearInterval(t);
  }, [state]);

  const finish = useCallback(() => {
    const id = crypto.randomUUID();
    addBooking({
      id, status: "CONFIRMED", showId: state.showId, seats: state.seats, amountPaise: state.amountPaise,
      createdAt: Date.now(), method,
    });
    navigate(`/booking/${id}`, { replace: true, state: { celebrate: true } });
  }, [addBooking, method, navigate, state]);

  if (!state) {
    return (
      <div className="empty container">
        Nothing to pay for. <Link to="/" style={{ color: "var(--gold-soft)" }}>Pick a movie</Link>
      </div>
    );
  }
  const { movie, theatre, day, show } = findShow(state.showId);
  const mm = String(Math.floor(left / 60000)).padStart(1, "0");
  const ss = String(Math.floor((left % 60000) / 1000)).padStart(2, "0");
  const expired = left === 0;

  return (
    <div className="container checkout">
      <div className="panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0 }}>Booking summary</h2>
          <span className={`timer ${left < 60000 ? "low" : ""}`} aria-live="polite">⏱ Seats held for {mm}:{ss}</span>
        </div>
        <p style={{ color: "var(--muted)", margin: "6px 0 18px", fontSize: 13 }}>
          We&apos;re holding your seats. Complete payment before the timer runs out.
        </p>
        <div className="line"><span>Movie</span><b>{movie.title} ({movie.language})</b></div>
        <div className="line"><span>Cinema</span><b>{theatre.name}, {theatre.area}</b></div>
        <div className="line"><span>Show</span><b>{day.dow} {day.day} {day.month} · {show.time}</b></div>
        <div className="line">
          <span>Seats</span>
          <b>{state.seats.map((s) => `${s.row}${s.number}`).join(", ")}</b>
        </div>
        {["REGULAR", "PREMIUM"].map((cat) => {
          const n = state.seats.filter((s) => s.category === cat);
          return n.length ? (
            <div key={cat} className="line"><span>{cat} × {n.length}</span><b>{rupees(n.reduce((a, s) => a + s.pricePaise, 0))}</b></div>
          ) : null;
        })}
        <div className="total"><span>Amount payable</span><span>{rupees(state.amountPaise)}</span></div>
        <p style={{ color: "var(--muted)", fontSize: 12, margin: 0 }}>Amount is calculated by the server from your seats.</p>
      </div>

      <div className="panel">
        <h2>Pay</h2>
        {expired ? (
          <>
            <p>Your hold has expired and the seats were released.</p>
            <button className="btn btn-gold" onClick={() => navigate(`/show/${state.showId}/seats`)}>Pick seats again</button>
          </>
        ) : (
          <>
            <div className="pay-methods" role="radiogroup" aria-label="Payment method">
              {[["card", "Credit / Debit card"], ["upi", "UPI"], ["netbanking", "Net banking"], ["wallet", "Wallet"]].map(([v, label]) => (
                <label key={v}>
                  <input type="radio" name="pm" value={v} checked={method === v} onChange={() => setMethod(v)} /> {label}
                </label>
              ))}
            </div>
            <button className="btn btn-gold" style={{ width: "100%" }} onClick={() => setPaying(true)}>
              Pay {rupees(state.amountPaise)}
            </button>
            <p style={{ color: "var(--muted)", fontSize: 12, marginBottom: 0 }}>
              Prototype: no real payment. The real app opens Razorpay here. Signed in as {user?.email}.
            </p>
          </>
        )}
      </div>

      {paying && (
        <div className="backdrop-dark">
          <div className="modal" style={{ textAlign: "center" }}>
            <span className="eyebrow">Confirming your payment</span>
            <FilmLeader from={4} onDone={finish} />
            <p className="serif-italic" style={{ color: "var(--gold-soft)", margin: 0 }}>Please don&apos;t close this window…</p>
          </div>
        </div>
      )}
    </div>
  );
}
