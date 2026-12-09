import { Link, Route, Routes, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { BottomNav, Footer, Header, LoginModal } from "./components/Layout.jsx";
import { RequireAuth, Toast } from "./components/Feedback.jsx";
import { Popcorn } from "./components/Cinema.jsx";
import Home from "./pages/Home.jsx";
import Movie from "./pages/Movie.jsx";
import Shows from "./pages/Shows.jsx";
import Seats from "./pages/Seats.jsx";
import Checkout from "./pages/Checkout.jsx";
import Booking from "./pages/Booking.jsx";
import Bookings from "./pages/Bookings.jsx";

function NotFound() {
  return (
    <div className="state container">
      <Popcorn animate={false} label="404" size={0.8} glow={false} />
      <h3>This page isn't showing</h3>
      <Link to="/" className="btn btn-red btn-sm">Back to movies</Link>
    </div>
  );
}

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
          <Route path="/checkout/:id" element={<RequireAuth what="pay for your seats"><Checkout /></RequireAuth>} />
          <Route path="/booking/:id" element={<RequireAuth what="see this booking"><Booking /></RequireAuth>} />
          <Route path="/bookings" element={<RequireAuth><Bookings /></RequireAuth>} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      <Footer />
      <BottomNav />
      <LoginModal />
      <Toast />
    </>
  );
}
