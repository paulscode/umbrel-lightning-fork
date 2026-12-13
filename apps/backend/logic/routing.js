// The Routing view: what this node forwarded for other nodes over a period,
// and the fees it earned doing so. lnd keeps every forward in its log; this
// reads the period's in pages and sums each page as it comes
// (utils/routing.js), keeping only the newest forwards for the list, so a busy
// node's totals count every forward without holding them all.
//
// A period's answer is kept for a minute, per period and time zone, and a
// read already running is shared, so the page polling, the window and a
// second tab don't each read the log. A few answers are kept at most.

const { isPeriod, peerMap, createSummary } = require("utils/routing.js");

const PAGE = 10000; // events per read; lnd allows up to 50000
const KEEP = 5000; // newest forwards held for the list
const CACHE_MS = 60 * 1000;
const FRESH_MS = 5 * 1000; // a refresh asked for sooner still gets the kept answer
const CACHED = 12; // answers kept at most
const ALIAS_MS = 10 * 60 * 1000;

// A peer picks its own alias: shown as text only, without the control and
// format characters BOLT 1 bars from it (no bidirectional overrides).
function cleanAlias(alias) {
  return String(alias || "")
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\u2028\u2029]/gu, "")
    .trim();
}

// lnd is required when first used, so tests can run without the gRPC module.
function createRouting({ lnd = () => require("services/lnd.js"), now = () => Date.now() } = {}) {
  const cache = new Map(); // period|tz -> { at, data }
  const running = new Map(); // period|tz -> promise
  const aliases = new Map(); // pubkey -> { at, alias }

  async function read(periodName, tz) {
    const nowMs = now();
    // Without the channels, peers can't be named: the answer is still
    // given, but not kept, so the next ask tries again.
    let named = true;
    const [open, closed] = await Promise.all([
      lnd().getOpenChannels().catch(() => { named = false; return []; }),
      lnd().getClosedChannels().catch(() => { named = false; return []; }),
    ]);
    const peers = peerMap(open, closed);
    const summary = createSummary({
      period: periodName,
      nowMs,
      tz,
      keep: KEEP,
      peerOf: (scid) => peers.get(scid) || "",
    });
    const { start } = summary.result();
    // lnd's index offset counts from the start time, which stays fixed
    // across the pages, so none is skipped or read twice.
    let offset = 0;
    for (;;) {
      const res = await lnd().getForwardingEvents(Math.floor(start / 1000), Math.ceil(nowMs / 1000), offset, PAGE);
      const page = (res && res.forwardingEvents) || [];
      for (const e of page) {
        summary.add(e);
      }
      if (page.length < PAGE) {
        break;
      }
      offset = Number(res.lastOffsetIndex) || offset + page.length;
    }
    return { ...summary.result(), named };
  }

  function remember(key, data) {
    const t = now();
    for (const [k, v] of cache) {
      if (t - v.at >= CACHE_MS) {
        cache.delete(k);
      }
    }
    // Deleted first, so the newest answer is the last to be dropped.
    cache.delete(key);
    cache.set(key, { at: t, data });
    while (cache.size > CACHED) {
      cache.delete(cache.keys().next().value);
    }
  }

  function period(periodName, tz, fresh) {
    const key = `${periodName}|${tz}`;
    const hit = cache.get(key);
    const age = hit ? now() - hit.at : Infinity;
    if (hit && age < (fresh ? FRESH_MS : CACHE_MS)) {
      return Promise.resolve(hit.data);
    }
    if (running.has(key)) {
      return running.get(key);
    }
    const p = read(periodName, tz)
      .then((data) => {
        if (data.named) {
          remember(key, data);
        }
        return data;
      })
      .finally(() => running.delete(key));
    running.set(key, p);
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

  // The view's answer: the period's totals, columns and top peers, and the
  // forwards before `before` (ns, a string; all when absent), newest first, `limit` of
  // them, each peer with its alias. `listed` is how many of the period's
  // newest forwards can be listed at all.
  async function get({ period: periodName = "30d", tz = "UTC", before, limit = 25, fresh = false } = {}) {
    if (!isPeriod(periodName)) {
      throw new Error(`Unknown period: ${periodName}`);
    }
    const data = await period(periodName, tz, fresh);
    // The cursor is the last listed forward's time in nanoseconds, as lnd
    // records it: two forwards rarely share one, where a millisecond could.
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
      period: data.period,
      unit: data.unit,
      start: data.start,
      end: data.end,
      totals: data.totals,
      buckets: data.buckets,
      topPeers: data.topPeers.map(named),
      forwards: page.map((f) => ({ ...f, in: named(f.in), out: named(f.out) })),
      more: after.length > page.length,
      listed: data.forwards.length,
    };
  }

  return { get };
}

module.exports = { createRouting, cleanAlias };
