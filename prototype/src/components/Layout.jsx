// Header (logo left · search centre · city + sign-in right), velvet valance, footer, login modal.
import { useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { CITIES, MOVIES } from "../data.js";
import { useStore } from "../store.jsx";

export function Header() {
  const { city, setCity, user, openLogin, signOut } = useStore();
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  const matches = q.length > 1 ? MOVIES.filter((m) => m.title.toLowerCase().includes(q.toLowerCase())) : [];

  return (
    <header className="header">
      <div className="container header-row">
        <Link to="/" className="logo" aria-label="Marquee home">
          <span className="logo-sign">MARQUEE</span>
        </Link>
        <div className="search" style={{ position: "relative" }}>
          <span aria-hidden="true">⌕</span>
          <input
            placeholder="Search for movies, theatres…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search movies"
          />
          {matches.length > 0 && (
            <div className="panel" style={{ position: "absolute", top: 46, left: 0, right: 0, padding: 8, zIndex: 50 }}>
              {matches.map((m) => (
                <button
                  key={m.id}
                  style={{ display: "block", width: "100%", textAlign: "left", padding: "10px 12px", borderRadius: 10 }}
                  onClick={() => { setQ(""); navigate(`/movie/${m.id}`); }}
                >
                  {m.title} <span style={{ color: "var(--muted)", fontSize: 12 }}>· {m.language}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="header-right">
          <select className="city-select" value={city} onChange={(e) => setCity(e.target.value)} aria-label="City">
            {CITIES.map((c) => <option key={c}>{c}</option>)}
          </select>
          {user ? (
            <button className="btn btn-ghost" onClick={signOut} title="Sign out">Hi, {user.name}</button>
          ) : (
            <button className="btn btn-velvet" onClick={openLogin} style={{ padding: "9px 18px" }}>Sign in</button>
          )}
        </div>
      </div>
      <div className="container">
        <nav className="subnav">
          <NavLink to="/" end>Movies</NavLink>
          <NavLink to="/bookings">My bookings</NavLink>
          <span style={{ marginLeft: "auto" }} className="serif-italic">Now showing in {city}</span>
        </nav>
      </div>
      <div className="valance" />
    </header>
  );
}

export function LoginModal() {
  const { loginOpen, closeLogin, signIn } = useStore();
  const [email, setEmail] = useState("demo@example.com");
  const [password, setPassword] = useState("demo12345");
  if (!loginOpen) return null;
  return (
    <div className="backdrop-dark" onClick={closeLogin}>
      <form
        className="modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); signIn(email); closeLogin(); }}
      >
        <button type="button" className="x" onClick={closeLogin} aria-label="Close">×</button>
        <span className="eyebrow">Your seat is waiting</span>
        <h3>Sign in</h3>
        <p style={{ color: "var(--muted)", marginTop: 0 }}>Prototype only — any email works.</p>
        <div className="field">
          <label htmlFor="em">EMAIL</label>
          <input id="em" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="pw">PASSWORD</label>
          <input id="pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        <button className="btn btn-gold" style={{ width: "100%", marginTop: 8 }}>Continue</button>
      </form>
    </div>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="container" style={{ display: "flex", justifyContent: "space-between", gap: 20, flexWrap: "wrap" }}>
        <span><span className="logo-sign" style={{ fontSize: 18 }}>MARQUEE</span>&nbsp; Prototype — mock data, no real bookings.</span>
        <span className="serif-italic">Please switch off your phones. Enjoy the show.</span>
      </div>
    </footer>
  );
}
