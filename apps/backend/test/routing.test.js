// The Routing view's sums (utils/routing.js) and its reads of lnd's
// forwarding log (logic/routing.js), against a stub.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const Module = require("module");

process.env.NODE_PATH = path.join(__dirname, "..");
Module._initPaths();

const { buckets, isPeriod, isZone, normalize, peerMap, scidText, summarize } = require("utils/routing.js");
const { createRouting, cleanAlias } = require("logic/routing.js");

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
// 2026-12-13 15:30 in Chicago (UTC-6) = 21:30 UTC.
const NOW = Date.UTC(2026, 11, 13, 21, 30);
const TZ = "America/Chicago";
const labels = (rows) => rows.map((r) => `${r.label.m + 1}/${r.label.d}`);

test("a period is rolling, with whole local columns and the first cut to its start", () => {
  const week = buckets("7d", NOW, TZ);
  assert.equal(week.unit, "day");
  assert.equal(week.start, NOW - 7 * DAY);
  // 6 Dec 15:30 to now: a part of the 6th, and the 7th to the 13th.
  assert.deepEqual(labels(week.rows), ["12/6", "12/7", "12/8", "12/9", "12/10", "12/11", "12/12", "12/13"]);
  assert.equal(week.rows[0].start, NOW - 7 * DAY);
  assert.equal(week.rows[1].start, Date.UTC(2026, 11, 7, 6)); // local midnight
  assert.equal(week.rows[7].end, NOW);
  const day = buckets("24h", NOW, TZ);
  assert.equal(day.rows.length, 25);
  assert.equal(day.rows[24].label.h, 15);
  const year = buckets("1y", NOW, TZ);
  assert.equal(year.start, NOW - 365 * DAY);
  assert.equal(year.rows.length, 13);
  assert.throws(() => buckets("toString", NOW, TZ));
});

test("daylight saving changes keep every date and month where it is", () => {
  // Chicago springs forward on 8 March 2026: 30 days to 20 March.
  const march = buckets("30d", Date.UTC(2026, 2, 20, 17), TZ);
  const ls = labels(march.rows);
  assert.ok(ls.includes("3/8"));
  assert.equal(new Set(ls).size, ls.length);
  assert.equal(ls[ls.length - 1], "3/20");
  // Berlin in July, a year: every month once, March included.
  const berlin = buckets("1y", Date.UTC(2026, 6, 15, 12), "Europe/Berlin");
  assert.deepEqual(berlin.rows.map((r) => r.label.m + 1), [7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7]);
  // Chicago falls back on 1 November: 1 o'clock happens twice.
  const fall = buckets("24h", Date.UTC(2026, 10, 1, 12), TZ);
  assert.deepEqual(fall.rows.map((r) => r.label.h).filter((h) => h === 1), [1, 1]);
  // Every column after the first is an hour, and the second 1 o'clock says so.
  for (let i = 2; i < fall.rows.length; i++) {
    assert.equal(fall.rows[i].start - fall.rows[i - 1].start, HOUR);
  }
  assert.deepEqual(fall.rows.filter((r) => r.label.h === 1).map((r) => r.label.again), [false, true]);
});

test("periods and time zones are checked by name", () => {
  assert.ok(isPeriod("30d"));
  assert.ok(!isPeriod("toString"));
  assert.ok(!isPeriod("__proto__"));
  assert.ok(isZone("Europe/Berlin"));
  assert.ok(isZone("UTC"));
  assert.ok(!isZone("Mars/Olympus"));
  assert.ok(!isZone(""));
});

test("an event's amounts in millisatoshis, and when", () => {
  const e = normalize({ timestampNs: "1765661400123456789", chanIdIn: "1", chanIdOut: "2", amtIn: "50", amtOut: "49", amtInMsat: "50001", amtOutMsat: "49000", feeMsat: "1001" });
  assert.equal(e.time, 1765661400123);
  assert.equal(e.ns, "1765661400123456789");
  assert.equal(e.feeMsat, 1001);
  assert.equal(e.amtInMsat, 50001);
  // A node that gave whole sats only.
  const old = normalize({ timestamp: "1765661400", timestampNs: "0", amtIn: "50", amtOut: "49", amtInMsat: "0", amtOutMsat: "0", feeMsat: "0", fee: "1" });
  assert.equal(old.time, 1765661400000);
  assert.equal(old.amtInMsat, 50000);
  assert.equal(old.feeMsat, 1000);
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
  timestampNs: `${Math.round((NOW - minutesAgo * 60000) * 1e6)}`,
  chanIdIn: inn,
  chanIdOut: out,
  amtInMsat: String(amt + fee),
  amtOutMsat: String(amt),
  feeMsat: String(fee),
});

