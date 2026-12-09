import { useState } from "react";
import { Link } from "react-router-dom";
import { MOVIES } from "../data.js";
import { Icon, Popcorn, Poster } from "../components/Cinema.jsx";

export default function Home({ focusSearch = false }) {
  const [lang, setLang] = useState("All");
  const [q, setQ] = useState("");
  const featured = MOVIES[1];
  const second = MOVIES[4];
  const langs = ["All", ...new Set(MOVIES.map((m) => m.language))];
  const list = MOVIES.filter((m) => (lang === "All" || m.language === lang) && m.title.toLowerCase().includes(q.toLowerCase()));

  return (
    <>
      {!focusSearch && (
        <section className="hero">
          <div className="hero-bg" style={{ background: "radial-gradient(50% 60% at 75% 40%, #c3111f, transparent 70%), radial-gradient(40% 50% at 95% 85%, #ff3344, transparent 70%)" }} />
          <div className="hero-shade" />
          <div className="container hero-grid">
            <div>
              <span className="kicker">Now showing · Featured</span>
              <h1>
                {featured.title.split(" ")[0]}
                <span>{featured.title.split(" ").slice(1).join(" ")}</span>
              </h1>
              <p className="lead">{featured.about}</p>
              <div className="meta">
                <span className="tag red"><Icon name="star" size={13} fill /> {featured.score} · {featured.votes}</span>
                <span className="tag">{featured.genre}</span>
                <span className="tag">{featured.language}</span>
                <span className="tag"><Icon name="clock" size={13} /> {Math.floor(featured.durationMin / 60)}h {featured.durationMin % 60}m</span>
                {featured.formats.map((f) => <span key={f} className="tag">{f}</span>)}
              </div>
              <div className="hero-cta">
                <Link to={`/movie/${featured.id}/shows`} className="btn btn-red"><Icon name="ticket" size={18} /> Book tickets</Link>
                <Link to={`/movie/${featured.id}`} className="btn btn-glass"><Icon name="play" size={16} fill /> Details</Link>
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
        {focusSearch && (
          <div className="search" style={{ display: "flex", maxWidth: "none", marginBottom: 26 }}>
            <Icon name="search" size={18} />
            <input autoFocus placeholder="Search movies" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search movies" />
          </div>
        )}
        <div className="section-head">
          <div>
            <span className="kicker">In cinemas</span>
            <h2>Recommended for you</h2>
          </div>
          <div className="chips" role="group" aria-label="Language">
            {langs.map((l) => (
              <button key={l} className={`chip ${l === lang ? "on" : ""}`} onClick={() => setLang(l)}>{l}</button>
            ))}
          </div>
        </div>
        {list.length === 0 && <div className="empty">No movies match.</div>}
        <div className="grid">
          {list.map((m) => (
            <Link key={m.id} to={`/movie/${m.id}`} className="card">
              <Poster movie={m} />
              <div className="card-info">
                <div className="t">{m.title}</div>
                <div className="m">{m.genre} · {m.language} · {m.rating}</div>
              </div>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
