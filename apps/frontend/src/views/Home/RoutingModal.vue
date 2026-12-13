<template>
  <b-modal id="routing-modal" size="lg" centered hide-footer @show="open">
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
            :class="{ active: period === p.value }"
            :aria-pressed="period === p.value ? 'true' : 'false'"
            :disabled="loading"
            @click="choose(p.value)"
          >
            {{ p.label }}
          </button>
        </div>
        <b-button variant="link" size="sm" class="p-0 mb-1" :disabled="loading" @click="load()">Refresh</b-button>
      </div>

      <small v-if="error" class="text-danger d-block mb-3">{{ error }}</small>

      <div v-if="!data && loading" class="text-muted py-4 text-center">Loading routing history…</div>

      <div v-if="data" :class="{ 'routing-stale': loading }">
        <!-- Headline figures -->
        <b-row class="mb-2">
          <b-col cols="4">
            <stat title="Earned" :value="earnedSats" :decimals="earnedDecimals" :suffix="earnedSuffix"></stat>
          </b-col>
          <b-col cols="4">
            <stat
              title="Routed"
              :value="routedSats(data.totals.routedMsat) | unit"
              :suffix="unit | formatUnit"
              :hasDecimals="unit === 'btc'"
              abbreviateValue
            ></stat>
          </b-col>
          <b-col cols="4">
            <stat title="Forwards" :value="data.totals.forwards" suffix=""></stat>
          </b-col>
        </b-row>
        <small v-if="data.capped" class="text-muted d-block mb-3"
          >This period has more than 200,000 forwards; the figures count the
          first 200,000.</small
        >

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
          <div class="d-flex justify-content-between align-items-baseline mb-1">
            <small class="font-weight-bold">{{ chartTitle }}</small>
            <small class="text-muted">{{ maxLabel }}</small>
          </div>
          <div class="routing-chart mb-1" role="list" :aria-label="chartTitle">
            <div class="routing-grid"></div>
            <div
              v-for="(b, i) in data.buckets"
              :key="b.start"
              class="routing-slot"
              role="listitem"
              tabindex="0"
              :aria-label="slotLabel(b)"
              @mouseenter="hover = i"
              @mouseleave="hover = -1"
              @focus="hover = i"
              @blur="hover = -1"
            >
              <div
                v-if="b.feeMsat > 0"
                class="routing-column"
                :class="{ active: hover === i }"
                :style="{ height: columnHeight(b) }"
              ></div>
              <div v-if="hover === i" class="routing-tip" :class="tipSide(i)">
                <div class="font-weight-bold">{{ bucketName(b) }}</div>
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
          <div class="routing-ticks mb-3" aria-hidden="true">
            <div v-for="(b, i) in data.buckets" :key="b.start" class="routing-tick">
              <span>{{ tick(b, i) }}</span>
            </div>
          </div>

          <!-- Top channels -->
          <small class="font-weight-bold d-block mb-1">Top channels by fees</small>
          <small class="text-muted d-block mb-2"
            >A fee is earned on the channel a payment leaves by, so these are
            the peers your payments go out to.</small
          >
          <div class="mb-3">
            <div v-for="p in data.topPeers" :key="p.pubkey || p.scid" class="routing-peer">
              <div class="routing-peer-name text-truncate" :title="p.pubkey || ''">
                <span v-if="p.alias">{{ p.alias }}</span>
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
          <small class="font-weight-bold d-block mb-2">Forwards ({{ data.total.toLocaleString() }})</small>
          <div
            v-for="(f, i) in forwards"
            :key="`${f.time}-${i}`"
            class="routing-forward d-flex justify-content-between align-items-center"
          >
            <div class="mr-2" style="min-width: 0;">
              <div class="text-truncate" :title="routeTitle(f)">
                {{ name(f.in) }} <span class="text-muted" aria-label="to">→</span> {{ name(f.out) }}
              </div>
              <small class="text-muted d-block" :title="exact(f.time)"
                >{{ ago(f.time) }} · {{ routedSats(f.amtOutMsat) | unit | localize }}
                {{ unit | formatUnit }} routed</small
              >
            </div>
            <div class="text-right flex-shrink-0">
              <span class="font-weight-bold">+{{ fee(f.feeMsat) }}</span>
            </div>
          </div>
          <div v-if="forwards.length < data.total" class="text-center mt-2">
            <b-button variant="link" size="sm" :disabled="loadingMore" @click="more">{{
              loadingMore ? "Loading…" : "Show more"
            }}</b-button>
          </div>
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
import { bucketLabel, chartTitle, feeSats, feeUnit, niceMax, periodPhrase, tickLabel } from "@/helpers/routing.js";
import Stat from "@/components/Utility/Stat";

