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
          <span className="kicker">Your tickets</span>
          <h2>My bookings</h2>
        </div>
      </div>
      {bookings.length === 0 && (
        <div className="empty">
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 14 }}><Popcorn animate={false} label="EMPTY" size={0.8} /></div>
          No tickets yet. <Link to="/" style={{ color: "var(--red-hot)" }}>Find a movie</Link>
        </div>
      )}
      {bookings.map((b) => {
        const { movie, theatre, day, show } = findShow(b.showId);
        return (
          <div key={b.id} className="booking">
            <Poster movie={movie} compact />
            <div>
              <span className={`status ${b.status}`}>{b.status}</span>
              <div style={{ fontWeight: 600, fontSize: 17, marginTop: 6 }}>{movie.title}</div>
              <div className="muted" style={{ fontSize: 13 }}>{theatre.name} · {day.dow.slice(0, 3)} {day.day} {day.month}, {show.time}</div>
              <div className="muted" style={{ fontSize: 13 }}>
                Seats {b.seats.map((s) => `${s.row}${s.number}`).join(", ")} · {rupees(b.amountPaise)}
                {b.status === "CANCELLED" && " · refund initiated"}
              </div>
            </div>
            <div className="actions">
              <Link to={`/booking/${b.id}`} className="btn btn-glass btn-sm">View ticket</Link>
              {b.status === "CONFIRMED" && (
                <button className="btn btn-glass btn-sm" style={{ color: "#ff8a94" }} onClick={() => updateBooking(b.id, { status: "CANCELLED" })}>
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
