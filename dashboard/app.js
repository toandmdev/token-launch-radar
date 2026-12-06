// Token Radar page. It feeds the snapshot figures in data.js to model.js (the file main.ts also runs),
// checks every implied value against board.json's, and draws: the ranked board, filters, a TVL-by-growth
// radar plot, the value model with its peer multiples, a live-token peer table and a detail drawer per
// protocol with the value waterfall and a costed farm plan. No network, no framework.
(function () {
  'use strict';
  var SNAP = window.SNAPSHOT, M = window.RadarModel, app = document.getElementById('app');
  if (!SNAP || !M) { app.textContent = 'data.js or model.js is missing: run main.ts first.'; return; }

  var R = M.build(SNAP);
  var BOARD = R.board, LIVE = R.live, C = R.constants, usd = M.usd;
  var BY = {};
  BOARD.forEach(function (r) { BY[r.slug] = r; });
  var verified = BOARD.filter(function (r) { return window.BOARD_VALUES && window.BOARD_VALUES[r.slug] === r.implied_value_usd; }).length;

  var S = { tab: 'board', q: '', tier: 'All', cat: 'all', chain: 'all', stage: 'all', minTvl: 0, brk: false, sort: 'rank', dir: 1, p: null };

  function el(tag, a) {
    var n = document.createElement(tag);
    if (a) Object.keys(a).forEach(function (k) {
      var v = a[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) add(n, arguments[i]);
    return n;
  }
  function add(n, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(function (x) { add(n, x); });
    else n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  var SVGNS = 'http://www.w3.org/2000/svg';
  function svg(tag, a) { var n = document.createElementNS(SVGNS, tag); Object.keys(a || {}).forEach(function (k) { n.setAttribute(k, a[k]); }); return n; }
  function pct(x) { return x === null || x === undefined ? 'n/a' : (x > 0 ? '+' : '') + x.toFixed(1) + '%'; }
  function age(d) { return d === null ? 'unknown' : d >= 365 ? (d / 365).toFixed(1) + 'y' : d + 'd'; }
  function sum(a, f) { return a.reduce(function (s, x) { return s + f(x); }, 0); }

  // URL hash keeps every filter and the open protocol, so a view can be linked or screenshotted.
  var KEYS = ['tab', 'q', 'tier', 'cat', 'chain', 'stage', 'minTvl', 'brk', 'sort', 'dir', 'p'];
  function readHash() {
    var h = new URLSearchParams(location.hash.slice(1));
    KEYS.forEach(function (k) {
      if (!h.has(k)) return;
      var v = h.get(k);
      S[k] = k === 'minTvl' || k === 'dir' ? Number(v) : k === 'brk' ? v === '1' : v;
    });
  }
  function writeHash() {
    var h = new URLSearchParams(), d = { tab: 'board', q: '', tier: 'All', cat: 'all', chain: 'all', stage: 'all', minTvl: 0, brk: false, sort: 'rank', dir: 1, p: null };
    KEYS.forEach(function (k) { if (S[k] !== d[k] && S[k] !== null) h.set(k, k === 'brk' ? '1' : String(S[k])); });
    history.replaceState(null, '', h.toString() ? '#' + h.toString() : location.pathname);
  }
  function set(patch) { Object.keys(patch).forEach(function (k) { S[k] = patch[k]; }); writeHash(); render(); }

  function filtered() {
    var q = S.q.trim().toLowerCase();
    return BOARD.filter(function (r) {
      if (S.tier !== 'All' && r.tier !== S.tier) return false;
      if (S.cat !== 'all' && (r.category || 'Other') !== S.cat) return false;
      if (S.chain !== 'all' && r.chains.indexOf(S.chain) < 0) return false;
      if (S.stage !== 'all' && r.stage !== S.stage) return false;
      if (r.tvl_usd < S.minTvl) return false;
      if (S.brk && !r.breakout) return false;
      return !q || (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) >= 0;
    });
  }
  var SORTS = {
    rank: function (r) { return r.rank; }, name: function (r) { return r.name.toLowerCase(); }, tvl: function (r) { return -r.tvl_usd; },
    growth: function (r) { return r.change_7d === null ? 1e9 : -r.change_7d; }, age: function (r) { return r.age_days === null ? 1e9 : r.age_days; },
    peer: function (r) { return -r.model.peer_multiple; }, drop: function (r) { return -r.drop_per_1k_usd; }, ready: function (r) { return -r.readiness; }, net: function (r) { return -r.plan.net; }
  };
  function sorted(list) {
    var f = SORTS[S.sort] || SORTS.rank;
    return list.slice().sort(function (a, b) { var x = f(a), y = f(b); return x < y ? -S.dir : x > y ? S.dir : a.rank - b.rank; });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('div', { class: 'scope', 'aria-hidden': 'true' }),
        el('div', null, el('h1', { text: 'Token Radar' }), el('p', { text: 'Which protocol with no token on record is worth farming next, and what to do about it.' }))),
      el('div', { class: 'chips' },
        el('span', { class: 'chip', text: 'Snapshot ' + SNAP.as_of }),
        el('span', { class: 'chip', text: SNAP.protocols.length + ' DefiLlama protocols' }),
        el('span', { class: 'chip', text: 'Model ' + C.version }),
        el('span', { class: 'chip ' + (verified === BOARD.length ? 'ok' : 'bad'), text: (verified === BOARD.length ? 'board.json matches: ' : 'board.json differs: ') + verified + '/' + BOARD.length })));
  }

  function kpis() {
    var brk = BOARD.filter(function (r) { return r.breakout; }).length;
    var fresh = BOARD.filter(function (r) { return r.stage === 'Fresh'; }).length;
    var watch = BOARD.filter(function (r) { return r.tier === 'Watchlist'; }).length;
    function k(label, value, sub) { return el('div', { class: 'kpi' }, el('span', { text: label }), el('b', { text: value }), el('i', { text: sub })); }
    return el('section', { class: 'kpis' },
      k('Pre-token ranked', String(BOARD.length), 'no token recorded'),
      k('Watchlist covered', watch + ' / ' + SNAP.watchlist.length, 'floor ' + usd(SNAP.floor_usd) + ' TVL'),
      k('Implied launch value', usd(sum(BOARD, function (r) { return r.implied_value_usd; })), 'sum of the board'),
      k('Implied airdrop pools', usd(sum(BOARD, function (r) { return r.airdrop_pool_usd; })), (C.airdrop_share * 100) + '% of each launch'),
      k('Early signals', brk + ' breakouts', fresh + ' listed under 180 days'),
      k('Live tokens set aside', String(LIVE.length), 'market median ' + R.peers.global + 'x TVL'));
  }

  function tabs() {
    return el('div', { class: 'tabs', role: 'group', 'aria-label': 'View' },
      el('button', { class: 'tab', type: 'button', 'aria-pressed': String(S.tab === 'board'), text: 'Pre-token board (' + BOARD.length + ')', onclick: function () { set({ tab: 'board' }); } }),
      el('button', { class: 'tab', type: 'button', 'aria-pressed': String(S.tab === 'live'), text: 'Live tokens, the peer set (' + LIVE.length + ')', onclick: function () { set({ tab: 'live', p: null }); } }));
  }

  function options(list, cur, all) {
    return [el('option', { value: 'all', text: all })].concat(list.map(function (v) { return el('option', { value: v, text: v, selected: v === cur }); }));
  }
  function controls(n) {
    var cats = uniq(BOARD.map(function (r) { return r.category || 'Other'; }));
    var chains = uniq([].concat.apply([], BOARD.map(function (r) { return r.chains; })));
    var q = el('input', { type: 'search', placeholder: 'Search protocol, category or chain', value: S.q, 'aria-label': 'Search' });
    q.addEventListener('input', function () { S.q = q.value; writeHash(); renderBoardOnly(); });
    var active = S.q || S.tier !== 'All' || S.cat !== 'all' || S.chain !== 'all' || S.stage !== 'all' || S.minTvl || S.brk;
    return el('div', { class: 'controls' }, q,
      el('div', { class: 'seg', role: 'group', 'aria-label': 'Tier' }, ['All', 'Watchlist', 'Early', 'Off-list'].map(function (t) {
        return el('button', { type: 'button', 'aria-pressed': String(S.tier === t), text: t, onclick: function () { set({ tier: t }); } });
      })),
      sel('Category', options(cats, S.cat, 'All categories'), function (v) { set({ cat: v }); }),
      sel('Chain', options(chains, S.chain, 'All chains'), function (v) { set({ chain: v }); }),
      sel('Stage', options(['Fresh', 'Building', 'Overdue', 'Unknown age'], S.stage, 'Any stage'), function (v) { set({ stage: v }); }),
      sel('Minimum TVL', [0, 1e7, 5e7, 1e8, 5e8].map(function (v) { return el('option', { value: String(v), text: v ? 'TVL from ' + usd(v) : 'Any TVL', selected: S.minTvl === v }); }), function (v) { set({ minTvl: Number(v) }); }),
      el('label', { class: 'toggle' }, el('input', { type: 'checkbox', checked: S.brk, onchange: function (e) { set({ brk: e.target.checked }); } }), 'Breakouts only'),
      active ? el('button', { class: 'clear', type: 'button', text: 'Clear filters', onclick: function () { set({ q: '', tier: 'All', cat: 'all', chain: 'all', stage: 'all', minTvl: 0, brk: false }); } }) : null,
      el('span', { class: 'count', id: 'count' }, el('b', { text: String(n) }), ' of ' + BOARD.length + ' shown'));
  }
  function sel(label, opts, on) { var s = el('select', { 'aria-label': label }, opts); s.addEventListener('change', function () { on(s.value); }); return s; }
  function uniq(a) { var o = {}; a.forEach(function (x) { o[x] = (o[x] || 0) + 1; }); return Object.keys(o).sort(function (x, y) { return o[y] - o[x] || (x < y ? -1 : 1); }); }

  function th(key, label, right) {
    var on = S.sort === key;
    return el('th', { class: right ? 'r' : null, scope: 'col', 'aria-sort': on ? (S.dir === 1 ? 'descending' : 'ascending') : null },
      el('button', { type: 'button', onclick: function () { set(on ? { dir: -S.dir } : { sort: key, dir: 1 }); } }, label + (on ? (S.dir === 1 ? ' ↓' : ' ↑') : '')));
  }
  function boardTable(list) {
    if (!list.length) return el('div', { class: 'panel empty' }, 'No protocol matches these filters. ', el('button', { class: 'clear', type: 'button', text: 'Clear filters', onclick: function () { set({ q: '', tier: 'All', cat: 'all', chain: 'all', stage: 'all', minTvl: 0, brk: false }); } }));
    var top = BOARD[0].implied_value_usd;
    var body = el('tbody');
    sorted(list).forEach(function (r) {
      var w = Math.max(3, Math.round(Math.sqrt(r.implied_value_usd / top) * 70));
      body.appendChild(el('tr', { tabindex: '0', 'data-selected': String(S.p === r.slug), onclick: function () { set({ p: r.slug }); }, onkeydown: function (e) { if (e.key === 'Enter') set({ p: r.slug }); } },
        el('td', { class: 'rank num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'pname' }, el('b', null, r.name, el('span', { class: 'badge t-' + r.tier, text: r.tier }), r.breakout ? el('span', { class: 'badge brk', text: 'Breakout' }) : null),
          el('small', { text: (r.category || 'Other') + ' · ' + (r.chains.slice(0, 2).join(', ') || 'chain unknown') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') }))),
        el('td', { class: 'r num', text: usd(r.tvl_usd) }),
        el('td', { class: 'r num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: pct(r.change_7d) }),
        el('td', null, el('span', { class: 'stage s-' + r.stage.split(' ')[0], text: r.stage }), el('small', { class: 'muted num', text: ' ' + age(r.age_days) })),
        el('td', { class: 'r num', text: r.model.peer_multiple.toFixed(2) + 'x' }),
        el('td', { class: 'r' }, el('div', { class: 'vbar' }, el('div', { class: 'track' }, el('i', { style: 'width:' + w + 'px' })), el('span', { class: 'num', text: usd(r.implied_value_usd) }))),
        el('td', { class: 'r num', text: usd(r.drop_per_1k_usd) }),
        el('td', { class: 'r num', title: r.why, text: String(r.readiness) }),
        el('td', { class: 'r num ' + (r.plan.net >= 0 ? 'pos' : 'neg'), text: (r.plan.net >= 0 ? '+' : '') + usd(r.plan.net) })));
    });
    return el('div', { class: 'panel table-wrap' }, el('table', null,
      el('thead', null, el('tr', null, th('rank', '#'), th('name', 'Protocol'), th('tvl', 'TVL', 1), th('growth', '7d', 1), th('age', 'No token for'),
        th('peer', 'Peer x', 1), th('rank', 'Implied value', 1), th('drop', 'Drop / $1k', 1), th('ready', 'Ready', 1), th('net', 'Plan net', 1))), body));
  }

  // The radar plot: x is log TVL, y is seven-day growth, dot area is implied value, colour is tier.
  function radarPlot(list) {
    var W = 300, H = 210, P = 26, s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'TVL against seven-day growth for the rows shown' });
    var lx = function (t) { return P + (Math.log10(Math.max(t, 5e6)) - 6.7) / (10 - 6.7) * (W - P - 6); };
    var ly = function (g) { return 8 + (1 - (Math.max(-30, Math.min(30, g || 0)) + 30) / 60) * (H - P - 8); };
    [[-30, '-30%'], [0, '0%'], [30, '+30%']].forEach(function (g) {
      s.appendChild(svg('line', { x1: P, x2: W - 4, y1: ly(g[0]), y2: ly(g[0]), stroke: '#26313c', 'stroke-dasharray': g[0] ? '2 3' : '' }));
      var t = svg('text', { x: 0, y: ly(g[0]) + 3, fill: '#8a97a4', 'font-size': 9 }); t.textContent = g[1]; s.appendChild(t);
    });
    [[1e7, '$10M'], [1e8, '$100M'], [1e9, '$1B']].forEach(function (v) { var t = svg('text', { x: lx(v[0]) - 12, y: H - 6, fill: '#8a97a4', 'font-size': 9 }); t.textContent = v[1]; s.appendChild(t); });
    var col = { Watchlist: '#6cb6ff', Early: '#3fd8a0', 'Off-list': '#b59cff' }, top = BOARD[0].implied_value_usd;
    list.slice().reverse().forEach(function (r) {
      var c = svg('circle', { cx: lx(r.tvl_usd).toFixed(1), cy: ly(r.change_7d).toFixed(1), r: (2 + Math.sqrt(r.implied_value_usd / top) * 9).toFixed(1), fill: r.breakout ? '#f3b54a' : col[r.tier], 'fill-opacity': S.p === r.slug ? 1 : 0.55, stroke: S.p === r.slug ? '#fff' : 'none' });
      var t = svg('title', {}); t.textContent = r.name + ': ' + usd(r.implied_value_usd); c.appendChild(t); s.appendChild(c);
    });
    return el('section', { class: 'panel radar' }, el('h2', { text: 'Radar: TVL by 7-day growth' }), s,
      el('div', { class: 'legend' }, el('span', { style: '--c:#6cb6ff', text: 'Watchlist' }), el('span', { style: '--c:#3fd8a0', text: 'Early' }), el('span', { style: '--c:#b59cff', text: 'Off-list' }), el('span', { style: '--c:#f3b54a', text: 'Breakout' })));
  }

  function modelCard() {
    var cats = Object.keys(R.peers.table).map(function (k) { return [k, R.peers.table[k]]; })
      .filter(function (x) { return BOARD.some(function (r) { return (r.category || 'Other') === x[0]; }); })
      .sort(function (a, b) { return b[1].multiple - a[1].multiple; }).slice(0, 7);
    var max = cats.length ? cats[0][1].multiple : 1;
    return el('section', { class: 'panel' }, el('h2', { text: 'Value model ' + C.version }),
      el('div', { class: 'formula', text: 'implied  = TVL × peer × momentum × runway\n           × breadth\npeer    = category mcap/TVL, shrunk\nmomentum = 1 + clamp(7d,' + C.growth_floor + ',' + C.growth_cap + ')% × ' + C.growth_weight + '\nrunway   = ' + C.runway_floor + ' + min(days,' + C.runway_days + ')/' + C.runway_days + ' × ' + C.runway_range + '\nbreadth  = 1 + ' + C.breadth_step + ' per extra chain (max ' + C.breadth_max_chains + ')\npool     = implied × ' + (C.airdrop_share * 100) + '%' }),
      el('p', { text: 'Peer multiple: the median market cap per dollar of TVL of the ' + R.peers.live_count + ' live tokens in the same category, shrunk toward the market median (' + R.peers.global + 'x) with weight ' + C.shrink_k + ' so a thin category cannot run away. No protocol name is special-cased.' }),
      el('table', { class: 'peers' }, el('tbody', null, cats.map(function (x) {
        return el('tr', null, el('td', { text: x[0] }), el('td', { style: 'width:90px' }, el('div', { class: 'pbar', style: 'width:' + Math.round(x[1].multiple / max * 90) + 'px' })), el('td', { class: 'r num', text: x[1].multiple.toFixed(2) + 'x' }), el('td', { class: 'r muted', text: 'n=' + x[1].n }));
      }))));
  }

  function liveTable() {
    var body = el('tbody');
    LIVE.forEach(function (r) {
      body.appendChild(el('tr', null, el('td', null, el('div', { class: 'pname' }, el('b', { text: r.name + (r.symbol ? ' (' + r.symbol + ')' : '') }), el('small', { text: (r.category || 'Other') + ' · ' + r.chains.slice(0, 2).join(', ') }))),
        el('td', { class: 'r num', text: usd(r.tvl_usd) }), el('td', { class: 'r num', text: usd(r.mcap_usd) }), el('td', { class: 'r num', text: r.mcap_tvl.toFixed(2) + 'x' }),
        el('td', { class: 'r num ' + (r.change_7d >= 0 ? 'pos' : 'neg'), text: pct(r.change_7d) }), el('td', { text: 'trades' })));
    });
    return el('div', { class: 'panel table-wrap' }, el('table', null,
      el('caption', { class: 'muted', style: 'padding:8px;text-align:left', text: 'Protocols whose token already trades. Kept off the ranked board; their market cap per dollar of TVL sets the peer multiples the model uses.' }),
      el('thead', null, el('tr', null, ['Protocol', 'TVL', 'Market cap', 'Mcap / TVL', '7d', 'Token'].map(function (h, i) { return el('th', { class: i ? 'r' : null }, el('button', { type: 'button', text: h })); }))), body));
  }

  function drawer() {
    var r = BY[S.p];
    if (!r) return null;
    var m = r.model, steps = r.farm_steps;
    var parts = [['TVL', r.tvl_usd]], v = r.tvl_usd;
    [['x peer ' + m.peer_multiple + ' (n=' + m.peer_count + ')', m.peer_multiple], ['x momentum ' + m.momentum, m.momentum], ['x runway ' + m.runway, m.runway], ['x breadth ' + m.breadth, m.breadth]]
      .forEach(function (x) { v = v * x[1]; parts.push([x[0], v]); });
    var maxv = Math.max.apply(null, parts.map(function (x) { return x[1]; }));
    var peers = LIVE.filter(function (l) { return l.category === r.category; }).slice(0, 5);
    function card(l, b) { return el('div', { class: 'card' }, el('span', { text: l }), el('b', { text: b })); }
    return [el('div', { class: 'scrim', onclick: function () { set({ p: null }); } }),
      el('aside', { class: 'detail', role: 'dialog', 'aria-modal': 'true', 'aria-label': r.name },
        el('header', null, el('div', null, el('span', { class: 'muted', text: 'Rank ' + r.rank + ' of ' + BOARD.length + ' · ' + r.tier }),
          el('h2', null, r.name, r.breakout ? el('span', { class: 'badge brk', text: 'Breakout' }) : null),
          el('div', { class: 'muted', text: (r.category || 'Other') + ' on ' + r.chains.slice(0, 4).join(', ') + (r.chains.length > 4 ? ' and ' + (r.chains.length - 4) + ' more' : '') + ' · listed ' + (r.listed_at || 'date unknown') + ' · no token recorded for ' + age(r.age_days) + ' (' + r.stage + ')' })),
          el('button', { class: 'close', type: 'button', text: 'Close', onclick: function () { set({ p: null }); } })),
        el('section', null, el('h3', { text: 'Why it ranks here' }), el('p', { class: 'note', text: r.why })),
        el('section', null, el('h3', { text: 'Implied launch value' }),
          el('div', { class: 'wf' }, parts.map(function (x, i) {
            var last = i === parts.length - 1;
            return [el('span', { text: x[0] }), el('div', { class: 'bar' + (last ? ' total' : ''), style: 'width:' + Math.max(2, Math.round(x[1] / maxv * 100)) + '%' }), el('b', { text: usd(x[1]) })];
          })),
          el('p', { class: 'note', text: 'Recomputed in the page: ' + usd(r.implied_value_usd) + (window.BOARD_VALUES && window.BOARD_VALUES[r.slug] === r.implied_value_usd ? ', identical to board.json.' : ', board.json differs.') + ' 7-day TVL change ' + pct(r.change_7d) + '. A model of what a launch would be worth if the record held, not a price or a promise that a token comes.' })),
        el('section', null, el('h3', { text: 'Plan math, ' + usd(r.plan.capital) + ' for ' + r.plan.weeks + ' weeks on ' + r.plan.chain }),
          el('div', { class: 'cards' }, card('Airdrop pool', usd(r.airdrop_pool_usd)), card('Your share', usd(r.plan.expected_drop)), card('Drop per $1k', usd(r.drop_per_1k_usd)),
            card('Gas', usd(r.plan.gas_total)), card('Forgone yield', usd(r.plan.opportunity_cost)), card('Net', (r.plan.net >= 0 ? '+' : '') + usd(r.plan.net)))),
        el('section', null, el('h3', { text: 'Farm plan' }), el('ol', { class: 'steps' }, steps.map(function (s) {
          var a = s.indexOf(' Cost: '), b = s.indexOf(' Time: ');
          return el('li', null, a > 0 ? s.slice(0, a) : s, a > 0 ? el('div', { class: 'meta' }, el('em', { text: s.slice(a + 1, b > a ? b : undefined).replace(/\.$/, '') }), b > 0 ? el('em', { text: s.slice(b + 1).replace(/\.$/, '') }) : null) : null);
        }))),
        peers.length ? el('section', null, el('h3', { text: 'Live peers in ' + r.category }), el('table', { class: 'peers' }, el('tbody', null, peers.map(function (l) {
          return el('tr', null, el('td', { text: l.name }), el('td', { class: 'r num', text: usd(l.mcap_usd) + ' mcap' }), el('td', { class: 'r num', text: l.mcap_tvl.toFixed(2) + 'x TVL' }));
        })))) : null)];
  }

  var tableSlot = null;
  function renderBoardOnly() {
    var list = filtered();
    if (tableSlot) { tableSlot.textContent = ''; add(tableSlot, boardTable(list)); }
    var c = document.getElementById('count'); if (c) { c.textContent = ''; add(c, [el('b', { text: String(list.length) }), ' of ' + BOARD.length + ' shown']); }
  }
  function render() {
    app.textContent = '';
    var list = filtered();
    var shell = el('div', { class: 'shell' }, header(), kpis(), tabs());
    if (S.tab === 'live') {
      add(shell, el('div', { class: 'grid' }, liveTable(), el('div', { class: 'side' }, modelCard())));
    } else {
      tableSlot = el('div', null, boardTable(list));
      add(shell, [controls(list.length), el('div', { class: 'grid' }, tableSlot, el('div', { class: 'side' }, radarPlot(list), modelCard()))]);
    }
    add(shell, drawer());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && S.p) set({ p: null }); });
})();