const PAGE = 25;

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
      period: "30d",
      data: null,
      forwards: [],
      loading: false,
      loadingMore: false,
      error: "",
      hover: -1,
    };
  },
  computed: {
    unit() {
      return this.$store.state.system.unit;
    },
    phrase() {
      return periodPhrase(this.period);
    },
    chartTitle() {
      return chartTitle(this.data && this.data.unit);
    },
    top() {
      return niceMax(Math.max(0, ...this.data.buckets.map((b) => b.feeMsat)));
    },
    maxLabel() {
      return this.top ? `up to ${this.fee(this.top)}` : "";
    },
    earnedSats() {
      return this.data.totals.feeMsat / 1000;
    },
    earnedDecimals() {
      const s = this.earnedSats;
      return s >= 1000 || Number.isInteger(s) ? 0 : s >= 10 ? 1 : 3;
    },
    earnedSuffix() {
      return feeUnit(this.data.totals.feeMsat);
    },
  },
  methods: {
    open() {
      this.load();
    },
    choose(period) {
      if (period !== this.period) {
        this.period = period;
        this.load();
      }
    },
    url(offset, limit) {
      const tz = new Date().getTimezoneOffset();
      return `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/lightning/routing?period=${this.period}&tz=${tz}&offset=${offset}&limit=${limit}`;
    },
    async load() {
      this.loading = true;
      this.error = "";
      this.hover = -1;
      try {
        const res = await API.get(this.url(0, PAGE));
        if (!res || !res.totals) {
          throw new Error("No answer from the node.");
        }
        this.data = res;
        this.forwards = res.forwards;
      } catch (error) {
        this.error = getErrorMessage(error, "Unable to read the routing history.");
      }
      this.loading = false;
    },
    async more() {
      this.loadingMore = true;
      try {
        const res = await API.get(this.url(this.forwards.length, PAGE));
        if (res && res.forwards) {
          this.forwards = this.forwards.concat(res.forwards);
          this.data.total = res.total;
        }
      } catch (error) {
        this.error = getErrorMessage(error, "Unable to read more forwards.");
      }
      this.loadingMore = false;
    },
    // A routed amount in whole sats: the msat precision fees need is noise
    // on a volume.
    routedSats(msat) {
      return Math.round((Number(msat) || 0) / 1000);
    },
    fee(msat) {
      return `${feeSats(msat)} ${feeUnit(msat)}`;
    },
    columnHeight(b) {
      // At least 2px, so the smallest earning still shows.
      return `max(2px, ${(b.feeMsat / this.top) * 100}%)`;
    },
    tipSide(i) {
      const n = this.data.buckets.length;
      return i < n / 4 ? "left" : i >= (3 * n) / 4 ? "right" : "";
    },
    bucketName(b) {
      return bucketLabel(b.start, this.data.unit);
    },
    tick(b, i) {
      return tickLabel(b.start, this.data.unit, i, this.data.buckets.length);
    },
    slotLabel(b) {
      const what = b.forwards ? `${this.fee(b.feeMsat)} earned, ${b.forwards} forwards` : "nothing routed";
      return `${this.bucketName(b)}: ${what}`;
    },
    meter(p) {
      const max = Math.max(...this.data.topPeers.map((x) => x.feeMsat)) || 1;
      return `${Math.max(2, (p.feeMsat / max) * 100)}%`;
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
    ago(ms) {
      return moment(ms).fromNow();
    },
    exact(ms) {
      return moment(ms).format("MMMM D, YYYY, h:mm:ss a");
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
  display: flex;
  align-items: flex-end;
  height: 120px;
  border-bottom: 1px solid var(--routing-track);
}
#routing-modal .routing-grid {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  border-top: 1px dashed var(--routing-track);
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
  color: #9c9c9c;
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
  #routing-modal .routing-peer-name {
    flex-basis: 100%;
  }
  #routing-modal .routing-peer-figure {
    flex-basis: 11rem;
  }
}
</style>
