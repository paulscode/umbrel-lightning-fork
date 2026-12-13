// Routing history: the payments other nodes sent through this node's channels
// (lnd's forwarding log), summed over a period for the Routing view. Pure
// functions; logic/routing.js reads lnd and caches.
//
// The log is read once per period, whatever the viewer's zone, into
// 15-minute bins of UTC (every zone's offset is a whole number of quarter
// hours), and each viewer's columns are built from the bins: the read is the
// costly part, and it doesn't depend on the zone.
//
// A period is rolling, as lncli feereport and other tools count it: the last
// 24 hours, 7, 30 or 365 days up to now. Its columns are whole hours, days or
// months in the viewer's time zone (an IANA name, so daylight saving changes
// fall where they do), with the first one cut to the period's start. Each
// column carries its own local date for its label.

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

const PERIODS = {
  "24h": { unit: "hour", span: DAY },
  "7d": { unit: "day", span: 7 * DAY },
  "30d": { unit: "day", span: 30 * DAY },
  "1y": { unit: "month", span: 365 * DAY },
};

function isPeriod(name) {
  return Object.prototype.hasOwnProperty.call(PERIODS, name);
}

// The canonical name of a time zone this server knows ("europe/berlin" and
// "Europe/Berlin" are one zone), or "" for one it doesn't: one name, one
// cache entry.
function canonicalZone(tz) {
  if (typeof tz !== "string" || !tz || tz.length > 64) {
    return "";
  }
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone || "";
    // Named zones only: newer Node also takes offsets like "+05:37", which
    // would put columns off the quarter hours the log's bins fall on.
    return /^[A-Za-z]/.test(name) ? name : "";
  } catch (error) {
    return "";
  }
}

function isZone(tz) {
  return canonicalZone(tz) !== "";
}

const formats = new Map();
function format(tz) {
  if (!formats.has(tz)) {
    formats.set(
      tz,
      new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        weekday: "short",
        hourCycle: "h23",
      })
    );
  }
  return formats.get(tz);
}

const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// The local wall time of an instant: year, month (0-11), day, hour, minute,
// weekday (0 Sunday).
function localParts(ms, tz) {
  const p = {};
  for (const { type, value } of format(tz).formatToParts(new Date(ms))) {
    p[type] = value;
  }
  return {
    y: Number(p.year),
    m: Number(p.month) - 1,
    d: Number(p.day),
    h: Number(p.hour) % 24,
    min: Number(p.minute),
    wd: WEEKDAYS[p.weekday],
  };
}

// The instant a local wall time falls at in tz. Twice round, so it lands on
// the right side of a daylight saving change. A time a change skips (Chile
// and Cuba skip midnight) comes out as the first time after it, as clocks
// show it: the moment the clocks jump.
function zonedTime(y, m, d, h, tz) {
  const wall = Date.UTC(y, m, d, h);
  let t = wall;
  for (let i = 0; i < 2; i++) {
    const p = localParts(t, tz);
    const offset = Date.UTC(p.y, p.m, p.d, p.h, p.min) - t;
    t = wall - offset;
  }
  const p = localParts(t, tz);
  const got = Date.UTC(p.y, p.m, p.d, p.h, p.min);
  if (got < wall) {
    t += wall - got;
  }
  return t;
}

// The start of the hour, day or month holding an instant, in tz, and the
// start of the next one.
function unitStart(ms, unit, tz) {
  const p = localParts(ms, tz);
  if (unit === "hour") {
    // Back to the hour on the clock, by arithmetic: offsets are whole
    // minutes, so this is exact, and in a repeated hour it stays in the
    // copy the instant is in.
    return ms - p.min * 60 * 1000 - (ms % (60 * 1000));
  }
  if (unit === "day") {
    return zonedTime(p.y, p.m, p.d, 0, tz);
  }
  return zonedTime(p.y, p.m, 1, 0, tz);
}

function nextStart(start, unit, tz) {
  const p = localParts(start, tz);
  if (unit === "hour") {
    // Local hours line up with absolute ones across a change of an hour
    // (the repeated hour is two columns, the skipped one none). A change of
    // half an hour (Lord Howe) puts the next one off the hour: it runs on
    // to the next whole hour.
    const next = start + HOUR;
    const q = localParts(next, tz);
    return q.min ? next + (60 - q.min) * 60 * 1000 : next;
  }
  if (unit === "day") {
    return zonedTime(p.y, p.m, p.d + 1, 0, tz);
  }
  return zonedTime(p.y, p.m + 1, 1, 0, tz);
}

