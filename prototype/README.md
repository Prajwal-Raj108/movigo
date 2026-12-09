# Marquee — UI prototype (mock data, no backend)

A clickable prototype of the frontend look and flow, built to review the design before the
real Stage 3 frontend. Everything is fake: movies, shows, seats, sign-in and payment.
Nothing here talks to the backend.

Run: `cd prototype && npm install && npm run dev` → http://localhost:5174

Flow: home (curtains, marquee, projector beam, popcorn) → movie → shows (date strip, theatres,
showtimes) → "How many seats?" → seat map (lights dim, screen at the bottom, seat flip, sticky
pay bar) → sign in → checkout (5:00 hold timer) → mock payment (film-leader countdown) →
confirmation (popcorn, printed ticket) → My bookings (cancel).

Demo of "seat taken by someone else": pick seat A1 and press Pay.
"Marquee" is a placeholder name.
