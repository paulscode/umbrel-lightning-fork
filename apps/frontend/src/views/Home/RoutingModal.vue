<template>
  <b-modal id="routing-modal" size="lg" centered hide-footer @show="open" @hidden="closed">
    <template v-slot:modal-header="{ close }">
      <div class="px-2 px-sm-3 pt-2 d-flex justify-content-between w-100">
        <h3 class="m-0">Routing</h3>
        <!-- Emulate built in modal header close button action -->
        <a href="#" class="align-self-center" aria-label="Close" v-on:click.stop.prevent="close">
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path
              fill-rule="evenodd"
              clip-rule="evenodd"
              d="M13.6003 4.44197C13.3562 4.19789 12.9605 4.19789 12.7164 4.44197L9.02116 8.1372L5.32596 4.442C5.08188 4.19792 4.68615 4.19792 4.44207 4.442C4.198 4.68607 4.198 5.0818 4.44207 5.32588L8.13728 9.02109L4.44185 12.7165C4.19777 12.9606 4.19777 13.3563 4.44185 13.6004C4.68592 13.8445 5.08165 13.8445 5.32573 13.6004L9.02116 9.90497L12.7166 13.6004C12.9607 13.8445 13.3564 13.8445 13.6005 13.6004C13.8446 13.3563 13.8446 12.9606 13.6005 12.7165L9.90505 9.02109L13.6003 5.32585C13.8444 5.08178 13.8444 4.68605 13.6003 4.44197Z"
              fill="#6c757d"
            />
          </svg>
        </a>
      </div>
    </template>
    <div class="px-2 px-sm-3 pb-2 pb-sm-3">
      <p class="text-muted mb-3">
        Payments other nodes sent through your channels, and the fees your node
        earned forwarding them.
      </p>

      <!-- Period -->
      <div class="d-flex justify-content-between align-items-center flex-wrap mb-3">
        <div class="routing-periods mb-1" role="group" aria-label="Period">
          <button
            v-for="p in periods"
            :key="p.value"
            type="button"
            :class="{ active: shownPeriod === p.value }"
            :aria-pressed="shownPeriod === p.value ? 'true' : 'false'"
            @click="choose(p.value)"
          >
            {{ p.label }}
          </button>
        </div>
        <b-button
          variant="link"
          size="sm"
          class="p-0 mb-1"
          :aria-disabled="loading ? 'true' : 'false'"
          @click="!loading && load(period, true)"
          >{{
          loading && data ? "Updating…" : "Refresh"
        }}</b-button>
      </div>

      <small v-if="error" class="text-danger d-block mb-3">{{ error }}</small>
      <small v-if="data && data.zoneUnknown" class="text-muted d-block mb-3"
        >Times here are in UTC: this node doesn't know your time zone
        ({{ data.zoneUnknown }}).</small
      >

      <div v-if="!data && loading" class="text-muted py-4 text-center">Loading routing history…</div>

      <div v-if="data" :class="{ 'routing-stale': loading }">
        <!-- Headline figures -->
        <b-row class="mb-2">
          <b-col cols="4">
            <stat
              title="Earned"
              :value="data.totals.feeMsat / 1000"
              :decimals="feeDecimals(data.totals.feeMsat)"
              :suffix="feeUnit(data.totals.feeMsat)"
              compact
            ></stat>
          </b-col>
          <b-col cols="4">
            <stat
              title="Routed"
              :value="routedSats(data.totals.routedMsat) | unit"
              :suffix="unit | formatUnit"
              :hasDecimals="unit === 'btc'"
              abbreviateValue
              compact
            ></stat>
          </b-col>
          <b-col cols="4">
            <stat title="Forwards" :value="data.totals.forwards" suffix="" compact></stat>
          </b-col>
        </b-row>

        <!-- Nothing routed -->
        <div v-if="data.totals.forwards === 0" class="neu-card p-3 mb-2">
          <div class="font-weight-bold mb-1">No payments routed {{ phrase }}</div>
          <small class="text-muted d-block">
            Your node earns a fee each time another node pays through it: the
            payment comes in on one of your channels and leaves on another.
            That needs public channels, with funds on your side of some and on
            your peers' side of others.
          </small>
        </div>

        <template v-else>
          <!-- Earned per bucket -->
          <small class="font-weight-bold d-block mb-1">{{ chartTitle }}</small>
          <small v-if="!byFee" class="text-muted d-block mb-1"
            >No fees earned {{ phrase }}: the columns count forwards.</small
          >
          <div class="routing-chart mb-1">
            <div class="routing-grid">
              <small class="routing-grid-label">{{ topLabel }}</small>
            </div>
            <div class="routing-columns" role="list" :aria-label="chartTitle" @keydown="onKey">
              <div
                v-for="(b, i) in data.buckets"
                :key="b.start"
                :ref="`slot${i}`"
                class="routing-slot"
                role="listitem"
                :tabindex="i === focusIndex ? 0 : -1"
                :aria-label="slotLabel(b, i)"
                @mouseenter="hover = i"
                @mouseleave="hover = -1"
                @focus="hover = i; focusIndex = i"
                @blur="hover = -1"
              >
                <div
                  v-if="value(b) > 0"
                  class="routing-column"
                  :class="{ active: hover === i }"
                  :style="{ height: columnHeight(b) }"
                ></div>
                <div v-if="hover === i" class="routing-tip" :class="tipSide(i)">
                  <div class="font-weight-bold">{{ bucketName(b, i) }}</div>
                  <template v-if="b.forwards">
                    <div>{{ fee(b.feeMsat) }} earned</div>
                    <div class="text-muted">
                      {{ b.forwards }} forward{{ b.forwards === 1 ? "" : "s" }} ·
                      {{ routedSats(b.routedMsat) | unit | localize }} {{ unit | formatUnit }} routed
                    </div>
                  </template>
                  <div v-else class="text-muted">Nothing routed</div>
                </div>
              </div>
            </div>
          </div>
          <div class="routing-ticks mb-3" aria-hidden="true">
            <div v-for="(b, i) in data.buckets" :key="b.start" class="routing-tick">
              <span :class="tickSide(i)">{{ tick(b, i) }}</span>
            </div>
          </div>

          <!-- Top peers -->
          <template v-if="byFee">
            <small class="font-weight-bold d-block mb-1">Top peers by fees</small>
            <small class="text-muted d-block mb-2"
              >Your node earns a fee on the channel a payment leaves by, so this
              ranks peers by the fees on payments your node passed on to
              them.</small
            >
          </template>
          <template v-else>
            <small class="font-weight-bold d-block mb-1">Top peers by forwards</small>
            <small class="text-muted d-block mb-2"
              >The peers your node passed the most payments on to.</small
            >
          </template>
          <div class="mb-3">
            <div v-for="p in data.topPeers" :key="p.pubkey || p.scid" class="routing-peer">
              <div class="routing-peer-name text-truncate" :title="p.pubkey || ''">
                <span v-if="p.alias">{{ clean(p.alias) }}</span>
                <span v-else-if="p.pubkey" class="text-monospace">{{ short(p.pubkey) }}</span>
                <span v-else class="text-muted">Channel {{ p.scid }}</span>
              </div>
              <div class="routing-meter" aria-hidden="true">
                <div class="routing-meter-fill" :style="{ width: meter(p) }"></div>
              </div>
              <small class="routing-peer-figure text-muted"
                >{{ fee(p.feeMsat) }} · {{ p.forwards }} forward{{ p.forwards === 1 ? "" : "s" }}</small
              >
            </div>
          </div>

          <!-- Forwards -->
          <small class="font-weight-bold d-block mb-2">Forwards ({{ data.totals.forwards.toLocaleString() }})</small>
          <div
            v-for="f in forwards"
            :key="f.ns"
            class="routing-forward d-flex justify-content-between align-items-center"
          >
            <div class="mr-2" style="min-width: 0;">
              <div class="text-truncate" :title="routeTitle(f)">
                {{ name(f.in) }} <span class="text-muted" aria-label="to">→</span> {{ name(f.out) }}
              </div>
              <small class="text-muted d-block text-truncate" :title="exact(f.time)"
                >{{ ago(f.time) }} · {{ routedSats(f.amtOutMsat) | unit | localize }}
                {{ unit | formatUnit }} routed</small
              >
            </div>
            <div class="text-right flex-shrink-0">
              <span class="font-weight-bold d-block">+{{ fee(f.feeMsat) }}</span>
              <small class="text-muted">{{ ppm(f) }}</small>
            </div>
          </div>
          <div v-if="more" class="text-center mt-2">
            <b-button variant="link" size="sm" :disabled="loadingMore || loading" @click="showMore">{{
              loadingMore ? "Loading…" : "Show more"
            }}</b-button>
            <small v-if="moreError" class="text-danger d-block">{{ moreError }}</small>
          </div>
          <small v-else-if="data.totals.forwards > forwards.length" class="text-muted d-block text-center mt-2"
            >Showing the newest {{ forwards.length.toLocaleString() }} of
            {{ data.totals.forwards.toLocaleString() }} forwards; the figures
            above count them all.</small
          >
        </template>
      </div>
    </div>
  </b-modal>
