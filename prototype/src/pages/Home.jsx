import { useState } from "react";
import { Link } from "react-router-dom";
import { MOVIES } from "../data.js";
import { Dust, Marquee, Popcorn, Poster } from "../components/Cinema.jsx";

export default function Home() {
  const [lang, setLang] = useState("All");
  const featured = MOVIES[1];
  const langs = ["All", ...new Set(MOVIES.map((m) => m.language))];
  const list = lang === "All" ? MOVIES : MOVIES.filter((m) => m.language === lang);

  return (
    <>
      <section className="hero">
        <div className="beam" />
        <Dust />
        <div className="drape left" />
        <div className="drape right" />
        <div className="container hero-inner">
          <div>
            <Marquee>TONIGHT&apos;S FEATURE</Marquee>
            <h1>{featured.title}</h1>
            <p className="lead">{featured.tagline}</p>
            <div className="hero-meta">
              <span className="pill">{featured.genre}</span>
              <span className="pill">{featured.language}</span>
              <span className="pill">{Math.floor(featured.durationMin / 60)}h {featured.durationMin % 60}m</span>
              <span className="pill">{featured.formats.join(" · ")}</span>
              <span className="pill"><span className="score">★ {featured.score}</span>/10</span>
            </div>
            <Link to={`/movie/${featured.id}/shows`} className="btn btn-gold">Book tickets</Link>
            <Link to={`/movie/${featured.id}`} className="btn btn-ghost" style={{ marginLeft: 10 }}>Details</Link>
          </div>
          <div style={{ display: "flex", justifyContent: "center", alignItems: "end", gap: 26 }}>
            <div style={{ width: 230, transform: "rotate(2deg)" }}><Poster movie={featured} /></div>
            <Popcorn label="MARQUEE" />
          </div>
        </div>
      </section>

      <section className="section container">
        <div className="section-head">
          <div>
            <span className="eyebrow">Now showing</span>
            <h2>Recommended movies</h2>
          </div>
          <div className="chips" role="group" aria-label="Language">
            {langs.map((l) => (
              <button key={l} className={`chip ${l === lang ? "on" : ""}`} onClick={() => setLang(l)}>{l}</button>
            ))}
          </div>
        </div>
        <div className="grid">
          {list.map((m) => (
            <Link key={m.id} to={`/movie/${m.id}`} className="card">
              <Poster movie={m} />
              <div className="card-info">
                <div className="t">{m.title}</div>
                <div className="m"><span className="score">★ {m.score}</span> · {m.votes} votes</div>
                <div className="m">{m.genre} · {m.language}</div>
              </div>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
