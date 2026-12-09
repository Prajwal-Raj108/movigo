import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { MOVIES, nextDays, showsFor } from "../data.js";
import { useStore } from "../store.jsx";

export default function Shows() {
  const movie = MOVIES.find((m) => m.id === Number(useParams().id)) ?? MOVIES[0];
  const { city } = useStore();
  const days = nextDays();
  const [day, setDay] = useState(days[0].key);
  const groups = showsFor(movie.id, day, city);

  return (
    <>
      <section className="show-top">
        <div className="container">
          <h1>{movie.title} <span className="serif-italic" style={{ fontSize: 22, color: "var(--muted)", letterSpacing: 0 }}>— {movie.language}</span></h1>
          <div style={{ display: "flex", gap: 8 }}>
            <span className="pill">{movie.rating}</span>
            <span className="pill">{movie.genre}</span>
            {movie.formats.map((f) => <span key={f} className="pill">{f}</span>)}
          </div>
          <div className="datestrip" role="tablist" aria-label="Date">
            {days.map((d) => (
              <button key={d.key} role="tab" aria-selected={d.key === day} className={`date ${d.key === day ? "on" : ""}`} onClick={() => setDay(d.key)}>
                <small>{d.dow}</small>
                <span className="d">{d.day}</span>
                <small>{d.month}</small>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="container" style={{ paddingBottom: 40 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "16px 0", borderBottom: "1px solid var(--line)" }}>
          <span style={{ color: "var(--muted)", fontSize: 13 }}>Showing in <b style={{ color: "var(--gold-soft)" }}>{city}</b> · {groups.length} cinemas</span>
          <div className="legend">
            <span><i style={{ background: "var(--ok)" }} />Available</span>
            <span><i style={{ background: "var(--warn)" }} />Filling fast</span>
            <span><i style={{ background: "var(--hot)" }} />Almost full</span>
          </div>
        </div>
        {groups.length === 0 && <div className="empty">No shows on this day in {city}. Try another date.</div>}
        {groups.map(({ theatre, shows }) => (
          <div key={theatre.id} className="theatre">
            <div>
              <h3>{theatre.name}</h3>
              <div className="area">{theatre.area}</div>
              <div className="feat">{theatre.features.join(" · ")}</div>
            </div>
            <div className="times">
              {shows.map((s) => (
                <Link key={s.id} to={`/show/${s.id}/seats`} className={`time ${s.availability}`}>
                  {s.time}
                  <small>{movie.formats[s.id % movie.formats.length]}</small>
                </Link>
              ))}
            </div>
          </div>
        ))}
      </section>
    </>
  );
}
