// The Routing view's wording and arithmetic: fees, column labels, the chart's
// scale. Pure functions, tested under plain Node (test/helpers.test.mjs).

// A fee in sats from millisatoshis, as precise as it needs to be: routing
// fees are often a fraction of a sat, so up to three decimals below 1,000
// sats ("0.626", "12.5"), whole sats above ("1,204").
export function feeSats(msat) {
  const sats = (Number(msat) || 0) / 1000;
  if (sats >= 1000) {
    return Math.round(sats).toLocaleString("en-US");
  }
  return Number(sats.toFixed(3)).toLocaleString("en-US", { maximumFractionDigits: 3 });
}

// "Sat" or "Sats" after a fee, as the dashboard writes the unit.
export function feeUnit(msat) {
  return Number(msat) === 1000 ? "Sat" : "Sats";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// A bucket's name, in the viewer's local time: "14:00" for an hour,
// "Sat 12 Dec" for a day, "Dec 2026" for a month.
export function bucketLabel(startMs, unit) {
  const d = new Date(startMs);
  if (unit === "hour") {
    return `${String(d.getHours()).padStart(2, "0")}:00`;
  }
  if (unit === "day") {
    return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  }
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

// The short label under a column, or "" for the columns left unlabelled so
// the labels don't crowd: every hour label 6 hours apart, every day of a week,
// every 7th day of a month (counting back from today), every month.
export function tickLabel(startMs, unit, index, count) {
  const d = new Date(startMs);
  if (unit === "hour") {
    return d.getHours() % 6 === 0 ? `${String(d.getHours()).padStart(2, "0")}:00` : "";
  }
  if (unit === "day") {
    if (count <= 7) {
      return DAYS[d.getDay()];
    }
    return (count - 1 - index) % 7 === 0 ? `${d.getDate()} ${MONTHS[d.getMonth()]}` : "";
  }
  return MONTHS[d.getMonth()];
}

// The chart's top: the largest bucket rounded up to a step that reads well
// (1, 2 or 5 times a power of ten), so the one gridline carries a clean number.
export function niceMax(value) {
  const v = Number(value) || 0;
  if (v <= 0) {
    return 0;
  }
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 5, 10]) {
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
