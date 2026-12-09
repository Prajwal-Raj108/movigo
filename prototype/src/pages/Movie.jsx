import { Link, useNavigate, useParams } from "react-router-dom";
import { MOVIES } from "../data.js";
import { Icon, Poster } from "../components/Cinema.jsx";

export default function Movie() {
  const movie = MOVIES.find((m) => m.id === Number(useParams().id)) ?? MOVIES[0];
  const navigate = useNavigate();
  return (
    <>
      <section className="movie-hero">
        <div className="movie-bg" style={{ background: `radial-gradient(circle at 30% 40%, hsl(${movie.hue} 85% 42%), transparent 60%), radial-gradient(circle at 80% 70%, #8a0712, transparent 60%)` }} />
        <div className="movie-shade" />
        <div className="container">
          <button className="icon-btn" style={{ marginTop: 20 }} onClick={() => navigate(-1)} aria-label="Back"><Icon name="back" /></button>
          <div className="movie-grid">
            <Poster movie={movie} />
            <div>
              <span className="kicker">{movie.genre}</span>
              <h1>{movie.title}</h1>
              <div className="score-card">
                <span style={{ color: "var(--red-hot)" }}><Icon name="star" size={22} fill /></span>
                <span className="big">{movie.score}<span className="muted" style={{ fontSize: 14, fontWeight: 500 }}>/10</span></span>
                <span className="muted" style={{ fontSize: 13 }}>{movie.votes} ratings</span>
              </div>
              <div className="meta">
                {movie.formats.map((f) => <span key={f} className="tag red">{f}</span>)}
                <span className="tag">{movie.language}</span>
                <span className="tag">{movie.rating}</span>
                <span className="tag"><Icon name="clock" size={13} /> {Math.floor(movie.durationMin / 60)}h {movie.durationMin % 60}m</span>
              </div>
              <Link to={`/movie/${movie.id}/shows`} className="btn btn-red" style={{ minWidth: 220 }}>
                <Icon name="ticket" size={18} /> Book tickets
              </Link>
            </div>
          </div>
        </div>
      </section>
      <section className="section container">
        <span className="kicker">About the movie</span>
        <p className="about">{movie.about}</p>
        <p style={{ fontFamily: "var(--display)", fontSize: 22, fontWeight: 700, marginTop: 20 }}>&ldquo;{movie.tagline}&rdquo;</p>
      </section>
    </>
  );
}