test("a period's totals, columns, top peers and newest forwards", () => {
  const peers = new Map([["100", "A"], ["200", "B"], ["300", "C"]]);
  const events = [
    ev(60 * 24 * 8, "200", 9999), // outside 7 days
    ev(60 * 24, "200", 2000), // yesterday, same time
    ev(60, "999", 10), // a channel nobody knows any more
    ev(30, "300", 500),
    ev(10, "200", 1500),
  ];
  const s = summarize(events, { period: "7d", nowMs: NOW, tz: TZ, peerOf: (k) => peers.get(k) || "" });
  assert.deepEqual(s.totals, { forwards: 4, feeMsat: 4010, routedMsat: 400000 });
  const last = s.buckets[s.buckets.length - 1];
  assert.equal(last.forwards, 3);
  assert.equal(last.feeMsat, 2010);
  assert.equal(s.buckets[s.buckets.length - 2].feeMsat, 2000);
  // Fees go to the outgoing channel's peer: B earned most.
  assert.deepEqual(s.topPeers.map((p) => p.pubkey || p.scid), ["B", "C", "0x0x999"]);
  assert.equal(s.topPeers[0].feeMsat, 3500);
  // Newest first; the unknown channel keeps its scid.
  assert.deepEqual(s.forwards.map((f) => f.out.pubkey || f.out.scid), ["B", "C", "0x0x999", "B"]);
  assert.equal(s.forwards[0].in.pubkey, "A");
});

test("the totals count every forward; the list keeps the newest", () => {
  const events = Array.from({ length: 50 }, (_, i) => ev(50 - i, "200", 1)); // oldest first
  const s = summarize(events, { period: "24h", nowMs: NOW, tz: TZ, peerOf: () => "B", keep: 7 });
  assert.equal(s.totals.forwards, 50);
  assert.equal(s.forwards.length, 7);
  assert.equal(s.forwards[0].time, NOW - 1 * 60000);
  assert.equal(s.forwards[6].time, NOW - 7 * 60000);
});

