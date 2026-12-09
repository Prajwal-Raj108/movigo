// Header (logo · nav · search · city · account), mobile bottom nav, login/register modal, footer.
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { api, friendly } from "../lib/api.js";
import { useStore } from "../store.jsx";
import { Icon, Poster } from "./Cinema.jsx";

export function Logo() {
  return (
    <Link to="/" className="logo" aria-label="Marquee home">
      <span className="logo-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20">
          <path d="M3 7a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v3a2 2 0 0 0 0 4v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-3a2 2 0 0 0 0-4z" fill="#fff" />
          <path d="M15 7.5v9" stroke="#e11d2e" strokeWidth="1.6" strokeDasharray="1.6 1.6" />
        </svg>
      </span>
      <span>marquee<b>.</b></span>
    </Link>
  );
}

export function SearchBox({ autoFocus = false, className = "search" }) {
  const { movies } = useStore();
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  const term = q.trim().toLowerCase();
  const matches = term.length > 0 && movies ? movies.filter((m) => m.title.toLowerCase().includes(term)) : [];
  const go = (m) => { setQ(""); navigate(`/movie/${m.id}`); };
  return (
    <div className={className}>
      <Icon name="search" size={18} />
      <input
        autoFocus={autoFocus}
        placeholder="Search movies"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && matches[0]) go(matches[0]); if (e.key === "Escape") setQ(""); }}
        aria-label="Search movies"
      />
      {term.length > 0 && (
        <div className="search-results">
          {matches.length === 0 && <div className="muted" style={{ padding: 12, fontSize: 14 }}>No movie called “{q.trim()}”.</div>}
          {matches.map((m) => (
            <button key={m.id} onClick={() => go(m)}>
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
  );
}

function AccountMenu() {
  const { user, signOut } = useStore();
  const [open, setOpen] = useState(false);
  const ref = useRef();
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  return (
    <div className="account" ref={ref}>
      <button className="avatar" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Account menu">
        {user.name[0].toUpperCase()}
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-head">
            <b>{user.name}</b>
            <span className="muted">{user.email}</span>
          </div>
          <Link role="menuitem" to="/bookings" onClick={() => setOpen(false)}><Icon name="ticket" size={16} /> My tickets</Link>
          <button role="menuitem" onClick={() => { setOpen(false); signOut(); }}><Icon name="logout" size={16} /> Sign out</button>
        </div>
      )}
    </div>
  );
}

export function CityPicker() {
  const { city, setCity, cities } = useStore();
  const list = cities.length ? cities : [city];
  return (
    <label className="city">
      <Icon name="pin" size={16} />
      <select value={city} onChange={(e) => setCity(e.target.value)} aria-label="City">
        {list.map((c) => <option key={c}>{c}</option>)}
      </select>
    </label>
  );
}

export function Header() {
  const { user, authReady, openLogin } = useStore();
  return (
    <header className="header">
      <div className="container header-row">
        <Logo />
        <nav className="nav">
          <NavLink to="/" end>Movies</NavLink>
          <NavLink to="/bookings">My tickets</NavLink>
        </nav>
        <SearchBox />
        <div className="header-right">
          <CityPicker />
          {!authReady ? <span className="avatar ghost" /> : user ? <AccountMenu /> : (
            <button className="btn btn-red btn-sm" onClick={() => openLogin()}>Sign in</button>
          )}
        </div>
      </div>
    </header>
  );
}

export function BottomNav() {
  const { user, openLogin, signOut } = useStore();
  return (
    <nav className="bottom-nav" aria-label="Main">
      <NavLink to="/" end aria-label="Home"><Icon name="home" size={22} /></NavLink>
      <NavLink to="/search" aria-label="Search"><Icon name="search" size={22} /></NavLink>
      <NavLink to="/bookings" aria-label="My tickets"><Icon name="ticket" size={22} /></NavLink>
      <button
        aria-label={user ? `Signed in as ${user.name}. Sign out` : "Sign in"}
        onClick={() => (user ? window.confirm(`Sign out of ${user.email}?`) && signOut() : openLogin())}
      >
        {user ? <span className="avatar xs">{user.name[0].toUpperCase()}</span> : <Icon name="user" size={22} />}
      </button>
    </nav>
  );
}

// Sign in / create account. Errors come straight from the API (wrong password → 401,
// email already used → 409 EMAIL_TAKEN, bad input → 400 with field details).
export function LoginModal() {
  const { login, closeLogin, signedIn } = useStore();
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (login) { setMode(login.mode); setError(""); }
  }, [login]);
  useEffect(() => {
    if (!login) return undefined;
    const onKey = (e) => e.key === "Escape" && !busy && closeLogin();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [login, busy, closeLogin]);
  if (!login) return null;

  const isRegister = mode === "register";
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const body = isRegister ? form : { email: form.email, password: form.password };
      const res = await api("POST", `/api/auth/${isRegister ? "register" : "login"}`, { body, auth: false });
      setForm({ name: "", email: "", password: "" });
      signedIn(res);
    } catch (err) {
      if (err.status === 401) setError("Wrong email or password.");
      else if (err.code === "EMAIL_TAKEN") setError("An account with this email already exists. Sign in instead.");
      else setError(friendly(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={() => !busy && closeLogin()}>
      <form className="modal" role="dialog" aria-modal="true" aria-label={isRegister ? "Create account" : "Sign in"}
        onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <button type="button" className="icon-btn close" onClick={closeLogin} aria-label="Close"><Icon name="close" size={18} /></button>
        <div className="seg" role="tablist">
          <button type="button" role="tab" aria-selected={!isRegister} className={!isRegister ? "on" : ""} onClick={() => { setMode("login"); setError(""); }}>Sign in</button>
          <button type="button" role="tab" aria-selected={isRegister} className={isRegister ? "on" : ""} onClick={() => { setMode("register"); setError(""); }}>Create account</button>
        </div>
        <h3>{isRegister ? "Join marquee." : "Welcome back"}</h3>
        {login.reason && <p className="note warn">{login.reason}</p>}
        {isRegister && (
          <div className="field">
            <label htmlFor="nm">Name</label>
            <input id="nm" value={form.name} onChange={set("name")} required maxLength={100} autoComplete="name" />
          </div>
        )}
        <div className="field">
          <label htmlFor="em">Email</label>
          <input id="em" type="email" value={form.email} onChange={set("email")} required autoComplete="email" />
        </div>
        <div className="field">
          <label htmlFor="pw">Password</label>
          <input id="pw" type="password" value={form.password} onChange={set("password")} required
            minLength={isRegister ? 8 : 1} maxLength={72} autoComplete={isRegister ? "new-password" : "current-password"} />
          {isRegister && <small className="muted">At least 8 characters.</small>}
        </div>
        {error && <p className="note bad" role="alert">{error}</p>}
        <button className="btn btn-red" style={{ width: "100%", marginTop: 6 }} disabled={busy}>
          {busy && <span className="spinner sm" aria-hidden="true" />} {isRegister ? "Create account" : "Sign in"}
        </button>
        {!isRegister && import.meta.env.DEV && <p className="muted" style={{ fontSize: 12, margin: 0, textAlign: "center" }}>Demo account: demo@example.com / demo12345</p>}
      </form>
    </div>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="container" style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <span>marquee<b style={{ color: "var(--red-hot)" }}>.</b> — movie tickets, held fairly.</span>
        <span>Payments run in Razorpay test mode. No real money is charged.</span>
      </div>
    </footer>
  );
}
