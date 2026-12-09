// Header (logo · search · nav · city · account), mobile bottom nav, login modal, footer.
import { useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { CITIES, MOVIES } from "../data.js";
import { useStore } from "../store.jsx";
import { Icon, Poster } from "./Cinema.jsx";

export function Header() {
  const { city, setCity, user, openLogin, signOut } = useStore();
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  const matches = q.trim().length > 1 ? MOVIES.filter((m) => m.title.toLowerCase().includes(q.trim().toLowerCase())) : [];

  return (
    <header className="header">
      <div className="container header-row">
        <Link to="/" className="logo" aria-label="Marquee home">
          <span className="logo-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20">
              <path d="M3 7a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v3a2 2 0 0 0 0 4v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-3a2 2 0 0 0 0-4z" fill="#fff" />
              <path d="M15 7.5v9" stroke="#e11d2e" strokeWidth="1.6" strokeDasharray="1.6 1.6" />
            </svg>
          </span>
          <span>marquee<b>.</b></span>
        </Link>

        <nav className="nav">
          <NavLink to="/" end>Movies</NavLink>
          <NavLink to="/bookings">My tickets</NavLink>
        </nav>

        <div className="search">
          <Icon name="search" size={18} />
          <input placeholder="Search movies" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search movies" />
          {matches.length > 0 && (
            <div className="search-results">
              {matches.map((m) => (
                <button key={m.id} onClick={() => { setQ(""); navigate(`/movie/${m.id}`); }}>
                  <Poster movie={m} compact style={{ width: 34, padding: 0, borderRadius: 8 }} />
                  <span>
                    <span style={{ display: "block", fontWeight: 600 }}>{m.title}</span>
                    <span className="muted" style={{ fontSize: 12 }}>{m.genre} · {m.language}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="header-right">
          <label className="city">
            <Icon name="pin" size={16} />
            <select value={city} onChange={(e) => setCity(e.target.value)} aria-label="City">
              {CITIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          {user ? (
            <button className="avatar" onClick={signOut} title={`Signed in as ${user.email} — click to sign out`}>
              {user.name[0]}
            </button>
          ) : (
            <button className="btn btn-red btn-sm" onClick={openLogin}>Sign in</button>
          )}
        </div>
      </div>
    </header>
  );
}

export function BottomNav() {
  const { user, openLogin } = useStore();
  return (
    <nav className="bottom-nav" aria-label="Main">
      <NavLink to="/" end aria-label="Home"><Icon name="home" size={22} /></NavLink>
      <NavLink to="/search" aria-label="Search"><Icon name="search" size={22} /></NavLink>
      <NavLink to="/bookings" aria-label="My tickets"><Icon name="ticket" size={22} /></NavLink>
      <a href="#account" aria-label="Account" onClick={(e) => { e.preventDefault(); if (!user) openLogin(); }}>
        <Icon name="user" size={22} />
      </a>
    </nav>
  );
}

export function LoginModal() {
  const { loginOpen, closeLogin, signIn } = useStore();
  const [email, setEmail] = useState("demo@example.com");
  const [password, setPassword] = useState("demo12345");
  if (!loginOpen) return null;
  return (
    <div className="overlay" onClick={closeLogin}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); signIn(email); closeLogin(); }}>
        <button type="button" className="icon-btn close" onClick={closeLogin} aria-label="Close"><Icon name="close" size={18} /></button>
        <span className="kicker">Welcome back</span>
        <h3>Sign in to book</h3>
        <p className="muted" style={{ margin: 0, fontSize: 14 }}>Prototype — any email works.</p>
        <div className="field">
          <label htmlFor="em">Email</label>
          <input id="em" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="pw">Password</label>
          <input id="pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        <button className="btn btn-red" style={{ width: "100%", marginTop: 6 }}>Continue</button>
      </form>
    </div>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="container" style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <span>marquee<b style={{ color: "var(--red-hot)" }}>.</b> — UI prototype with mock data</span>
        <span>No real bookings or payments are made.</span>
      </div>
    </footer>
  );
}