</template>

<script>
import moment from "moment";
import API from "@/helpers/api";
import getErrorMessage from "@/helpers/error-message";
import { cleanAlias, shortPubkey } from "@/helpers/peer-name.js";
import {
  bucketLabel,
  chartTitle,
  feeDecimals,
  feePpm,
  feeSats,
  feeUnit,
  niceMax,
  periodPhrase,
  tickLabel,
} from "@/helpers/routing.js";
import Stat from "@/components/Utility/Stat";

const PAGE = 25;

// The viewer's time zone, by name, so days and months fall where they do
// here, daylight saving changes included.
function timeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch (error) {
    return "UTC";
  }
}

export default {
  components: { Stat },
  data() {
    return {
      periods: [
        { value: "24h", label: "24 hours" },
        { value: "7d", label: "7 days" },
        { value: "30d", label: "30 days" },
        { value: "1y", label: "1 year" },
      ],
      // The period shown, and the one asked for while it loads: the
      // buttons follow what is being fetched, and fall back on failure.
      period: "30d",
      asking: "",
      data: null,
      forwards: [],
      more: false,
      loading: false,
      loadingMore: false,
      error: "",
      moreError: "",
      // Each load's number: an answer to an older one is dropped.
      seq: 0,
      hover: -1,
      focusIndex: 0,
      // A clock for "3 minutes ago", ticking while the window is open.
      clock: Date.now(),
      ticker: null,
    };
  },
  computed: {
    unit() {
      return this.$store.state.system.unit;
    },
    shownPeriod() {
      return this.asking || this.period;
    },
    phrase() {
      return periodPhrase(this.period);
    },
    // The columns show fees earned, or, on a node that routed without
    // earning, the number of forwards.
    byFee() {
      return this.data.totals.feeMsat > 0;
    },
    chartTitle() {
      const title = chartTitle(this.data && this.data.unit);
      return this.data && !this.byFee ? title.replace("Earned", "Forwards") : title;
    },
    top() {
      return niceMax(Math.max(0, ...this.data.buckets.map((b) => this.value(b))));
    },
    topLabel() {
      return this.byFee ? this.fee(this.top) : `${this.top.toLocaleString()} forwards`;
    },
  },
  beforeDestroy() {
    clearInterval(this.ticker);
  },
  methods: {
    open() {
      this.clock = Date.now();
      this.load(this.period);
      clearInterval(this.ticker);
      this.ticker = setInterval(() => {
        this.clock = Date.now();
      }, 30 * 1000);
    },
    closed() {
      clearInterval(this.ticker);
      this.ticker = null;
    },
    // The newest choice wins: a click while another period loads asks for
    // this one, and the older answer is dropped when it comes.
    choose(period) {
      if (period !== this.shownPeriod) {
        this.load(period);
      }
    },
    url(period, { before, limit, fresh } = {}) {
      const q = [`period=${period}`, `tz=${encodeURIComponent(timeZone())}`, `limit=${limit === undefined ? PAGE : limit}`];
      if (before) {
        q.push(`before=${before}`);
      }
      if (fresh) {
        q.push("fresh=1");
      }
      return `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/lightning/routing?${q.join("&")}`;
    },
    async load(period, fresh = false) {
      const seq = ++this.seq;
      this.loading = true;
      this.asking = period;
      this.error = "";
      this.moreError = "";
      this.hover = -1;
      try {
        const res = await API.getStrict(this.url(period, { fresh }));
        if (seq !== this.seq) {
          return;
        }
        this.period = period;
        this.data = res;
        this.clock = Date.now();
        // The Summary card shows the same 30 days: keep them in step.
        if (period === "30d") {
          this.$store.commit("lightning/setRouting30d", res.totals);
          this.$store.commit("lightning/setRouting30dAt", Date.now());
        }
        this.forwards = res.forwards;
        this.more = res.more;
        this.focusIndex = Math.max(0, res.buckets.length - 1);
      } catch (error) {
        if (seq !== this.seq) {
          return;
        }
        this.error = getErrorMessage(error, "Unable to read the routing history.");
      }
      this.asking = "";
      this.loading = false;
    },
    async showMore() {
      const last = this.forwards[this.forwards.length - 1];
      // Not while another period loads: its answer would replace the list.
      if (!last || this.loading) {
        return;
      }
      const period = this.period;
      const seq = this.seq;
      this.loadingMore = true;
      this.moreError = "";
      try {
        const res = await API.getStrict(this.url(this.period, { before: last.ns }));
        if (seq === this.seq && period === this.period) {
          this.forwards = this.forwards.concat(res.forwards);
          this.more = res.more;
        }
      } catch (error) {
        this.moreError = getErrorMessage(error, "Unable to read more forwards.");
      }
      this.loadingMore = false;
    },
    // Left and right arrows move along the columns; one tab stop for all.
    onKey(event) {
      const n = this.data.buckets.length;
      const step = { ArrowLeft: -1, ArrowRight: 1, Home: -n, End: n }[event.key];
      if (step === undefined) {
        return;
      }
      event.preventDefault();
      const i = Math.min(n - 1, Math.max(0, this.focusIndex + step));
      this.focusIndex = i;
      const el = this.$refs[`slot${i}`];
      (Array.isArray(el) ? el[0] : el).focus();
    },
    fee(msat) {
      return `${feeSats(msat)} ${feeUnit(msat)}`; // the browser's locale
    },
    feeDecimals(msat) {
      return feeDecimals(msat);
    },
    feeUnit(msat) {
      return feeUnit(msat);
    },
    ppm(f) {
      return feePpm(f.feeMsat, f.amtOutMsat);
    },
    // A routed amount in whole sats: the msat precision fees need is noise
    // on a volume.
    routedSats(msat) {
      return Math.round((Number(msat) || 0) / 1000);
    },
    value(b) {
      return this.byFee ? b.feeMsat : b.forwards;
    },
    columnHeight(b) {
      // At least 2px, so the smallest still shows.
      return `max(2px, ${(this.value(b) / this.top) * 100}%)`;
    },
    tipSide(i) {
      const n = this.data.buckets.length;
      return i < n / 4 ? "left" : i >= (3 * n) / 4 ? "right" : "";
    },
    tickSide(i) {
      const n = this.data.buckets.length;
      if (i === 0) return "first";
      if (i === n - 1) return "last";
      // Beside a year's edges ("Dec '25"), a narrow screen has no room.
      return this.data.unit === "month" && (i === 1 || i === n - 2) ? "beside-edge" : "";
    },
    // The first column starts with the period, usually inside its hour,
    // day or month: it says from when.
    bucketName(b, i) {
      const name = bucketLabel(b.label, this.data.unit);
      // A month's first column says the day too: "Dec 2025, from 13 Dec, 21:30".
      const from = this.time(b.start).format(this.data.unit === "month" ? "D MMM, HH:mm" : "HH:mm");
      return i === 0 ? `${name}, from ${from}` : name;
    },
    tick(b, i) {
      return tickLabel(b.label, this.data.unit, i, this.data.buckets.length);
    },
    slotLabel(b, i) {
      const what = b.forwards
        ? `${this.fee(b.feeMsat)} earned, ${b.forwards} forward${b.forwards === 1 ? "" : "s"}`
        : "nothing routed";
      return `${this.bucketName(b, i)}: ${what}`;
    },
    meter(p) {
      const v = (x) => (this.byFee ? x.feeMsat : x.forwards);
      const max = Math.max(...this.data.topPeers.map(v)) || 1;
      return `${Math.max(2, (v(p) / max) * 100)}%`;
    },
    clean(alias) {
      return cleanAlias(alias);
    },
    name(peer) {
      return cleanAlias(peer.alias) || (peer.pubkey ? shortPubkey(peer.pubkey) : `Channel ${peer.scid}`);
    },
    routeTitle(f) {
      return `From ${f.in.pubkey || `channel ${f.in.scid}`} to ${f.out.pubkey || `channel ${f.out.scid}`}`;
    },
    short(pubkey) {
      return shortPubkey(pubkey);
    },
    // A time in the zone the figures are in: the viewer's, or UTC when the
    // node doesn't know the viewer's zone (the window says so).
    time(ms) {
      return this.data && this.data.zoneUnknown ? moment.utc(ms) : moment(ms);
    },
    ago(ms) {
      return moment(ms).from(this.clock);
    },
    exact(ms) {
      const t = this.time(ms).format("MMMM D, YYYY, h:mm:ss a");
      return this.data && this.data.zoneUnknown ? `${t} UTC` : t;
    },
  },
};
</script>

