// Tiny app state for the prototype: city, signed-in user, and bookings (kept in
// sessionStorage so a refresh doesn't lose them). The real app gets these from the API.
import { createContext, useContext, useEffect, useState } from "react";

const StoreContext = createContext(null);

const load = (key, fallback) => {
  try {
    return JSON.parse(sessionStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};

export function StoreProvider({ children }) {
  const [city, setCity] = useState(() => load("city", "Pune"));
  const [user, setUser] = useState(() => load("user", null));
  const [bookings, setBookings] = useState(() => load("bookings", []));
  const [loginOpen, setLoginOpen] = useState(false);

  useEffect(() => { sessionStorage.setItem("city", JSON.stringify(city)); }, [city]);
  useEffect(() => { sessionStorage.setItem("user", JSON.stringify(user)); }, [user]);
  useEffect(() => { sessionStorage.setItem("bookings", JSON.stringify(bookings)); }, [bookings]);

  const value = {
    city, setCity,
    user, signIn: (email) => setUser({ name: email.split("@")[0], email }), signOut: () => setUser(null),
    loginOpen, openLogin: () => setLoginOpen(true), closeLogin: () => setLoginOpen(false),
    bookings,
    addBooking: (b) => setBookings((list) => [b, ...list]),
    updateBooking: (id, patch) => setBookings((list) => list.map((b) => (b.id === id ? { ...b, ...patch } : b))),
  };
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export const useStore = () => useContext(StoreContext);
