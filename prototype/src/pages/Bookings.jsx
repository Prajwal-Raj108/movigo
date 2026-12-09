import { Link } from "react-router-dom";
import { findShow, rupees } from "../data.js";
import { Popcorn, Poster } from "../components/Cinema.jsx";
import { useStore } from "../store.jsx";

export default function Bookings() {
  const { bookings, updateBooking } = useStore();
  return (
    <section className="section container">
      <div className="section-head">
        <div>
          <span className="eyebrow">Your tickets</span>
          <h2>My bookings</h2>
        </div>
      </div>
      {bookings.length === 0 && (
        <div className="empty">
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 10 }}><Popcorn animate={false} label="EMPTY" size={0.8} /></div>
          No bookings yet. <Link to="/" style={{ color: "var(--gold-soft)" }}>Find a movie</Link>
        </div>
      )}
      {bookings.map((b) => {
        const { movie, theatre, day, show } = findShow(b.showId);
        return (
          <div key={b.id} className="booking-row">
            <div style={{ width: 110 }}><Poster movie={movie} small /></div>
            <div>
              <span className={`badge ${b.status}`}>{b.status}</span>
              <div style={{ fontWeight: 800, color: "var(--cream)", marginTop: 6 }}>{movie.title}</div>
              <div style={{ color: "var(--muted)", fontSize: 13 }}>{theatre.name} · {day.dow} {day.day} {day.month}, {show.time}</div>
              <div style={{ color: "var(--muted)", fontSize: 13 }}>
                Seats {b.seats.map((s) => `${s.row}${s.number}`).join(", ")} · {rupees(b.amountPaise)}
                {b.status === "CANCELLED" && " · refund initiated"}
              </div>
            </div>
            <div style={{ display: "grid", gap: 8 }}>
              <Link to={`/booking/${b.id}`} className="btn btn-ghost">View ticket</Link>
              {b.status === "CONFIRMED" && (
                <button className="btn btn-ghost" style={{ color: "var(--hot)" }} onClick={() => updateBooking(b.id, { status: "CANCELLED" })}>
                  Cancel + refund
                </button>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
