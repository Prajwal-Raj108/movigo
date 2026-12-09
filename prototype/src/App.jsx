import { Route, Routes, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { BottomNav, Footer, Header, LoginModal } from "./components/Layout.jsx";
import Home from "./pages/Home.jsx";
import Movie from "./pages/Movie.jsx";
import Shows from "./pages/Shows.jsx";
import Seats from "./pages/Seats.jsx";
import Checkout from "./pages/Checkout.jsx";
import Confirmation from "./pages/Confirmation.jsx";
import Bookings from "./pages/Bookings.jsx";

export default function App() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <>
      <Header />
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/search" element={<Home focusSearch />} />
          <Route path="/movie/:id" element={<Movie />} />
          <Route path="/movie/:id/shows" element={<Shows />} />
          <Route path="/show/:showId/seats" element={<Seats />} />
          <Route path="/checkout" element={<Checkout />} />
          <Route path="/booking/:id" element={<Confirmation />} />
          <Route path="/bookings" element={<Bookings />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </main>
      <Footer />
      <BottomNav />
      <LoginModal />
    </>
  );
}
