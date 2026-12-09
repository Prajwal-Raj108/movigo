// The cinema "set pieces": curtains, marquee sign with chasing bulbs, popcorn bucket,
// film-leader countdown, projector dust, typographic posters.
import { useEffect, useMemo, useState } from "react";

/** Velvet curtains that part once per visit. */
export function Curtains() {
  const [state, setState] = useState(() => (sessionStorage.getItem("curtainsSeen") ? "gone" : "closed"));
  useEffect(() => {
    if (state !== "closed") return;
    const open = setTimeout(() => setState("open"), 450);
    const gone = setTimeout(() => {
      setState("gone");
      sessionStorage.setItem("curtainsSeen", "1");
    }, 2200);
    return () => { clearTimeout(open); clearTimeout(gone); };
  }, [state]);
  return (
    <div className={`curtains ${state}`} aria-hidden="true">
      <div className="curtain left" />
      <div className="curtain right" />
    </div>
  );
}

/** A marquee sign: text in a brass box, with bulbs around the edge that light in sequence. */
export function Marquee({ children, bulbs = 26 }) {
  // Place bulbs evenly around the rectangle's perimeter (as % positions).
  const points = useMemo(() => {
    const out = [];
    for (let i = 0; i < bulbs; i++) {
      const p = i / bulbs; // 0..1 along perimeter (top → right → bottom → left)
      let x, y;
      if (p < 0.35) { x = (p / 0.35) * 100; y = 0; }
      else if (p < 0.5) { x = 100; y = ((p - 0.35) / 0.15) * 100; }
      else if (p < 0.85) { x = 100 - ((p - 0.5) / 0.35) * 100; y = 100; }
      else { x = 0; y = 100 - ((p - 0.85) / 0.15) * 100; }
      out.push({ x, y, delay: (i % 6) * 0.2 });
    }
    return out;
  }, [bulbs]);
  return (
    <div className="marquee">
      <div className="bulbs" aria-hidden="true">
        {points.map((b, i) => (
          <span key={i} className="bulb" style={{ left: `${b.x}%`, top: `${b.y}%`, animationDelay: `${b.delay}s` }} />
        ))}
      </div>
      <div className="marquee-text">{children}</div>
    </div>
  );
}

/** Popcorn bucket: hops up, kernels pop over the rim and tumble out, bucket lands. */
export function Popcorn({ animate = true, label = "POP", size = 1 }) {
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

/** Old film-leader countdown (5…1) — used while a payment is processing. */
export function FilmLeader({ from = 5, onDone }) {
  const [n, setN] = useState(from);
  const [angle, setAngle] = useState(0);
  useEffect(() => {
    let raf;
    const start = performance.now();
    const tick = (t) => {
      const elapsed = (t - start) / 1000;
      const left = from - Math.floor(elapsed);
      if (left <= 0) { onDone?.(); return; }
      setN(left);
      setAngle((elapsed % 1) * 360);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [from, onDone]);
  return (
    <div className="leader" role="img" aria-label={`Processing, ${n}`}>
      <div className="sweep" style={{ "--a": `${angle}deg` }} />
      <div className="leader-num">{n}</div>
      <div className="scratch" />
    </div>
  );
}

/** Drifting dust caught in the projector beam. */
export function Dust({ count = 26 }) {
  const specks = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        left: `${35 + ((i * 37) % 30)}%`,
        top: `${(i * 53) % 70}%`,
        dur: `${6 + (i % 7)}s`,
        delay: `${(i * 0.7) % 6}s`,
      })),
    [count]
  );
  return (
    <div className="dust" aria-hidden="true">
      {specks.map((s, i) => (
        <span key={i} style={{ left: s.left, top: s.top, animationDuration: s.dur, animationDelay: s.delay }} />
      ))}
    </div>
  );
}

/** Typographic poster (we have no real artwork). */
export function Poster({ movie, small = false }) {
  return (
    <div className={`poster ${small ? "mini" : ""}`} style={{ "--h": movie.hue }}>
      {!small && <span className="p-badge">{movie.rating} · {movie.language}</span>}
      <div className="p-title" style={small ? { fontSize: 18 } : undefined}>{movie.title}</div>
      {!small && <div className="p-tag">{movie.tagline}</div>}
    </div>
  );
}
