// Visual building blocks: popcorn bucket, generated posters, armchair seats, icons, barcode.
import { useMemo } from "react";
import { duration, hueOf } from "../lib/format.js";

/** Popcorn bucket: squashes, jumps, kernels pop over the rim and tumble out, bucket lands. */
export function Popcorn({ animate = true, label = "POP", size = 1, glow = true }) {
  const kernels = useMemo(
    () =>
      Array.from({ length: 12 }, (_, i) => ({
        dx: `${Math.round((i % 2 ? 1 : -1) * (14 + ((i * 23) % 60)))}px`,
        dy: `${-60 - ((i * 37) % 70)}px`,
        r: `${(i % 2 ? 1 : -1) * (90 + ((i * 41) % 270))}deg`,
        delay: `${(i * 0.13) % 1.6}s`,
      })),
    []
  );
  const heap = [6, 22, 38, 54, 70, 14, 30, 46, 62];
  return (
    <div className={`popcorn ${animate ? "go" : ""}`} style={{ transform: `scale(${size})` }} aria-hidden="true">
      {glow && <div className="popcorn-glow" />}
      {kernels.map((k, i) => (
        <i key={i} className="kernel" style={{ "--dx": k.dx, "--dy": k.dy, "--r": k.r, animationDelay: k.delay }} />
      ))}
      <div className="bucket-group">
        <div className="heap">
          {heap.map((left, i) => (
            <i key={i} style={{ left, bottom: i < 5 ? 0 : 10, transform: `rotate(${i * 40}deg)` }} />
          ))}
        </div>
        <div className="bucket-rim" />
        <div className="bucket" />
        <div className="bucket-label">{label}</div>
      </div>
    </div>
  );
}

/** Generated poster art (no images in the sample data): colour glow per movie, big faded
 *  initial, title. Takes a movie from the API ({ id, title, language, genre, rating, durationMin }). */
export function Poster({ movie, compact = false, className = "", style }) {
  return (
    <div className={`poster ${className}`} style={{ "--h": hueOf(movie.id), ...style }}>
      <span className="glyph" aria-hidden="true">{movie.title[0]}</span>
      {!compact && <span className="p-chip">{movie.rating} · {movie.language}</span>}
      {!compact && movie.durationMin && <span className="p-score">{duration(movie.durationMin)}</span>}
      <div className="p-title">{movie.title}</div>
      {!compact && movie.genre && <div className="p-tag">{movie.genre}</div>}
    </div>
  );
}

/** Armchair seat icon (colour comes from CSS var --c). */
export function SeatIcon() {
  return (
    <svg viewBox="0 0 32 30" aria-hidden="true">
      <rect className="back" x="6" y="2" width="20" height="17" rx="5" />
      <rect className="arm" x="1" y="10" width="6" height="15" rx="3" />
      <rect className="arm" x="25" y="10" width="6" height="15" rx="3" />
      <rect className="base" x="5" y="18" width="22" height="8" rx="3" />
    </svg>
  );
}

/** Small line icons (inline SVG, inherit currentColor). */
const PATHS = {
  back: "M15 18l-6-6 6-6",
  search: "M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm10 2l-4.35-4.35",
  pin: "M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zm0-8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  calendar: "M7 3v3m10-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  seat: "M7 4h10a2 2 0 0 1 2 2v7H5V6a2 2 0 0 1 2-2zM3 10v8m18-8v8M5 15h14v3H5z",
  cart: "M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 8H6.2M9 20h.01M17 20h.01",
  home: "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  ticket: "M3 8a2 2 0 0 0 0 4v0a2 2 0 0 1 0 4v2h18v-2a2 2 0 0 1 0-4 2 2 0 0 0 0-4V6H3zM14 6v12",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9a7 7 0 0 1 14 0",
  play: "M8 5l11 7-11 7z",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-13v4l3 2",
  close: "M6 6l12 12M18 6L6 18",
  card: "M3 6h18v12H3zM3 10h18",
  bank: "M3 10l9-6 9 6M5 10v8m4-8v8m6-8v8m4-8v8M3 20h18",
  wallet: "M3 7h15a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H3zM3 7l12-3v3m3 7h.01",
  upi: "M7 4l-3 16m8-16l-3 16M14 6l6 6-6 6",
  alert: "M12 9v4m0 4h.01M10.3 3.9L2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  logout: "M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l5-5-5-5M15 12H3",
  check: "M5 12l5 5L20 7",
  shield: "M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z",
  star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z",
};
export function Icon({ name, size = 20, fill = false, ...rest }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"}
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      <path d={PATHS[name]} />
    </svg>
  );
}

/** Decorative barcode derived from a booking id (not scannable). */
export function Barcode({ seed }) {
  const bars = useMemo(() => {
    let h = 7;
    for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return Array.from({ length: 46 }, () => {
      h = (h * 1103515245 + 12345) >>> 0;
      return 1 + ((h >>> 16) % 3);
    });
  }, [seed]);
  return (
    <div className="barcode" aria-label="Entry barcode">
      {bars.map((w, i) => <i key={i} style={{ width: w, opacity: i % 7 === 3 ? 0 : 1 }} />)}
    </div>
  );
}
