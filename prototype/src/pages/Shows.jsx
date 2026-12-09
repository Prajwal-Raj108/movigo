import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { MOVIES, nextDays, showsFor } from "../data.js";
import { Icon } from "../components/Cinema.jsx";
import { useStore } from "../store.jsx";

const DOT = { available: "var(--ok)", filling: "var(--warn)", "almost-full": "var(--red-hot)" };

export default function Shows() {
  const movie = MOVIES.find((m) => m.id === Number(useParams().id)) ?? MOVIES[0];
  const navigate = useNavigate();
  const { city } = useStore();
  const days = nextDays();
  const [day, setDay] = useState(days[0].key);
  const groups = showsFor(movie.id, day, city);

  return (
    <div className="container" style={{ paddingBottom: 40 }}>
      <div className="show-head">
        <button className="icon-btn" onClick={() => navigate(-1)} aria-label="Back"><Icon name="back" /></button>
        <div>
          <h1>{movie.title}</h1>
          <div className="muted" style={{ fontSize: 13 }}>{movie.language} · {movie.rating} · {movie.formats.join(", ")}</div>
        </div>
      </div>

      <div className="dates" role="tablist" aria-label="Date">
        {days.map((d) => (
          <button key={d.key} role="tab" aria-selected={d.key === day} className={`date ${d.key === day ? "on" : ""}`} onClick={() => setDay(d.key)}>
            <span className="dow">{d.dow.slice(0, 3)}</span>
            <span className="d">{d.day}</span>
            <span className="mon">{d.month}</span>
          </button>
        ))}
      </div>

      <div className="filter-bar">
        <span className="muted" style={{ fontSize: 13 }}><Icon name="pin" size={14} /> {groups.length} cinemas in <b style={{ color: "#fff" }}>{city}</b></span>
        <div className="legend">
          <span><i style={{ background: DOT.available }} />Available</span>
          <span><i style={{ background: DOT.filling }} />Filling fast</span>
          <span><i style={{ background: DOT["almost-full"] }} />Almost full</span>
        </div>
      </div>

      {groups.length === 0 && <div className="empty">No shows on this day in {city}. Try another date.</div>}
      {groups.map(({ theatre, shows }) => (
        <div key={theatre.id} className="theatre">
          <div>
            <h3>{theatre.name}</h3>
            <div className="muted" style={{ fontSize: 13 }}>{theatre.area}</div>
            <div className="feat">{theatre.features.map((f) => <span key={f} className="tag">{f}</span>)}</div>
          </div>
          <div className="times">
            {shows.map((s) => (
              <Link key={s.id} to={`/show/${s.id}/seats`} className="time">
                <span className="dot" style={{ background: DOT[s.availability] }} />{s.time}
                <small>{movie.formats[s.id % movie.formats.length]}</small>
              </Link>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
