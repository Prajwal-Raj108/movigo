// Summary + 5:00 hold timer + mock payment (stands in for the Razorpay popup).
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { findShow, rupees } from "../data.js";
import { Icon, Popcorn, Poster } from "../components/Cinema.jsx";
import { useStore } from "../store.jsx";

const METHODS = [
  ["upi", "UPI", "upi"],
  ["card", "Credit / Debit card", "card"],
  ["netbanking", "Net banking", "bank"],
  ["wallet", "Wallet", "wallet"],
];

export default function Checkout() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const { addBooking, user } = useStore();
  const [left, setLeft] = useState(() => (state ? Math.max(0, state.expiresAt - Date.now()) : 0));
  const [method, setMethod] = useState("upi");
  const [paying, setPaying] = useState(false);

  useEffect(() => {
    if (!state) return undefined;
    const t = setInterval(() => setLeft(Math.max(0, state.expiresAt - Date.now())), 250);
    return () => clearInterval(t);
  }, [state]);

  useEffect(() => {
    if (!paying) return undefined;
    const t = setTimeout(() => {
      const id = crypto.randomUUID();
      addBooking({ id, status: "CONFIRMED", showId: state.showId, seats: state.seats, amountPaise: state.amountPaise, createdAt: Date.now(), method });
      navigate(`/booking/${id}`, { replace: true, state: { celebrate: true } });
    }, 2600);
    return () => clearTimeout(t);
  }, [paying]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state) {
    return <div className="empty container">Nothing to pay for. <Link to="/" style={{ color: "var(--red-hot)" }}>Find a movie</Link></div>;
  }
  const { movie, theatre, day, show } = findShow(state.showId);
  const mm = Math.floor(left / 60000);
  const ss = String(Math.floor((left % 60000) / 1000)).padStart(2, "0");
  const expired = left === 0;

  return (
    <div className="container checkout">
      <div className="panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h2>Booking summary</h2>
          <span className={`timer ${left < 60000 ? "low" : ""}`} aria-live="polite"><Icon name="clock" size={16} /> {mm}:{ss} left</span>
        </div>
        <div className="mini-movie">
          <Poster movie={movie} compact />
          <div>
            <div style={{ fontWeight: 600, fontSize: 17 }}>{movie.title}</div>
            <div className="muted" style={{ fontSize: 13 }}>{movie.language} · {movie.rating} · {movie.formats[0]}</div>
            <div className="muted" style={{ fontSize: 13 }}>{theatre.name}, {theatre.area}</div>
          </div>
        </div>
        <div className="line"><span>Date & time</span><b>{day.dow.slice(0, 3)} {day.day} {day.month} · {show.time}</b></div>
        <div className="line"><span>Seats</span><b>{state.seats.map((s) => `${s.row}${s.number}`).join(", ")}</b></div>
        {["REGULAR", "PREMIUM"].map((cat) => {
          const n = state.seats.filter((s) => s.category === cat);
          return n.length ? (
            <div key={cat} className="line"><span>{cat[0] + cat.slice(1).toLowerCase()} × {n.length}</span><b>{rupees(n.reduce((a, s) => a + s.pricePaise, 0))}</b></div>
          ) : null;
        })}
        <div className="total"><span className="muted">Amount payable</span><span>{rupees(state.amountPaise)}</span></div>
        <p className="muted" style={{ fontSize: 12, margin: 0 }}>Seats are held for you until the timer runs out. The amount is calculated by the server.</p>
      </div>

      <div className="panel">
        <h2>Payment</h2>
        {expired ? (
          <>
            <p className="muted">Your hold expired and the seats were released.</p>
            <button className="btn btn-red" onClick={() => navigate(`/show/${state.showId}/seats`)}>Pick seats again</button>
          </>
        ) : (
          <>
            <div className="methods" role="radiogroup" aria-label="Payment method">
              {METHODS.map(([v, label, icon]) => (
                <label key={v} className={`method ${method === v ? "on" : ""}`}>
                  <span className="mi"><Icon name={icon} size={18} /></span>
                  {label}
                  <input type="radio" name="pm" value={v} checked={method === v} onChange={() => setMethod(v)} />
                </label>
              ))}
            </div>
            <button className="btn btn-red" style={{ width: "100%" }} onClick={() => setPaying(true)}>
              Pay {rupees(state.amountPaise)}
            </button>
            <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>Prototype: no real payment (the real app opens Razorpay). Signed in as {user?.email}.</p>
          </>
        )}
      </div>

      {paying && (
        <div className="overlay">
          <div className="modal processing">
            <div className="count-art" style={{ height: 150 }}><Popcorn label="PAYING" /></div>
            <h3>Confirming payment</h3>
            <p className="muted" style={{ margin: 0 }}>Popping your seats into a booking…</p>
            <div className="bar"><i /></div>
            <p className="muted" style={{ fontSize: 12, margin: 0 }}>Please don&apos;t close this window.</p>
          </div>
        </div>
      )}
    </div>
  );
}
