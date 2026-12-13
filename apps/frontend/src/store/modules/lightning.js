import API from "@/helpers/api";
import { toPrecision } from "@/helpers/units";
import bytesToHexString from "@/helpers/bytes-to-hex";

// import Events from '~/helpers/events';
// import { sleep } from '@/helpers/utils';

// Helper function to sort lightning transactions by date
// function sortTransactions(a, b) {
//     if (a.creationDate > b.creationDate) {
//         return -1;
//     }

//     if (a.creationDate < b.creationDate) {
//         return 1;
//     }

//     return 0;
// }

// Initial state
const state = () => ({
  operational: false,
  unlocked: false,
  syncedToChain: true, // assume true to prevent modal flickering
  version: "",
  currentBlock: 0,
  blockHeight: 0,
  percent: -1, //for loading state
  balance: {
    total: -1,
    confirmed: -1,
    pending: -1,
    // Our funds on their way into channels: added by resizes that haven't
    // locked, and our side of channels still opening. In neither wallet
    // balance until then.
    movingIn: 0
  },
  alias: "",
  color: "",
  pubkey: "",
  lndConnectUrls: {
    restTor: "",
    restLocal: "",
    grpcTor: "",
    grpcLocal: ""
  },
  uris: [],
  numPendingChannels: 0,
  numActiveChannels: -1,
  // What the node forwarded for other nodes in the last 30 days, for the
  // Summary card: -1 while loading.
  routing30d: { forwards: -1, feeMsat: -1 },
  routing30dAt: 0,
  numPeers: -1,
  channels: [
    { type: "loading" },
    { type: "loading" },
    { type: "loading" },
    { type: "loading" }
  ],
  connectionCode: "unknown",
  maxSend: -1,
  maxReceive: -1,
  transactions: [
    { type: "loading" },
    { type: "loading" },
    { type: "loading" },
    { type: "loading" }
  ],
  confirmedTransactions: [],
  pendingTransactions: [],
  pendingChannelEdit: {},
  recoveryInfo: {
    recoveryMode: false,
    recoveryFinished: false,
    progress: 0
  },
  watchtowerServiceUri: "",
  watchtowerServiceUris: [],
  watchtowers: []
});

// Functions to update the state directly
const mutations = {
  isOperational(state, operational) {
    state.operational = operational;
  },

  setSync(state, sync) {
    state.percent = Number(toPrecision(parseFloat(sync.percent) * 100, 2));
    state.blockHeight = sync.knownBlockCount;
    state.currentBlock = sync.processedBlocks;
  },

  isUnlocked(state, unlocked) {
    state.unlocked = unlocked;
  },

  setVersion(state, version) {
    state.version = version;
  },

  setConnectionCode(state, code) {
    state.connectionCode = code;
  },

  setNumPeers(state, numPeers) {
    state.numPeers = numPeers;
  },

  setRouting30d(state, totals) {
    state.routing30d = totals
      ? { forwards: Number(totals.forwards) || 0, feeMsat: Number(totals.feeMsat) || 0 }
      : { forwards: null, feeMsat: null };
  },

  setRouting30dAt(state, at) {
    state.routing30dAt = at;
  },

  setNumActiveChannels(state, numActiveChannels) {
    state.numActiveChannels = numActiveChannels;
  },

  setSyncedToChain(state, syncedToChain) {
    state.syncedToChain = syncedToChain;
  },

  setChannels(state, channels) {
    state.channels = channels;
  },

  setChannelFocus(state, channel) {
    state.pendingChannelEdit = channel;
  },

  setBalance(state, balance) {
    if (balance.confirmed !== undefined) {
      state.balance.confirmed = parseInt(balance.confirmed);
    }

    if (balance.pending !== undefined) {
      state.balance.pending = parseInt(balance.pending);
    }

    if (balance.movingIn !== undefined) {
      state.balance.movingIn = parseInt(balance.movingIn) || 0;
    }

    state.balance.total = state.balance.confirmed;
  },

  setMaxReceive(state, maxReceive) {
    state.maxReceive = maxReceive;
  },

  setMaxSend(state, maxSend) {
    state.maxSend = maxSend;
  },

  setTransactions(state, transactions) {
    state.transactions = transactions;
  },

  setConfirmedTransactions(state, confirmedTransactions) {
    state.confirmedTransactions = confirmedTransactions;
  },

  setPendingTransactions(state, pendingTransactions) {
    state.pendingTransactions = pendingTransactions;
  },

  setPubKey(state, pubkey) {
    state.pubkey = pubkey;
  },

  setAlias(state, alias) {
    state.alias = alias;
  },
  setColor(state, color) {
    state.color = color;
  },

  setUris(state, uris) {
    state.uris = uris;
  },

  setLndConnectUrls(state, urls) {
    state.lndConnectUrls = urls;
  },



  setRecoveryInfo(state, info) {
    state.recoveryInfo = info;
  },


  setWatchtowerServiceUri(state, uri) {
    state.watchtowerServiceUri = uri;
  },

  setWatchtowerServiceUris(state, uris) {
    state.watchtowerServiceUris = uris;
  },

  setWatchtowers(state, towers) {
    state.watchtowers = towers;
  }
};

