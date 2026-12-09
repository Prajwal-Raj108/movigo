import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api.js";
import { duration, istDay, istTime } from "../lib/format.js";
import { useApi } from "../lib/useApi.js";
import { useStore } from "../store.jsx";
import { Icon, Popcorn, Poster } from "../components/Cinema.jsx";
import { ErrorState, Loading } from "../components/Feedback.jsx";
import { SearchBox } from "../components/Layout.jsx";

// Summary of upcoming shows per movie in the chosen city, for the hero and the cards.
function summarise(shows) {
  return {
    count: shows.length,
    cinemas: new Set(shows.map((s) => s.theatre.id)).size,
    next: shows[0] ?? null, // API returns them sorted by start time
  };
}

export default function Home({ focusSearch = false }) {
  const { movies, catalogError, loadCatalog, city } = useStore();
  const [lang, setLang] = useState("All");

  // One request per movie — fine for a handful of movies; a bigger catalog would get a
  // dedicated "now showing in city" endpoint.
  const showInfo = useApi(async () => {
    if (!movies) return null;
    const results = await Promise.all(
      movies.map((m) => api("GET", `/api/movies/${m.id}/shows?city=${encodeURIComponent(city)}`, { retries: 1 }))
    );
    return Object.fromEntries(movies.map((m, i) => [m.id, summarise(results[i].shows)]));
  }, [movies, city]);

  if (catalogError) return <ErrorState error={catalogError} onRetry={loadCatalog} title="Couldn't load movies" />;
  if (!movies) return <Loading label="Loading movies…" />;
  if (movies.length === 0) return <div className="state"><h3>No movies yet</h3><p className="muted">Run the seed script on the server.</p></div>;

  const info = showInfo.data ?? {};
  // Feature the movie with the most upcoming shows in this city.
  const ranked = [...movies].sort((a, b) => (info[b.id]?.count ?? 0) - (info[a.id]?.count ?? 0));
  const featured = ranked[0];
  const second = ranked[1] ?? ranked[0];
  const fInfo = info[featured.id];
  const [first, ...rest] = featured.title.split(" ");

  const langs = ["All", ...new Set(movies.map((m) => m.language))];
  const list = movies.filter((m) => lang === "All" || m.language === lang);

  return (
    <>
      {!focusSearch && (
        <section className="hero">
          <div className="hero-bg" style={{ background: "radial-gradient(50% 60% at 75% 40%, #c3111f, transparent 70%), radial-gradient(40% 50% at 95% 85%, #ff3344, transparent 70%)" }} />
          <div className="hero-shade" />
          <div className="container hero-grid">
            <div>
              <span className="kicker">Now showing in {city}</span>
              <h1>
                {first}
                {rest.length > 0 && <span>{rest.join(" ")}</span>}
              </h1>
              <p className="lead">
                {fInfo?.count
                  ? <>{fInfo.count} upcoming shows across {fInfo.cinemas} {fInfo.cinemas === 1 ? "cinema" : "cinemas"} in {city}. Next show {istDay(fInfo.next.startsAt)} at {istTime(fInfo.next.startsAt)}, {fInfo.next.theatre.name}.</>
                  : showInfo.loading ? "Finding shows near you…" : `No upcoming shows in ${city} right now.`}
              </p>
              <div className="meta">
                <span className="tag red">{featured.rating}</span>
                <span className="tag">{featured.genre}</span>
                <span className="tag">{featured.language}</span>
                <span className="tag"><Icon name="clock" size={13} /> {duration(featured.durationMin)}</span>
              </div>
              <div className="hero-cta">
                <Link to={`/movie/${featured.id}/shows`} className="btn btn-red"><Icon name="ticket" size={18} /> Book tickets</Link>
                <Link to={`/movie/${featured.id}`} className="btn btn-glass"><Icon name="info" size={16} /> Details</Link>
              </div>
            </div>
            <div className="hero-art">
              <Poster movie={second} className="p2" />
              <Poster movie={featured} className="p1" />
              <Popcorn label="POP!" />
            </div>
          </div>
        </section>
      )}

      <section className="section container">
        {focusSearch && <SearchBox autoFocus className="search wide" />}
        <div className="section-head">
          <div>
            <span className="kicker">In cinemas</span>
            <h2>Movies in {city}</h2>
          </div>
          <div className="chips" role="group" aria-label="Language">
            {langs.map((l) => (
              <button key={l} className={`chip ${l === lang ? "on" : ""}`} aria-pressed={l === lang} onClick={() => setLang(l)}>{l}</button>
            ))}
          </div>
        </div>
        <div className="grid">
          {list.map((m) => {
            const i = info[m.id];
            return (
              <Link key={m.id} to={`/movie/${m.id}`} className="card">
                <Poster movie={m} />
                <div className="card-info">
                  <div className="t">{m.title}</div>
                  <div className="m">{m.genre} · {m.language} · {m.rating}</div>
                  <div className={`avail ${i && !i.count ? "none" : ""}`}>
                    {!i ? " " : i.count ? `${i.count} shows · ${i.cinemas} ${i.cinemas === 1 ? "cinema" : "cinemas"}` : `Not showing in ${city}`}
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
    </>
  );
}