function stubLnd({ pages, aliases = {}, closed = [], slow = 0 }) {
  const calls = { reads: [], nodeInfo: 0 };
  return {
    calls,
    lnd: {
      getForwardingEvents: async (start, end, offset, max) => {
        calls.reads.push({ start, end, offset, max });
        if (slow) {
          await new Promise((r) => setTimeout(r, slow));
        }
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

test("reads running at once are shared, and a refresh reads again after a few seconds", async () => {
  const { lnd, calls } = stubLnd({ pages: [[ev(5, "200", 3)], [ev(5, "200", 3)], [ev(5, "200", 3)]], slow: 20 });
  let clock = NOW;
  const routing = createRouting({ lnd: () => lnd, now: () => clock });
  await Promise.all([routing.get({ period: "7d", tz: TZ }), routing.get({ period: "7d", tz: TZ }), routing.get({ period: "7d", tz: TZ, limit: 0 })]);
  assert.equal(calls.reads.length, 1);
  clock += 3000;
  await routing.get({ period: "7d", tz: TZ, fresh: true });
  assert.equal(calls.reads.length, 1, "a refresh right after a read gets the same answer");
  clock += 3000;
  await routing.get({ period: "7d", tz: TZ, fresh: true });
  assert.equal(calls.reads.length, 2);
});

test("closed channels still name their peer", async () => {
  const { lnd } = stubLnd({ pages: [[ev(5, "500", 3)]], closed: [{ chanId: "500", remotePubkey: "Z" }], aliases: { Z: "Zed" } });
  const routing = createRouting({ lnd: () => lnd, now: () => NOW });
  const res = await routing.get({ period: "7d", tz: TZ });
  assert.equal(res.forwards[0].out.pubkey, "Z");
  assert.equal(res.forwards[0].out.alias, "Zed");
  assert.equal(res.more, false);
  assert.equal(cleanAlias("  a\u0007b   "), "ab");
});

test("zones that skip midnight, or change by half an hour, keep one column per day and hour", () => {
  // Santiago skips 00:00 on 6 September 2026: 7 days to the 9th.
  const chile = buckets("7d", Date.UTC(2026, 8, 9, 18), "America/Santiago");
  const ls = labels(chile.rows);
  assert.equal(new Set(ls).size, ls.length);
  assert.ok(ls.includes("9/6"));
  assert.equal(chile.rows.length, 8);
  // Lord Howe moves half an hour on 4 October 2026: hour columns stay on the hour.
  const lh = buckets("24h", Date.UTC(2026, 9, 4, 6), "Australia/Lord_Howe");
  const { localParts } = require("utils/routing.js");
  for (const r of lh.rows.slice(1)) {
    assert.equal(localParts(r.start, "Australia/Lord_Howe").min, 0);
  }
});

test("time zone names are taken canonically", () => {
  const { canonicalZone } = require("utils/routing.js");
  assert.equal(canonicalZone("europe/berlin"), "Europe/Berlin");
  assert.equal(canonicalZone("Mars/Olympus"), "");
});

test("a 24-hour period starting inside a repeated hour starts where it should", () => {
  const cases = [
    // New York falls back at 06:00 UTC on 1 November: 05:30 UTC is in the
    // first 01:00, 06:30 UTC in the second.
    ["America/New_York", Date.UTC(2026, 10, 2, 5, 30)],
    ["America/New_York", Date.UTC(2026, 10, 2, 6, 30)],
    // Berlin falls back at 01:00 UTC on 25 October: 00:30 and 01:30 UTC.
    ["Europe/Berlin", Date.UTC(2026, 9, 26, 0, 30)],
    ["Europe/Berlin", Date.UTC(2026, 9, 26, 1, 30)],
  ];
  for (const [zone, now] of cases) {
    const b = buckets("24h", now, zone);
    assert.equal(b.rows[0].start, now - DAY, `${zone} ${new Date(now).toISOString()}`);
    for (const r of b.rows) {
      assert.ok(r.end > r.start, `${zone}: a column ends after it starts`);
    }
    assert.equal(new Set(b.rows.map((r) => r.start)).size, b.rows.length, `${zone}: no two columns start together`);
    // A forward in the first half hour lands in the first column.
    const s = summarize([{ timestampNs: `${(now - DAY + 60000) * 1e6}`, chanIdIn: "1", chanIdOut: "2", amtOutMsat: "1000", amtInMsat: "1001", feeMsat: "1" }], {
      period: "24h", nowMs: now, tz: zone, peerOf: () => "",
    });
    assert.equal(s.buckets[0].forwards, 1, zone);
  }
  // Spring forward: the hour before the jump ends at 03:00.
  const spring = buckets("24h", Date.UTC(2026, 2, 8, 20), "America/Chicago");
  const two = spring.rows.find((r) => r.label.h === 1);
  assert.equal(two.label.toH, 3);
});


// A stub of lnd's forwarding log that answers as lnd does: from start_time
// (seconds, inclusive) to end_time, skipping index_offset of those, at most
// num_max_events. It counts the records lnd would walk.
function logStub(events, extra = {}) {
  const calls = { reads: [], walked: 0, nodeInfo: 0 };
  const sec = (e) => Number(BigInt(e.timestampNs || e.timestamp_ns) / 1000000000n);
  return {
    calls,
    lnd: {
      getForwardingEvents: async (start, end, offset, max) => {
        calls.reads.push({ start, end, offset, max });
        const inRange = events.filter((e) => sec(e) >= start && sec(e) <= end);
        const page = inRange.slice(offset, offset + max);
        calls.walked += offset + page.length;
        return { forwarding_events: page, last_offset_index: String(offset + page.length) };
      },
      getOpenChannels: async () => [{ chanId: "100", remotePubkey: "A" }, { chanId: "200", remotePubkey: "B" }],
      getClosedChannels: async () => [],
      getNodeInfo: async (pubkey) => {
        calls.nodeInfo += 1;
        return { node: { alias: { A: "Alice", B: "B\u202eob" }[pubkey] || "" } };
      },
      ...extra,
    },
  };
}

// n forwards over the last ~minutes, `perSecond` of them in each second.
// With snake: in lnd's own field names, as the raw read gets them.
function burst(n, perSecond, snake = false) {
  const base = NOW - 20 * 3600 * 1000;
  return Array.from({ length: n }, (_, i) => {
    const e = {
      timestampNs: String(BigInt(base + Math.floor(i / perSecond) * 1000) * 1000000n + BigInt(i % perSecond) * 1000n + 1n),
      chanIdIn: "100",
      chanIdOut: i % 3 ? "200" : "100",
      amtInMsat: "100001",
      amtOutMsat: "100000",
      feeMsat: "1",
    };
    return snake
      ? { timestamp_ns: e.timestampNs, chan_id_in: e.chanIdIn, chan_id_out: e.chanIdOut, amt_in_msat: e.amtInMsat, amt_out_msat: e.amtOutMsat, fee_msat: e.feeMsat, timestamp: "0", amt_in: "100", amt_out: "100", fee: "0" }
      : e;
  });
}

test("pages count every forward once, and lnd's work stays linear", async () => {
  for (const [perSecond, snake] of [[1, true], [7, false], [3000, true], [12000, true]]) {
    const events = burst(23456, perSecond, snake);
    const { lnd, calls } = logStub(events);
    const routing = createRouting({ lnd: () => lnd, now: () => NOW });
    const res = await routing.get({ period: "24h", tz: TZ, limit: 0 });
    assert.equal(res.totals.forwards, 23456, `${perSecond} per second`);
    assert.equal(res.totals.feeMsat, 23456);
    // Each read walks its own page plus the forwards of the second it starts
    // in that were read already: with few per second, barely more than
    // every forward once (fixed-start paging walked ~73,000 here).
    // Over a page in one second, each read re-walks that second so far: at
    // most a page per read beyond its own (bounded by the second's size).
    const bound = 23456 + calls.reads.length * Math.min(perSecond, 12000);
    assert.ok(calls.walked <= bound, `${perSecond}/s walked ${calls.walked}, bound ${bound}`);
    if (perSecond === 1) {
      assert.ok(calls.walked < 24000, `walked ${calls.walked}`);
    }
  }
});

test("the view names peers and pages its forwards by cursor", async () => {
  const events = burst(30, 1);
  const { lnd, calls } = logStub(events);
  const routing = createRouting({ lnd: () => lnd, now: () => NOW });
  const first = await routing.get({ period: "30d", tz: TZ, limit: 2 });
  assert.equal(first.totals.forwards, 30);
  assert.equal(first.more, true);
  assert.equal(first.forwards[0].in.alias, "Alice");
  // A peer's bidirectional override is taken out of its alias.
  assert.ok(first.topPeers.some((p) => p.alias === "Bob"));
  const reads = calls.reads.length;
  const second = await routing.get({ period: "30d", tz: TZ, before: first.forwards[1].ns, limit: 2 });
  assert.equal(calls.reads.length, reads, "the next page reads nothing new");
  assert.ok(BigInt(second.forwards[0].ns) < BigInt(first.forwards[1].ns));
});

test("one read per period whatever the zone, one at a time, kept a minute", async () => {
  let active = 0;
  let most = 0;
  const events = burst(10, 1);
  const { lnd, calls } = logStub(events);
  const inner = lnd.getForwardingEvents;
  lnd.getForwardingEvents = async (...args) => {
    active += 1;
    most = Math.max(most, active);
    await new Promise((r) => setTimeout(r, 5));
    try {
      return await inner(...args);
    } finally {
      active -= 1;
    }
  };
  let clock = NOW;
  const routing = createRouting({ lnd: () => lnd, now: () => clock });
  const zones = ["UTC", "Europe/Berlin", "Asia/Tokyo", "America/Chicago", "Australia/Lord_Howe"];
  const answers = await Promise.all([
    ...zones.map((tz) => routing.get({ period: "1y", tz, limit: 0 })),
    ...zones.map((tz) => routing.get({ period: "7d", tz, limit: 0 })),
  ]);
  assert.equal(calls.reads.length, 2, "one read for each period");
  // The year has its own lane: at most one read in each at once.
  assert.ok(most <= 2, `${most} at once`);
  assert.ok(answers.every((a) => a.totals.forwards === 10));
  // Each zone gets its own columns from the same read.
  assert.notDeepEqual(answers[0].buckets.map((b) => b.start), answers[2].buckets.map((b) => b.start));
  clock += 59000;
  await routing.get({ period: "1y", tz: "Asia/Tokyo" });
  assert.equal(calls.reads.length, 2);
  clock += 2000;
  await routing.get({ period: "1y", tz: "Asia/Tokyo" });
  assert.equal(calls.reads.length, 3);
});

test("a log that answers the same page again is not read forever", async () => {
  const page = burst(5000, 5000);
  const lnd = {
    getForwardingEvents: async (start, end, offset, max) => ({ forwarding_events: page.slice(0, max), last_offset_index: "5000" }),
    getOpenChannels: async () => [],
    getClosedChannels: async () => [],
    getNodeInfo: async () => ({ node: { alias: "" } }),
  };
  let n = 0;
  const inner = lnd.getForwardingEvents;
  lnd.getForwardingEvents = async (...a) => {
    n += 1;
    // Repeats the same page with the same offset from the second call on.
    return inner(...a);
  };
  const routing = createRouting({ lnd: () => lnd, now: () => NOW });
  await routing.get({ period: "24h", tz: TZ, limit: 0 });
  assert.ok(n <= 3, `stopped after ${n} reads`);
});

test("an answer read without the channel list is kept only briefly", async () => {
  const { lnd, calls } = logStub(burst(5, 1));
  lnd.getClosedChannels = async () => {
    throw new Error("busy");
  };
  let clock = NOW;
  const routing = createRouting({ lnd: () => lnd, now: () => clock });
  await routing.get({ period: "7d", tz: TZ });
  clock += 5000;
  await routing.get({ period: "7d", tz: TZ });
  assert.equal(calls.reads.length, 1, "kept for a few seconds");
  clock += 6000;
  await routing.get({ period: "7d", tz: TZ });
  assert.equal(calls.reads.length, 2, "then read again");
});

test("the card's totals reuse a kept answer for six minutes; the list doesn't", async () => {
  const { lnd, calls } = logStub(burst(5, 1));
  lnd.getClosedChannels = async () => {
    throw new Error("busy"); // even unnamed: totals carry no names
  };
  let clock = NOW;
  const routing = createRouting({ lnd: () => lnd, now: () => clock });
  await routing.get({ period: "30d", tz: TZ, limit: 0 });
  clock += 5 * 60 * 1000;
  const totals = await routing.get({ period: "30d", tz: TZ, limit: 0 });
  assert.equal(totals.totals.forwards, 5);
  assert.equal(calls.reads.length, 1, "the card's next ask is served from the kept answer");
  await routing.get({ period: "30d", tz: TZ });
  assert.equal(calls.reads.length, 2, "the view reads again");
  clock += 6 * 60 * 1000 + 1;
  await routing.get({ period: "30d", tz: TZ, limit: 0 });
  assert.equal(calls.reads.length, 3, "and so does the card after six minutes");
  await routing.get({ period: "30d", tz: TZ, limit: 0, fresh: true });
  assert.equal(calls.reads.length, 3, "a refresh within seconds still gets the kept answer");
});

test("each page is asked for with a gRPC deadline", async () => {
  const { lnd } = logStub(burst(5, 1));
  const inner = lnd.getForwardingEvents;
  const seen = [];
  lnd.getForwardingEvents = async (start, end, offset, max, opts) => {
    seen.push(opts);
    return inner(start, end, offset, max);
  };
  const routing = createRouting({ lnd: () => lnd, now: () => NOW });
  await routing.get({ period: "24h", tz: TZ });
  assert.ok(seen.length > 0);
  for (const o of seen) {
    assert.equal(o.raw, true);
    assert.equal(o.deadlineMs, 60000);
  }
});

test("offset time zones are refused: columns must fall on quarter hours", () => {
  const { canonicalZone } = require("utils/routing.js");
  assert.equal(canonicalZone("+05:37"), "");
  // ICU may name it by its older spelling (Asia/Katmandu): a name, anyway.
  assert.ok(/^Asia\/Kath?mandu$/.test(canonicalZone("Asia/Kathmandu")));
});

test("the read stays within its lane: a year doesn't hold up the 30 days", async () => {
  const { lnd } = logStub(burst(10, 1));
  let release;
  const gate = new Promise((r) => { release = r; });
  const inner = lnd.getForwardingEvents;
  lnd.getForwardingEvents = async (start, ...rest) => {
    // The year's read (the earliest start) waits on the gate.
    if (start < Math.floor((NOW - 100 * DAY) / 1000)) {
      await gate;
    }
    return inner(start, ...rest);
  };
  const routing = createRouting({ lnd: () => lnd, now: () => NOW });
  const year = routing.get({ period: "1y", tz: TZ, limit: 0 });
  const month = await routing.get({ period: "30d", tz: TZ, limit: 0 });
  assert.equal(month.totals.forwards, 10);
  release();
  assert.equal((await year).totals.forwards, 10);
});
