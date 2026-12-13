// Routing history: the payments other nodes sent through this node's channels
// (lnd's forwarding log), summed over a period for the Routing view. Pure
// functions; logic/routing.js fetches and caches.
//
// Periods are counted in the viewer's local time, from tzOffset (minutes, as
// the browser's Date.getTimezoneOffset gives it): "7 days" is today and the six
// days before, so the columns line up with the dates people read. A daylight
// saving change inside the period shifts the older buckets by its hour.

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

const PERIODS = {
  "24h": { unit: "hour", count: 24 },
  "7d": { unit: "day", count: 7 },
  "30d": { unit: "day", count: 30 },
  "1y": { unit: "month", count: 12 },
};

// The bucket starts for a period ending now, oldest first, as UTC
// milliseconds, plus where the last one ends.
function buckets(period, nowMs, tzOffset) {
  const spec = PERIODS[period];
  if (!spec) {
    throw new Error(`unknown period ${period}`);
  }
  const shift = -(Number(tzOffset) || 0) * 60 * 1000; // UTC to local
  const local = new Date(nowMs + shift); // read with getUTC*: local fields
  const starts = [];
  for (let i = spec.count - 1; i >= 0; i--) {
    let startLocal;
    if (spec.unit === "hour") {
      startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), local.getUTCHours() - i);
    } else if (spec.unit === "day") {
      startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - i);
    } else {
      startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - i, 1);
    }
    starts.push(startLocal - shift);
  }
  return { unit: spec.unit, starts, end: nowMs };
}

const num = (v) => Number(v) || 0;

// One forwarding event as numbers: when (ms), the channels by their short
// channel ids as strings, and the amounts in millisatoshis. Nodes before
// the msat fields gave whole sats only.
function normalize(e) {
  const ns = String((e && e.timestampNs) || "");
  const ms = ns.length > 6 ? Number(ns.slice(0, -6)) : num(e && e.timestamp) * 1000;
  const amtIn = e && e.amtInMsat !== undefined && String(e.amtInMsat) !== "0" ? num(e.amtInMsat) : num(e && e.amtIn) * 1000;
  const amtOut = e && e.amtOutMsat !== undefined && String(e.amtOutMsat) !== "0" ? num(e.amtOutMsat) : num(e && e.amtOut) * 1000;
  const fee = e && e.feeMsat !== undefined ? num(e.feeMsat) : num(e && e.fee) * 1000;
  return {
    time: ms,
    chanIn: String((e && e.chanIdIn) || ""),
    chanOut: String((e && e.chanIdOut) || ""),
    amtInMsat: amtIn,
    amtOutMsat: amtOut,
    feeMsat: fee,
  };
}

// Which peer each short channel id belongs to, from the open and closed
// channels: their own scid, the first one of a resized channel, and the alias
// and confirmed scids a forward may have named instead.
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
function scidText(scid) {
  try {
    const v = BigInt(String(scid));
    return `${v >> 40n}x${(v >> 16n) & 0xffffffn}x${v & 0xffffn}`;
  } catch (error) {
    return String(scid || "");
  }
}

// The period's totals, its buckets, the outgoing peers that earned the most,
// and every forward newest first. `peerOf(scid)` names a channel's peer
// (its public key) or returns "" when the channel isn't known.
function summarize(events, { period, nowMs, tzOffset, peerOf, top = 5 }) {
  const { unit, starts, end } = buckets(period, nowMs, tzOffset);
  const rows = starts.map((start, i) => ({
    start,
    end: i + 1 < starts.length ? starts[i + 1] : end,
    forwards: 0,
    feeMsat: 0,
    routedMsat: 0,
  }));
  const totals = { forwards: 0, feeMsat: 0, routedMsat: 0 };
  const byPeer = new Map();
  const forwards = [];
  for (const raw of events || []) {
    const e = normalize(raw);
    if (e.time < starts[0] || e.time > end) {
      continue;
    }
    totals.forwards += 1;
    totals.feeMsat += e.feeMsat;
    totals.routedMsat += e.amtOutMsat;
    // The last bucket whose start is at or before the event.
    let b = rows.length - 1;
    while (b > 0 && rows[b].start > e.time) {
      b -= 1;
    }
    rows[b].forwards += 1;
    rows[b].feeMsat += e.feeMsat;
    rows[b].routedMsat += e.amtOutMsat;

    const inPeer = peerOf(e.chanIn) || "";
    const outPeer = peerOf(e.chanOut) || "";
    // The fee is the outgoing channel's: its policy set it.
    const key = outPeer || `scid:${e.chanOut}`;
    const p = byPeer.get(key) || { pubkey: outPeer, scid: outPeer ? "" : scidText(e.chanOut), forwards: 0, feeMsat: 0, routedMsat: 0 };
    p.forwards += 1;
    p.feeMsat += e.feeMsat;
    p.routedMsat += e.amtOutMsat;
    byPeer.set(key, p);

    forwards.push({
      time: e.time,
      in: { pubkey: inPeer, scid: scidText(e.chanIn) },
      out: { pubkey: outPeer, scid: scidText(e.chanOut) },
      amtInMsat: e.amtInMsat,
      amtOutMsat: e.amtOutMsat,
      feeMsat: e.feeMsat,
    });
  }
  forwards.sort((a, b) => b.time - a.time);
  const topPeers = [...byPeer.values()]
    .sort((a, b) => b.feeMsat - a.feeMsat || b.forwards - a.forwards || b.routedMsat - a.routedMsat)
    .slice(0, top);
  return { period, unit, start: starts[0], end, totals, buckets: rows, topPeers, forwards };
}

module.exports = { PERIODS, buckets, normalize, peerMap, scidText, summarize };
