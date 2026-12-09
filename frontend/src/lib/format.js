// Display helpers. The API sends money in paise and times in UTC; we show rupees and IST.

export const rupees = (paise) =>
  `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

const IST = "Asia/Kolkata";
const fmt = (opts) => new Intl.DateTimeFormat("en-IN", { timeZone: IST, ...opts });
const timeFmt = fmt({ hour: "2-digit", minute: "2-digit", hour12: true });
const dayFmt = fmt({ weekday: "short", day: "numeric", month: "short" });
const keyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: IST }); // en-CA gives YYYY-MM-DD

export const istTime = (iso) => timeFmt.format(new Date(iso)).toUpperCase();
export const istDay = (iso) => dayFmt.format(new Date(iso));
export const istDayKey = (date) => keyFmt.format(new Date(date)); // IST calendar day, YYYY-MM-DD

// The next `count` IST calendar days, for the date strip.
export function nextDays(count = 7) {
  const days = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.now() + i * 86400000);
    days.push({
      key: istDayKey(d),
      dow: fmt({ weekday: "short" }).format(d).toUpperCase(),
      day: fmt({ day: "numeric" }).format(d),
      month: fmt({ month: "short" }).format(d).toUpperCase(),
    });
  }
  return days;
}

export const duration = (min) => `${Math.floor(min / 60)}h ${min % 60}m`;
export const seatLabel = (s) => `${s.row}${s.number}`;
export const seatList = (seats) => seats.map(seatLabel).join(", ");
export const titleCase = (s) => s[0] + s.slice(1).toLowerCase();

// Generated poster colour per movie (we have no poster images in the sample data).
const HUES = [205, 265, 12, 160, 330, 40, 290, 185];
export const hueOf = (movieId) => HUES[(Number(movieId) - 1 + HUES.length) % HUES.length];

// Booking status → what the user sees.
export const STATUS = {
  PAYMENT_PENDING: { label: "Awaiting payment", tone: "warn" },
  CONFIRMED: { label: "Confirmed", tone: "ok" },
  CANCELLED: { label: "Cancelled", tone: "muted" },
  EXPIRED: { label: "Expired", tone: "muted" },
  FAILED: { label: "Failed", tone: "bad" },
  REFUNDED: { label: "Refunded", tone: "muted" },
};

// One line about the money, from booking.status + booking.paymentStatus.
export function refundNote(b) {
  if (b.paymentStatus === "REFUND_PENDING") return "Refund in progress";
  if (b.paymentStatus === "REFUNDED") return "Refunded to your payment method";
  if (b.status === "CANCELLED" && !b.paymentStatus) return "Seats released before payment";
  if (b.status === "CANCELLED" && b.paymentStatus === "CREATED") return "Seats released before payment";
  if (b.status === "EXPIRED") return "Hold ran out before payment";
  return null;
}

// Colour of that line: green when money came back, amber while a refund is pending, grey otherwise.
export const noteTone = (b) => (b.paymentStatus === "REFUNDED" ? "ok" : b.paymentStatus === "REFUND_PENDING" ? "warn" : "muted");
