// The Routing view's wording and arithmetic: fees, column labels, the chart's
// scale. Pure functions, tested under plain Node (test/helpers.test.mjs).

// A fee in sats from millisatoshis, as precise as it needs to be: routing
// fees are often a fraction of a sat, so up to three decimals below 1,000
// sats ("0.626", "12.5"), whole sats above ("1,204").
// Numbers follow the browser's locale, as the rest of the dashboard writes
// them; tests pass one.
export function feeSats(msat, locale) {
  const sats = (Number(msat) || 0) / 1000;
  if (sats >= 1000) {
    return Math.round(sats).toLocaleString(locale);
  }
  return Number(sats.toFixed(3)).toLocaleString(locale, { maximumFractionDigits: 3 });
}

// "Sat" or "Sats" after a fee, as the dashboard writes the unit.
export function feeUnit(msat) {
  return Number(msat) === 1000 ? "Sat" : "Sats";
}

// How many decimals feeSats shows for a fee: the one rule for every place a
// fee appears, so the same fee never reads two ways.
export function feeDecimals(msat) {
  const text = feeSats(msat, "en-US");
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
}

// The effective fee rate of a forward, in parts per million of the amount
// sent on: "2,504 ppm". Empty when nothing was sent on.
export function feePpm(feeMsat, amtOutMsat, locale) {
  const out = Number(amtOutMsat) || 0;
  if (out <= 0) {
    return "";
  }
  return `${Math.round(((Number(feeMsat) || 0) / out) * 1e6).toLocaleString(locale)} ppm`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const two = (n) => String(n).padStart(2, "0");

// A column's name from its local date (y, m 0-11, d, h, wd), as the server
// gives it in the viewer's time zone: "Sat 12 Dec, 07:00 to 08:00" for an
// hour, "Sat 12 Dec" for a day, "Dec 2026" for a month.
export function bucketLabel(label, unit) {
  const l = label || {};
  const day = `${DAYS[l.wd]} ${l.d} ${MONTHS[l.m]}`;
  if (unit === "hour") {
    // The hour's real end, from the server: across a change, 01:00 to 03:00.
    const toH = l.toH === undefined ? (l.h + 1) % 24 : l.toH;
    const toMin = l.toMin || 0;
    const again = l.again ? " (again, as the clocks went back)" : "";
    return `${day}, ${two(l.h)}:${two(l.min || 0)} to ${two(toH)}:${two(toMin)}${again}`;
  }
  if (unit === "day") {
    return day;
  }
  return `${MONTHS[l.m]} ${l.y}`;
}

// The short label under a column, or "" for the columns left unlabelled so
// the labels don't crowd: every 6 hours, every day of a week, every 7th day
// of a month counting back from today, every month.
export function tickLabel(label, unit, index, count) {
  const l = label || {};
  if (unit === "hour") {
    return l.h % 6 === 0 ? `${two(l.h)}:00` : "";
  }
  if (unit === "day") {
    if (count <= 8) {
      return DAYS[l.wd];
    }
    return (count - 1 - index) % 7 === 0 ? `${l.d} ${MONTHS[l.m]}` : "";
  }
  // A year spans thirteen columns, so the first and last share a month name;
  // the edges carry the short year to tell them apart ("Dec '25", "Dec '26").
  if ((index === 0 || index === count - 1) && Number.isFinite(l.y)) {
    return `${MONTHS[l.m]} '${two(l.y % 100)}`;
  }
  return MONTHS[l.m];
}

// The chart's top: the largest column rounded up to a step that reads well
// (1, 2, 2.5 or 5 times a power of ten), so the one gridline carries a clean
// number and the tallest column nearly reaches it.
export function niceMax(value) {
  const v = Number(value) || 0;
  if (v <= 0) {
    return 0;
  }
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * p >= v) {
      return m * p;
    }
  }
  return 10 * p;
}

// The heading over the chart for the period's bucket size.
export function chartTitle(unit) {
  return { hour: "Earned per hour", day: "Earned per day", month: "Earned per month" }[unit] || "Earned";
}

// The period's name in a sentence: "in the last 30 days".
export function periodPhrase(period) {
  return {
    "24h": "in the last 24 hours",
    "7d": "in the last 7 days",
    "30d": "in the last 30 days",
    "1y": "in the last year",
  }[period] || "";
}
