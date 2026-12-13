// The Routing view's sums (utils/routing.js) and its reads of lnd's
// forwarding log (logic/routing.js), against a stub.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const Module = require("module");

process.env.NODE_PATH = path.join(__dirname, "..");
Module._initPaths();

const { buckets, normalize, peerMap, scidText, summarize } = require("utils/routing.js");
const { createRouting, cleanAlias } = require("logic/routing.js");

// 2026-12-13 15:30 local in UTC-6 (tz offset 360) = 21:30 UTC.
const NOW = Date.UTC(2026, 11, 13, 21, 30);
const TZ = 360;
const localMidnight = (y, m, d) => Date.UTC(y, m, d) + TZ * 60 * 1000;

test("periods are counted in the viewer's local time", () => {
  const week = buckets("7d", NOW, TZ);
  assert.equal(week.unit, "day");
  assert.equal(week.starts.length, 7);
  // Today, local, and the six days before.
  assert.equal(week.starts[6], localMidnight(2026, 11, 13));
  assert.equal(week.starts[0], localMidnight(2026, 11, 7));
  const day = buckets("24h", NOW, TZ);
  assert.equal(day.starts.length, 24);
  assert.equal(day.starts[23], Date.UTC(2026, 11, 13, 21));
  const year = buckets("1y", NOW, TZ);
  assert.equal(year.starts.length, 12);
  assert.equal(year.starts[11], localMidnight(2026, 11, 1));
  assert.equal(year.starts[0], localMidnight(2026, 0, 1));
  assert.throws(() => buckets("2w", NOW, TZ));
});

test("an event's amounts in millisatoshis, and when", () => {
  const e = normalize({ timestampNs: "1765661400123456789", chanIdIn: "1", chanIdOut: "2", amtIn: "50", amtOut: "49", amtInMsat: "50001", amtOutMsat: "49000", feeMsat: "1001" });
  assert.equal(e.time, 1765661400123);
  assert.equal(e.feeMsat, 1001);
  assert.equal(e.amtInMsat, 50001);
  // A node that gave whole sats only.
  const old = normalize({ timestamp: "1765661400", amtIn: "50", amtOut: "49", amtInMsat: "0", amtOutMsat: "0", feeMsat: "1000" });
  assert.equal(old.time, 1765661400000);
  assert.equal(old.amtInMsat, 50000);
});

test("channels map to peers by every scid a forward can name", () => {
  const map = peerMap(
    [{ chanId: "100", remotePubkey: "A", originalChanId: "90", aliasScids: ["16000000"], zeroConfConfirmedScid: "0" }],
    [{ chanId: "200", remotePubkey: "B", aliasScids: [], zeroConfConfirmedScid: "210" }]
  );
  assert.equal(map.get("100"), "A");
  assert.equal(map.get("90"), "A");
  assert.equal(map.get("16000000"), "A");
  assert.equal(map.get("200"), "B");
  assert.equal(map.get("210"), "B");
  assert.equal(map.get("0"), undefined);
  assert.equal(scidText(String((979919n << 40n) | (12n << 16n) | 1n)), "979919x12x1");
});

const ev = (minutesAgo, out, fee, amt = 100000, inn = "100") => ({
  timestampNs: `${(NOW - minutesAgo * 60000) * 1000000}`,
  chanIdIn: inn,
  chanIdOut: out,
  amtInMsat: String(amt + fee),
  amtOutMsat: String(amt),
  feeMsat: String(fee),
});

test("a period's totals, buckets, top peers and forwards", () => {
  const peers = new Map([["100", "A"], ["200", "B"], ["300", "C"]]);
  const events = [
    ev(10, "200", 1500), // today
    ev(30, "300", 500),
    ev(60 * 24, "200", 2000), // yesterday, same local time
    ev(60 * 24 * 8, "200", 9999), // outside 7 days
    ev(60, "999", 10), // a channel nobody knows any more
  ];
  const s = summarize(events, { period: "7d", nowMs: NOW, tzOffset: TZ, peerOf: (k) => peers.get(k) || "" });
  assert.deepEqual(s.totals, { forwards: 4, feeMsat: 4010, routedMsat: 400000 });
  assert.equal(s.buckets[6].forwards, 3);
  assert.equal(s.buckets[6].feeMsat, 2010);
  assert.equal(s.buckets[5].feeMsat, 2000);
  assert.equal(s.buckets.reduce((a, b) => a + b.forwards, 0), 4);
  // Fees go to the outgoing channel's peer: B earned most.
  assert.deepEqual(s.topPeers.map((p) => p.pubkey || p.scid), ["B", "C", "0x0x999"]);
  assert.equal(s.topPeers[0].feeMsat, 3500);
  // Newest first; the unknown channel keeps its scid.
  assert.equal(s.forwards[0].out.pubkey, "B");
  assert.equal(s.forwards[1].out.pubkey, "C");
  assert.equal(s.forwards[2].out.scid, "0x0x999");
  assert.equal(s.forwards[0].in.pubkey, "A");
});

