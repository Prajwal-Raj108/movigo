// App-wide state: signed-in user, city, the movie list (for search), the login modal and toasts.
// Bookings are NOT kept here — pages always read them fresh from the API (the server is the truth).
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, getToken, setToken } from "./lib/api.js";

const StoreContext = createContext(null);

export function StoreProvider({ children }) {
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(!getToken()); // true once we know who the user is
  const [city, setCityState] = useState(() => localStorage.getItem("marquee.city") || "Pune");
  const [cities, setCities] = useState([]);
  const [movies, setMovies] = useState(null); // null = loading
  const [catalogError, setCatalogError] = useState(null);
  const [login, setLogin] = useState(null); // null = closed, else { mode, reason }
  const [toast, setToast] = useState(null);
  const toastTimer = useRef();
  const afterLogin = useRef(null); // action to resume once the user signs in

  const showToast = useCallback((message, tone = "bad") => {
    clearTimeout(toastTimer.current);
    setToast({ message, tone, id: Date.now() });
    toastTimer.current = setTimeout(() => setToast(null), 4800);
  }, []);

  // Restore the session: a token in sessionStorage is only trusted after GET /me succeeds.
  useEffect(() => {
    if (!getToken()) return;
    api("GET", "/api/auth/me", { retries: 2 })
      .then(({ user }) => setUser(user))
      .catch(() => setToken(null))
      .finally(() => setAuthReady(true));
  }, []);

  // Any request that gets 401 with a token → session expired. Keep the user on this page.
  useEffect(() => {
    const onExpired = () => {
      setUser(null);
      setLogin({ mode: "login", reason: "Your session expired. Sign in again to continue." });
    };
    window.addEventListener("auth:expired", onExpired);
    return () => window.removeEventListener("auth:expired", onExpired);
  }, []);

  const loadCatalog = useCallback(() => {
    setCatalogError(null);
    Promise.all([api("GET", "/api/movies", { retries: 2 }), api("GET", "/api/cities", { retries: 2 })])
      .then(([m, c]) => {
        setMovies(m.movies);
        setCities(c.cities);
      })
      .catch((e) => setCatalogError(e));
  }, []);
  useEffect(() => { loadCatalog(); }, [loadCatalog]);

  const setCity = (c) => {
    setCityState(c);
    localStorage.setItem("marquee.city", c);
  };

  // Called after login/register succeeds.
  const signedIn = ({ user, token }) => {
    setToken(token);
    setUser(user);
    setLogin(null);
    const next = afterLogin.current;
    afterLogin.current = null;
    if (next) setTimeout(next, 0);
  };

  const value = {
    user, authReady, signedIn,
    signOut: () => { setToken(null); setUser(null); },
    city, setCity, cities,
    movies, catalogError, loadCatalog,
    login,
    // `then` runs after a successful sign-in (e.g. continue the Buy the user pressed).
    openLogin: (opts = {}) => { afterLogin.current = opts.then ?? null; setLogin({ mode: opts.mode ?? "login", reason: opts.reason }); },
    closeLogin: () => { afterLogin.current = null; setLogin(null); },
    toast, showToast, hideToast: () => setToast(null),
  };
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export const useStore = () => useContext(StoreContext);
