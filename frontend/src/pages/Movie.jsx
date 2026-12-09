import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api.js";
import { duration, hueOf, istDay, istTime } from "../lib/format.js";
import { useApi } from "../lib/useApi.js";
import { useStore } from "../store.jsx";
import { Icon, Poster } from "../components/Cinema.jsx";
import { ErrorState, Loading } from "../components/Feedback.jsx";

const CERT = { U: "Universal — suitable for all ages", UA: "Parental guidance for under 12s", A: "Adults only (18+)" };

export default function Movie() {
  const { id } = useParams();
  const { city } = useStore();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useApi(async () => {
    const [{ movie }, { shows }] = await Promise.all([
      api("GET", `/api/movies/${id}`, { retries: 1 }),
      api("GET", `/api/movies/${id}/shows?city=${encodeURIComponent(city)}`, { retries: 1 }),
    ]);
    return { movie, shows };
  }, [id, city]);

  if (loading) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const { movie, shows } = data;
  const next = shows[0];
  const cinemas = [...new Map(shows.map((s) => [s.theatre.id, s.theatre])).values()];

  return (
    <>
      <section className="movie-hero">
        <div className="movie-bg" style={{ background: `radial-gradient(circle at 30% 40%, hsl(${hueOf(movie.id)} 85% 42%), transparent 60%), radial-gradient(circle at 80% 70%, #8a0712, transparent 60%)` }} />
        <div className="movie-shade" />
        <div className="container">
          <button className="icon-btn" style={{ marginTop: 20 }} onClick={() => navigate(-1)} aria-label="Back"><Icon name="back" /></button>
          <div className="movie-grid">
            <Poster movie={movie} />
            <div>
              <span className="kicker">{movie.genre}</span>
              <h1>{movie.title}</h1>
              <div className="meta">
                <span className="tag red">{movie.rating}</span>
                <span className="tag">{movie.language}</span>
                <span className="tag"><Icon name="clock" size={13} /> {duration(movie.durationMin)}</span>
              </div>
              {next ? (
                <div className="score-card">
                  <span style={{ color: "var(--red-hot)" }}><Icon name="calendar" size={22} /></span>
                  <span>
                    <span className="muted" style={{ fontSize: 12, display: "block" }}>Next show in {city}</span>
                    <b>{istDay(next.startsAt)} · {istTime(next.startsAt)}</b>
                  </span>
                </div>
              ) : (
                <p className="muted">No upcoming shows in {city}. Try another city from the top bar.</p>
              )}
              <Link to={`/movie/${movie.id}/shows`} className={`btn btn-red ${next ? "" : "is-disabled"}`} style={{ minWidth: 220 }} aria-disabled={!next}>
                <Icon name="ticket" size={18} /> Book tickets
              </Link>
            </div>
          </div>
        </div>
      </section>
      <section className="section container">
        <div className="facts">
          <div><small>Certificate</small><b>{movie.rating}</b><span className="muted">{CERT[movie.rating] ?? ""}</span></div>
          <div><small>Runtime</small><b>{duration(movie.durationMin)}</b><span className="muted">{movie.durationMin} minutes</span></div>
          <div><small>Language</small><b>{movie.language}</b><span className="muted">{movie.genre}</span></div>
          <div><small>In {city}</small><b>{shows.length} shows</b><span className="muted">{cinemas.length ? cinemas.map((c) => c.name).join(", ") : "None right now"}</span></div>
        </div>
      </section>
    </>
  );
}