// A period's columns, oldest first: each with its start and end (the first
// starts at the period's start, the last ends now) and its local date.
function buckets(period, nowMs, tz) {
  if (!isPeriod(period)) {
    throw new Error(`unknown period ${period}`);
  }
  const { unit, span } = PERIODS[period];
  const start = nowMs - span;
  const rows = [];
  let s = unitStart(start, unit, tz);
  // At most 400 columns (a year of days would be 366): a guard, not a limit
  // any period reaches.
  while (s <= nowMs && rows.length < 400) {
    const n = Math.max(nextStart(s, unit, tz), s + HOUR);
    const p = localParts(s, tz);
    const q = localParts(n, tz);
    const prev = rows[rows.length - 1];
    rows.push({
      start: Math.max(s, start),
      end: Math.min(n, nowMs),
      // The column's local start, and for hours its local end: across a
      // change an hour ends at 03:00, or 02:30, not at h+1. `again` marks
      // the second copy of an hour the clocks went back over.
      label: {
        y: p.y,
        m: p.m,
        d: p.d,
        h: p.h,
        min: p.min,
        wd: p.wd,
        toH: q.h,
        toMin: q.min,
        again: Boolean(prev && unit === "hour" && prev.label.d === p.d && prev.label.h === p.h),
      },
    });
    s = n;
  }
  return { unit, start, end: nowMs, rows };
}

const num = (v) => Number(v) || 0;

// One forwarding event as numbers: when (ms), the channels by their short
// channel ids as strings, and the amounts in millisatoshis. Nodes before
// the msat fields gave whole sats only.
function normalize(e) {
  const f = (camel, snake) => (e ? (e[camel] !== undefined ? e[camel] : e[snake]) : undefined);
  let ns = String(f("timestampNs", "timestamp_ns") || "");
  if (!/^[1-9][0-9]{6,}$/.test(ns)) {
    ns = `${Math.max(0, Math.floor(num(f("timestamp", "timestamp"))))}000000000`;
  }
  const ms = Number(ns.slice(0, -6));
  const msat = (camelMsat, snakeMsat, camelSat, snakeSat) => {
    const v = f(camelMsat, snakeMsat);
    return String(v || "0") !== "0" ? num(v) : num(f(camelSat, snakeSat)) * 1000;
  };
  return {
    time: ms,
    ns,
    chanIn: String(f("chanIdIn", "chan_id_in") || ""),
    chanOut: String(f("chanIdOut", "chan_id_out") || ""),
    amtInMsat: msat("amtInMsat", "amt_in_msat", "amtIn", "amt_in"),
    amtOutMsat: msat("amtOutMsat", "amt_out_msat", "amtOut", "amt_out"),
    feeMsat: msat("feeMsat", "fee_msat", "fee", "fee"),
  };
}

// Which peer each short channel id belongs to, from the open and closed
// channels: their own scid, the first one of a resized channel, and the alias
// and confirmed scids a forward may have named instead. A closed channel that
// had been resized more than once keeps only its last scid here (its close
// summary names no earlier one), so a forward over a middle one shows as
// "Channel <scid>".
function peerMap(openChannels, closedChannels) {
  const map = new Map();
  const add = (scid, pubkey) => {
    const k = String(scid || "");
    if (k && k !== "0" && pubkey && !map.has(k)) {
      map.set(k, pubkey);
    }
  };
  for (const c of [...(openChannels || []), ...(closedChannels || [])]) {
    const pubkey = c && c.remotePubkey;
    add(c.chanId, pubkey);
    add(c.originalChanId, pubkey);
    add(c.zeroConfConfirmedScid, pubkey);
    for (const a of c.aliasScids || []) {
      add(a, pubkey);
    }
  }
  return map;
}

// A short channel id as people read it: block x transaction x output.
// Remembered: a node has few channels and many forwards over each.
const scidTexts = new Map();
function scidText(scid) {
  const k = String(scid || "");
  let text = scidTexts.get(k);
  if (text === undefined) {
    try {
      const v = BigInt(k);
      text = `${v >> 40n}x${(v >> 16n) & 0xffffffn}x${v & 0xffffn}`;
    } catch (error) {
      text = k;
    }
    if (scidTexts.size > 10000) {
      scidTexts.clear();
    }
    scidTexts.set(k, text);
  }
  return text;
}

const BIN = 15 * 60 * 1000;

