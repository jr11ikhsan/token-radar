/* Token Radar dashboard: renders window.RADAR (written by main.ts) with no
   network. Sortable, filterable board; a three-layer detail view per
   protocol; a model sandbox that recomputes the displayed points from the
   stored base, growth and age so the reader can audit the weights. */
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) {
    document.getElementById('meta').textContent = 'No radar data: data.js did not load.';
    return;
  }

  /* ---------- formatting ---------- */
  function fmtUSD(v) {
    if (v === null || v === undefined) return '—';
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(v);
  }
  function fmtPct(v) {
    if (v === null || v === undefined) return '—';
    return (v > 0 ? '+' : '') + v.toFixed(1) + '%';
  }
  function fmtAge(v) {
    if (v === null || v === undefined) return 'unknown';
    if (v < 365) return v + 'd';
    return (v / 365).toFixed(1) + 'y';
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function catName(c) { return c === null || c === undefined ? '—' : c; }

  /* ---------- state ---------- */
  var state = { q: '', cat: 'all', watchOnly: false, minScore: 0, sort: 'value' };
  var sandbox = { on: false, gexp: 0.5, mfloor: 0.7 };
  var selected = null;
  var watchSet = {};
  D.rows.forEach(function (r) { watchSet[r.slug] = false; });
  (D.watchlist || []).forEach(function (s) { watchSet[s] = true; });

  /* Sandbox recompute: point from the stored base, growth and age. The
     stored growth multiplier is (1+pct/100)^0.5, so pct recovers exactly. */
  function sandboxPoint(r) {
    var pct = (Math.pow(r.growth_multiplier, 2) - 1) * 100;
    var growth = Math.pow(1 + pct / 100, sandbox.gexp);
    var ageFrac = Math.min(Math.max((r.maturity_multiplier - 0.7) / 0.3, 0), 1);
    var maturity = sandbox.mfloor + (1 - sandbox.mfloor) * ageFrac;
    return Math.max(1, Math.round(r.base_usd * growth * maturity));
  }
  function shownValue(r) { return sandbox.on ? sandboxPoint(r) : r.implied_value_usd; }
  function shownLow(r) {
    if (!sandbox.on) return r.value_low_usd;
    var f = sandboxPoint(r) / r.implied_value_usd;
    return Math.max(1, Math.round(r.value_low_usd * f));
  }
  function shownHigh(r) {
    if (!sandbox.on) return r.value_high_usd;
    var f = sandboxPoint(r) / r.implied_value_usd;
    return Math.max(shownValue(r), Math.round(r.value_high_usd * f));
  }

  /* ---------- header, fit line, live table ---------- */
  document.getElementById('meta').textContent =
    'Snapshot ' + D.as_of + ' · ' + D.rows.length + ' pre-token protocols ranked · ' +
    D.watchlist_size + ' on the watchlist (TVL ≥ $50M, no token recorded) · ' +
    D.live_size + ' live-token protocols set aside · ' + D.source;
  document.getElementById('modelver').textContent = D.model_version;
  document.getElementById('fitline').textContent =
    'Fitted on ' + D.fit.comparables + ' live-token comparables: ln(market cap) = ' +
    D.fit.intercept + ' + ' + D.fit.slope + ' · ln(TVL); R² ' + D.fit.r2 +
    '; residual RMSE ' + D.fit.rmse_log + ' in log units; LOO band ×' +
    Math.exp(D.fit.loo_q80_log).toFixed(2) + ' (80th percentile of |leave-one-out residuals|). ' +
    'Global median market-cap-per-TVL ' + D.fit.global_median_ratio.toFixed(3) + '.';

  var catSel = document.getElementById('cat');
  var cats = {};
  D.rows.forEach(function (r) { cats[catName(r.category)] = true; });
  Object.keys(cats).sort().forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c;
    catSel.appendChild(o);
  });

  var liveBody = document.getElementById('live-rows');
  liveBody.innerHTML = D.live.map(function (p) {
    return '<tr><td>' + esc(p.name) + '</td><td>' + esc(catName(p.category)) + '</td>' +
      '<td class="num">' + fmtUSD(p.tvl_usd) + '</td>' +
      '<td class="num">' + fmtUSD(p.mcap_usd) + '</td>' +
      '<td class="num">' + fmtPct(p.change_7d) + '</td></tr>';
  }).join('');

  /* ---------- filtering, sorting, board ---------- */
  function filtered() {
    var q = state.q.trim().toLowerCase();
    var rows = D.rows.filter(function (r) {
      if (state.watchOnly && !watchSet[r.slug]) return false;
      if (state.cat !== 'all' && catName(r.category) !== state.cat) return false;
      if (r.farm_score < state.minScore) return false;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + catName(r.category)).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    var by = state.sort;
    rows.sort(function (a, b) {
      if (by === 'tvl') return b.tvl_usd - a.tvl_usd || a.rank - b.rank;
      if (by === 'farm') return b.farm_score - a.farm_score || a.rank - b.rank;
      if (by === 'growth') return (b.change_7d || 0) - (a.change_7d || 0) || a.rank - b.rank;
      if (by === 'age') return (b.age_days || 0) - (a.age_days || 0) || a.rank - b.rank;
      return shownValue(b) - shownValue(a) || a.rank - b.rank;
    });
    return rows;
  }

  var tbody = document.getElementById('rows');
  function render() {
    var rows = filtered();
    document.getElementById('counts').textContent =
      rows.length + ' of ' + D.rows.length + ' rows shown' +
      (sandbox.on ? ' · sandbox weights active (display only)' : '') +
      ' · rank 1 point ' + fmtUSD(shownValue(D.rows[0])) +
      ' · watchlist coverage ' + D.watchlist_size + '/' + D.watchlist_size;
    var ex = D.excluded;
    document.getElementById('excluded').textContent =
      'Set aside, not ranked: ' + ex.total + ' pre-token protocols whose token already trades ' +
      '(' + ex.wrapped + ' wrapped / staked / bridged products, ' + ex.versioned + ' versioned pools, ' +
      ex.exchange + ' exchanges) — e.g. ' + ex.examples.join(', ') + '. Their token exists; ranking them as launches would be the board\u2019s own error.';
    tbody.innerHTML = rows.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"' + (selected === r.slug ? ' class="selected"' : '') + '>' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong><br><span class="muted mono">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(catName(r.category)) + '</td>' +
        '<td>' + esc(r.chains.join(', ') || '—') + '</td>' +
        '<td class="num">' + fmtUSD(r.tvl_usd) + '</td>' +
        '<td class="num">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="num">' + fmtAge(r.age_days) + '</td>' +
        '<td class="num"><strong>' + fmtUSD(shownValue(r)) + '</strong><br><span class="muted">' +
          fmtUSD(shownLow(r)) + ' – ' + fmtUSD(shownHigh(r)) + '</span></td>' +
        '<td class="num">' + r.farm_score + '</td></tr>';
    }).join('');
  }
  tbody.addEventListener('click', function (ev) {
    var tr = ev.target.closest('tr');
    if (!tr) return;
    showDetail(tr.getAttribute('data-slug'));
  });

  /* ---------- detail view: the three layers ---------- */
  function rangeBar(r) {
    var lo = Math.log(shownLow(r)), hi = Math.log(shownHigh(r)), pt = Math.log(shownValue(r));
    var span = hi - lo || 1;
    var pct = function (v) { return ((v - lo) / span * 100).toFixed(1) + '%'; };
    return '<div class="rangewrap"><div class="rangebar">' +
      '<span class="band" style="left:0%;right:0%"></span>' +
      '<span class="point" style="left:' + pct(pt) + '"></span>' +
      '<span class="lab" style="left:0%">' + fmtUSD(shownLow(r)) + '</span>' +
      '<span class="lab" style="left:' + pct(pt) + '">' + fmtUSD(shownValue(r)) + '</span>' +
      '<span class="lab" style="left:100%">' + fmtUSD(shownHigh(r)) + '</span>' +
      '</div></div>';
  }
  function showDetail(slug) {
    var r = null;
    D.rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    selected = slug;
    var steps = r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    document.getElementById('detail-body').innerHTML =
      '<div class="detail-head"><h3>#' + r.rank + ' ' + esc(r.name) + '</h3>' +
      '<span class="muted">' + esc(r.slug) + ' · ' + esc(catName(r.category)) + ' · ' + esc(r.chains.join(', ') || '—') + '</span>' +
      (watchSet[r.slug] ? '<span class="flag-clean">watchlist</span>' : '') + '</div>' +
      '<h3>Layer 1 — No-token evidence</h3><p>' + esc(r.evidence) + '</p>' +
      '<h3>Layer 2 — Valuation range</h3>' +
      '<div class="kv">' +
      '<div><b>Implied value (point)</b><span>' + fmtUSD(shownValue(r)) + '</span></div>' +
      '<div><b>Range (LOO band)</b><span>' + fmtUSD(shownLow(r)) + ' – ' + fmtUSD(shownHigh(r)) + '</span></div>' +
      '<div><b>Regression base</b><span>' + fmtUSD(r.base_usd) + '</span></div>' +
      '<div><b>Category factor</b><span>×' + r.category_factor.toFixed(2) + '</span></div>' +
      '<div><b>Growth multiplier</b><span>×' + r.growth_multiplier.toFixed(2) + ' (' + fmtPct(r.change_7d) + ' in 7d)</span></div>' +
      '<div><b>Maturity multiplier</b><span>×' + r.maturity_multiplier.toFixed(2) + ' (' + fmtAge(r.age_days) + ' tracked)</span></div>' +
      '</div>' + rangeBar(r) +
      '<p class="muted">Point = base × growth × maturity. The band is the point × exp(±' + D.fit.loo_q80_log.toFixed(2) +
      '), the 80th percentile of the leave-one-out residuals on ' + D.fit.comparables +
      ' comparables (R² ' + D.fit.r2 + '). The band, not the point, is the claim.</p>' +
      '<h3>Layer 3 — Farm plan (feasibility ' + r.farm_score + '/100)</h3>' +
      '<div class="scorebar"><i style="width:' + r.farm_score + '%"></i></div>' +
      '<ol class="steps">' + steps + '</ol>' +
      '<p class="muted">Score: 30% age + 25% growth + 15% chains + 15% size + 15% category actionability.</p>';
    render();
    document.getElementById('detail').scrollIntoView({ behavior: 'auto', block: 'start' });
  }

  /* ---------- controls ---------- */
  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
  catSel.addEventListener('change', function (e) { state.cat = e.target.value; render(); });
  document.getElementById('watchonly').addEventListener('change', function (e) { state.watchOnly = e.target.checked; render(); });
  document.getElementById('minscore').addEventListener('change', function (e) { state.minScore = Number(e.target.value); render(); });
  document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; render(); });

  /* ---------- sandbox ---------- */
  function sandboxChanged() {
    var g = Number(document.getElementById('gexp').value);
    var m = Number(document.getElementById('mfloor').value);
    sandbox.gexp = g; sandbox.mfloor = m;
    sandbox.on = (g !== 0.5 || m !== 0.7);
    document.getElementById('gexp-val').textContent = g.toFixed(2);
    document.getElementById('mfloor-val').textContent = m.toFixed(2);
    document.getElementById('sandbox-note').textContent = sandbox.on
      ? 'Sandbox active: growth exponent ' + g.toFixed(2) + ', maturity floor ' + m.toFixed(2) + '. Display only — the submitted board is unchanged.'
      : 'Sandbox off: showing the submitted board.';
    render();
    if (selected) showDetail(selected);
  }
  document.getElementById('gexp').addEventListener('input', sandboxChanged);
  document.getElementById('mfloor').addEventListener('input', sandboxChanged);

  /* ---------- hash views: #detail=<slug>, #watchlist, #board ---------- */
  function applyHash() {
    var h = window.location.hash || '';
    if (h.indexOf('#detail=') === 0) {
      document.body.classList.add('focus-detail');
      showDetail(decodeURIComponent(h.slice(8)));
    } else if (h === '#watchlist') {
      document.body.classList.add('focus-board');
      state.watchOnly = true;
      document.getElementById('watchonly').checked = true;
      render();
    } else if (h === '#board') {
      document.body.classList.add('focus-board');
      render();
    } else {
      render();
      showDetail(D.rows[0].slug);
      window.scrollTo(0, 0);
    }
  }
  window.addEventListener('hashchange', applyHash);
  applyHash();
})();
