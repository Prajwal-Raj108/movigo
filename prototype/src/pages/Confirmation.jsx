// "Booking confirmed": popcorn celebration, then the ticket prints and its stub tears.
import { useMemo } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { findShow, rupees } from "../data.js";
import { Popcorn } from "../components/Cinema.jsx";
import { useStore } from "../store.jsx";

export default function Confirmation() {
  const { id } = useParams();
  const { state } = useLocation();
  const { bookings } = useStore();
  const booking = bookings.find((b) => b.id === id);
  if (!booking) return <div className="empty container">Booking not found. <Link to="/bookings" style={{ color: "var(--gold-soft)" }}>My bookings</Link></div>;
  const { movie, theatre, day, show } = findShow(booking.showId);
  const celebrate = state?.celebrate;

  return (
    <div className="container" style={{ paddingBottom: 60 }}>
      <div className="confirm-hero">
        {celebrate && <div style={{ display: "flex", justifyContent: "center" }}><Popcorn label="ENJOY" /></div>}
        <span className="eyebrow">{booking.status === "CONFIRMED" ? "You're in" : booking.status}</span>
        <h1>{booking.status === "CONFIRMED" ? "Booking confirmed" : "Booking cancelled"}</h1>
        <p className="serif-italic" style={{ color: "var(--gold-soft)", fontSize: 18, margin: "6px 0 34px" }}>
          Grab your popcorn — the show starts {day.dow.toLowerCase()} at {show.time}.
        </p>
      </div>

      <div className={`ticket ${celebrate ? "torn" : ""}`}>
        <div className="main">
          <span className="eyebrow" style={{ color: "var(--velvet)" }}>{theatre.name} · Screen 1</span>
          <h2>{movie.title}</h2>
          <div style={{ fontSize: 13, color: "#7a5b3a" }}>{movie.language} · {movie.rating} · {movie.formats[0]}</div>
          <div className="kv">
            <div><small>DATE</small><b>{day.dow} {day.day} {day.month}</b></div>
            <div><small>TIME</small><b>{show.time}</b></div>
            <div><small>SEATS</small><b>{booking.seats.map((s) => `${s.row}${s.number}`).join(", ")}</b></div>
            <div><small>AMOUNT</small><b>{rupees(booking.amountPaise)}</b></div>
            <div><small>BOOKING ID</small><b>{booking.id.slice(0, 8).toUpperCase()}</b></div>
            <div><small>PAID VIA</small><b style={{ textTransform: "capitalize" }}>{booking.method}</b></div>
          </div>
        </div>
        <div className="stub">
          <span className="admit">ADMIT {booking.seats.length}</span>
          <QR seed={booking.id} />
          <small style={{ fontSize: 10, letterSpacing: "0.14em", color: "#7a5b3a" }}>SCAN AT ENTRY</small>
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "center", gap: 12, marginTop: 36 }}>
        <Link to="/bookings" className="btn btn-ghost">My bookings</Link>
        <Link to="/" className="btn btn-gold">Book another</Link>
      </div>
    </div>
  );
}

/** A decorative QR-style code drawn from the booking id (not a real QR code). */
function QR({ seed }) {
  const cells = useMemo(() => {
    let h = 0;
    for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return Array.from({ length: 21 * 21 }, (_, i) => {
      const x = i % 21, y = Math.floor(i / 21);
      const finder = (x < 7 && y < 7) || (x > 13 && y < 7) || (x < 7 && y > 13);
      if (finder) {
        const fx = x > 13 ? x - 14 : x, fy = y > 13 ? y - 14 : y;
        return fx === 0 || fy === 0 || fx === 6 || fy === 6 || (fx > 1 && fx < 5 && fy > 1 && fy < 5);
      }
      h = (h * 1103515245 + 12345) >>> 0;
      return (h >>> 16) % 2 === 0;
    });
  }, [seed]);
  return (
    <svg className="qr" viewBox="0 0 21 21" aria-label="Entry code">
      {cells.map((on, i) => (on ? <rect key={i} x={i % 21} y={Math.floor(i / 21)} width="1" height="1" fill="#2a1a0e" /> : null))}
    </svg>
  );
}
