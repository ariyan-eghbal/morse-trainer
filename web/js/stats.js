'use strict';
/* Stats page: charts over time, per-character table, confusions, backup. Uses globals from app.js. */
(() => {
  const DAY = 86400000;
  const COLORS = { visual: '#338ced', koch: '#e76624' }; // validated categorical pair on the dark surface
  const ALL_ITEMS = Object.values(Morse.SETS).flat();
  const ITEM = new Map(ALL_ITEMS.map(i => [i.id, i]));
  const SINGLE = new Map(ALL_ITEMS.filter(i => i.kind !== 'prosign' && i.kind !== 'abbr').map(i => [i.label, i]));
  const BY_CODE = new Map();
  ALL_ITEMS.forEach(i => { const k = i.code.replace(/\s+/g, ''); if (!BY_CODE.has(k)) BY_CODE.set(k, i); });
  let range = Store.get('statsRange', 30);
  let sort = { key: 'acc', dir: 1 };

  /* ---------- time buckets ---------- */
  const dayStart = ts => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  const weekStart = ts => { const d = new Date(dayStart(ts)); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
  const fmtDay = ts => new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });

  function buckets(from, weekly) {
    const out = [];
    const d = new Date(weekly ? weekStart(from) : dayStart(from));
    const end = dayStart(Date.now());
    while (d.getTime() <= end) { out.push(d.getTime()); d.setDate(d.getDate() + (weekly ? 7 : 1)); }
    return out;
  }
  const fmtDur = secs => {
    if (secs > 0 && secs < 60) return '< 1 min';
    const m = Math.round(secs / 60);
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  };

  /* ---------- charts (inline SVG) ---------- */
  const PAD = { l: 46, r: 64, t: 14, b: 30 };
  function frame(el, height) {
    const W = Math.max(320, el.clientWidth || 640);
    return { W, H: height, pw: W - PAD.l - PAD.r, ph: height - PAD.t - PAD.b };
  }
  function xTickIdx(n) {
    const want = Math.min(n, 6);
    if (want <= 1) return [0];
    return [...new Set(Array.from({ length: want }, (_, i) => Math.round((i * (n - 1)) / (want - 1))))];
  }
  function yAxis(f, ticks, y, fmt) {
    return ticks.map(v => '<line class="grid" x1="' + PAD.l + '" x2="' + (PAD.l + f.pw) + '" y1="' + y(v) + '" y2="' + y(v) + '"/>' +
      '<text class="ax" x="' + (PAD.l - 8) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + fmt(v) + '</text>').join('');
  }
  function tooltip(wrap) {
    let tip = wrap.querySelector('.tip');
    if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; wrap.appendChild(tip); }
    return tip;
  }
  function placeTip(wrap, tip, x, html) {
    tip.innerHTML = html;
    tip.style.display = 'block';
    const w = tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(wrap.clientWidth - w, x - w / 2)) + 'px';
  }

  /** series: [{name, color, values: (number|null)[] aligned to labels}] */
  function lineChart(el, { labels, series, yMax, yTicks, fmt, tipFmt = fmt, step = false, height = 220 }) {
    const f = frame(el, height);
    const n = labels.length;
    const x = i => PAD.l + (n === 1 ? f.pw / 2 : (i * f.pw) / (n - 1));
    const y = v => PAD.t + f.ph - (v / yMax) * f.ph;
    let svg = '<svg width="' + f.W + '" height="' + f.H + '" role="img">' + yAxis(f, yTicks, y, fmt);
    svg += xTickIdx(n).map(i => '<text class="ax" x="' + x(i) + '" y="' + (f.H - 8) + '" text-anchor="middle">' + labels[i].short + '</text>').join('');
    svg += '<line class="cross" x1="0" x2="0" y1="' + PAD.t + '" y2="' + (PAD.t + f.ph) + '" style="display:none"/>';
    const ends = [];
    for (const s of series) {
      const pts = s.values.map((v, i) => (v == null ? null : [x(i), y(v)])).filter(Boolean);
      if (!pts.length) continue;
      let d = 'M' + pts[0][0] + ' ' + pts[0][1];
      for (let k = 1; k < pts.length; k++) d += step ? ' H' + pts[k][0] + ' V' + pts[k][1] : ' L' + pts[k][0] + ' ' + pts[k][1];
      svg += '<path d="' + d + '" fill="none" stroke="' + s.color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
      if (pts.length <= 45) svg += pts.map(p => '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="4" fill="' + s.color + '" stroke="#1a1714" stroke-width="2"/>').join('');
      const last = pts[pts.length - 1];
      ends.push({ y: last[1], x: last[0], name: s.name, color: s.color });
    }
    // direct labels at line ends, nudged apart
    ends.sort((a, b) => a.y - b.y);
    for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;
    if (series.length > 1) svg += ends.map(e => '<text class="end-label" x="' + (e.x + 8) + '" y="' + (e.y + 4) + '">' + esc(e.name) + '</text>').join('');
    svg += '<rect class="hit" x="' + PAD.l + '" y="' + PAD.t + '" width="' + f.pw + '" height="' + f.ph + '" fill="transparent"/></svg>';
    el.innerHTML = '<div class="chart-wrap">' + svg + '</div>';
    const wrap = el.firstChild, svgEl = wrap.querySelector('svg'), cross = svgEl.querySelector('.cross');
    const tip = tooltip(wrap);
    svgEl.querySelector('.hit').addEventListener('mousemove', e => {
      const r = svgEl.getBoundingClientRect();
      const i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - PAD.l) / f.pw) * (n - 1))));
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.style.display = '';
      placeTip(wrap, tip, x(i), '<b>' + labels[i].long + '</b>' + series.map(s =>
        '<div><i class="sw" style="background:' + s.color + '"></i>' + esc(s.name) + ': <b>' + (s.values[i] == null ? '—' : tipFmt(s.values[i])) + '</b></div>').join(''));
    });
    svgEl.querySelector('.hit').addEventListener('mouseleave', () => { cross.style.display = 'none'; tip.style.display = 'none'; });
  }

  /** Stacked bars. series: [{name, color, values: number[]}] */
  function barChart(el, { labels, series, fmt, tipFmt = fmt, height = 200 }) {
    const f = frame(el, height);
    const n = labels.length;
    const totals = labels.map((_, i) => series.reduce((a, s) => a + s.values[i], 0));
    const max = Math.max(1, ...totals);
    const step = niceStep(max / 4);
    const yMax = Math.ceil(max / step) * step;
    const ticks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step);
    const y = v => PAD.t + f.ph - (v / yMax) * f.ph;
    const band = f.pw / n, bw = Math.max(2, Math.min(28, band - 2));
    const bx = i => PAD.l + i * band + (band - bw) / 2;
    let svg = '<svg width="' + f.W + '" height="' + f.H + '" role="img">' + yAxis(f, ticks, y, fmt);
    svg += xTickIdx(n).map(i => '<text class="ax" x="' + (bx(i) + bw / 2) + '" y="' + (f.H - 8) + '" text-anchor="middle">' + labels[i].short + '</text>').join('');
    labels.forEach((_, i) => {
      let base = 0;
      const segs = series.map(s => ({ s, v: s.values[i] })).filter(o => o.v > 0);
      segs.forEach((o, k) => {
        const top = y(base + o.v), bottom = y(base);
        const h = Math.max(0, bottom - top - (k > 0 ? 2 : 0)); // 2px surface gap between stacked segments
        const r = k === segs.length - 1 ? Math.min(4, bw / 2, h) : 0;
        svg += '<path d="' + roundTop(bx(i), top, bw, h, r) + '" fill="' + o.s.color + '"/>';
        base += o.v;
      });
      svg += '<rect class="bar-hit" data-i="' + i + '" x="' + (PAD.l + i * band) + '" y="' + PAD.t + '" width="' + band + '" height="' + f.ph + '" fill="transparent"/>';
    });
    svg += '</svg>';
    el.innerHTML = '<div class="chart-wrap">' + svg + '</div>';
    const wrap = el.firstChild, tip = tooltip(wrap);
    wrap.querySelectorAll('.bar-hit').forEach(h => {
      h.addEventListener('mouseenter', () => {
        const i = +h.dataset.i;
        h.classList.add('on');
        placeTip(wrap, tip, bx(i) + bw / 2, '<b>' + labels[i].long + '</b>' + series.map(s =>
          '<div><i class="sw" style="background:' + s.color + '"></i>' + esc(s.name) + ': <b>' + tipFmt(s.values[i]) + '</b></div>').join(''));
      });
      h.addEventListener('mouseleave', () => { h.classList.remove('on'); tip.style.display = 'none'; });
    });
  }
  function roundTop(x, y, w, h, r) {
    if (h <= 0) return '';
    return 'M' + x + ' ' + (y + h) + ' V' + (y + r) + ' Q' + x + ' ' + y + ' ' + (x + r) + ' ' + y + ' H' + (x + w - r) +
      ' Q' + (x + w) + ' ' + y + ' ' + (x + w) + ' ' + (y + r) + ' V' + (y + h) + ' Z';
  }
  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))));
    const m = raw / p;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
  }
  function legend(series) {
    return '<div class="legend chart-legend">' + series.map(s => '<span><i class="sw" style="background:' + s.color + '"></i>' + esc(s.name) + '</span>').join('') + '</div>';
  }
  function dataTable(labels, series, fmt) {
    const rows = labels.map((l, i) => ({ l, vals: series.map(s => s.values[i]) })).filter(r => r.vals.some(v => v != null && v !== 0));
    return '<details class="table-view"><summary>Show as table</summary><table class="history"><thead><tr><th>Date</th>' +
      series.map(s => '<th class="num">' + esc(s.name) + '</th>').join('') + '</tr></thead><tbody>' +
      rows.map(r => '<tr><td>' + r.l.long + '</td>' + r.vals.map(v => '<td class="num">' + (v == null ? '—' : fmt(v)) + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></details>';
  }

  /* ---------- aggregation ---------- */
  function streak(days) {
    let s = 0;
    let d = dayStart(Date.now());
    if (!days.has(d)) d = new Date(new Date(d).setDate(new Date(d).getDate() - 1)).getTime(); // today not practised yet
    while (days.has(d)) { s++; const x = new Date(d); x.setDate(x.getDate() - 1); d = x.getTime(); }
    return s;
  }
  const kochItem = c => SINGLE.get(c);

  function perChar(vis, koch) {
    const m = new Map();
    const recentFrom = Date.now() - 7 * DAY;
    const get = id => m.get(id) || (m.set(id, { item: ITEM.get(id), vn: 0, vok: 0, vms: 0, kn: 0, kok: 0, rn: 0, rok: 0, on: 0, ook: 0 }), m.get(id));
    const add = (e, n, ok, ts) => { if (ts >= recentFrom) { e.rn += n; e.rok += ok; } else { e.on += n; e.ook += ok; } };
    for (const s of vis) for (const [id, [n, ok, ms]] of Object.entries(s.chars || {})) {
      if (!ITEM.has(id)) continue;
      const e = get(id); e.vn += n; e.vok += ok; e.vms += ms; add(e, n, ok, s.date);
    }
    for (const s of koch) for (const [c, n] of Object.entries(s.sent || {})) {
      const it = kochItem(c); if (!it) continue;
      const w = (s.wrong || {})[c] || 0;
      const e = get(it.id); e.kn += n; e.kok += n - w; add(e, n, n - w, s.date);
    }
    return [...m.values()].map(e => ({
      ...e, n: e.vn + e.kn, acc: (e.vok + e.kok) / (e.vn + e.kn),
      ms: e.vn ? e.vms / e.vn : null,
      trend: e.rn >= 3 && e.on >= 3 ? e.rok / e.rn - e.ook / e.on : null,
    }));
  }

  function confusions(vis, koch) {
    const m = new Map();
    const add = (item, ansItem, ansText) => {
      const key = item.id + '>' + (ansItem ? ansItem.id : ansText);
      if (!m.has(key)) m.set(key, { item, ansItem, ansText, n: 0 });
      m.get(key).n++;
    };
    for (const s of vis) for (const [id, d, ans] of s.wrong || []) {
      const item = ITEM.get(id); if (!item) continue;
      if (d === 0) add(item, BY_CODE.get(ans.replace(/\s+/g, '')), ans);
      else add(item, (Morse.norm(ans) && ALL_ITEMS.find(i => Morse.matches(ans, i))) || null, ans.toUpperCase());
    }
    for (const s of koch) for (const [c, heard] of s.conf || []) {
      const item = kochItem(c); if (item) add(item, kochItem(heard) || null, heard);
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }

  /* ---------- render ---------- */
  function render() {
    $$('[data-range]').forEach(b => b.classList.toggle('on', +b.dataset.range === range));
    const h = History.get();
    // start at the range start, or at the first session if that is later (no empty lead-in)
    const first = Math.min(Date.now(), ...h.visual.map(s => s.date), ...h.koch.map(s => s.date));
    const from = range ? Math.max(dayStart(Date.now()) - (range - 1) * DAY, dayStart(first)) : first;
    const vis = h.visual.filter(s => s.date >= from), koch = h.koch.filter(s => s.date >= from);
    renderStorage();
    const body = $('#st-body');
    if (!h.visual.length && !h.koch.length) {
      body.innerHTML = '<div class="empty"><p>No sessions recorded yet. Finish a visual or Koch session and your progress shows up here.</p>' +
        '<div class="actions left"><button class="btn primary" data-go="v-sets">Visual training</button><button class="btn" data-go="koch-setup">Koch training</button></div></div>';
      return;
    }
    const weekly = !range && Date.now() - from > 120 * DAY;
    const keys = buckets(from, weekly);
    const bucketOf = ts => (weekly ? weekStart(ts) : dayStart(ts));
    const idx = new Map(keys.map((k, i) => [k, i]));
    const labels = keys.map(k => ({ short: fmtDay(k), long: (weekly ? 'Week of ' : '') + new Date(k).toLocaleDateString([], { weekday: weekly ? undefined : 'short', month: 'short', day: 'numeric', year: 'numeric' }) }));
    const z = () => keys.map(() => 0);
    const vN = z(), vOk = z(), vMs = z(), kC = z(), kOk = z(), vMin = z(), kMin = z();
    const lesson = keys.map(() => null);
    for (const s of vis) { const i = idx.get(bucketOf(s.date)); if (i == null) continue; vN[i] += s.n; vOk[i] += s.ok; vMs[i] += s.ms || 0; vMin[i] += (s.secs || 0) / 60; }
    for (const s of koch) {
      const i = idx.get(bucketOf(s.date)); if (i == null) continue;
      kC[i] += s.chars; kOk[i] += (s.acc / 100) * s.chars; kMin[i] += (s.secs || 0) / 60;
      lesson[i] = Math.max(lesson[i] || 0, s.lesson);
    }
    // summary
    const allDays = new Set([...h.visual, ...h.koch].map(s => dayStart(s.date)));
    const daysIn = new Set([...vis, ...koch].map(s => dayStart(s.date)));
    const secs = [...vis, ...koch].reduce((a, s) => a + (s.secs || 0), 0);
    const tv = vN.reduce((a, b) => a + b, 0), tvOk = vOk.reduce((a, b) => a + b, 0);
    const tk = kC.reduce((a, b) => a + b, 0), tkOk = kOk.reduce((a, b) => a + b, 0);
    const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');
    let html = '<div class="stat-row">' +
      stat(vis.length + koch.length, 'sessions') +
      stat(secs ? fmtDur(secs) : '—', 'practice time') +
      stat(daysIn.size, 'days practised') +
      stat(streak(allDays) + ' 🔥', 'day streak') +
      stat(pct(tvOk, tv), 'visual accuracy · ' + tv + ' answers') +
      stat(pct(tkOk, tk), 'Koch copy accuracy · ' + tk + ' chars') +
      stat(ks.best + ' / ' + (Morse.KOCH.length - 1), 'Koch lessons unlocked') +
      '</div>';

    const accSeries = [
      { name: 'Visual', color: COLORS.visual, values: vN.map((n, i) => (n ? (vOk[i] / n) * 100 : null)) },
      { name: 'Koch', color: COLORS.koch, values: kC.map((n, i) => (n ? (kOk[i] / n) * 100 : null)) },
    ].filter(s => s.values.some(v => v != null));
    const minSeries = [
      { name: 'Visual', color: COLORS.visual, values: vMin },
      { name: 'Koch', color: COLORS.koch, values: kMin },
    ].filter(s => s.values.some(v => v > 0));
    const msSeries = [{ name: 'Avg. answer time', color: COLORS.visual, values: vN.map((n, i) => (n ? vMs[i] / n / 1000 : null)) }];
    const lessonSeries = [{ name: 'Koch lesson', color: COLORS.koch, values: lesson }];
    const per = weekly ? 'week' : 'day';

    html += '<div class="chart-grid">' +
      card('Accuracy per ' + per, 'Share of answers / copied characters that were right', 'ch-acc', accSeries.length > 1 ? legend(accSeries) : '', dataTable(labels, accSeries, v => Math.round(v) + '%')) +
      card('Practice time per ' + per, 'Minutes spent in sessions', 'ch-min', minSeries.length > 1 ? legend(minSeries) : '', dataTable(labels, minSeries, v => Math.round(v * 10) / 10 + ' min')) +
      (tv ? card('Visual answer speed', 'Average seconds per answer — lower is better', 'ch-ms', '', dataTable(labels, msSeries, v => v.toFixed(1) + ' s')) : '') +
      (tk ? card('Koch lesson reached', 'Highest lesson practised each ' + per, 'ch-lesson', '', dataTable(labels, lessonSeries, v => 'Lesson ' + v)) : '') +
      '</div>';

    // per character
    const pc = perChar(vis, koch);
    const weakest = pc.filter(e => e.n >= 3).sort((a, b) => a.acc - b.acc).slice(0, 10).filter(e => e.acc < 1);
    html += '<h2>Characters</h2><div class="pc-head"><p class="muted small">Every character you practised in this period, by ear (Koch) and by sight (visual). Click a column to sort.</p>' +
      (weakest.length ? '<button class="btn small primary" id="st-weak">Practise my ' + weakest.length + ' weakest ▶</button>' : '') + '</div>' +
      '<div id="st-chars"></div>';

    // confusions
    const conf = confusions(vis, koch).slice(0, 12);
    html += '<h2>Most common mix-ups</h2>' + (conf.length
      ? '<table class="history conf"><thead><tr><th>Asked</th><th></th><th>You answered</th><th class="num">Times</th></tr></thead><tbody>' +
        conf.map(c => {
          const twin = c.ansItem && Morse.partners(c.item, ALL_ITEMS).find(p => p.item.id === c.ansItem.id);
          return '<tr><td><b class="mono">' + labelHTML(c.item) + '</b> <span class="mono code-t">' + esc(codeText(c.item.code)) + '</span></td><td class="muted">→</td><td>' +
            (c.ansItem ? '<b class="mono">' + labelHTML(c.ansItem) + '</b> <span class="mono code-t">' + esc(codeText(c.ansItem.code)) + '</span>'
              : '<span class="mono">' + esc(/^[.\- ]+$/.test(c.ansText) ? codeText(c.ansText) : c.ansText) + '</span>') +
            (twin ? ' <span class="badge">' + twin.types.join(' & ') + ' twin</span>' : '') +
            '</td><td class="num">' + c.n + '</td></tr>';
        }).join('') + '</tbody></table>'
      : '<p class="muted">No mix-ups in this period.</p>');

    body.innerHTML = html;
    if (accSeries.length) lineChart($('#ch-acc'), { labels, series: accSeries, yMax: 100, yTicks: [0, 25, 50, 75, 100], fmt: v => v + '%', tipFmt: v => Math.round(v) + '%' });
    if (minSeries.length) barChart($('#ch-min'), { labels, series: minSeries, fmt: v => v + 'm', tipFmt: v => (Math.round(v * 10) / 10) + ' min' });
    if (tv) {
      const mx = Math.max(1, ...msSeries[0].values.filter(v => v != null));
      const st = niceStep(mx / 4), top = Math.ceil(mx / st) * st;
      lineChart($('#ch-ms'), { labels, series: msSeries, yMax: top, yTicks: Array.from({ length: Math.round(top / st) + 1 }, (_, i) => +(i * st).toFixed(2)), fmt: v => v + 's', tipFmt: v => v.toFixed(1) + ' s' });
    }
    if (tk) {
      const top = Math.max(5, Math.ceil((Math.max(...lesson.filter(v => v != null)) + 1) / 5) * 5);
      lineChart($('#ch-lesson'), { labels, series: lessonSeries, yMax: top, yTicks: Array.from({ length: 6 }, (_, i) => Math.round((i * top) / 5)), fmt: v => String(v), tipFmt: v => 'Lesson ' + v, step: true });
    }
    renderCharTable(pc);
    const w = $('#st-weak');
    if (w) w.addEventListener('click', () => startVisual(weakest.map(e => e.item), 'random'));
  }

  function card(title, sub, id, legendHTML, table) {
    return '<div class="chart-card"><div class="chart-title"><b>' + title + '</b><span class="muted small">' + sub + '</span></div>' +
      legendHTML + '<div class="chart" id="' + id + '"></div>' + table + '</div>';
  }

  function renderCharTable(pc) {
    const box = $('#st-chars');
    if (!pc.length) { box.innerHTML = '<p class="muted">Nothing practised in this period.</p>'; return; }
    const val = { char: e => ALL_ITEMS.indexOf(e.item), n: e => e.n, acc: e => e.acc, ms: e => e.ms ?? Infinity, trend: e => e.trend ?? 0 };
    pc.sort((a, b) => (val[sort.key](a) - val[sort.key](b)) * sort.dir || b.n - a.n);
    const th = (key, label, cls = '') => '<th class="sortable ' + cls + (sort.key === key ? ' sorted' : '') + '" data-sort="' + key + '">' + label +
      (sort.key === key ? (sort.dir > 0 ? ' ▲' : ' ▼') : '') + '</th>';
    box.innerHTML = '<table class="history chars"><thead><tr>' + th('char', 'Character') + '<th>Code</th>' + th('n', 'Tries', 'num') +
      th('acc', 'Accuracy') + th('ms', 'Avg. answer', 'num') + th('trend', 'Last 7 days vs. before', 'num') + '</tr></thead><tbody>' +
      pc.map(e => {
        const a = Math.round(e.acc * 100);
        const tr = e.trend == null ? '<span class="muted">—</span>'
          : Math.abs(e.trend) < 0.02 ? '<span class="muted">→ steady</span>'
          : e.trend > 0 ? '<span class="ok">▲ +' + Math.round(e.trend * 100) + ' pts</span>' : '<span class="bad">▼ ' + Math.round(e.trend * 100) + ' pts</span>';
        return '<tr><td><b class="mono big">' + labelHTML(e.item) + '</b></td><td class="mono code-t">' + esc(codeText(e.item.code)) + '</td>' +
          '<td class="num">' + e.n + '<div class="muted tiny">' + [e.vn ? e.vn + ' visual' : '', e.kn ? e.kn + ' by ear' : ''].filter(Boolean).join(' · ') + '</div></td>' +
          '<td><div class="accbar"><span style="width:' + a + '%"></span></div> <b>' + a + '%</b></td>' +
          '<td class="num">' + (e.ms == null ? '<span class="muted">—</span>' : (e.ms / 1000).toFixed(1) + ' s') + '</td>' +
          '<td class="num">' + tr + '</td></tr>';
      }).join('') + '</tbody></table>';
    box.querySelectorAll('[data-sort]').forEach(t => t.addEventListener('click', () => {
      const k = t.dataset.sort;
      sort = sort.key === k ? { key: k, dir: -sort.dir } : { key: k, dir: k === 'n' ? -1 : 1 };
      renderCharTable(pc);
    }));
  }

  /* ---------- data: export / import / delete ---------- */
  // Imported files are untrusted: rebuild every session from known, type-checked fields.
  const num = v => (Number.isFinite(+v) ? +v : 0);
  const KOCH_SET = new Set(Morse.KOCH);
  const countMap = (o, ok) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => ok(k)).map(([k, v]) => [k, num(v)]));
  function cleanVisual(s) {
    return {
      date: num(s.date), secs: num(s.secs),
      sets: (Array.isArray(s.sets) ? s.sets : []).filter(k => k in Morse.SETS),
      dir: ['c2k', 'k2c', 'mix'].includes(s.dir) ? s.dir : 'c2k',
      order: ['sequential', 'pairs', 'random'].includes(s.order) ? s.order : 'random',
      n: num(s.n), ok: num(s.ok), ms: num(s.ms),
      chars: Object.fromEntries(Object.entries(s.chars || {}).filter(([id, v]) => ITEM.has(id) && Array.isArray(v)).map(([id, v]) => [id, [num(v[0]), num(v[1]), num(v[2])]])),
      wrong: (Array.isArray(s.wrong) ? s.wrong : []).filter(w => Array.isArray(w) && ITEM.has(w[0])).map(w => [w[0], w[1] ? 1 : 0, String(w[2] ?? '').slice(0, 40)]),
    };
  }
  function cleanKoch(s) {
    return {
      date: num(s.date), secs: num(s.secs), lesson: Math.max(1, Math.min(Morse.KOCH.length - 1, Math.round(num(s.lesson)) || 1)),
      acc: num(s.acc), chars: num(s.chars), wpm: num(s.wpm), eff: num(s.eff), passed: !!s.passed,
      sent: countMap(s.sent, k => KOCH_SET.has(k)), wrong: countMap(s.wrong, k => KOCH_SET.has(k)),
      conf: (Array.isArray(s.conf) ? s.conf : []).filter(c => Array.isArray(c) && KOCH_SET.has(c[0])).map(c => [c[0], String(c[1] ?? '').slice(0, 3)]),
    };
  }
  function renderStorage() {
    let bytes = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k.startsWith('morse-trainer.')) bytes += (k.length + (localStorage.getItem(k) || '').length) * 2;
    }
    const h = History.get();
    $('#st-storage').innerHTML = 'Saved in this browser\'s <b>localStorage</b> for <b>' + esc(location.origin === 'null' ? 'local file' : location.origin) +
      '</b>: ' + h.visual.length + ' visual and ' + h.koch.length + ' Koch sessions, ' + (bytes / 1024).toFixed(1) +
      ' KB of ~5 MB. Other browsers, or opening the app from a different address, keep separate data. Use export/import to back up or move it.';
  }
  const msg = (t, cls = '') => { const m = $('#st-msg'); m.className = 'small ' + cls; m.textContent = t; };

  $('#st-export').addEventListener('click', () => {
    const data = { app: 'morse-trainer', version: 1, exported: new Date().toISOString(), history: History.get(), koch: ks, visual: vs };
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'morse-trainer-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    msg('Backup downloaded.', 'ok');
  });
  $('#st-import-btn').addEventListener('click', () => $('#st-import').click());
  $('#st-import').addEventListener('change', async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!data || data.app !== 'morse-trainer' || !data.history) throw new Error('This is not a Morse Trainer backup file.');
      const h = History.get();
      let added = 0;
      for (const kind of ['visual', 'koch']) {
        const key = s => s.date + '|' + (s.n ?? s.chars);
        const seen = new Set(h[kind].map(key));
        for (const s of data.history[kind] || []) {
          if (!s || typeof s.date !== 'number') continue;
          const c = kind === 'visual' ? cleanVisual(s) : cleanKoch(s);
          if (seen.has(key(c))) continue;
          h[kind].push(c); seen.add(key(c)); added++;
        }
        h[kind].sort((a, b) => a.date - b.date);
      }
      History.save();
      if (data.koch) {
        const maxL = Morse.KOCH.length - 1;
        ks.best = Math.min(maxL, Math.max(ks.best, Math.round(num(data.koch.best)) || 1));
        ks.lesson = Math.min(maxL, Math.max(ks.lesson, Math.round(num(data.koch.lesson)) || 1));
        for (const [c, s] of Object.entries(data.koch.stats || {})) {
          if (!KOCH_SET.has(c) || !s) continue;
          if (!ks.stats[c] || num(s.sent) > ks.stats[c].sent) ks.stats[c] = { sent: num(s.sent), wrong: num(s.wrong) };
        }
        saveKS();
      }
      msg('Imported ' + added + ' new session' + (added === 1 ? '' : 's') + ' (duplicates skipped).', 'ok');
      render();
    } catch (err) {
      msg('Import failed: ' + err.message, 'bad');
    }
  });
  let armed = 0;
  $('#st-delete').addEventListener('click', e => {
    const b = e.currentTarget;
    if (!armed) {
      b.textContent = 'Click again to delete all history';
      b.classList.add('armed');
      armed = setTimeout(() => { armed = 0; b.textContent = 'Delete history'; b.classList.remove('armed'); }, 4000);
      return;
    }
    clearTimeout(armed); armed = 0;
    b.textContent = 'Delete history'; b.classList.remove('armed');
    History.set({ v: 1, visual: [], koch: [] });
    ks.stats = {};
    saveKS();
    msg('History deleted. Settings and your current Koch lesson were kept.', 'ok');
    render();
  });

  $$('[data-range]').forEach(b => b.addEventListener('click', () => { range = +b.dataset.range; Store.set('statsRange', range); render(); }));

  let resizeTimer = 0;
  enter.stats = () => {
    msg('');
    render();
    const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 150); };
    listen(window, 'resize', onResize);
  };
})();