// Sums the forwards between start and end as they are read, oldest first,
// page by page, independent of any time zone: 15-minute bins, totals, peers;
// only the newest `keep` forwards are held for the list. `peerOf(scid)` names
// a channel's peer (its public key) or returns "".
function createLog({ start, end, peerOf, keep = 5000, top = 5 }) {
  const bins = new Map(); // bin start (ms) -> sums
  const totals = { forwards: 0, feeMsat: 0, routedMsat: 0 };
  const byPeer = new Map();
  let recent = [];

  function add(raw) {
    const e = normalize(raw);
    if (e.time < start || e.time > end) {
      return;
    }
    totals.forwards += 1;
    totals.feeMsat += e.feeMsat;
    totals.routedMsat += e.amtOutMsat;
    const k = Math.floor(e.time / BIN) * BIN;
    const bin = bins.get(k) || { start: k, forwards: 0, feeMsat: 0, routedMsat: 0 };
    bin.forwards += 1;
    bin.feeMsat += e.feeMsat;
    bin.routedMsat += e.amtOutMsat;
    bins.set(k, bin);

    const inPeer = peerOf(e.chanIn) || "";
    const outPeer = peerOf(e.chanOut) || "";
    // The fee is the outgoing channel's: its policy set it.
    const key = outPeer || `scid:${e.chanOut}`;
    const p = byPeer.get(key) || { pubkey: outPeer, scid: outPeer ? "" : scidText(e.chanOut), forwards: 0, feeMsat: 0, routedMsat: 0 };
    p.forwards += 1;
    p.feeMsat += e.feeMsat;
    p.routedMsat += e.amtOutMsat;
    byPeer.set(key, p);

    recent.push({
      time: e.time,
      ns: e.ns,
      in: { pubkey: inPeer, scid: scidText(e.chanIn) },
      out: { pubkey: outPeer, scid: scidText(e.chanOut) },
      amtInMsat: e.amtInMsat,
      amtOutMsat: e.amtOutMsat,
      feeMsat: e.feeMsat,
    });
    // Trimmed in batches, not on every event.
    if (recent.length >= keep * 2) {
      recent = recent.slice(-keep);
    }
  }

  function result() {
    const forwards = recent.slice(-keep).sort((a, b) => (BigInt(b.ns) > BigInt(a.ns) ? 1 : BigInt(b.ns) < BigInt(a.ns) ? -1 : 0));
    const topPeers = [...byPeer.values()]
      .sort((a, b) => b.feeMsat - a.feeMsat || b.forwards - a.forwards || b.routedMsat - a.routedMsat)
      .slice(0, top);
    const sorted = [...bins.values()].sort((a, b) => a.start - b.start);
    return { start, end, totals, bins: sorted, topPeers, forwards };
  }

  return { add, result };
}

// A period's columns in a time zone, from a log read for that period: each
// bin goes to the last column that starts at or before it. Column starts
// fall on quarter hours in every zone, except the first, which starts with
// the period, so a bin is never split. A column with no length (now exactly
// on a boundary) is left out.
function columns(log, period, tz) {
  const { unit, rows } = buckets(period, log.end, tz);
  const cols = rows
    .filter((r, i) => r.end > r.start || i === 0)
    .map((r) => ({ ...r, forwards: 0, feeMsat: 0, routedMsat: 0 }));
  let c = 0;
  for (const bin of log.bins) {
    while (c + 1 < cols.length && cols[c + 1].start <= bin.start) {
      c += 1;
    }
    cols[c].forwards += bin.forwards;
    cols[c].feeMsat += bin.feeMsat;
    cols[c].routedMsat += bin.routedMsat;
  }
  return { unit, buckets: cols };
}

// A period's whole summary in one go, for a list of events (tests, and any
// caller with the events at hand).
function summarize(events, { period, nowMs, tz, peerOf, keep = 5000, top = 5 }) {
  const log = createLog({ start: nowMs - PERIODS[period].span, end: nowMs, peerOf, keep, top });
  for (const e of events || []) {
    log.add(e);
  }
  const r = log.result();
  const { unit, buckets: cols } = columns(r, period, tz);
  return { period, unit, start: r.start, end: r.end, totals: r.totals, buckets: cols, topPeers: r.topPeers, forwards: r.forwards };
}

module.exports = { PERIODS, isPeriod, isZone, canonicalZone, localParts, zonedTime, buckets, normalize, peerMap, scidText, createLog, columns, summarize };
