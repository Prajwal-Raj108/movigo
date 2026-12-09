// Seat selection — Design B: clicking only highlights seats locally; "Proceed" would hold them
// all in one request (here: mocked). Screen at the bottom, premium rows at the back.
import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { PRICES, findShow, rupees, seatMap } from "../data.js";
import { Popcorn } from "../components/Cinema.jsx";
import { useStore } from "../store.jsx";

export default function Seats() {
  const showId = Number(useParams().showId);
  const info = findShow(showId);
  const navigate = useNavigate();
  const { user, openLogin } = useStore();
  const [rows, setRows] = useState(() => seatMap(showId));
  const [count, setCount] = useState(null); // "How many seats?" answer
  const [pick, setPick] = useState(2);
  const [selected, setSelected] = useState([]); // seat objects, in click order
  const [toast, setToast] = useState("");

  const total = useMemo(
    () => selected.reduce((sum, s) => sum + PRICES[rowOf(rows, s).category], 0),
    [selected, rows]
  );

  if (!info) return <div className="empty container">Show not found.</div>;
  const { movie, theatre, day, show } = info;

  function toggle(seat) {
    setSelected((cur) => {
      if (cur.some((s) => s.id === seat.id)) return cur.filter((s) => s.id !== seat.id);
      if (cur.length >= count) return [...cur.slice(1), seat]; // replace the oldest pick
      return [...cur, seat];
    });
  }

  function proceed() {
    if (!user) return openLogin();
    // DEMO of the backend's 409 SEATS_TAKEN: seat A1 is "taken by someone else" at the
    // last moment, so you can see how the real app will handle it.
    const lost = selected.find((s) => s.row === "A" && s.number === 1);
    if (lost) {
      setRows((rs) => rs.map((r) => ({ ...r, seats: r.seats.map((s) => (s.id === lost.id ? { ...s, status: "BOOKED" } : s)) })));
      setSelected((cur) => cur.filter((s) => s.id !== lost.id));
      setToast(`Seat ${lost.row}${lost.number} was just booked by someone else. Please pick another seat.`);
      setTimeout(() => setToast(""), 4000);
      return;
    }
    const seats = selected
      .map((s) => ({ id: s.id, row: s.row, number: s.number, category: rowOf(rows, s).category, pricePaise: PRICES[rowOf(rows, s).category] }))
      .sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number);
    navigate("/checkout", {
      state: { showId, seats, amountPaise: total, expiresAt: Date.now() + 5 * 60 * 1000 },
    });
  }

  // Back rows first so the screen ends up at the bottom, like facing it from the hall.
  const ordered = [...rows].reverse();

  return (
    <>
      <div className="dim-overlay" aria-hidden="true" />
      <section className="seat-top">
        <div className="container" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 20 }}>
          <div>
            <div className="t">{movie.title}</div>
            <div className="s">{theatre.name}, {theatre.area} · {day.dow} {day.day} {day.month}, {show.time}</div>
          </div>
          <button className="btn btn-ghost" onClick={() => setCount(null)}>
            {count ? `${count} ticket${count > 1 ? "s" : ""} ✎` : "Choose tickets"}
          </button>
        </div>
      </section>

      <section className="container hall" aria-label="Seat map">
        {ordered.map((r, i) => {
          const firstOfCategory = i === 0 || ordered[i - 1].category !== r.category;
          return (
            <div key={r.row} style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center" }}>
              {firstOfCategory && (
                <div className="cat-label"><b>{rupees(PRICES[r.category])}</b> &nbsp;{r.category}</div>
              )}
              <div className="row">
                <span className="row-label">{r.row}</span>
                {r.seats.map((s) => {
                  const isSel = selected.some((x) => x.id === s.id);
                  return (
                    <span key={s.id} style={{ display: "contents" }}>
                      <button
                        className={`seat ${r.category === "PREMIUM" ? "premium" : ""} ${isSel ? "selected" : ""} ${s.status === "HELD" ? "held" : ""}`}
                        disabled={s.status !== "AVAILABLE" || !count}
                        onClick={() => toggle(s)}
                        aria-label={`Seat ${s.row}${s.number}, ${r.category.toLowerCase()}, ${s.status === "AVAILABLE" ? (isSel ? "selected" : "available") : "unavailable"}`}
                        aria-pressed={isSel}
                      >
                        {s.number}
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

        <div className="screen-wrap">
          <div className="screen" />
          <p>ALL EYES THIS WAY PLEASE</p>
        </div>
        <div className="seat-legend">
          <span><button className="seat" tabIndex={-1} aria-hidden="true" /> Available</span>
          <span><button className="seat selected" tabIndex={-1} aria-hidden="true" /> Selected</span>
          <span><button className="seat" disabled tabIndex={-1} aria-hidden="true" /> Sold</span>
          <span><button className="seat held" disabled tabIndex={-1} aria-hidden="true" /> On hold</span>
        </div>
        <p className="serif-italic" style={{ color: "var(--muted)", marginTop: 18, fontSize: 14 }}>
          Tip: pick seat A1 and press Pay to see what happens when someone grabs a seat first.
        </p>
      </section>

      <div className={`paybar ${selected.length ? "show" : ""}`}>
        <div className="container">
          <div className="sum">
            <b>{selected.length} of {count}</b> seat{count > 1 ? "s" : ""} ·{" "}
            {selected.map((s) => `${s.row}${s.number}`).join(", ")}
          </div>
          <button className="btn btn-gold" onClick={proceed} disabled={selected.length !== count}>
            Pay {rupees(total)}
          </button>
        </div>
      </div>

      {!count && (
        <div className="backdrop-dark">
          <div className="modal" style={{ textAlign: "center" }}>
            <span className="eyebrow">{movie.title}</span>
            <h3>How many seats?</h3>
            <div className="count-art"><Popcorn size={0.6} label={String(pick)} /></div>
            <div className="counts" role="radiogroup" aria-label="Number of seats">
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <button key={n} role="radio" aria-checked={pick === n} className={`count ${pick === n ? "on" : ""}`} onClick={() => setPick(n)}>
                  {n}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", justifyContent: "center", gap: 30, color: "var(--muted)", fontSize: 13, marginBottom: 18 }}>
              <span>REGULAR <b style={{ color: "var(--text)" }}>{rupees(PRICES.REGULAR)}</b></span>
              <span>PREMIUM <b style={{ color: "var(--gold-soft)" }}>{rupees(PRICES.PREMIUM)}</b></span>
            </div>
            <button className="btn btn-gold" style={{ width: "100%" }} onClick={() => { setCount(pick); setSelected((s) => s.slice(0, pick)); }}>
              Select seats
            </button>
          </div>
        </div>
      )}

      {toast && <div className="toast" role="alert">{toast}</div>}
    </>
  );
}

function rowOf(rows, seat) {
  return rows.find((r) => r.row === seat.row);
}
