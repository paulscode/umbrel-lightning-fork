// The Routing view: what this node forwarded for other nodes over a period,
// and the fees it earned doing so. lnd keeps every forward in its log; this
// reads the period's in pages and sums each page as it comes
// (utils/routing.js), keeping only the newest forwards for the list, so a busy
// node's totals count every forward without holding them all.
//
// The log is read once per period, whatever the viewer's time zone, and
// each viewer's columns are built from that read. One read runs at a time
// per lane (the year, and the rest) in the whole process, so many viewers,
// or a script, can't start many at once. An answer is kept for a minute (ten seconds when the channels
// couldn't be listed, so peers get their names back soon), and a read
// already running or waiting is shared.

const { isPeriod, PERIODS, peerMap, createLog, columns } = require("utils/routing.js");

const PAGE = 5000; // events per read
const MAX_PAGES = 4000; // 20 million forwards: a guard, not a limit reached
const KEEP = 5000; // newest forwards held for the list
const CACHE_MS = 60 * 1000;
const UNNAMED_MS = 10 * 1000;
const FRESH_MS = 5 * 1000; // a refresh asked for sooner still gets the kept answer
// The Summary card asks for totals only (limit 0) every five minutes: a kept
// answer up to this old serves it, so a busy node's log isn't reread each time.
const TOTALS_MS = 6 * 60 * 1000;
const ALIAS_MS = 10 * 60 * 1000;
const PAGE_MS = 60 * 1000; // a read of one page that takes longer fails

// A peer picks its own alias: shown as text only, without the control and
// format characters BOLT 1 bars from it (no bidirectional overrides).
function cleanAlias(alias) {
  return String(alias || "")
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\u2028\u2029]/gu, "")
    .trim();
}

