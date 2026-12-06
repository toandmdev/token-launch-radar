// Token Radar model "peer-2". One file, two readers: main.ts runs it (node:vm) to write board.json,
// and the page runs the same file to draw the board, so the screenshots and board.json are one
// computation. Every number comes from the snapshot's own figures; no protocol name is special-cased.
//
//   peerMultiple(category) = exp( (n*median ln(mcap/tvl) of the category's live tokens + k*global median) / (n+k) )
//   momentum               = 1 + clamp(change_7d, -50, 100)/100 * 0.6
//   runway                 = 0.75 + min(days with no token, 900)/900 * 0.45
//   breadth                = 1 + min(chains - 1, 5) * 0.03
//   implied launch value   = tvl_usd * peerMultiple * momentum * runway * breadth
//   airdrop pool           = implied * 8%      drop per $1k = pool * 1000 / tvl_usd
(function (root) {
  'use strict';

  var C = {
    version: 'peer-2',
    shrink_k: 4,
    multiple_floor: 0.05,
    multiple_cap: 3,
    growth_floor: -50,
    growth_cap: 100,
    growth_weight: 0.6,
    runway_floor: 0.75,
    runway_range: 0.45,
    runway_days: 900,
    unknown_age_days: 365,
    breadth_step: 0.03,
    breadth_max_chains: 5,
    airdrop_share: 0.08,
    opportunity_apy: 0.05
  };

  // The watchlist's own product rule, applied below the floor too: a wrapped, staked or bridged
  // product of a token that trades is not a launch still to come.
  var PRODUCT_CATS = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
  var VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  var WRAPPED = /\b(wrapped|staked|staking)\b/i;
  var EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

  // Typical cost of one transaction, in dollars, by chain (late-2026 medians, a stated assumption).
  var GAS = { Ethereum: 3, Bitcoin: 2, Tron: 1, Binance: 0.1, Avalanche: 0.05, Arbitrum: 0.03, Base: 0.02, Optimism: 0.02, Polygon: 0.02,
    Linea: 0.03, Scroll: 0.03, Mantle: 0.02, Ink: 0.02, Unichain: 0.02, Sonic: 0.02, Berachain: 0.03, Monad: 0.01, Solana: 0.01,
    Sui: 0.01, Aptos: 0.01, 'Hyperliquid L1': 0.01, Stellar: 0.01, TON: 0.02, Near: 0.01, Starknet: 0.03, Plasma: 0.01 };
  var DEFAULT_GAS = 0.1;

  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
  function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }); var n = s.length; return n === 0 ? 0 : n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }
  function r4(x) { return Math.round(x * 1e4) / 1e4; }
  function days(asOf, listed) {
    if (!listed) return null;
    var a = Date.parse(asOf + 'T00:00:00Z'), b = Date.parse(listed + 'T00:00:00Z');
    return isFinite(a) && isFinite(b) ? Math.max(0, Math.floor((a - b) / 86400000)) : null;
  }
  function usd(n) {
    if (n < 0) return '-' + usd(-n);
    var a = n;
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e4) return '$' + Math.round(n / 1e3) + 'K';
    if (a >= 100) return '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+$)/, ',');
    if (a >= 1) return '$' + n.toFixed(2).replace(/\.00$/, '');
    return '$' + n.toFixed(2);
  }

  function isPreToken(p) { return p.gecko_id === null && p.symbol === null && !(p.mcap_usd > 0); }
  function isProduct(p) { return PRODUCT_CATS.indexOf(p.category) >= 0 || VERSIONED.test(p.name) || WRAPPED.test(p.name) || EXCHANGE.test(p.name); }
  function isLive(p) { return p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX'; }

  // Peer multiples: what the market pays per dollar of TVL for the tokens that already trade, by
  // category, shrunk toward the whole market's median so a category with one listed peer cannot run away.
  function peerTable(protocols) {
    var all = [], by = {};
    protocols.forEach(function (p) {
      if (!isLive(p)) return;
      var l = Math.log(p.mcap_usd / p.tvl_usd);
      all.push(l);
      (by[p.category || 'Other'] = by[p.category || 'Other'] || []).push(l);
    });
    var g = median(all), table = {};
    Object.keys(by).forEach(function (c) {
      var n = by[c].length, m = median(by[c]);
      table[c] = { n: n, raw: r4(Math.exp(m)), multiple: r4(clamp(Math.exp((n * m + C.shrink_k * g) / (n + C.shrink_k)), C.multiple_floor, C.multiple_cap)) };
    });
    return { global: r4(clamp(Math.exp(g), C.multiple_floor, C.multiple_cap)), live_count: all.length, table: table };
  }

  function stageOf(age) {
    if (age === null) return 'Unknown age';
    if (age < 180) return 'Fresh';
    if (age < 540) return 'Building';
    return 'Overdue';
  }

  function value(p, asOf, peers) {
    var age = days(asOf, p.listed_at);
    var peer = peers.table[p.category || 'Other'];
    var multiple = peer ? peer.multiple : peers.global;
    var growth = clamp(p.change_7d === null ? 0 : p.change_7d, C.growth_floor, C.growth_cap);
    var momentum = 1 + growth / 100 * C.growth_weight;
    var runway = C.runway_floor + Math.min(age === null ? C.unknown_age_days : age, C.runway_days) / C.runway_days * C.runway_range;
    var breadth = 1 + Math.min(Math.max(p.chains.length - 1, 0), C.breadth_max_chains) * C.breadth_step;
    var implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentum * runway * breadth));
    var pool = implied * C.airdrop_share;
    return {
      age_days: age, stage: stageOf(age), peer_multiple: multiple, peer_count: peer ? peer.n : 0,
      growth_pct: r4(growth), momentum: r4(momentum), runway: r4(runway), breadth: r4(breadth),
      implied_value_usd: implied, airdrop_pool_usd: Math.round(pool),
      drop_per_1k_usd: Math.round(pool * 1000 / Math.max(p.tvl_usd, 1) * 100) / 100,
      breakout: p.change_7d !== null && p.change_7d >= 10 && (age === null || age < 365)
    };
  }

  // The chain a farmer should use: the cheapest of the first three the protocol's TVL sits on.
  function farmChain(p) {
    var list = p.chains.slice(0, 3), best = list[0] || 'Ethereum';
    list.forEach(function (c) { if ((GAS[c] === undefined ? DEFAULT_GAS : GAS[c]) < (GAS[best] === undefined ? DEFAULT_GAS : GAS[best])) best = c; });
    return best;
  }

  function family(cat) {
    var c = (cat || '').toLowerCase();
    if (/lending|cdp|collateral/.test(c)) return 'lend';
    if (/dex/.test(c)) return 'dex';
    if (/derivative|prediction|options$/.test(c)) return 'perp';
    if (/rwa|stable|cedefi|payment|card/.test(c)) return 'rwa';
    if (/btc/.test(c)) return 'btc';
    if (c === 'chain' || /bridge/.test(c)) return 'chain';
    return 'vault';
  }

  var PLAYS = {
    lend: function (n, ch, cap) { return ['Supply ' + usd(cap) + ' of USDC to ' + n + ' on ' + ch + ' as collateral.',
      'Borrow 25% of that (' + usd(cap * 0.25) + ') in a stablecoin and supply it back, keeping the health factor above 2.',
      'Each week repay and re-borrow a small amount so the account shows ongoing use, not a one-off deposit.']; },
    dex: function (n, ch, cap) { return ['Add ' + usd(cap) + ' of liquidity to ' + n + "'s deepest stablecoin or ETH pair on " + ch + '; if the pool is concentrated, set a range of about plus or minus 5%.',
      'Swap ' + usd(Math.max(50, cap * 0.1)) + ' through ' + n + "'s own router once, so the wallet counts as a trader as well as an LP.",
      'Each week make one swap of at least $50 and re-centre the range if price has left it.']; },
    perp: function (n, ch, cap) { return ['Deposit ' + usd(cap) + ' of USDC as margin on ' + n + ' on ' + ch + '.',
      'Open a small hedged pair (long and short of equal size, 2x at most) so volume builds while price risk stays near zero; budget fees at 0.05% of volume.',
      'Each week trade about ' + usd(cap * 2) + ' of volume, roughly ' + usd(cap * 2 * 0.0005) + ' in fees, and close any position whose margin falls under 50%.']; },
    rwa: function (n, ch, cap) { return ['Mint or buy ' + usd(cap) + ' of ' + n + "'s yield or stable asset on " + ch + '; finish its KYC first if the app asks.',
      'Use the asset once in a second app (a lending market or a pool that lists it) so it shows real circulation.',
      'Each week top up the position by a small amount or move it between the listed venues.']; },
    btc: function (n, ch, cap) { return ['Deposit ' + usd(cap) + ' of BTC (or the BTC wrapper ' + n + ' accepts) into ' + n + ' on ' + ch + '.',
      'Put the receipt token ' + n + ' issues to work in one partner pool or vault, if one is listed in its app.',
      'Each week check that the receipt is still earning points and add a small deposit.']; },
    chain: function (n, ch, cap) { return ['Bridge ' + usd(cap) + ' of USDC to ' + n + ' through its own bridge page.',
      'Use three different apps on ' + n + ' (a swap, a lend and a liquidity deposit), splitting the funds between them.',
      'Each week make at least two transactions on ' + n + ' on different days; activity across weeks counts more than one large move.']; },
    vault: function (n, ch, cap) { return ['Deposit ' + usd(cap * 0.6) + ' of USDC into the largest vault ' + n + ' runs on ' + ch + '.',
      'Put the remaining ' + usd(cap * 0.4) + ' into a second ' + n + ' vault with a different asset or strategy, so the wallet holds two positions.',
      'Each week add a small deposit to one of the vaults; never withdraw in full until the plan ends.']; }
  };

  // A farm plan as numbers first, then words: capital, weeks, gas, forgone yield and the share of the
  // implied airdrop pool the capital would earn pro rata to TVL.
  function farmPlan(p, v) {
    var ch = farmChain(p), gas = GAS[ch] === undefined ? DEFAULT_GAS : GAS[ch];
    var cap = gas >= 1 ? 2500 : 1000;
    var weeks = v.stage === 'Fresh' ? 12 : v.stage === 'Building' ? 10 : 8;
    var txs = 4 + weeks + 2;
    var gasTotal = Math.round(gas * txs * 100) / 100;
    var opp = Math.round(cap * C.opportunity_apy * weeks * 7 / 365 * 100) / 100;
    var drop = Math.round(v.drop_per_1k_usd * cap / 10) / 100;
    var play = PLAYS[family(p.category)](p.name, ch, cap);
    var steps = [
      { text: 'Withdraw ' + usd(cap) + ' of USDC from an exchange straight to ' + ch + ' into a fresh wallet used only for this farm.', cost: 'about $1 withdrawal fee', time: '15 minutes' },
      { text: play[0], cost: usd(cap) + ' of capital, about ' + usd(gas * 2) + ' of gas', time: '10 minutes' },
      { text: play[1], cost: 'about ' + usd(gas * 2) + ' of gas', time: '10 minutes' },
      { text: play[2] + ' Keep this up for ' + weeks + ' weeks.', cost: 'about ' + usd(gas * weeks) + ' of gas in all', time: '5 minutes a week' },
      { text: 'Every week open ' + p.name + "'s points or rewards page; exit early if its TVL falls more than 25% in a week.", cost: 'free', time: '2 minutes a week' },
      { text: 'Hold to the end of week ' + weeks + ': at this TVL the capital is worth about ' + usd(drop) + ' of the ' + usd(v.airdrop_pool_usd) + ' implied airdrop pool, against ' + usd(gasTotal + opp) + ' of gas and forgone 5% yield.', cost: usd(opp) + ' of forgone yield', time: weeks + ' weeks' },
      { text: 'Claim only from the link on ' + p.name + "'s own site, never one sent in a message, then revoke the farm wallet's token approvals.", cost: 'about ' + usd(gas * 2) + ' of gas', time: '10 minutes' }
    ];
    return { chain: ch, gas_per_tx: gas, capital: cap, weeks: weeks, gas_total: gasTotal, opportunity_cost: opp, expected_drop: drop,
      net: Math.round((drop - gasTotal - opp) * 100) / 100, steps: steps };
  }

  function stepText(s) {
    var t = s.text + ' Cost: ' + s.cost + '. Time: ' + s.time + '.';
    return t.length > 600 ? t.slice(0, 597) + '...' : t;
  }

  // The whole radar from a snapshot: the ranked pre-token board and the live-token set kept apart.
  // Launch readiness, 0 to 100: a heuristic, not a forecast. Age 40%, 7d growth 25%, TVL depth 25%, chain breadth 10%.
  function readiness(p, v) {
    var a = v.age_days === null ? 0.3 : v.age_days < 180 ? 0.55 : v.age_days < 540 ? 1 : 0.8;
    var g = clamp(((p.change_7d === null ? 0 : p.change_7d) + 20) / 50, 0, 1);
    var t = clamp((Math.log10(Math.max(p.tvl_usd, 1e6)) - 6) / 3, 0, 1);
    var b = Math.min(p.chains.length, 4) / 4;
    return Math.round(100 * (0.4 * a + 0.25 * g + 0.25 * t + 0.1 * b));
  }
  function whyText(p, v, rank, rd) {
    var s = '#' + rank + ' because ' + usd(p.tvl_usd) + ' of TVL times a ' + v.peer_multiple.toFixed(2) + 'x ' + (p.category || 'Other') + ' peer multiple (' + v.peer_count + ' live peers)';
    s += p.change_7d === null ? ', with no 7d record' : ', ' + (p.change_7d >= 0 ? '+' : '') + p.change_7d.toFixed(1) + '% over 7 days';
    s += v.age_days === null ? ', age unknown' : ', ' + v.stage.toLowerCase() + ' at ' + v.age_days + ' days without a token';
    return s + '. Launch readiness ' + rd + ' of 100.';
  }

  function build(snap) {
    var peers = peerTable(snap.protocols);
    var watch = {};
    snap.watchlist.forEach(function (s) { watch[s] = true; });
    var rows = [];
    snap.protocols.forEach(function (p) {
      var listed = watch[p.slug] === true;
      if (!listed && (!isPreToken(p) || isProduct(p))) return;
      var v = value(p, snap.as_of, peers);
      var tier = listed ? 'Watchlist' : p.tvl_usd >= snap.floor_usd ? 'Off-list' : 'Early';
      rows.push({ p: p, v: v, tier: tier });
    });
    rows.sort(function (a, b) { return b.v.implied_value_usd - a.v.implied_value_usd || (a.p.slug < b.p.slug ? -1 : 1); });
    var board = rows.map(function (r, i) {
      var plan = farmPlan(r.p, r.v);
      var rd = readiness(r.p, r.v);
      return {
        readiness: rd, why: whyText(r.p, r.v, i + 1, rd),
        rank: i + 1, slug: r.p.slug, name: r.p.name, category: r.p.category, chains: r.p.chains, tier: r.tier,
        tvl_usd: r.p.tvl_usd, change_7d: r.p.change_7d, listed_at: r.p.listed_at, token_status: 'no token recorded',
        age_days: r.v.age_days, stage: r.v.stage, breakout: r.v.breakout,
        implied_value_usd: r.v.implied_value_usd, airdrop_pool_usd: r.v.airdrop_pool_usd, drop_per_1k_usd: r.v.drop_per_1k_usd,
        model: { peer_multiple: r.v.peer_multiple, peer_count: r.v.peer_count, growth_pct: r.v.growth_pct, momentum: r.v.momentum, runway: r.v.runway, breadth: r.v.breadth },
        plan: { chain: plan.chain, capital: plan.capital, weeks: plan.weeks, gas_total: plan.gas_total, opportunity_cost: plan.opportunity_cost, expected_drop: plan.expected_drop, net: plan.net },
        farm_steps: plan.steps.map(stepText)
      };
    });
    var live = snap.protocols.filter(isLive).map(function (p) {
      return { slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, symbol: p.symbol, change_7d: p.change_7d, mcap_tvl: r4(p.mcap_usd / p.tvl_usd) };
    }).sort(function (a, b) { return b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : 1); });
    return { constants: C, peers: peers, board: board, live: live };
  }

  root.RadarModel = { C: C, GAS: GAS, build: build, value: value, farmPlan: farmPlan, peerTable: peerTable, family: family, usd: usd, stepText: stepText };
})(typeof window !== 'undefined' ? window : globalThis);
