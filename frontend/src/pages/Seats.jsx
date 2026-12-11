// Seat selection — Design B (D-005): clicking only highlights seats in the browser. "Buy" sends
// ONE request that holds all of them atomically (all or none). The map is a snapshot; the hold
// request is the final authority, so "seat just taken" (409 SEATS_TAKEN) is a normal outcome.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, friendly, newKey } from "../lib/api.js";
import { istDay, istTime, rupees, seatLabel, titleCase } from "../lib/format.js";
import { useApi } from "../lib/useApi.js";
import { watchShow } from "../lib/live.js";
import { useStore } from "../store.jsx";
import { Icon, Popcorn, SeatIcon } from "../components/Cinema.jsx";
import { ConfirmDialog, ErrorState, Loading } from "../components/Feedback.jsx";

const MAX_SEATS = 10; // backend rule (MAX_SEATS_PER_BOOKING); the server enforces it too
const REFRESH_MS = 60000; // backup only; live updates arrive over Socket.IO

export default function Seats() {
  const showId = Number(useParams().showId);
  const navigate = useNavigate();
  const { user, openLogin, showToast } = useStore();
  const [count, setCount] = useState(null);
  const [pick, setPick] = useState(2);
  const [selected, setSelected] = useState([]); // show_seat ids, in click order
  const [lost, setLost] = useState(null); // seat id someone else just took (highlighted)
  const [busy, setBusy] = useState(false);
  const [existing, setExisting] = useState(null); // { booking } when ACTIVE_HOLD_EXISTS
  const [releasing, setReleasing] = useState(false);
  const [live, setLive] = useState(false); // connected to live seat updates
  // Idempotency key tied to the user's intent: "hold THESE seats". Same selection → same key
  // (double-click, automatic retry, "try again" after a network error). New selection or a
  // definite answer from the server → new key next time (concepts §11).
  const intent = useRef({ sig: null, key: null });

  const { data, error, loading, reload, mutate } = useApi(async () => {
    const [{ show }, { seats }] = await Promise.all([
      api("GET", `/api/shows/${showId}`, { retries: 1 }),
      api("GET", `/api/shows/${showId}/seats`, { retries: 1 }),
    ]);
    return { show, seats };
  }, [showId]);

  // Live updates: other people's holds/bookings/releases appear instantly. Each message patches
  // only the seats that changed; after a reconnect we reload the whole map (we may have missed
  // messages). The seat map is still a snapshot: the hold request stays the final check.
  useEffect(() => {
    const w = watchShow(showId, {
      onSeats: (changed) => {
        const next = new Map(changed.map((c) => [c.id, c.status]));
        mutate((d) => ({ ...d, seats: d.seats.map((seat) => (next.has(seat.id) ? { ...seat, status: next.get(seat.id) } : seat)) }));
      },
      onResync: () => reload({ quiet: true }),
      onStatus: setLive,
    });
    return () => w.stop();
  }, [showId, mutate, reload]);

  // Backup refresh: on tab focus and every 60 s (in case live updates are unavailable).
  useEffect(() => {
    const quiet = () => document.visibilityState === "visible" && reload({ quiet: true });
    const t = setInterval(quiet, REFRESH_MS);
    window.addEventListener("focus", quiet);
    return () => { clearInterval(t); window.removeEventListener("focus", quiet); };
  }, [reload]);

  const seats = data?.seats;
  const byId = useMemo(() => new Map((seats ?? []).map((s) => [s.id, s])), [seats]);
  const rows = useMemo(() => {
    const out = [];
    for (const s of seats ?? []) {
      const last = out[out.length - 1];
      if (last?.row === s.row) last.seats.push(s);
      else out.push({ row: s.row, category: s.category, pricePaise: s.pricePaise, seats: [s] });
    }
    return out;
  }, [seats]);
  const prices = useMemo(() => {
    const p = {};
    for (const r of rows) p[r.category] ??= r.pricePaise;
    return p;
  }, [rows]);

  // A fresh snapshot may show that a seat I picked is gone → drop it and say so.
  useEffect(() => {
    if (!seats) return;
    const gone = selected.filter((id) => byId.get(id)?.status !== "AVAILABLE");
    if (gone.length) {
      setSelected((cur) => cur.filter((id) => !gone.includes(id)));
      showToast(`${gone.map((id) => seatLabel(byId.get(id) ?? { row: "?", number: "" })).join(", ")} just got taken. Pick another seat.`);
    }
  }, [seats]); // eslint-disable-line react-hooks/exhaustive-deps

  const hold = useCallback(async (seatIds) => {
    const sig = [...seatIds].sort((a, b) => a - b).join(",");
    if (intent.current.sig !== sig) intent.current = { sig, key: newKey() };
    setBusy(true);
    try {
      const { booking } = await api("POST", `/api/shows/${showId}/holds`, {
        body: { seatIds },
        idempotencyKey: intent.current.key,
        retries: 3, // same key → the server runs it at most once
      });
      intent.current = { sig: null, key: null };
      navigate(`/checkout/${booking.id}`);
    } catch (e) {
      if (e.status >= 400 && e.status < 500 && e.code !== "REQUEST_IN_PROGRESS") intent.current = { sig: null, key: null };
      if (e.code === "SEATS_TAKEN") {
        const id = e.details?.seatId;
        setLost(id ?? null);
        setSelected((cur) => cur.filter((x) => x !== id));
        const label = byId.get(id) ? ` ${seatLabel(byId.get(id))}` : "";
        showToast(`Seat${label} was just taken by someone else. Pick another seat.`);
        reload({ quiet: true });
      } else if (e.code === "ACTIVE_HOLD_EXISTS") {
        const { bookings } = await api("GET", "/api/bookings", { retries: 1 }).catch(() => ({ bookings: [] }));
        setExisting({ booking: bookings.find((b) => b.status === "PAYMENT_PENDING" && b.show.id === showId) ?? null });
      } else if (e.status === 401) {
        // The session expired; the login modal is already open. Selection is kept.
      } else {
        showToast(friendly(e));
        if (e.status !== 0 && e.status < 500) reload({ quiet: true });
      }
    } finally {
      setBusy(false);
    }
  }, [showId, navigate, showToast, reload, byId]);

  if (loading) return <Loading label="Loading seat map…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const { show } = data;
  const started = new Date(show.startsAt) <= new Date();
  const picked = selected.map((id) => byId.get(id)).filter(Boolean);
  const total = picked.reduce((sum, s) => sum + s.pricePaise, 0);
  const sections = [...new Set(picked.map((s) => titleCase(s.category)))].join(" + ");

  function toggle(seat) {
    setLost(null);
    setSelected((cur) => {
      if (cur.includes(seat.id)) return cur.filter((x) => x !== seat.id);
      if (cur.length >= count) return [...cur.slice(1), seat.id]; // swap out the oldest pick
      return [...cur, seat.id];
    });
  }

  function buy() {
    if (busy || picked.length !== count) return;
    const ids = [...selected];
    if (!user) return openLogin({ reason: "Sign in to hold your seats.", then: () => hold(ids) });
    hold(ids);
  }

  async function releaseAndRetry() {
    setReleasing(true);
    try {
      await api("DELETE", `/api/bookings/${existing.booking.id}/hold`, { retries: 2 });
      setExisting(null);
      await hold([...selected]);
    } catch (e) {
      showToast(friendly(e));
      setExisting(null);
    } finally {
      setReleasing(false);
    }
  }

  const perRow = rows[0]?.seats.length ?? 0;
  const aisleAfter = Math.ceil(perRow / 2);

  return (
    <div className="seat-page">
      <div className="container seat-top">
        <button className="icon-btn" onClick={() => navigate(-1)} aria-label="Back"><Icon name="back" /></button>
        <div className="info">
          <div className="t">{show.movie.title} <span className={`live ${live ? "on" : ""}`} title={live ? "Seat changes appear instantly" : "Live updates offline; refreshing every minute"}>{live ? "LIVE" : "OFFLINE"}</span></div>
          <div className="s">{show.theatre.name} · {show.screen.name} · {istDay(show.startsAt)}, {istTime(show.startsAt)}</div>
        </div>
        <button className="icon-btn" onClick={() => reload({ quiet: true })} aria-label="Refresh seat map" title="Refresh seats"><Icon name="refresh" size={18} /></button>
        <button className="icon-btn" onClick={() => setCount(null)} aria-label="Change number of tickets" title="Change number of tickets"><Icon name="ticket" /></button>
      </div>

      <div className="container">
        {started && <p className="note warn" style={{ textAlign: "center" }}>This show has already started. Booking is closed.</p>}
        <div className="stage">
          <svg className="screen-arc" viewBox="0 0 700 70" preserveAspectRatio="none" aria-hidden="true">
            <path d="M20 60 Q350 -10 680 60" fill="none" stroke="#ff3344" strokeWidth="5" strokeLinecap="round" />
          </svg>
          <div className="screen-beam" />
          <p>SCREEN THIS WAY</p>
        </div>

        <div className="hall" aria-label="Seat map">
          {rows.map((r, i) => {
            const newSection = i === 0 || rows[i - 1].category !== r.category;
            return (
              <div key={r.row} className="row-wrap">
                {newSection && (
                  <div className="cat-label">
                    <span><b>{titleCase(r.category)}</b>{r.category === "PREMIUM" ? " · recliners" : ""}</span>
                    <b>{rupees(r.pricePaise)}</b>
                  </div>
                )}
                <div className="row">
                  <span className="row-label">{r.row}</span>
                  {r.seats.map((s) => {
                    const isSel = selected.includes(s.id);
                    const cls = s.id === lost ? "lost" : s.status === "BOOKED" ? "reserved" : s.status === "HELD" ? "held" : isSel ? "selected" : r.category === "PREMIUM" ? "premium" : "";
                    const state = s.status === "AVAILABLE" ? (isSel ? "selected" : "available") : s.status === "HELD" ? "on hold" : "booked";
                    return (
                      <span key={s.id} style={{ display: "contents" }}>
                        <button
                          className={`seat ${cls}`}
                          disabled={s.status !== "AVAILABLE" || !count || started}
                          onClick={() => toggle(s)}
                          aria-pressed={isSel}
                          title={`${seatLabel(s)} · ${titleCase(s.category)} · ${rupees(s.pricePaise)}`}
                          aria-label={`Seat ${seatLabel(s)}, ${s.category.toLowerCase()}, ${rupees(s.pricePaise)}, ${state}`}
                        >
                          <SeatIcon />
                          <span className="n">{s.number}</span>
                        </button>
                        {s.number === aisleAfter && <span className="aisle" />}
                      </span>
                    );
                  })}
                  <span className="row-label">{r.row}</span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="seat-legend">
          <span><span className="seat"><SeatIcon /></span> Available</span>
          <span><span className="seat premium"><SeatIcon /></span> Premium</span>
          <span><span className="seat held"><SeatIcon /></span> On hold</span>
          <span><span className="seat reserved"><SeatIcon /></span> Booked</span>
          <span><span className="seat selected" style={{ animation: "none" }}><SeatIcon /></span> Your pick</span>
        </div>
        <p className="hint">Seats on hold may free up if the other person doesn't pay within 5 minutes. {live ? "Changes appear live." : ""}</p>
      </div>

      <div className={`sheet ${selected.length ? "show" : ""}`}>
        <div className="sheet-inner">
          <div className="sheet-lines">
            <div><Icon name="calendar" size={17} /> <b>{istDay(show.startsAt)}</b> · {istTime(show.startsAt)}</div>
            <div><Icon name="seat" size={17} /> {sections || "—"} · Seats <b>{picked.map(seatLabel).join(", ")}</b> ({picked.length}/{count})</div>
            <div><Icon name="cart" size={17} /> Total: <b>{rupees(total)}</b>{picked.length !== count && <span className="sheet-hint"> · pick {count - picked.length} more</span>}</div>
          </div>
          <button className="buy" onClick={buy} disabled={busy || picked.length !== count || started}
            aria-label={`Hold ${picked.length} ${picked.length === 1 ? "seat" : "seats"} for ${rupees(total)} and continue to payment`}>
            {busy ? <span className="spinner" aria-hidden="true" /> : "Buy"}
          </button>
        </div>
      </div>

      {!count && !started && (
        <div className="overlay">
          <div className="modal" style={{ textAlign: "center" }} role="dialog" aria-modal="true" aria-label="How many seats?">
            <div className="count-art" style={{ height: 120, marginTop: 30 }}><Popcorn size={0.75} label={`× ${pick}`} /></div>
            <span className="kicker">{show.movie.title}</span>
            <h3>How many seats?</h3>
            <div className="counts" role="radiogroup" aria-label="Number of seats">
              {Array.from({ length: MAX_SEATS }, (_, i) => i + 1).map((n) => (
                <button key={n} role="radio" aria-checked={pick === n} className={`count ${pick === n ? "on" : ""}`} onClick={() => setPick(n)}>{n}</button>
              ))}
            </div>
            <div className="prices">
              {Object.entries(prices).map(([cat, p]) => <div key={cat} className="price">{titleCase(cat)}<b>{rupees(p)}</b></div>)}
            </div>
            <button className="btn btn-red" style={{ width: "100%" }} onClick={() => { setCount(pick); setSelected((s) => s.slice(-pick)); }}>
              Select seats
            </button>
          </div>
        </div>
      )}

      {existing && (
        <ConfirmDialog
          title="You already have seats on hold"
          cancelLabel="Not now"
          confirmLabel={existing.booking ? "Release them & hold these" : "OK"}
          busy={releasing}
          onClose={() => setExisting(null)}
          onConfirm={existing.booking ? releaseAndRetry : () => setExisting(null)}
        >
          {existing.booking ? (
            <>
              <p style={{ margin: "0 0 10px" }}>
                You're holding <b style={{ color: "#fff" }}>{existing.booking.seats.map(seatLabel).join(", ")}</b> for this show
                ({rupees(existing.booking.amountPaise)}). You can have one pending booking per show.
              </p>
              <button className="btn btn-glass btn-sm" onClick={() => navigate(`/checkout/${existing.booking.id}`)}>
                Pay for those instead
              </button>
            </>
          ) : (
            "You can have one pending booking per show. Finish or release it from My tickets."
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