// lnd is required when first used, so tests can run without the gRPC module.
function createRouting({ lnd = () => require("services/lnd.js"), now = () => Date.now() } = {}) {
  const cache = new Map(); // period -> { at, data }
  const running = new Map(); // period -> promise
  const aliases = new Map(); // pubkey -> { at, alias }
  // One read at a time per lane: the year in its own, so the Summary card's
  // 30 days and the shorter periods don't wait behind a long read of a year.
  const lanes = { long: Promise.resolve(), short: Promise.resolve() };

  // A page that lnd doesn't answer within PAGE_MS fails the read, rather than
  // holding its lane for good. The call carries the same gRPC deadline, which
  // ends it in lnd too; this timer also covers a connection that never opens.
  const withDeadline = (p) => {
    let timer;
    return Promise.race([
      p,
      new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error("The node took too long to read its forwarding log.")), PAGE_MS);
      }),
    ]).finally(() => clearTimeout(timer));
  };

  const yieldTurn = () => new Promise((resolve) => setImmediate(resolve));

  // A forward's time in nanoseconds, as a BigInt.
  const nsOf = (e) => {
    const ns = String(e.timestamp_ns || e.timestampNs || "");
    return /^[0-9]+$/.test(ns) && ns !== "0" ? BigInt(ns) : BigInt(Number(e.timestamp || 0)) * 1000000000n;
  };

  // The seconds part of a forward's nanosecond time.
  const secondOf = (e) => {
    const ns = String(e.timestamp_ns || e.timestampNs || "");
    return ns.length > 9 ? Number(ns.slice(0, -9)) : Number(e.timestamp || 0);
  };

  async function read(periodName) {
    const nowMs = now();
    const start = nowMs - PERIODS[periodName].span;
    // Without the channels, peers can't be named: the answer is still
    // given, and kept only briefly.
    let named = true;
    const [open, closed] = await Promise.all([
      lnd().getOpenChannels().catch(() => { named = false; return []; }),
      lnd().getClosedChannels().catch(() => { named = false; return []; }),
    ]);
    const peers = peerMap(open, closed);
    const log = createLog({ start, end: nowMs, keep: KEEP, peerOf: (scid) => peers.get(scid) || "" });
    // lnd skips index_offset records from start_time on every call, so the
    // start moves up to the last forward's second and the offset counts only
    // the forwards already read in that second: each page costs its own
    // length, not everything before it.
    const endSec = Math.ceil(nowMs / 1000);
    let fromSec = Math.floor(start / 1000);
    let skip = 0;
    let lastNs = -1n; // the newest forward read so far
    for (let pages = 0; pages < MAX_PAGES; pages++) {
      const res = await withDeadline(lnd().getForwardingEvents(fromSec, endSec, skip, PAGE, { raw: true, deadlineMs: PAGE_MS }));
      const page = (res && (res.forwarding_events || res.forwardingEvents)) || [];
      // A page that ends no later than the last one read is the log
      // answering what it already gave: stop rather than count it again.
      const pageEnd = page.length ? nsOf(page[page.length - 1]) : lastNs;
      if (page.length && pageEnd <= lastNs) {
        break;
      }
      for (const e of page) {
        log.add(e);
      }
      lastNs = pageEnd;
      if (page.length < PAGE) {
        break;
      }
      const lastSec = secondOf(page[page.length - 1]);
      let inLast = 0;
      for (let k = page.length - 1; k >= 0 && secondOf(page[k]) === lastSec; k--) {
        inLast += 1;
      }
      const nextSkip = lastSec === fromSec ? skip + inLast : inLast;
      if (!(lastSec > fromSec || nextSkip > skip)) {
        break; // the log answered the same page again: stop rather than spin
      }
      fromSec = lastSec;
      skip = nextSkip;
      await yieldTurn();
    }
    return { ...log.result(), named };
  }

  function period(periodName, fresh, totalsOnly) {
    const hit = cache.get(periodName);
    const age = hit ? now() - hit.at : Infinity;
    // Totals need no peer names, so an answer read before the channels were
    // listed serves them as long as any other.
    const ttl = totalsOnly ? TOTALS_MS : hit && !hit.data.named ? UNNAMED_MS : CACHE_MS;
    if (hit && age < (fresh ? Math.min(FRESH_MS, ttl) : ttl)) {
      return Promise.resolve(hit.data);
    }
    if (running.has(periodName)) {
      return running.get(periodName);
    }
    const lane = periodName === "1y" ? "long" : "short";
    const p = (lanes[lane] = lanes[lane].catch(() => {}).then(() => read(periodName)))
      .then((data) => {
        cache.set(periodName, { at: now(), data });
        return data;
      })
      .finally(() => running.delete(periodName));
    running.set(periodName, p);
    return p;
  }

  // A peer's alias, kept for ten minutes; "" when the node doesn't know one.
  async function aliasOf(pubkey) {
    const hit = aliases.get(pubkey);
    if (hit && now() - hit.at < ALIAS_MS) {
      return hit.alias;
    }
    let alias = "";
    try {
      const info = await lnd().getNodeInfo(pubkey, false);
      alias = cleanAlias((info && info.node && info.node.alias) || "");
    } catch (error) {
      alias = "";
    }
    aliases.set(pubkey, { at: now(), alias });
    if (aliases.size > 2000) {
      aliases.delete(aliases.keys().next().value);
    }
    return alias;
  }

  // The view's answer: the period's totals, its columns in the viewer's
  // zone, top peers, and the forwards before `before` (ns, a string; all when
  // absent), newest first, `limit` of them, each peer with its alias.
  // `listed` is how many of the period's newest forwards can be listed.
  async function get({ period: periodName = "30d", tz = "UTC", before, limit = 25, fresh = false } = {}) {
    if (!isPeriod(periodName)) {
      throw new Error(`Unknown period: ${periodName}`);
    }
    const data = await period(periodName, fresh, limit === 0);
    const { unit, buckets } = columns(data, periodName, tz);
    // The cursor is the last listed forward's time in nanoseconds, as lnd
    // records it: no two forwards in the log share one.
    const after = before === undefined ? data.forwards : data.forwards.filter((f) => BigInt(f.ns) < BigInt(before));
    const page = after.slice(0, limit);
    const keys = new Set();
    for (const f of page) {
      keys.add(f.in.pubkey);
      keys.add(f.out.pubkey);
    }
    for (const p of data.topPeers) {
      keys.add(p.pubkey);
    }
    keys.delete("");
    const names = {};
    await Promise.all([...keys].map(async (k) => { names[k] = await aliasOf(k); }));
    const named = (peer) => ({ ...peer, alias: peer.pubkey ? names[peer.pubkey] || "" : "" });
    return {
      period: periodName,
      unit,
      tz,
      start: data.start,
      end: data.end,
      totals: data.totals,
      buckets,
      topPeers: data.topPeers.map(named),
      forwards: page.map((f) => ({ ...f, in: named(f.in), out: named(f.out) })),
      more: after.length > page.length,
      listed: data.forwards.length,
    };
  }

  return { get };
}

module.exports = { createRouting, cleanAlias };