// Functions to get data from the API
const actions = {
  async getStatus({ commit }) {
    const status = await API.get(
      `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/info/status`
    );
    if (status) {
      commit("isOperational", status.operational);
      commit("isUnlocked", status.unlocked);
    }

    // launch unlock modal after 30 sec
    // if (!status.unlocked) {
    //   await sleep(30000);
    //   const { unlocked } = await API.get(`${process.env.VUE_APP_API_BASE_URL}/v1/lnd/info/status`);
    //   commit('isUnlocked', unlocked);
    //   if (!unlocked) {
    //     Events.$emit('unlock-modal-open');
    //   }
    // }
  },

  async getSync({ commit }) {
    const sync = await API.get(
      `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/info/sync`
    );
    if (sync && sync.percent) {
      commit("setSync", sync);
    }
  },

  async getRecoveryInfo ({ commit }) {
    const recoveryInfo = await API.get(
      `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/info/recovery`
    );
    if (recoveryInfo && recoveryInfo.progress && Number(recoveryInfo.progress) >= 0) {
      commit("setRecoveryInfo", recoveryInfo);
    }
  },



  //basically fetches everything
  async getLndPageData({ commit, dispatch }) {
    const data = await API.get(
      `${process.env.VUE_APP_API_BASE_URL}/v1/pages/lnd`
    );

    if (data) {
      const channels = data.channels || [];
      dispatch("getChannels", channels);

      const lightningInfo = data.lightningInfo;

      commit("setAlias", lightningInfo.alias);
      commit("setColor", lightningInfo.color || "");
      commit("setUris", lightningInfo.uris);
      commit("setPubKey", lightningInfo.identityPubkey);
      commit("setVersion", lightningInfo.version);
      commit("setNumPeers", lightningInfo.numPeers);
      commit("setNumActiveChannels", lightningInfo.numActiveChannels);
      commit("setSyncedToChain", lightningInfo.syncedToChain);
    }
  },

  async getConnectionCode({ commit }) {
    const uris = await API.get(
      `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/info/uris`
    );

    if (uris && uris.length > 0) {
      commit("setConnectionCode", uris[0]);
    } else {
      commit("setConnectionCode", "Could not determine lnd connection code");
    }
  },

  // Deprecated, this endpoint returns balance data minus estimated channel closing fees
  // These estimates have caused many customers to be confused by the numbers displayed in the dashboard (leaky sats)
  // Instead we can calculate our total balance by getting the sum of each channel's localBalance
  async getBalance({ commit }) {
    const balance = await API.get(
      `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/wallet/lightning`
    );

    if (balance) {
      commit("setBalance", { confirmed: balance.balance });
    }
  },

  // The last 30 days' routing totals, in the viewer's time zone, for the
  // Summary card: asked at most every five minutes (the page polls every few
  // seconds, and on a busy node each answer reads a month of the log). Unknown (null) when the node can't say, which hides the row
  // rather than leaving it loading.
  async getRouting30d({ commit, state }) {
    const now = Date.now();
    if (state.routing30dAt && now - state.routing30dAt < 5 * 60 * 1000) {
      return;
    }
    commit("setRouting30dAt", now);
    let tz = "UTC";
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch (error) {
      tz = "UTC";
    }
    try {
      const res = await API.getStrict(
        `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/lightning/routing?period=30d&limit=0&tz=${encodeURIComponent(tz)}`
      );
      commit("setRouting30d", res && res.totals);
    } catch (error) {
      if (state.routing30d.forwards === -1) {
        commit("setRouting30d", null);
      }
      // Asked again in about half a minute, not five (a locked wallet at
      // page load, for one).
      commit("setRouting30dAt", now - 4.5 * 60 * 1000);
    }
  },

  async getChannels({ commit }, preFetchedChannels = []) {
    let rawChannels;

    if (preFetchedChannels.length) {
      //eg when used by lnd page
      rawChannels = preFetchedChannels;
    } else {
      rawChannels = await API.get(
        `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/channel`
      );
    }

    const channels = [];
    let confirmedBalance = 0;
    let pendingBalance = 0;
    let maxReceive = 0;
    let maxSend = 0;
    let movingIn = 0;

    if (rawChannels) {
      // Loop through channels to determine pending balance, max payment amount, and sort channels by type
      rawChannels.forEach(channel => {
        const localBalance = parseInt(channel.localBalance) || 0;
        const remoteBalance = parseInt(channel.remoteBalance) || 0;

        if (channel.type === "OPEN") {
          if (channel.active) {
            channel.status = "Online";
          } else {
            channel.status = "Offline";
          }

          //max receive = max remote balance in a channel
          //max send = max local balance in a channel

          // if (remoteBalance > maxReceive) {
          //   maxReceive = remoteBalance;
          // }

          // if (localBalance > maxSend) {
          //   maxSend = localBalance;
          // }

          maxReceive += remoteBalance;
          maxSend += localBalance;

          // The local balance is the least across a resize's candidates:
          // what we add is on top of it until the resize locks. The wallet
          // keeps counting the coins it spends until the transaction goes
          // out, so only from then.
          const splice = channel.pendingSplice;
          if (
            splice &&
            !splice.dead &&
            ["broadcast", "confirmed"].includes(splice.state) &&
            splice.relayStatus !== "rejected"
          ) {
            movingIn += Math.max(0, parseInt(splice.localDeltaSat) || 0);
          }

          confirmedBalance += localBalance;
        } else if (channel.type === "PENDING_OPEN_CHANNEL") {
          pendingBalance += localBalance;
          movingIn += localBalance;
          channel.status = "Opening";
        } else if (
          [
            "WAITING_CLOSING_CHANNEL",
            "FORCE_CLOSING_CHANNEL",
            "PENDING_CLOSING_CHANNEL"
          ].indexOf(channel.type) > -1
        ) {
          pendingBalance += localBalance;
          if (channel.fundingSpentUnknown) {
            // Not closing: its funds were moved by a transaction this
            // version doesn't recognise, and nothing will happen to them
            // until Lightning Fork is updated.
            channel.status = "Needs update";
            channel.name = "Needs update";
            channel.purpose = "A channel this version of Lightning Fork can't follow";
          } else {
            channel.status = "Closing";

            // Lnd doesn't provide initiator or autopilot data via rpc. So, we just display a generic closing message.
            channel.name = "Closing Channel";
            channel.purpose = "A channel that is in the process of closing";
          }
        } else {
          channel.status = "Unknown";
        }

        if (channel.name === "" && !channel.initiator) {
          channel.name = "Inbound Channel";
          channel.purpose = "A channel that another node has opened to you";
        }

        // Set placeholder values if autopilot
        if (channel.managed === false && channel.initiator) {
          channel.name = "Autopilot";
          channel.purpose = "Managed by autopilot";
        }

        channels.push(channel);
      });
      commit("setChannels", channels);
      commit("setBalance", {
        confirmed: confirmedBalance,
        pending: pendingBalance,
        movingIn
      });
      commit("setMaxReceive", maxReceive);
      commit("setMaxSend", maxSend);
    }
  },

  async getTransactions({ commit, state }) {
    // Get invoices and payments
    const invoices = await API.get(
      `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/lightning/invoices`
    );
    const payments = await API.get(
      `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/lightning/payments`
    );

    if (!invoices || !payments) {
      return;
    }

    let transactions = [];
    let incomingTransactions = [];
    let outgoingTransactions = [];

    if (invoices) {
      incomingTransactions = invoices.map(tx => {
        let type = "incoming";
        if (tx.state === "CANCELED") {
          type = "expired";
        } else if (tx.state === "OPEN") {
          type = "pending";
        }
        return {
          type,
          amount: Number(tx.value),
          timestamp: tx.settled
            ? new Date(Number(tx.settleDate) * 1000)
            : new Date(Number(tx.creationDate) * 1000),
          description: tx.memo || "",
          expiresOn: new Date(
            (Number(tx.creationDate) + Number(tx.expiry)) * 1000
          ),
          paymentRequest: tx.paymentRequest,
          // r_preimage is the hex-encoded preimage (32 byte) which will allow settling an incoming HTLC payable to this preimage.
          hexPreImage: bytesToHexString(tx.rPreimage)
        };
      });
      transactions = [...transactions, ...incomingTransactions];
    }

    if (payments) {
      outgoingTransactions = payments.map(tx => {
        //load tx from state to copy description
        const preFetchedTx = state.transactions.find(
          trx =>
            trx.type === "outgoing" &&
            trx.paymentPreImage === tx.paymentPreimage
        );

        // A payment that paid a SHA256 invoice through the service is
        // described by that invoice, not by the service's request.
        const bitcoinInvoice = tx.bitcoinInvoice || null;
        return {
          type: "outgoing",
          amount: Number(tx.value),
          timestamp: new Date(Number(tx.creationDate) * 1000),
          paymentRequest: tx.paymentRequest,
          paymentPreImage: tx.paymentPreimage,
          fee: Number(tx.feeSat),
          bitcoinInvoice,
          description: bitcoinInvoice
            ? bitcoinInvoice.description || "SHA256 invoice"
            : preFetchedTx
            ? preFetchedTx.description
            : ""
        };
      });

      transactions = [...transactions, ...outgoingTransactions];
    }

    //Sort by recent to oldest
    transactions.sort((tx1, tx2) => tx2.timestamp - tx1.timestamp);

    //filter out new outgoing payments
    const newOutgoingTransactions = outgoingTransactions.filter(
      tx =>
        !state.transactions.some(
          trx => trx.paymentPreImage === tx.paymentPreImage
        )
    );

    //update $store
    commit("setTransactions", transactions);

    // Fetch descriptions of all new outgoing transactions
    for (let tx of newOutgoingTransactions) {
      if (!tx.paymentRequest || tx.bitcoinInvoice) {
        //example - in case of a keysend tx there is no payment request
        continue;
      }
      // A BOLT 12 payment's request is the lni1 invoice it paid, which the
      // BOLT 11 decoder behind this endpoint can't read.
      if (tx.paymentRequest.toLowerCase().startsWith("lni")) {
        continue;
      }

      try {
        const invoiceDetails = await API.get(
          `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/lightning/invoice?paymentRequest=${tx.paymentRequest}`
        );
        if (invoiceDetails && invoiceDetails.description) {
          //load state's txs
          const updatedTransactions = state.transactions;

          //find tx to update
          const txIndex = updatedTransactions.findIndex(
            trx => trx.paymentPreImage === tx.paymentPreImage
          );

          if (txIndex !== -1) {
            const outgoingTx = updatedTransactions[txIndex];
            //update tx description and state
            outgoingTx.description = invoiceDetails.description;
            commit("setTransactions", transactions);
          }
        }
      } catch (error) {
        // console.log(error);
      }
    }
  },

  selectChannel({ commit }, channel) {
    commit("setChannelFocus", channel);
  },

  // The URLs carry the admin macaroon: the dashboard password is asked
  // again where there is one. Throws on a refusal, for the screen to show.
  async getLndConnectUrls({ commit }, { password } = {}) {
    const res = await API.post(
      `${process.env.VUE_APP_API_BASE_URL}/v1/system/lndconnect-urls`,
      password ? { password } : {}
    );
    if (res && res.data) {
      commit("setLndConnectUrls", res.data);
    }
  },

  clearLndConnectUrls({ commit }) {
    commit("setLndConnectUrls", {});
  },

  async getWatchtowerServiceUri({ commit }) {
    const info = await API.get(
      `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/watchtower/watchtower-info`
    );
    if (info && info.uris) {
      commit("setWatchtowerServiceUri", info.uris[0]);
      commit("setWatchtowerServiceUris", info.uris);
    }
  },

  async listWatchtowers({ commit }) {
    const towers = await API.get(
      `${process.env.VUE_APP_API_BASE_URL}/v1/lnd/watchtower/list-watchtowers`
    );
    if (towers) {
      commit("setWatchtowers", towers);
    }
  }
};

const getters = {
  status(state) {
    const data = {
      class: "loading",
      text: "Loading..."
    };

    if (state.operational) {
      if (state.unlocked) {
        data.class = "active";
        data.text = "Active";
      } else {
        data.class = "inactive";
        data.text = "Locked";
      }
    }

    return data;
  }
};

export default {
  namespaced: true,
  state,
  getters,
  actions,
  mutations
};
