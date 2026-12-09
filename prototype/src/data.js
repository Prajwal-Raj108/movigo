// MOCK DATA — the prototype never calls the backend. Shapes mirror our real API
// (docs/api.md) so screens can later be switched to real calls with few changes.

export const CITIES = ["Pune", "Mumbai"];

export const MOVIES = [
  {
    id: 1, title: "The Last Monsoon", tagline: "Some storms never leave.",
    durationMin: 142, language: "Hindi", genre: "Drama", rating: "UA", score: 8.6, votes: "24.1K",
    hue: 205, formats: ["2D"],
    about: "A retired boatman and his estranged daughter wait out the longest monsoon in a drowning coastal town, and finally say what twenty years of silence held back.",
  },
  {
    id: 2, title: "Orbit Nine", tagline: "Nine hours of air. One way home.",
    durationMin: 128, language: "English", genre: "Sci-Fi", rating: "UA", score: 8.9, votes: "51.7K",
    hue: 265, formats: ["2D", "IMAX 2D"],
    about: "When a debris strike cripples a research station, its last two crew members have one orbit to improvise a way back to Earth.",
  },
  {
    id: 3, title: "Kaal Bhairav Returns", tagline: "The guardian of the city wakes.",
    durationMin: 155, language: "Marathi", genre: "Action", rating: "A", score: 7.8, votes: "12.9K",
    hue: 12, formats: ["2D"],
    about: "A disgraced cop returns to the old city on the night of the jatra to finish the case that ended his career.",
  },
  {
    id: 4, title: "Paper Boats", tagline: "Small things travel far.",
    durationMin: 110, language: "English", genre: "Family", rating: "U", score: 9.1, votes: "8.4K",
    hue: 160, formats: ["2D"],
    about: "Three cousins race paper boats across a flooded lane one summer, and turn a family feud into a regatta.",
  },
  {
    id: 5, title: "Silent Frequency", tagline: "Someone is listening.",
    durationMin: 121, language: "Tamil", genre: "Thriller", rating: "UA", score: 8.2, votes: "17.3K",
    hue: 330, formats: ["2D", "4DX"],
    about: "A night-shift radio host starts receiving calls from a listener who knows things no one should.",
  },
];

export const THEATRES = [
  { id: 1, name: "Galaxy Cinemas", area: "FC Road, Shivajinagar", city: "Pune", features: ["M-Ticket", "Food & Beverage"] },
  { id: 2, name: "Riverside Multiplex", area: "Kalyani Nagar", city: "Pune", features: ["M-Ticket", "Recliners"] },
  { id: 3, name: "Harbour Screens", area: "Lower Parel", city: "Mumbai", features: ["M-Ticket", "Dolby Atmos"] },
  { id: 4, name: "Regal Talkies", area: "Colaba", city: "Mumbai", features: ["Heritage", "Food & Beverage"] },
];

const TIMES = ["10:00 AM", "01:15 PM", "04:30 PM", "07:45 PM", "10:30 PM"];

// Deterministic pseudo-random so the same show always looks the same.
const seeded = (n) => {
  const x = Math.sin(n * 9301 + 49297) * 233280;
  return x - Math.floor(x);
};

export function nextDays(count = 7) {
  const days = [];
  const today = new Date();
  for (let i = 0; i < count; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    days.push({
      key: d.toISOString().slice(0, 10),
      dow: d.toLocaleDateString("en-IN", { weekday: "short" }).toUpperCase(),
      day: d.getDate(),
      month: d.toLocaleDateString("en-IN", { month: "short" }).toUpperCase(),
    });
  }
  return days;
}

// Shows of a movie on a day in a city, grouped by theatre (like the real list page).
export function showsFor(movieId, dayKey, city) {
  const dayIndex = nextDays().findIndex((d) => d.key === dayKey);
  return THEATRES.filter((t) => t.city === city).map((t) => {
    const shows = TIMES.filter((_, i) => seeded(movieId * 31 + t.id * 7 + i + dayIndex * 3) > 0.35).map((time, i) => {
      const id = Number(`${movieId}${t.id}${dayIndex}${i}`);
      const fill = seeded(id);
      return { id, time, availability: fill > 0.8 ? "almost-full" : fill > 0.55 ? "filling" : "available" };
    });
    return { theatre: t, shows };
  }).filter((g) => g.shows.length > 0);
}

export function findShow(showId) {
  for (const m of MOVIES) {
    for (const day of nextDays()) {
      for (const city of CITIES) {
        for (const g of showsFor(m.id, day.key, city)) {
          const s = g.shows.find((x) => x.id === showId);
          if (s) return { movie: m, theatre: g.theatre, day, show: s };
        }
      }
    }
  }
  return null;
}

// Seat layout: rows A–H regular (front, near the screen), I–J premium (back). 14 seats a row
// with an aisle after seat 7. Some seats are sold, a few are held by others.
export const PRICES = { REGULAR: 20000, PREMIUM: 35000 }; // paise, like the API

export function seatMap(showId) {
  const rows = "ABCDEFGHIJ".split("");
  return rows.map((row, r) => ({
    row,
    category: r >= 8 ? "PREMIUM" : "REGULAR",
    seats: Array.from({ length: 14 }, (_, i) => {
      const n = i + 1;
      const v = seeded(showId * 97 + r * 17 + n);
      return {
        id: showId * 1000 + r * 20 + n,
        row,
        number: n,
        status: v > 0.82 ? "BOOKED" : v > 0.78 ? "HELD" : "AVAILABLE",
      };
    }),
  }));
}

export const rupees = (paise) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
