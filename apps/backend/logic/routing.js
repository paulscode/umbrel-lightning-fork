// The Routing view: what this node forwarded for other nodes over a period,
// and the fees it earned doing so. lnd keeps every forward in its log; this
// reads the period's in pages, names each channel's peer, and sums it up
// (utils/routing.js). A period's answer is kept for 30 seconds, so paging
// through its forwards, or the page asking again, costs no new reads.

const { PERIODS, peerMap, summarize, buckets } = require("utils/routing.js");

const PAGE = 10000; // events per read; lnd allows up to 50000
const CAP = 200000; // events per period at most; past it the totals say so
const CACHE_MS = 30 * 1000;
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
  const cache = new Map(); // period:tz -> { at, data }
  const aliases = new Map(); // pubkey -> { at, alias }

  async function readEvents(startSec, endSec) {
    const events = [];
    let offset = 0;
    for (;;) {
      const res = await lnd().getForwardingEvents(startSec, endSec, offset, PAGE);
      const page = (res && res.forwardingEvents) || [];
      events.push(...page);
      if (page.length < PAGE || events.length >= CAP) {
        return { events: events.slice(0, CAP), capped: events.length >= CAP && page.length === PAGE };
      }
      offset = Number(res.lastOffsetIndex) || offset + page.length;
    }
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
    return alias;
  }

  async function period(periodName, tzOffset) {
    const key = `${periodName}:${tzOffset}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < CACHE_MS) {
      return hit.data;
    }
    const nowMs = now();
    const { starts } = buckets(periodName, nowMs, tzOffset);
    const [{ events, capped }, open, closed] = await Promise.all([
      readEvents(Math.floor(starts[0] / 1000), Math.ceil(nowMs / 1000)),
      lnd().getOpenChannels().catch(() => []),
      lnd().getClosedChannels().catch(() => []),
    ]);
    const peers = peerMap(open, closed);
    const data = summarize(events, {
      period: periodName,
      nowMs,
      tzOffset,
      peerOf: (scid) => peers.get(scid) || "",
    });
    data.capped = capped;
    cache.set(key, { at: now(), data });
    return data;
  }

  // The view's answer: the period's totals, buckets and top peers, and one
  // page of its forwards, newest first, each peer with its alias.
  async function get({ period: periodName = "30d", tzOffset = 0, offset = 0, limit = 25 } = {}) {
    if (!PERIODS[periodName]) {
      throw new Error(`Unknown period: ${periodName}`);
    }
    const data = await period(periodName, tzOffset);
    const page = data.forwards.slice(offset, offset + limit);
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
      capped: data.capped,
      buckets: data.buckets,
      topPeers: data.topPeers.map(named),
      forwards: page.map((f) => ({ ...f, in: named(f.in), out: named(f.out) })),
      offset,
      total: data.forwards.length,
    };
  }

  return { get };
}

module.exports = { createRouting, cleanAlias };