<style lang="scss">
/* The chart's one hue, a step of the dashboard's green checked against each
   theme's card: #00a57a on white, #00b886 on the dark card. */
#routing-modal {
  --routing-green: #00a57a;
  --routing-track: rgba(108, 117, 125, 0.18);
}
.theme-dark #routing-modal {
  --routing-green: #00b886;
  --routing-track: rgba(143, 166, 207, 0.18);
}
#routing-modal .routing-stale {
  opacity: 0.55;
  transition: opacity 0.2s;
}
#routing-modal .routing-chart {
  position: relative;
  height: 120px;
  margin-top: 18px;
  border-bottom: 1px solid var(--routing-track);
}
#routing-modal .routing-columns {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: flex-end;
}
#routing-modal .routing-grid {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  border-top: 1px dashed var(--routing-track);
}
#routing-modal .routing-grid-label {
  position: absolute;
  right: 0;
  bottom: 2px;
  color: var(--theme-muted, #6c757d);
}
#routing-modal .routing-slot {
  position: relative;
  flex: 1 1 0;
  height: 100%;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0 1px;
  outline: none;
  cursor: default;
}
#routing-modal .routing-slot:focus-visible {
  box-shadow: inset 0 0 0 2px var(--routing-green);
  border-radius: 4px;
}
#routing-modal .routing-column {
  width: 100%;
  max-width: 24px;
  background: var(--routing-green);
  border-radius: 4px 4px 0 0;
  opacity: 0.85;
}
#routing-modal .routing-column.active {
  opacity: 1;
}
#routing-modal .routing-tip {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 5;
  min-width: 170px;
  padding: 6px 10px;
  border-radius: 8px;
  font-size: 0.8rem;
  white-space: nowrap;
  background: var(--theme-surface-raised, #ffffff);
  border: 1px solid var(--theme-border-strong, rgba(0, 0, 0, 0.15));
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
  pointer-events: none;
}
#routing-modal .routing-tip.left {
  left: 0;
  transform: none;
}
#routing-modal .routing-tip.right {
  left: auto;
  right: 0;
  transform: none;
}
#routing-modal .routing-ticks {
  display: flex;
}
#routing-modal .routing-tick {
  flex: 1 1 0;
  position: relative;
  height: 16px;
}
#routing-modal .routing-tick span {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  font-size: 0.7rem;
  white-space: nowrap;
  color: var(--theme-muted, #6c757d);
}
#routing-modal .routing-tick span.first {
  left: 0;
  transform: none;
}
#routing-modal .routing-tick span.last {
  left: auto;
  right: 0;
  transform: none;
}
#routing-modal .routing-peer {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 12px;
  padding: 6px 0;
}
#routing-modal .routing-peer-name {
  flex: 0 1 30%;
  min-width: 0;
}
#routing-modal .routing-meter {
  flex: 1 1 120px;
  height: 8px;
  border-radius: 4px;
  background: var(--routing-track);
  overflow: hidden;
}
#routing-modal .routing-meter-fill {
  height: 100%;
  border-radius: 4px;
  background: var(--routing-green);
}
#routing-modal .routing-peer-figure {
  flex: 0 0 13rem;
  text-align: right;
}
#routing-modal .routing-forward {
  padding: 8px 0;
  border-bottom: 1px solid var(--routing-track);
}
#routing-modal .routing-periods {
  display: inline-flex;
  padding: 2px;
  border-radius: 30px;
  background: linear-gradient(346.78deg, #f7fcfc 0%, #fafcfa 100%);
  border: 1px solid rgba(0, 0, 0, 0.04);
  box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.1);
}
#routing-modal .routing-periods button {
  border: 0;
  background: transparent;
  border-radius: 30px;
  padding: 3px 12px;
  font-size: 0.8rem;
  font-weight: 600;
  color: #6b7280;
  transition: background 0.2s, box-shadow 0.2s;
}
#routing-modal .routing-periods button.active {
  background: #ffffff;
  color: #4b5563;
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.1);
}
#routing-modal .routing-periods button:focus-visible {
  outline: 2px solid var(--routing-green);
  outline-offset: 1px;
}
.theme-dark #routing-modal .routing-periods {
  background: #111722;
  border-color: var(--theme-border);
  box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.3);
}
.theme-dark #routing-modal .routing-periods button {
  color: var(--theme-muted-soft);
}
.theme-dark #routing-modal .routing-periods button.active {
  background: #d9e2f2;
  color: #111722;
}
@media (max-width: 575px) {
  /* Name and figure on one line, the bar the full width under them, so the
     bars line up and the figure never wraps. */
  #routing-modal .routing-peer-name {
    flex: 1 1 0;
  }
  #routing-modal .routing-peer-figure {
    flex: 0 0 auto;
    white-space: nowrap;
  }
  #routing-modal .routing-meter {
    order: 3;
    flex-basis: 100%;
  }
  #routing-modal .routing-tick span.beside-edge {
    display: none;
  }
}
</style>
