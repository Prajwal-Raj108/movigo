// "Booking confirmed": popcorn celebration + mobile ticket card with barcode.
import { Link, useLocation, useParams } from "react-router-dom";
import { findShow, rupees } from "../data.js";
import { Barcode, Popcorn, Poster } from "../components/Cinema.jsx";
import { useStore } from "../store.jsx";

export default function Confirmation() {
  const { id } = useParams();
  const { state } = useLocation();
  const { bookings } = useStore();
  const booking = bookings.find((b) => b.id === id);
  if (!booking) return <div className="empty container">Ticket not found. <Link to="/bookings" style={{ color: "var(--red-hot)" }}>My tickets</Link></div>;
  const { movie, theatre, day, show } = findShow(booking.showId);
  const confirmed = booking.status === "CONFIRMED";

  return (
    <div className="container" style={{ paddingBottom: 50 }}>
      <div className="confirm">
        {state?.celebrate && <div style={{ display: "flex", justifyContent: "center" }}><Popcorn label="ENJOY!" /></div>}
        <span className="kicker">{confirmed ? "You're all set" : "Cancelled"}</span>
        <h1>{confirmed ? "Booking confirmed" : "Booking cancelled"}</h1>
        <p className="muted" style={{ margin: "6px auto 0", maxWidth: 420 }}>
          {confirmed ? "Show this ticket at the entrance — scan the barcode to walk in." : "Your refund has been initiated."}
        </p>
      </div>

      <div className="ticket-wrap">
        <div className="ticket" style={confirmed ? undefined : { filter: "grayscale(1)", opacity: 0.7 }}>
          <Poster movie={movie} className="t-poster" />
          <div className="t-body">
            <div className="t-grid">
              <div><small>Cinema</small><b>{theatre.name}</b></div>
              <div><small>Screen</small><b>Audi 2</b></div>
              <div><small>Date</small><b>{day.dow.slice(0, 3)} {day.day} {day.month}</b></div>
              <div><small>Time</small><b>{show.time}</b></div>
              <div><small>Seats</small><b>{booking.seats.map((s) => `${s.row}${s.number}`).join(", ")}</b></div>
              <div><small>Paid</small><b>{rupees(booking.amountPaise)}</b></div>
            </div>
          </div>
          <div className="cut"><i /><i /></div>
          <div className="t-code">
            <Barcode seed={booking.id} />
            <small>BOOKING ID · {booking.id.slice(0, 8).toUpperCase()}</small>
          </div>
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "center", gap: 12, marginTop: 26, flexWrap: "wrap" }}>
        <Link to="/bookings" className="btn btn-glass">My tickets</Link>
        <Link to="/" className="btn btn-red">Book another</Link>
      </div>
    </div>
  );
}
