// Seat selection — Design B: clicking only highlights seats locally; "Buy" would hold them all
// in one request (mocked here). Neon screen at the top, premium rows at the back.
import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { PRICES, findShow, rupees, seatMap } from "../data.js";
import { Icon, Popcorn, SeatIcon } from "../components/Cinema.jsx";
import { useStore } from "../store.jsx";

export default function Seats() {
  const showId = Number(useParams().showId);
  const info = findShow(showId);
  const navigate = useNavigate();
  const { user, openLogin } = useStore();
  const [rows, setRows] = useState(() => seatMap(showId));
  const [count, setCount] = useState(null);
  const [pick, setPick] = useState(2);
  const [selected, setSelected] = useState([]);
  const [toast, setToast] = useState("");

  const categoryOf = (seat) => rows.find((r) => r.row === seat.row).category;
  const total = useMemo(() => selected.reduce((sum, s) => sum + PRICES[categoryOf(s)], 0), [selected, rows]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!info) return <div className="empty container">Show not found.</div>;
  const { movie, theatre, day, show } = info;

  function toggle(seat) {
    setSelected((cur) => {
      if (cur.some((s) => s.id === seat.id)) return cur.filter((s) => s.id !== seat.id);
      if (cur.length >= count) return [...cur.slice(1), seat]; // swap out the oldest pick
      return [...cur, seat];
    });
  }

  function buy() {
    if (!user) return openLogin();
    // DEMO of the backend's 409 SEATS_TAKEN: seat A1 is grabbed by someone else at the last moment.
    const lost = selected.find((s) => s.row === "A" && s.number === 1);
    if (lost) {
      setRows((rs) => rs.map((r) => ({ ...r, seats: r.seats.map((s) => (s.id === lost.id ? { ...s, status: "BOOKED" } : s)) })));
      setSelected((cur) => cur.filter((s) => s.id !== lost.id));
      setToast(`Seat ${lost.row}${lost.number} was just booked by someone else. Pick another seat.`);
      setTimeout(() => setToast(""), 4200);
      return;
    }
    const seats = selected
      .map((s) => ({ id: s.id, row: s.row, number: s.number, category: categoryOf(s), pricePaise: PRICES[categoryOf(s)] }))
      .sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number);
    navigate("/checkout", { state: { showId, seats, amountPaise: total, expiresAt: Date.now() + 5 * 60 * 1000 } });
  }

  const sections = [...new Set(selected.map(categoryOf))].map((c) => c[0] + c.slice(1).toLowerCase()).join(" + ");

  return (
    <div className="seat-page">
      <div className="container seat-top">
        <button className="icon-btn" onClick={() => navigate(-1)} aria-label="Back"><Icon name="back" /></button>
        <div className="info">
          <div className="t">Choose your seats</div>
          <div className="s">{movie.title} · {theatre.name} · {day.dow.slice(0, 3)} {day.day} {day.month}, {show.time}</div>
        </div>
        <button className="icon-btn" onClick={() => setCount(null)} aria-label="Change number of tickets" title="Change number of tickets">
          <Icon name="ticket" />
        </button>
      </div>

      <div className="container">
        <div className="stage">
          <svg className="screen-arc" viewBox="0 0 700 70" preserveAspectRatio="none" aria-hidden="true">
            <path d="M20 60 Q350 -10 680 60" fill="none" stroke="#ff3344" strokeWidth="5" strokeLinecap="round" />
          </svg>
          <div className="screen-beam" />
          <p>SCREEN</p>
        </div>

        <div className="hall" aria-label="Seat map">
          {rows.map((r, i) => {
            const newSection = i === 0 || rows[i - 1].category !== r.category;
            return (
              <div key={r.row} style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center" }}>
                {newSection && (
                  <div className="cat-label">
                    <span><b>{r.category === "PREMIUM" ? "Premium" : "Regular"}</b>{r.category === "PREMIUM" ? " · recliners" : ""}</span>
                    <b>{rupees(PRICES[r.category])}</b>
                  </div>
                )}
                <div className="row">
                  <span className="row-label">{r.row}</span>
                  {r.seats.map((s) => {
                    const isSel = selected.some((x) => x.id === s.id);
                    const cls = s.status === "BOOKED" ? "reserved" : s.status === "HELD" ? "held" : isSel ? "selected" : r.category === "PREMIUM" ? "premium" : "";
                    return (
                      <span key={s.id} style={{ display: "contents" }}>
                        <button
                          className={`seat ${cls}`}
                          disabled={s.status !== "AVAILABLE" || !count}
                          onClick={() => toggle(s)}
                          aria-pressed={isSel}
                          aria-label={`Seat ${s.row}${s.number}, ${r.category.toLowerCase()}, ${s.status === "AVAILABLE" ? (isSel ? "selected" : "available") : "unavailable"}`}
                        >
                          <SeatIcon />
                          <span className="n">{s.number}</span>
                        </button>
                        {s.number === 7 && <span className="aisle" />}
                      </span>
                    );
                  })}
                  <span className="row-label">{r.row}</span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="seat-legend">
          <span><span className="seat"><SeatIcon /></span> Available</span>
          <span><span className="seat premium"><SeatIcon /></span> Premium</span>
          <span><span className="seat reserved"><SeatIcon /></span> Reserved</span>
          <span><span className="seat selected" style={{ animation: "none" }}><SeatIcon /></span> Selected</span>
        </div>
        <p className="hint">Demo: pick seat A1 and press Buy to see what happens when someone else grabs it first.</p>
      </div>

      <div className={`sheet ${selected.length ? "show" : ""}`}>
        <div className="sheet-inner">
          <div className="sheet-lines">
            <div><Icon name="calendar" size={17} /> <b>{day.dow.slice(0, 3)} {day.day} {day.month}</b> · {show.time}</div>
            <div><Icon name="seat" size={17} /> {sections || "—"} · Seats <b>{selected.map((s) => `${s.row}${s.number}`).join(", ")}</b> ({selected.length}/{count})</div>
            <div><Icon name="cart" size={17} /> Total: <b>{rupees(total)}</b></div>
          </div>
          <button className="buy" onClick={buy} disabled={selected.length !== count} aria-label={`Buy ${selected.length} tickets for ${rupees(total)}`}>
            Buy
          </button>
        </div>
      </div>

      {!count && (
        <div className="overlay">
          <div className="modal" style={{ textAlign: "center" }}>
            <div className="count-art" style={{ height: 120, marginTop: 30 }}><Popcorn size={0.75} label={`× ${pick}`} /></div>
            <span className="kicker">{movie.title}</span>
            <h3>How many seats?</h3>
            <div className="counts" role="radiogroup" aria-label="Number of seats">
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <button key={n} role="radio" aria-checked={pick === n} className={`count ${pick === n ? "on" : ""}`} onClick={() => setPick(n)}>{n}</button>
              ))}
            </div>
            <div className="prices">
              <div className="price">Regular<b>{rupees(PRICES.REGULAR)}</b></div>
              <div className="price">Premium<b>{rupees(PRICES.PREMIUM)}</b></div>
            </div>
            <button className="btn btn-red" style={{ width: "100%" }} onClick={() => { setCount(pick); setSelected((s) => s.slice(0, pick)); }}>
              Select seats
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="alert"><span style={{ color: "var(--red-hot)" }}><Icon name="alert" /></span>{toast}</div>
      )}
    </div>
  );
}
