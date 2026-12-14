# Movigo — UI prototype v2 (mock data, no backend)

A clickable prototype of the frontend look and flow, built to review the design before the
real Stage 3 frontend. Everything is fake: movies, shows, seats, sign-in and payment.
Nothing here talks to the backend.

Run: `cd prototype && npm install && npm run dev` → http://localhost:5174

**Theme (v2):** modern cinematic — glossy black, deep-red gradients, neon-red glowing screen,
armchair seat icons (white available · red reserved · cream premium · cyan selected), glass
cards, red bottom booking panel with a round Buy button, mobile bottom navigation.
Fonts: Sora (headings) + Poppins (body). The animated **popcorn bucket** is the signature:
home hero, "How many seats?", payment in progress, booking confirmed, empty states.
v1 (old-school velvet/marquee theme) is in git history.

Flow: home → movie → shows (date cards, theatres, showtimes) → "How many seats?" → seat map →
sign in → checkout (5:00 hold timer, payment methods) → paying (popcorn) → ticket (barcode)
→ My tickets (cancel + refund).

Demo of "seat taken by someone else": pick seat A1 and press Buy.
The app was called "Marquee" while this prototype was made; it is now Movigo.
