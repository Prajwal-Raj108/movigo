import { Link, useParams } from "react-router-dom";
import { MOVIES } from "../data.js";
import { Poster } from "../components/Cinema.jsx";

export default function Movie() {
  const movie = MOVIES.find((m) => m.id === Number(useParams().id)) ?? MOVIES[0];
  return (
    <>
      <section className="movie-hero">
        <div className="backdrop" style={{ background: `radial-gradient(circle at 30% 40%, hsl(${movie.hue} 70% 40%), transparent 60%), #0a0506` }} />
        <div className="container movie-hero-inner">
          <Poster movie={movie} />
          <div>
            <span className="eyebrow">{movie.genre}</span>
            <h1>{movie.title}</h1>
            <div className="rating-box">
              <span className="big">★ {movie.score}/10</span>
              <span style={{ color: "var(--muted)", fontSize: 13 }}>{movie.votes} ratings</span>
            </div>
            <div className="format-row">
              {movie.formats.map((f) => <span key={f} className="pill">{f}</span>)}
              <span className="pill">{movie.language}</span>
            </div>
            <p style={{ color: "var(--muted)", margin: "0 0 22px" }}>
              {Math.floor(movie.durationMin / 60)}h {movie.durationMin % 60}m · {movie.genre} · {movie.rating}
            </p>
            <Link to={`/movie/${movie.id}/shows`} className="btn btn-gold" style={{ padding: "14px 34px" }}>Book tickets</Link>
          </div>
        </div>
      </section>
      <section className="section container">
        <span className="eyebrow">About the movie</span>
        <p className="about" style={{ fontSize: 17 }}>{movie.about}</p>
        <p className="serif-italic" style={{ color: "var(--gold-soft)", fontSize: 20 }}>&ldquo;{movie.tagline}&rdquo;</p>
      </section>
    </>
  );
}
