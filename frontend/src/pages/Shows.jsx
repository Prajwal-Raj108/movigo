import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api.js";
import { istDayKey, istTime, nextDays } from "../lib/format.js";
import { useApi } from "../lib/useApi.js";
import { useStore } from "../store.jsx";
import { Icon } from "../components/Cinema.jsx";
import { ErrorState, Loading } from "../components/Feedback.jsx";
import { CityPicker } from "../components/Layout.jsx";

// availableSeats comes from the API with the lazy-expiry rule applied (expired holds count as free).
const fill = (n) => (n === 0 ? "sold" : n <= 15 ? "almost-full" : n <= 50 ? "filling" : "available");
const DOT = { available: "var(--ok)", filling: "var(--warn)", "almost-full": "var(--red-hot)", sold: "var(--muted)" };

export default function Shows() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { city } = useStore();
  const [picked, setPicked] = useState(null);

  // All upcoming shows in the city at once, grouped by IST day here — the date strip can then
  // grey out days without shows. (The API also supports ?date= for a single day.)
  const { data, error, loading, reload } = useApi(async () => {
    const [{ movie }, { shows }] = await Promise.all([
      api("GET", `/api/movies/${id}`, { retries: 1 }),
      api("GET", `/api/movies/${id}/shows?city=${encodeURIComponent(city)}`, { retries: 1 }),
    ]);
    return { movie, shows };
  }, [id, city]);

  if (loading) return <Loading label="Finding shows…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const { movie, shows } = data;

  const days = nextDays(7);
  const byDay = new Map(days.map((d) => [d.key, []]));
  for (const s of shows) byDay.get(istDayKey(s.startsAt))?.push(s);
  const firstWithShows = days.find((d) => byDay.get(d.key).length)?.key ?? days[0].key;
  const day = picked && byDay.has(picked) ? picked : firstWithShows;

  const groups = [];
  for (const s of byDay.get(day)) {
    let g = groups.find((x) => x.theatre.id === s.theatre.id);
    if (!g) groups.push((g = { theatre: s.theatre, shows: [] }));
    g.shows.push(s);
  }

  return (
    <div className="container" style={{ paddingBottom: 40 }}>
      <div className="show-head">
        <button className="icon-btn" onClick={() => navigate(-1)} aria-label="Back"><Icon name="back" /></button>
        <div style={{ flex: 1 }}>
          <h1>{movie.title}</h1>
          <div className="muted" style={{ fontSize: 13 }}>{movie.language} · {movie.rating} · {movie.genre}</div>
        </div>
        <button className="icon-btn" onClick={() => reload()} aria-label="Refresh showtimes" title="Refresh"><Icon name="refresh" size={18} /></button>
      </div>

      <div className="dates" role="tablist" aria-label="Date">
        {days.map((d) => {
          const has = byDay.get(d.key).length > 0;
          return (
            <button key={d.key} role="tab" aria-selected={d.key === day} disabled={!has}
              className={`date ${d.key === day ? "on" : ""}`} onClick={() => setPicked(d.key)}
              title={has ? undefined : "No shows on this day"}>
              <span className="dow">{d.dow.slice(0, 3)}</span>
              <span className="d">{d.day}</span>
              <span className="mon">{d.month}</span>
            </button>
          );
        })}
      </div>

      <div className="filter-bar">
        <span className="muted" style={{ fontSize: 13, display: "inline-flex", alignItems: "center", gap: 8 }}>
          {groups.length} {groups.length === 1 ? "cinema" : "cinemas"} in <CityPicker />
        </span>
        <div className="legend">
          <span><i style={{ background: DOT.available }} />Available</span>
          <span><i style={{ background: DOT.filling }} />Filling fast</span>
          <span><i style={{ background: DOT["almost-full"] }} />Almost full</span>
        </div>
      </div>

      {shows.length === 0 && <div className="empty">No upcoming shows of {movie.title} in {city}. Try another city.</div>}
      {shows.length > 0 && groups.length === 0 && <div className="empty">No shows on this day. Pick another date.</div>}
      {groups.map(({ theatre, shows: list }) => (
        <div key={theatre.id} className="theatre">
          <div>
            <h3>{theatre.name}</h3>
            <div className="muted" style={{ fontSize: 13 }}>{theatre.city}</div>
            <div className="feat"><span className="tag">M-Ticket</span><span className="tag">Cancel up to 1 h before</span></div>
          </div>
          <div className="times">
            {list.map((s) => {
              const f = fill(s.availableSeats);
              return f === "sold" ? (
                <span key={s.id} className="time sold" aria-disabled="true">
                  {istTime(s.startsAt)}<small>Sold out</small>
                </span>
              ) : (
                <Link key={s.id} to={`/show/${s.id}/seats`} className="time" title={`${s.availableSeats} seats left · ${s.screen.name}`}>
                  <span className="dot" style={{ background: DOT[f] }} />{istTime(s.startsAt)}
                  <small>{s.screen.name} · {s.availableSeats} left</small>
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