test("an event exactly at a bucket's start is counted in it", () => {
  const start = localMidnight(2026, 11, 13);
  const s = summarize([{ ...ev(0, "200", 7), timestampNs: `${start * 1000000}` }], {
    period: "7d", nowMs: NOW, tzOffset: TZ, peerOf: () => "B",
  });
  assert.equal(s.buckets[6].forwards, 1);
  assert.equal(s.buckets[5].forwards, 0);
});

function stubLnd({ pages, aliases = {}, closed = [] }) {
  const calls = { reads: [], nodeInfo: 0 };
  return {
    calls,
    lnd: {
      getForwardingEvents: async (start, end, offset, max) => {
        calls.reads.push({ start, end, offset, max });
        const page = pages[calls.reads.length - 1] || [];
        return { forwardingEvents: page, lastOffsetIndex: String(offset + page.length) };
      },
      getOpenChannels: async () => [{ chanId: "100", remotePubkey: "A" }, { chanId: "200", remotePubkey: "B" }],
      getClosedChannels: async () => closed,
      getNodeInfo: async (pubkey) => {
        calls.nodeInfo += 1;
        return { node: { alias: aliases[pubkey] || "" } };
      },
    },
  };
}

test("the view pages through lnd's log, names peers, and pages its forwards", async () => {
  const many = Array.from({ length: 10000 }, (_, i) => ev(5 + i * 0.001, "200", 1));
  const { lnd, calls } = stubLnd({ pages: [many, [ev(1, "300", 5)]], aliases: { A: "Alice", B: "B‮ob" } });
  let clock = NOW;
  const routing = createRouting({ lnd: () => lnd, now: () => clock });
  const first = await routing.get({ period: "30d", tzOffset: TZ, offset: 0, limit: 2 });
  // Two reads: the first page was full, so it asked from where it ended.
  assert.equal(calls.reads.length, 2);
  assert.equal(calls.reads[1].offset, 10000);
  assert.equal(calls.reads[0].max, 10000);
  assert.equal(first.total, 10001);
  assert.equal(first.totals.forwards, 10001);
  assert.equal(first.forwards.length, 2);
  assert.equal(first.forwards[0].in.alias, "Alice");
  // A peer's bidirectional override is taken out of its alias.
  assert.equal(first.topPeers[0].alias, "Bob");
  assert.equal(first.capped, false);

  // The next page, within 30 s: no new reads, aliases remembered.
  const lookups = calls.nodeInfo;
  const second = await routing.get({ period: "30d", tzOffset: TZ, offset: 2, limit: 2 });
  assert.equal(calls.reads.length, 2);
  assert.equal(second.offset, 2);
  assert.equal(calls.nodeInfo, lookups);

  // After 30 s it reads again (the stub has nothing more: one read).
  clock += 31000;
  await routing.get({ period: "30d", tzOffset: TZ });
  assert.equal(calls.reads.length, 3);
});

test("the totals say when the period has more forwards than are read", async () => {
  const full = Array.from({ length: 10000 }, (_, i) => ev(5 + i * 0.0001, "200", 1));
  const { lnd } = stubLnd({ pages: Array.from({ length: 25 }, () => full) });
  const routing = createRouting({ lnd: () => lnd, now: () => NOW });
  const res = await routing.get({ period: "24h", tzOffset: TZ, limit: 0 });
  assert.equal(res.capped, true);
  assert.equal(res.totals.forwards, 200000);
  assert.deepEqual(res.forwards, []);
});

test("closed channels still name their peer", async () => {
  const { lnd } = stubLnd({ pages: [[ev(5, "500", 3)]], closed: [{ chanId: "500", remotePubkey: "Z" }], aliases: { Z: "Zed" } });
  const routing = createRouting({ lnd: () => lnd, now: () => NOW });
  const res = await routing.get({ period: "7d", tzOffset: TZ });
  assert.equal(res.forwards[0].out.pubkey, "Z");
  assert.equal(res.forwards[0].out.alias, "Zed");
  assert.equal(cleanAlias("  a\u0007b  "), "ab");
});
