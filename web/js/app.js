'use strict';
/* ================= helpers ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const Store = {
  get(k, d) { try { const v = localStorage.getItem('morse-trainer.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('morse-trainer.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
/* ================= session history (for the stats page) =================
   localStorage key "morse-trainer.history":
   { v: 1,
     visual: [{ date, secs, sets:[..], dir, order, n, ok, ms,
                chars: { itemId: [tries, correct, msTotal] },
                wrong: [[itemId, 0 = keyed code | 1 = typed char, answer]] }],
     koch:   [{ date, secs, lesson, acc, chars, wpm, eff, passed,
                sent: { char: n }, wrong: { char: n }, conf: [[char, heardAs]] }] } */
const History = (() => {
  const KEY = 'morse-trainer.history';
  let h = null;
  try { h = JSON.parse(localStorage.getItem(KEY)); } catch { h = null; }
  if (!h || !Array.isArray(h.visual) || !Array.isArray(h.koch)) {
    // first run: migrate the Koch session list that used to live inside the Koch settings
    const old = Store.get('koch', {}).history || [];
    h = { v: 1, visual: [], koch: old.map(x => ({ date: x.date, lesson: x.lesson, acc: x.acc, chars: x.chars, wpm: x.wpm, eff: x.eff })) };
    save();
  }
  function save() {
    for (let attempt = 0; attempt < 6; attempt++) {
      try { localStorage.setItem(KEY, JSON.stringify(h)); return true; } catch (e) {
        // storage full: drop the per-answer mistake details of the oldest half (totals are kept)
        [h.visual, h.koch].forEach(list => list.slice(0, Math.ceil(list.length / 2)).forEach(s => { delete s.wrong; delete s.conf; }));
      }
    }
    console.warn('Could not save history (storage unavailable)');
    return false;
  }
  return {
    get: () => h,
    add(kind, s) { h[kind].push(s); save(); },
    set(next) { h = next; save(); },
    save,
  };
})();

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const codeHTML = code => '<span class="code">' + [...code].map(s =>
  s === '.' ? '<i class="dot"></i>' : s === '-' ? '<i class="dash"></i>' : '<i class="gap"></i>').join('') + '</span>';
const codeText = code => code.replace(/\./g, '·').replace(/-/g, '−').replace(/ /g, '   ');
const labelHTML = item => item.kind === 'prosign'
  ? '<span class="prosign" title="Prosign: letters run together">' + esc(item.label) + '</span>'
  : esc(item.label);
const KIND_NAMES = { letter: 'Letter', number: 'Number', sign: 'Sign', prosign: 'Prosign', abbr: 'Abbreviation / Q-code' };
const fmtTime = ms => { const s = Math.round(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

/* ================= screens ================= */
const enter = {};
let leaveFns = [];
const onLeave = fn => leaveFns.push(fn);
const CRUMBS = { home: '', 'v-sets': 'Visual', 'v-order': 'Visual', 'v-train': 'Visual · training', report: 'Visual · report',
  'koch-setup': 'Koch', 'koch-train': 'Koch · listening', 'koch-result': 'Koch · result', stats: 'Stats' };
/* Browser history: every screen change is a history entry, so Back/Forward move between steps.
   Training screens are one-shot: leaving one (finishing, quitting or pressing Back) replaces its
   entry, and history never re-enters a finished session — it lands on that session's setup screen. */
const SESSION = new Set(['v-train', 'koch-train']);
const SETUP_OF = { 'v-train': 'v-order', report: 'v-order', 'koch-train': 'koch-setup', 'koch-result': 'koch-setup' };
const LINKABLE = new Set(['home', 'v-sets', 'v-order', 'koch-setup', 'stats']);
let current = null;
const screenUrl = id => (id === 'home' ? location.pathname + location.search : '#' + id);
const hashScreen = () => decodeURIComponent(location.hash.slice(1));
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
function go(id, { fromHistory = false } = {}) {
  if (!fromHistory) {
    const st = history.state || {};
    // Quitting a session back to its own setup screen: step back instead of stacking a duplicate.
    if (SESSION.has(current) && id === SETUP_OF[current] && st.prev === id) { history.back(); return; }
    const entry = { screen: id, prev: SESSION.has(current) ? st.prev : current };
    if (current === null || SESSION.has(current)) history.replaceState(entry, '', screenUrl(id));
    else history.pushState(entry, '', screenUrl(id));
  }
  current = id;
  leaveFns.splice(0).forEach(f => { try { f(); } catch (e) { console.error(e); } });
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  $('#crumb').textContent = CRUMBS[id] || '';
  window.scrollTo(0, 0);
  if (enter[id]) enter[id]();
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-go]');
  if (b) go(b.dataset.go);
});
window.addEventListener('popstate', e => {
  let id = (e.state && e.state.screen) || hashScreen() || 'home';
  // A training entry can only be reached with Forward after leaving it; it can't resume, so undo the step.
  if (SESSION.has(id) && current !== null && !SESSION.has(current)) { history.back(); return; }
  const ok = SESSION.has(id) ? false
    : id === 'report' ? !!(T && T.phase === 'done')
    : id === 'koch-result' ? !!(K && K.result)
    : !!document.getElementById(id);
  if (!ok) {
    id = SETUP_OF[id] || 'home';
    history.replaceState({ ...(e.state || {}), screen: id }, '', screenUrl(id));
  }
  go(id, { fromHistory: true });
});
function listen(target, type, fn, opts) {
  target.addEventListener(type, fn, opts);
  onLeave(() => target.removeEventListener(type, fn, opts));
}

/* ================= mistake table (shared) ================= */
function mistakeTable(rows, { answerLabel = 'Your answer', freq = 650, wpm = 18 } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'mtable-wrap';
  if (!rows.length) { wrap.innerHTML = '<p class="perfect">No mistakes — nothing to review. 🎉</p>'; return wrap; }
  wrap.innerHTML =
    '<div class="blur-controls"><span class="muted">Practice view:</span>' +
    '<label class="mini-switch"><input type="checkbox" data-blur="char"> Blur characters</label>' +
    '<label class="mini-switch"><input type="checkbox" data-blur="code"> Blur codes</label>' +
    '<span class="muted small">Click a blurred cell to peek.</span></div>' +
    '<table class="mtable"><thead><tr><th class="c-char">Character</th><th class="c-code">Code</th>' +
    '<th>' + esc(answerLabel) + '</th><th class="num">Missed</th><th></th></tr></thead><tbody>' +
    rows.map((r, i) =>
      '<tr><td class="c-char"><span class="cell"><span class="tc">' + labelHTML(r.item) + '</span>' +
      (r.item.meaning ? '<small>' + esc(r.item.meaning) + '</small>' : '') + '</span></td>' +
      '<td class="c-code"><span class="cell mono">' + esc(codeText(r.item.code)) + '</span></td>' +
      '<td class="mono ans">' + r.answers.map(a => esc(a)).join('<span class="sep">,</span> ') + '</td>' +
      '<td class="num">' + r.count + '</td>' +
      '<td class="play"><button class="icon-btn" data-play="' + i + '" title="Play">▶</button></td></tr>').join('') +
    '</tbody></table>';
  const table = $('table', wrap);
  $$('[data-blur]', wrap).forEach(cb => cb.addEventListener('change', () => {
    table.classList.toggle('blur-' + cb.dataset.blur, cb.checked);
    $$('.peek', table).forEach(c => c.classList.remove('peek'));
  }));
  table.addEventListener('click', e => {
    const p = e.target.closest('[data-play]');
    if (p) { Sound.play([rows[+p.dataset.play].item.code], { wpm, freq }); return; }
    const td = e.target.closest('td.c-char, td.c-code');
    if (td) td.classList.toggle('peek');
  });
  return wrap;
}
const stat = (value, label, cls = '') => '<div class="stat ' + cls + '"><b>' + value + '</b><span>' + label + '</span></div>';

/* =================================================================
   VISUAL METHOD
   ================================================================= */
const VS_DEFAULT = {
  sets: { letters: true, numbers: false, signs: false, shortcodes: false },
  direction: 'c2k', order: 'random', sound: true, repeat: 1, auto: true,
  dashMs: 220, submitMs: 1200, freq: 650, wpm: 18,
  adaptive: true, dotAvg: 0, dashAvg: 0, hintAsk: false, hintWrong: true,
};
const vs = { ...VS_DEFAULT, ...Store.get('visual', {}) };
vs.sets = { ...VS_DEFAULT.sets, ...(vs.sets || {}) };
const saveVS = () => Store.set('visual', vs);

/* ---------- adaptive dot/dash threshold ---------- */
// Running averages of your dot and dash press lengths; the threshold sits halfway between them.
function resetAdapt() { vs.dotAvg = vs.dashMs * 0.55; vs.dashAvg = vs.dashMs * 1.45; }
if (!vs.dotAvg || !vs.dashAvg) resetAdapt();
function threshold() {
  if (!vs.adaptive) return vs.dashMs;
  return Math.round(Math.max(70, Math.min(800, (vs.dotAvg + vs.dashAvg) / 2)));
}
/** Learn from the presses of one answer. Labels: what each press was meant to be. */
function learnTiming(presses, labels) {
  const ALPHA = 0.25;
  presses.forEach((d, i) => {
    d = Math.min(d, 1500);
    if (labels[i] === '.') vs.dotAvg += ALPHA * (d - vs.dotAvg);
    else vs.dashAvg += ALPHA * (d - vs.dashAvg);
  });
  // keep the two clusters apart (a dash is nominally 3 dots long)
  if (vs.dashAvg < vs.dotAvg * 1.6) {
    const mid = (vs.dotAvg + vs.dashAvg) / 2;
    vs.dotAvg = mid / 1.3; vs.dashAvg = mid * 1.3;
  }
  saveVS();
}
/**
 * Called after each keyed answer. A correct answer confirms every press.
 * A wrong answer with the right number of symbols is treated as a timing slip (and learned with
 * the intended labels) only when a single threshold could separate those presses correctly;
 * otherwise it's a knowledge mistake and teaches nothing about timing.
 */
function adaptFromAnswer(presses, keyed, expected, correct) {
  if (!vs.adaptive || !presses.length) return;
  const want = expected.replace(/s+/g, '');
  const got = keyed.replace(/s+/g, '');
  if (presses.length !== got.length) return; // some symbols were typed with . / - keys
  if (correct) return learnTiming(presses, [...got]);
  if (want.length !== got.length) return;
  const dots = presses.filter((_, i) => want[i] === '.'), dashes = presses.filter((_, i) => want[i] === '-');
  if (dots.length && dashes.length) {
    if (Math.max(...dots) < Math.min(...dashes)) learnTiming(presses, [...want]);
  } else {
    const th = threshold(); // all one symbol: only trust presses close to the threshold
    if (presses.every(d => d > th * 0.5 && d < th * 2)) learnTiming(presses, [...want]);
  }
}
const vPool = () => Morse.items(vs.sets);

/* ---------- step 1 ---------- */
function renderVPreview() {
  const pool = vPool();
  $('#v-preview').innerHTML = pool.length
    ? '<div class="chips">' + pool.map(i => '<span class="chip ' + i.kind + '">' + labelHTML(i) + '</span>').join('') + '</div>' +
      '<p class="muted small">' + pool.length + ' items selected</p>'
    : '<p class="warn">Pick at least one set.</p>';
  $('#v-next').disabled = !pool.length;
  $$('[data-preset]').forEach(b => {
    const want = b.dataset.preset.split(',');
    b.classList.toggle('on', Object.keys(vs.sets).every(k => vs.sets[k] === want.includes(k)));
  });
}
function syncVOutputs() {
  $('#v-dash-label').textContent = vs.adaptive ? 'Starting dot / dash threshold' : 'Dot / dash threshold';
  $('#v-dash-out').textContent = vs.dashMs + ' ms';
  $('#v-dash-help').textContent = vs.adaptive
    ? 'Currently learned: ' + threshold() + ' ms (dots ≈ ' + Math.round(vs.dotAvg) + ' ms, dashes ≈ ' + Math.round(vs.dashAvg) + ' ms). Moving the slider restarts learning from here.'
    : 'Hold shorter than this = dot, longer = dash';
  $('#v-submit-out').textContent = (vs.submitMs / 1000).toFixed(1) + ' s';
  $('#v-freq-out').textContent = vs.freq + ' Hz';
}
enter['v-sets'] = () => {
  $$('[data-set]').forEach(cb => (cb.checked = !!vs.sets[cb.dataset.set]));
  $$('input[name=direction]').forEach(r => (r.checked = r.value === vs.direction));
  $('#v-sound').checked = vs.sound;
  $('#v-auto').checked = vs.auto;
  $('#v-adaptive').checked = vs.adaptive;
  $('#v-hint-ask').checked = vs.hintAsk;
  $('#v-hint-wrong').checked = vs.hintWrong;
  $('#v-repeat').value = String(vs.repeat);
  $('#v-dash').value = vs.dashMs;
  $('#v-submit').value = vs.submitMs;
  $('#v-freq').value = vs.freq;
  syncVOutputs();
  renderVPreview();
};
$$('[data-set]').forEach(cb => cb.addEventListener('change', () => { vs.sets[cb.dataset.set] = cb.checked; saveVS(); renderVPreview(); }));
$$('[data-preset]').forEach(b => b.addEventListener('click', () => {
  const want = b.dataset.preset.split(',');
  Object.keys(vs.sets).forEach(k => (vs.sets[k] = want.includes(k)));
  $$('[data-set]').forEach(cb => (cb.checked = vs.sets[cb.dataset.set]));
  saveVS(); renderVPreview();
}));
$$('input[name=direction]').forEach(r => r.addEventListener('change', () => { vs.direction = r.value; saveVS(); }));
$('#v-sound').addEventListener('change', e => { vs.sound = e.target.checked; saveVS(); });
$('#v-auto').addEventListener('change', e => { vs.auto = e.target.checked; saveVS(); });
$('#v-repeat').addEventListener('change', e => { vs.repeat = +e.target.value; saveVS(); });
$('#v-dash').addEventListener('input', e => { vs.dashMs = +e.target.value; resetAdapt(); syncVOutputs(); saveVS(); });
$('#v-adaptive').addEventListener('change', e => { vs.adaptive = e.target.checked; syncVOutputs(); saveVS(); });
$('#v-hint-ask').addEventListener('change', e => { vs.hintAsk = e.target.checked; saveVS(); });
$('#v-hint-wrong').addEventListener('change', e => { vs.hintWrong = e.target.checked; saveVS(); });
$('#v-submit').addEventListener('input', e => { vs.submitMs = +e.target.value; syncVOutputs(); saveVS(); });
$('#v-freq').addEventListener('input', e => { vs.freq = +e.target.value; syncVOutputs(); saveVS(); });
$('#v-freq').addEventListener('change', () => { if (vs.sound) Sound.play(['.-'], { freq: vs.freq, wpm: vs.wpm }); });
$('#v-next').addEventListener('click', () => go('v-order'));

/* ---------- step 2 ---------- */
function relationHTML(r) {
  return '<span class="rel"><b>' + labelHTML(r.a) + '</b> ' + codeHTML(r.a.code) + ' <span class="arrow">↔</span> <b>' +
    labelHTML(r.b) + '</b> ' + codeHTML(r.b.code) + ' <em>' + r.types.join(' & ') + '</em></span>';
}
function renderVOrder() {
  const pool = vPool();
  const groups = Morse.pairGroups(pool);
  const inPairs = groups.reduce((n, g) => n + g.items.length, 0);
  $('#v-pair-preview').innerHTML = groups.length
    ? '<span class="muted small">' + groups.length + ' families, ' + inPairs + ' of ' + pool.length +
      ' items (items without a look-alike are left out). e.g. </span>' +
      groups.slice(0, 3).map(g => g.items.map(i => '<b>' + labelHTML(i) + '</b>').join(' ↔ ')).join(' · ')
    : '<span class="warn small">No inverted/reversed pairs in the selected sets.</span>';
  const dir = { c2k: 'Character → Code', k2c: 'Code → Character', mix: 'Mixed directions' }[vs.direction];
  const total = (vs.order === 'pairs' ? inPairs : pool.length) * vs.repeat;
  $('#v-summary').innerHTML = '<b>' + total + '</b> questions · ' + dir + ' · sound ' + (vs.sound ? 'on' : 'off');
  $('#v-start').disabled = !total;
}
enter['v-order'] = () => {
  $$('input[name=order]').forEach(r => (r.checked = r.value === vs.order));
  renderVOrder();
};
$$('input[name=order]').forEach(r => r.addEventListener('change', () => { vs.order = r.value; saveVS(); renderVOrder(); }));
$('#v-start').addEventListener('click', () => startVisual(vPool(), vs.order));

/* ---------- training ---------- */
let T = null; // current visual session

function buildQueue(pool, order, repeat) {
  let q = [];
  if (order === 'pairs') {
    const groups = Morse.pairGroups(pool);
    for (let r = 0; r < repeat; r++) shuffle(groups.slice()).forEach(g => g.items.forEach(item => q.push({ item, group: g })));
  } else {
    for (let r = 0; r < repeat; r++) pool.forEach(item => q.push({ item }));
    if (order === 'random') {
      shuffle(q);
      for (let i = 1; i < q.length; i++) { // avoid the same item twice in a row
        if (q[i].item.id !== q[i - 1].item.id) continue;
        const j = q.findIndex((x, k) => k > i && x.item.id !== q[i].item.id && (!q[k + 1] || q[k + 1].item.id !== q[i].item.id) && q[k - 1].item.id !== q[i].item.id);
        if (j > 0) [q[i], q[j]] = [q[j], q[i]];
      }
    }
  }
  q.forEach(x => (x.dir = vs.direction === 'mix' ? (Math.random() < 0.5 ? 'c2k' : 'k2c') : vs.direction));
  return q;
}

function startVisual(pool, order) {
  const queue = buildQueue(pool, order, vs.repeat);
  if (!queue.length) return;
  T = { pool, order, queue, i: 0, results: [], startedAt: Date.now(), phase: 'ask', refPool: vPool() };
  Sound.unlock();
  go('v-train');
}

/* The straight key: Space bar or mouse/touch on the pad. */
const keyer = (() => {
  let code = '', down = false, downAt = 0, lastUp = 0, submitTimer = 0, stopTone = null;
  const pad = $('#k-pad'), meter = $('#k-meter');
  let presses = []; // durations (ms) of this answer's key presses
  const letterGap = () => Math.min(vs.submitMs * 0.6, Math.max(threshold() * 2, 450));
  const render = () => {
    $('#k-code').innerHTML = code ? codeHTML(code) : '<span class="placeholder">hold space or click the key</span>';
    $('#k-th').textContent = threshold() + ' ms' + (vs.adaptive ? ' (adaptive)' : '');
  };
  function schedule() {
    clearTimeout(submitTimer);
    if (vs.auto && code.trim()) submitTimer = setTimeout(submit, vs.submitMs);
  }
  function animate() {
    if (!down) { meter.style.width = '0'; meter.classList.remove('dash'); pad.classList.remove('is-dash'); return; }
    const d = performance.now() - downAt, th = threshold();
    meter.style.width = Math.min(100, (d / (th * 2)) * 100) + '%';
    meter.classList.toggle('dash', d >= th);
    pad.classList.toggle('is-dash', d >= th);
    requestAnimationFrame(animate);
  }
  function press() {
    if (down) return;
    down = true;
    clearTimeout(submitTimer);
    const now = performance.now();
    if (code && !code.endsWith(' ') && now - lastUp > letterGap()) code += ' ';
    downAt = now;
    if (vs.sound) stopTone = Sound.tone(vs.freq);
    pad.classList.add('down');
    animate();
  }
  function release() {
    if (!down) return;
    down = false;
    const d = performance.now() - downAt;
    if (stopTone) stopTone();
    stopTone = null;
    pad.classList.remove('down');
    lastUp = performance.now();
    presses.push(d);
    add(d < threshold() ? '.' : '-');
  }
  function add(s) { code += s; render(); schedule(); }
  function typed(s) { presses = []; add(s); } // '.' / '-' keys: no timing to learn from
  function submit() {
    clearTimeout(submitTimer);
    if (down) return;
    const c = code.trim();
    if (c) answerVisual(c);
  }
  function backspace() { code = code.replace(/\s+$/, '').slice(0, -1).replace(/\s+$/, ''); presses.pop(); render(); schedule(); }
  function cancel() {
    clearTimeout(submitTimer);
    if (down) { down = false; if (stopTone) stopTone(); stopTone = null; pad.classList.remove('down'); }
  }
  function reset() { cancel(); code = ''; presses = []; lastUp = 0; render(); }
  return { press, release, typed, submit, backspace, reset, cancel, presses: () => presses.slice(), isDown: () => down };
})();

function updateTrainHead() {
  const n = T.queue.length, done = T.results.length, ok = T.results.filter(r => r.correct).length;
  $('#t-bar').style.width = (done / n) * 100 + '%';
  $('#t-count').textContent = Math.min(T.i + 1, n) + ' / ' + n;
  $('#t-score').innerHTML = '<span class="ok">✓ ' + ok + '</span> <span class="bad">✗ ' + (done - ok) + '</span>';
}

function playItem(item) { if (vs.sound) Sound.play([item.code], { freq: vs.freq, wpm: vs.wpm }); }

function showQuestion() {
  const q = T.queue[T.i];
  T.phase = 'ask';
  T.qStart = performance.now();
  updateTrainHead();
  const stage = $('#v-train .stage');
  stage.classList.remove('is-ok', 'is-bad');
  let tag = KIND_NAMES[q.item.kind];
  if (q.group) {
    const pos = q.group.items.indexOf(q.item) + 1;
    tag += ' · look-alike family (' + pos + ' of ' + q.group.items.length + ')';
  }
  $('#t-tag').textContent = tag;
  $('#t-feedback').innerHTML = '';
  renderTwinsHint();
  if (q.dir === 'c2k') {
    $('#t-prompt').innerHTML = '<div class="big-char">' + labelHTML(q.item) + '</div>';
    $('#t-meaning').textContent = q.item.meaning && (q.item.kind === 'abbr' || q.item.kind === 'prosign') ? q.item.meaning : '';
    $('#t-keyer').hidden = false;
    $('#t-type').hidden = true;
    keyer.reset();
  } else {
    $('#t-prompt').innerHTML = '<div class="big-code">' + codeHTML(q.item.code) + '</div>';
    $('#t-meaning').textContent = '';
    $('#t-keyer').hidden = true;
    $('#t-type').hidden = false;
    const inp = $('#t-input');
    inp.value = '';
    inp.disabled = false;
    inp.focus();
    playItem(q.item);
  }
}

function answerVisual(answer) {
  if (!T || T.phase !== 'ask') return;
  const q = T.queue[T.i];
  const correct = q.dir === 'c2k' ? Morse.codeMatches(answer, q.item) : Morse.matches(answer, q.item);
  if (q.dir === 'c2k') adaptFromAnswer(keyer.presses(), answer, q.item.code, correct);
  $('#t-twins').innerHTML = '';
  T.results.push({ item: q.item, dir: q.dir, answer, correct, ms: performance.now() - T.qStart });
  T.phase = 'feedback';
  keyer.cancel();
  $('#t-input').disabled = true;
  updateTrainHead();
  const stage = $('#v-train .stage');
  stage.classList.add(correct ? 'is-ok' : 'is-bad');
  let html = correct ? '<div class="verdict ok">✓ Correct</div>' : '<div class="verdict bad">✗ Not quite</div>';
  html += '<div class="fb-answer"><span class="fb-char">' + labelHTML(q.item) + '</span> ' + codeHTML(q.item.code) + '</div>';
  if (!correct) {
    html += '<div class="fb-you">You ' + (q.dir === 'c2k' ? 'keyed ' + codeHTML(answer) : 'typed <b class="mono">' + esc(answer) + '</b>') + '</div>';
  }
  if (q.item.meaning) html += '<div class="muted small">' + esc(q.item.meaning) + '</div>';
  const twins = Morse.partners(q.item, T.refPool);
  if (!correct) {
    const mixed = twins.find(p => (q.dir === 'c2k' ? Morse.codeMatches(answer, p.item) : Morse.matches(answer, p.item)));
    if (mixed) html += '<div class="fb-mixup">You mixed it up with its ' + mixed.types.join(' & ') + ' twin <b>' + labelHTML(mixed.item) + '</b></div>';
  }
  if (q.group) html += '<div class="fb-rel">' + q.group.relations.filter(r => r.a === q.item || r.b === q.item).map(relationHTML).join('') + '</div>';
  else if (!correct && vs.hintWrong && twins.length) {
    html += '<div class="fb-rel"><span class="muted small">Look-alikes</span>' +
      twins.map(p => relationHTML({ a: q.item, b: p.item, types: p.types })).join('') + '</div>';
  }
  if (!correct) html += '<button class="btn small primary" id="t-continue">Continue <kbd>Space</kbd>/<kbd>Enter</kbd></button>';
  $('#t-feedback').innerHTML = html;
  if (correct) {
    T.timer = setTimeout(nextQuestion, q.group ? 1100 : 650);
  } else {
    playItem(q.item);
    T.phase = 'wait';
    $('#t-continue').addEventListener('click', nextQuestion);
  }
}

/** Look-alike hint while the question is shown: the twins' codes, never the answer itself. */
function renderTwinsHint() {
  const box = $('#t-twins');
  const q = T && T.queue[T.i];
  if (!q || !vs.hintAsk || T.phase !== 'ask') { box.innerHTML = ''; return; }
  const twins = Morse.partners(q.item, T.refPool);
  box.innerHTML = twins.length
    ? '<span class="muted small">Look-alikes:</span> ' + twins.map(p =>
        '<span class="twin"><b>' + labelHTML(p.item) + '</b> ' + codeHTML(p.item.code) + ' <em>' + p.types.join(' & ') + '</em></span>').join(' ')
    : '<span class="muted small">No inverted / reversed look-alike for this one</span>';
}

function nextQuestion() {
  if (!T || (T.phase !== 'wait' && T.phase !== 'feedback')) return;
  clearTimeout(T.timer);
  T.i++;
  if (T.i >= T.queue.length) finishVisual(); else showQuestion();
}
function finishVisual() {
  clearTimeout(T.timer);
  T.phase = 'done';
  T.endedAt = Date.now();
  recordVisual();
  go('report');
}
function recordVisual() {
  const res = T.results;
  if (!res.length) return;
  const chars = {};
  let ms = 0;
  for (const r of res) {
    const c = (chars[r.item.id] ||= [0, 0, 0]);
    c[0]++; if (r.correct) c[1]++; c[2] += Math.round(r.ms);
    ms += Math.round(r.ms);
  }
  History.add('visual', {
    date: T.startedAt, secs: Math.round((T.endedAt - T.startedAt) / 1000),
    sets: Object.keys(vs.sets).filter(k => vs.sets[k]), dir: vs.direction, order: T.order,
    n: res.length, ok: res.filter(r => r.correct).length, ms, chars,
    wrong: res.filter(r => !r.correct).map(r => [r.item.id, r.dir === 'c2k' ? 0 : 1, r.answer]),
  });
}

enter['v-train'] = () => {
  $('#t-sound').checked = vs.sound;
  $('#t-hint-ask').checked = vs.hintAsk;
  $('#t-hint-wrong').checked = vs.hintWrong;
  listen(window, 'keydown', e => {
    if (!T) return;
    const q = T.queue[T.i];
    if (T.phase === 'wait') {
      if (e.code === 'Space' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) T.continueArmed = true; }
      return;
    }
    if (T.phase !== 'ask') { if (e.code === 'Space') e.preventDefault(); return; }
    if (q.dir !== 'c2k') return; // typing handled by the input
    if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) keyer.press(); }
    else if (e.key === 'Enter') { e.preventDefault(); keyer.submit(); }
    else if (e.key === 'Backspace') { e.preventDefault(); keyer.backspace(); }
    else if (e.key === 'Escape') { e.preventDefault(); keyer.reset(); }
    else if (e.key === '.') keyer.typed('.');
    else if (e.key === '-') keyer.typed('-');
  });
  listen(window, 'keyup', e => {
    if (!T) return;
    if (T.phase === 'wait' && T.continueArmed && (e.code === 'Space' || e.key === 'Enter')) {
      e.preventDefault(); T.continueArmed = false; nextQuestion(); return;
    }
    if (e.code === 'Space') { e.preventDefault(); keyer.release(); }
  });
  listen(window, 'blur', () => keyer.release());
  // Left mid-session (e.g. browser Back): stop timers and keep the answers given so far.
  onLeave(() => {
    if (!T || T.phase === 'done') return;
    clearTimeout(T.timer);
    keyer.cancel();
    T.phase = 'done';
    T.endedAt = Date.now();
    recordVisual();
  });
  showQuestion();
};

const pad = $('#k-pad');
pad.addEventListener('pointerdown', e => {
  if (e.button !== 0 || !T || T.phase !== 'ask' || T.queue[T.i].dir !== 'c2k') return;
  e.preventDefault();
  pad.setPointerCapture(e.pointerId);
  keyer.press();
});
['pointerup', 'pointercancel'].forEach(t => pad.addEventListener(t, () => keyer.release()));
pad.addEventListener('contextmenu', e => e.preventDefault());

$('#t-input').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault(); e.stopPropagation();
    if (e.target.value.trim()) answerVisual(e.target.value.trim());
  }
});
$('#t-input').addEventListener('input', e => {
  // single-character items: answer instantly on the first keystroke
  const q = T && T.queue[T.i];
  const v = e.target.value.trim();
  if (q && v.length === 1 && q.item.label.length === 1) answerVisual(v);
});
$('#t-submit').addEventListener('click', () => { const v = $('#t-input').value.trim(); if (v) answerVisual(v); });
$('#t-replay').addEventListener('click', () => { const q = T && T.queue[T.i]; if (q) Sound.play([q.item.code], { freq: vs.freq, wpm: vs.wpm }); $('#t-input').focus(); });
$('#t-sound').addEventListener('change', e => { vs.sound = e.target.checked; saveVS(); e.target.blur(); });
$('#t-hint-ask').addEventListener('change', e => { vs.hintAsk = e.target.checked; saveVS(); e.target.blur(); renderTwinsHint(); if (T && T.phase === 'ask' && T.queue[T.i].dir === 'k2c') $('#t-input').focus(); });
$('#t-hint-wrong').addEventListener('change', e => { vs.hintWrong = e.target.checked; saveVS(); e.target.blur(); if (T && T.phase === 'ask' && T.queue[T.i].dir === 'k2c') $('#t-input').focus(); });
$('#t-quit').addEventListener('click', e => { e.target.blur(); if (T) { if (T.results.length) finishVisual(); else go('v-order'); } });

/* ---------- report ---------- */
function aggregateMistakes(results) {
  const map = new Map();
  for (const r of results) {
    if (r.correct) continue;
    if (!map.has(r.item.id)) map.set(r.item.id, { item: r.item, count: 0, answers: [] });
    const m = map.get(r.item.id);
    m.count++;
    const shown = r.dir === 'c2k' ? codeText(r.answer) : r.answer.toUpperCase();
    if (!m.answers.includes(shown)) m.answers.push(shown);
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}
enter.report = () => {
  const res = T.results;
  const ok = res.filter(r => r.correct).length;
  const pct = res.length ? Math.round((ok / res.length) * 100) : 0;
  const avg = res.length ? res.reduce((s, r) => s + r.ms, 0) / res.length : 0;
  $('#r-title').textContent = pct === 100 ? 'Perfect run!' : pct >= 90 ? 'Great work!' : pct >= 70 ? 'Getting there.' : 'Keep practising.';
  $('#r-stats').innerHTML =
    stat(pct + '%', 'accuracy', pct >= 90 ? 'good' : pct < 70 ? 'bad' : '') +
    stat(ok + ' / ' + res.length, 'correct') +
    stat((avg / 1000).toFixed(1) + ' s', 'avg. answer time') +
    stat(fmtTime(T.endedAt - T.startedAt), 'total time') +
    (res.length < T.queue.length ? stat(T.queue.length - res.length, 'skipped') : '');
  const rows = aggregateMistakes(res);
  const tbl = $('#r-table');
  tbl.innerHTML = rows.length ? '<h2>Your mistakes</h2>' : '';
  tbl.appendChild(mistakeTable(rows, { freq: vs.freq, wpm: vs.wpm }));
  $('#r-retry').hidden = !rows.length;
};
$('#r-again').addEventListener('click', () => startVisual(T.pool, T.order));
$('#r-retry').addEventListener('click', () => {
  const wrong = new Set(aggregateMistakes(T.results).map(r => r.item.id));
  if (T.order === 'pairs') {
    // retrain whole look-alike families that contained a mistake
    const items = Morse.pairGroups(T.pool).filter(g => g.items.some(i => wrong.has(i.id))).flatMap(g => g.items);
    if (items.length) return startVisual(items, 'pairs');
  }
  startVisual(T.pool.filter(i => wrong.has(i.id)), T.order === 'sequential' ? 'sequential' : 'random');
});

/* =================================================================
   KOCH METHOD
   ================================================================= */
const KS_DEFAULT = { lesson: 1, best: 1, wpm: 20, eff: 12, freq: 600, duration: 60, group: 5, stats: {} };
const ks = { ...KS_DEFAULT, ...Store.get('koch', {}) };
const saveKS = () => Store.set('koch', ks);
if (ks.history) { delete ks.history; saveKS(); } // moved to History (migrated above)
const MAX_LESSON = Morse.KOCH.length - 1;
const kochChars = lesson => Morse.KOCH.slice(0, lesson + 1);
const PASS = 90;
let introPlayer = null;
const stopIntro = () => { if (introPlayer) { introPlayer.stop(); introPlayer = null; } $('#ks-intro').innerHTML = ''; $('#ks-intro').classList.remove('on'); };

function charErrRate(c) {
  const s = ks.stats[c];
  return s ? s.wrong / (s.sent + 4) : 0;
}

function renderKochSetup() {
  const chars = kochChars(ks.lesson);
  const newest = chars[chars.length - 1];
  $('#ks-lesson').textContent = 'Lesson ' + ks.lesson + ' / ' + MAX_LESSON;
  $('#ks-lesson-sub').textContent = chars.length + ' characters' + (ks.lesson > ks.best ? ' · not unlocked yet' : '') +
    (ks.lesson === 1 ? ' · start with these two' : ' · new: ' + newest);
  $('#ks-chars').innerHTML = Morse.KOCH.map((c, i) => {
    const cls = i > ks.lesson ? 'locked' : c === newest ? 'new' : '';
    const s = ks.stats[c];
    const acc = s && s.sent ? Math.round((1 - s.wrong / s.sent) * 100) : null;
    return '<span class="kchar ' + cls + '" title="' + esc(c + '  ' + codeText(Morse.CHAR[c])) + '">' + esc(c) +
      (acc != null && i <= ks.lesson ? '<small class="' + (acc >= 90 ? 'ok' : acc < 75 ? 'bad' : '') + '">' + acc + '%</small>' : '') + '</span>';
  }).join('');
  $('#ks-hear-new').textContent = ks.lesson === 1 ? '🔊 Hear K and M' : '🔊 Hear the new one: ' + newest;
  $('#ks-prev').disabled = ks.lesson <= 1;
  $('#ks-next').disabled = ks.lesson >= MAX_LESSON;
  $('#ks-wpm').value = ks.wpm;
  $('#ks-eff').value = ks.eff;
  $('#ks-dur').value = String(ks.duration);
  $('#ks-group').value = String(ks.group);
  $('#ks-freq').value = ks.freq;
  $('#ks-freq-out').textContent = ks.freq + ' Hz';
  const h = History.get().koch.slice(-8).reverse();
  $('#ks-history').innerHTML = h.length
    ? '<h2>Recent sessions</h2><table class="history"><thead><tr><th>Date</th><th>Lesson</th><th>Speed</th><th class="num">Chars</th><th class="num">Accuracy</th></tr></thead><tbody>' +
      h.map(x => '<tr><td>' + new Date(x.date).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) + '</td><td>' + x.lesson +
        '</td><td>' + x.wpm + '/' + x.eff + ' WPM</td><td class="num">' + x.chars + '</td><td class="num ' + (x.acc >= PASS ? 'ok' : 'bad') + '">' + x.acc + '%</td></tr>').join('') +
      '</tbody></table>'
    : '';
}
enter['koch-setup'] = () => { renderKochSetup(); onLeave(stopIntro); };

function introPlay(list) {
  stopIntro();
  const codes = [];
  list.forEach((c, i) => { if (i) codes.push(' '); codes.push(Morse.CHAR[c]); });
  const p = Sound.play(codes, { wpm: ks.wpm, eff: Math.min(ks.eff, 10), freq: ks.freq, startDelay: 0.3 });
  introPlayer = p;
  const box = $('#ks-intro');
  box.classList.add('on');
  const charIdx = codes.map((c, i) => (c === ' ' ? -1 : i)).filter(i => i >= 0);
  let k = -1;
  const tick = () => {
    if (introPlayer !== p) return;
    const now = p.now();
    let cur = -1;
    charIdx.forEach((ci, n) => { if (now >= p.times[ci].start - 0.05) cur = n; });
    if (cur !== k && cur >= 0) {
      k = cur;
      box.innerHTML = '<span class="intro-char">' + esc(list[cur]) + '</span>' + codeHTML(Morse.CHAR[list[cur]]);
    }
    if (now < p.end + 0.6) requestAnimationFrame(tick); else stopIntro();
  };
  tick();
}
$('#ks-hear-new').addEventListener('click', () => {
  const chars = kochChars(ks.lesson);
  introPlay(ks.lesson === 1 ? ['K', 'K', 'K', 'M', 'M', 'M'] : Array(4).fill(chars[chars.length - 1]));
});
$('#ks-hear-all').addEventListener('click', () => introPlay(kochChars(ks.lesson)));
$('#ks-prev').addEventListener('click', () => { stopIntro(); ks.lesson = Math.max(1, ks.lesson - 1); saveKS(); renderKochSetup(); });
$('#ks-next').addEventListener('click', () => { stopIntro(); ks.lesson = Math.min(MAX_LESSON, ks.lesson + 1); saveKS(); renderKochSetup(); });
function clampKochSpeeds() {
  ks.wpm = Math.max(5, Math.min(50, Math.round(+$('#ks-wpm').value || 20)));
  ks.eff = Math.max(3, Math.min(ks.wpm, Math.round(+$('#ks-eff').value || ks.wpm)));
  $('#ks-wpm').value = ks.wpm; $('#ks-eff').value = ks.eff;
  saveKS();
}
$('#ks-wpm').addEventListener('change', clampKochSpeeds);
$('#ks-eff').addEventListener('change', clampKochSpeeds);
$('#ks-dur').addEventListener('change', e => { ks.duration = +e.target.value; saveKS(); });
$('#ks-group').addEventListener('change', e => { ks.group = +e.target.value; saveKS(); });
$('#ks-freq').addEventListener('input', e => { ks.freq = +e.target.value; $('#ks-freq-out').textContent = ks.freq + ' Hz'; saveKS(); });
$('#ks-freq').addEventListener('change', () => introPlay(['K']));

/* ---------- session ---------- */
let K = null;

function genKochGroups() {
  const chars = kochChars(ks.lesson);
  const newest = chars[chars.length - 1];
  // new character and characters you often miss come up more often
  const weights = chars.map(c => 1 + (c === newest && ks.lesson > 1 ? 1 : 0) + 3 * charErrRate(c));
  const total = weights.reduce((a, b) => a + b, 0);
  const pick = () => { let r = Math.random() * total; for (let i = 0; i < chars.length; i++) { r -= weights[i]; if (r <= 0) return chars[i]; } return chars[0]; };
  const t = Sound.timing(ks.wpm, ks.eff);
  const codeDur = code => [...code].reduce((s, x) => s + (x === '.' ? t.dot : t.dash) + t.intra, -t.intra);
  const groups = [];
  let secs = 0;
  while (secs < ks.duration) {
    const n = ks.group || 2 + Math.floor(Math.random() * 6);
    let g = '';
    for (let i = 0; i < n; i++) g += pick();
    if (ks.lesson === 1 && !/K/.test(g)) g = 'K' + g.slice(1); // never all-M groups at lesson 1
    groups.push(g);
    secs += [...g].reduce((s, c) => s + codeDur(Morse.CHAR[c]) + t.charGap, 0) + (t.wordGap - t.charGap);
  }
  return groups;
}

function startKoch() {
  stopIntro();
  Sound.unlock();
  const text = genKochGroups().join(' ');
  K = { text, player: null, stoppedAt: null, startedAt: Date.now() };
  go('koch-train');
}
$('#ks-start').addEventListener('click', startKoch);

enter['koch-train'] = () => {
  const chars = kochChars(ks.lesson);
  $('#kt-lesson').textContent = 'Lesson ' + ks.lesson + ' · ' + chars.join(' ');
  const inp = $('#kt-input');
  inp.value = '';
  inp.focus();
  $('#kt-stop').disabled = false;
  const status = $('#kt-status');
  status.innerHTML = '<span class="pulse"></span> Get ready…';
  const p = Sound.play(Morse.textToCodes(K.text), { wpm: ks.wpm, eff: ks.eff, freq: ks.freq, startDelay: 1.5 });
  K.player = p;
  const tick = () => {
    if (K.player !== p) return;
    const now = p.now();
    const frac = Math.max(0, Math.min(1, (now - p.t0) / (p.end - p.t0)));
    $('#kt-bar').style.width = frac * 100 + '%';
    $('#kt-time').textContent = fmtTime(Math.max(0, now - p.t0) * 1000) + ' / ' + fmtTime((p.end - p.t0) * 1000);
    if (now >= p.t0 && K.stoppedAt == null) status.innerHTML = '<span class="pulse live"></span> Listening — type what you hear';
    if (K.stoppedAt != null) return;
    if (now < p.end) requestAnimationFrame(tick);
    else { status.innerHTML = '✓ Done sending. Finish your copy, then press <kbd>Enter</kbd> or Check.'; $('#kt-stop').disabled = true; }
  };
  tick();
  onLeave(() => { if (K && K.player) K.player.stop(); });
};
function stopKoch() {
  if (!K || K.stoppedAt != null) return;
  const p = K.player;
  K.stoppedAt = p.now();
  p.stop();
  $('#kt-stop').disabled = true;
  if (K.stoppedAt < p.end) $('#kt-status').innerHTML = '■ Stopped. Only what was sent so far will be checked.';
}
$('#kt-stop').addEventListener('click', stopKoch);
$('#kt-check').addEventListener('click', checkKoch);
$('#kt-input').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); checkKoch(); } });
$('#kt-input').addEventListener('input', e => {
  const el = e.target, pos = el.selectionStart;
  el.value = el.value.toUpperCase();
  el.setSelectionRange(pos, pos);
});

/** Levenshtein alignment of sent vs. received characters. */
function align(a, b) {
  const n = a.length, m = b.length;
  const D = Array.from({ length: n + 1 }, (_, i) => { const r = new Int32Array(m + 1); r[0] = i; return r; });
  for (let j = 0; j <= m; j++) D[0][j] = j;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    D[i][j] = Math.min(D[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), D[i - 1][j] + 1, D[i][j - 1] + 1);
  }
  const ops = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && D[i][j] === D[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) {
      ops.push({ t: a[i - 1] === b[j - 1] ? 'ok' : 'sub', s: a[i - 1], r: b[j - 1] }); i--; j--;
    } else if (i > 0 && D[i][j] === D[i - 1][j] + 1) { ops.push({ t: 'del', s: a[i - 1] }); i--; }
    else { ops.push({ t: 'ins', r: b[j - 1] }); j--; }
  }
  return ops.reverse();
}

function checkKoch() {
  if (!K || K.result) return;
  const p = K.player;
  let sent = K.text;
  if (K.stoppedAt == null && p.now() < p.end) stopKoch();
  if (K.stoppedAt != null && K.stoppedAt < p.end) {
    const codes = Morse.textToCodes(K.text); // 1:1 with K.text characters
    let n = 0;
    codes.forEach((_, i) => { if (p.times[i].start < K.stoppedAt) n = i + 1; });
    sent = K.text.slice(0, n).trim();
  }
  const recv = $('#kt-input').value.toUpperCase().replace(/\s+/g, ' ').trim();
  const ops = align([...sent], [...recv]);
  const sentChars = [...sent].filter(c => c !== ' ').length;
  let ok = 0, extra = 0;
  const errs = new Map();
  const addErr = (c, heard) => {
    if (!errs.has(c)) errs.set(c, { item: { label: c, code: Morse.CHAR[c], kind: 'koch' }, count: 0, answers: [] });
    const e = errs.get(c); e.count++;
    if (!e.answers.includes(heard)) e.answers.push(heard);
  };
  for (const o of ops) {
    if (o.t === 'ok' && o.s !== ' ') ok++;
    else if (o.t === 'sub' && o.s !== ' ') addErr(o.s, o.r === ' ' ? '(space)' : o.r);
    else if (o.t === 'del' && o.s !== ' ') addErr(o.s, '(missed)');
    // a letter typed where nothing (or only a group gap) was sent
    if ((o.t === 'ins' || (o.t === 'sub' && o.s === ' ')) && o.r !== ' ') extra++;
  }
  const acc = sentChars ? Math.round((ok / (sentChars + extra)) * 100) : 0;
  // per-character statistics (drive the weighting of future sessions)
  for (const c of sent) if (c !== ' ') { (ks.stats[c] ||= { sent: 0, wrong: 0 }).sent++; }
  for (const [c, e] of errs) ks.stats[c].wrong += e.count;
  const enough = sentChars >= 25;
  const passed = enough && acc >= PASS;
  if (passed && ks.lesson >= ks.best && ks.lesson < MAX_LESSON) ks.best = ks.lesson + 1;
  saveKS();
  const sentCount = {}, wrongCount = {}, conf = [];
  for (const c of sent) if (c !== ' ') sentCount[c] = (sentCount[c] || 0) + 1;
  for (const [c, e] of errs) wrongCount[c] = e.count;
  for (const o of ops) if (o.t === 'sub' && o.s !== ' ' && o.r !== ' ') conf.push([o.s, o.r]);
  History.add('koch', {
    date: K.startedAt, secs: Math.round(Math.max(0, Math.min(K.stoppedAt ?? p.end, p.end) - p.t0)),
    lesson: ks.lesson, acc, chars: sentChars, wpm: ks.wpm, eff: ks.eff, passed,
    sent: sentCount, wrong: wrongCount, conf,
  });
  K.result = { ops, acc, ok, sentChars, extra, errs: [...errs.values()].sort((a, b) => b.count - a.count), passed, enough };
  go('koch-result');
}

enter['koch-result'] = () => {
  const r = K.result;
  const chars = kochChars(ks.lesson);
  $('#kr-eyebrow').textContent = 'Koch · lesson ' + ks.lesson + ' · ' + chars.length + ' characters';
  $('#kr-title').textContent = !r.enough ? 'Too short to count — try a full session.'
    : r.passed ? (ks.lesson < MAX_LESSON ? 'Passed! Next character unlocked: ' + Morse.KOCH[ks.lesson + 1] : 'You have learned all ' + Morse.KOCH.length + ' characters! 🎉')
    : 'Not yet — you need ' + PASS + '% to move on.';
  $('#kr-stats').innerHTML =
    stat(r.acc + '%', 'accuracy', r.passed ? 'good' : 'bad') +
    stat(r.ok + ' / ' + r.sentChars, 'characters correct') +
    stat(r.extra, 'extra characters') +
    stat(ks.wpm + '/' + ks.eff, 'WPM (char / effective)');
  $('#kr-compare').innerHTML = r.ops.map(o => {
    if (o.t === 'ok' && o.s === ' ') return '<span class="cmp space"></span>';
    const top = o.s == null ? '' : o.s === ' ' ? '␣' : o.s;
    const bot = o.r == null ? '' : o.r === ' ' ? '␣' : o.r;
    return '<span class="cmp ' + o.t + '"><b>' + esc(top) + '</b><i>' + esc(bot) + '</i></span>';
  }).join('') || '<p class="muted">Nothing was sent.</p>';
  $('#kr-table-title').hidden = !r.errs.length;
  const tbl = $('#kr-table');
  tbl.innerHTML = '';
  tbl.appendChild(mistakeTable(r.errs, { answerLabel: 'You wrote', freq: ks.freq, wpm: ks.wpm }));
  const nx = $('#kr-next');
  nx.hidden = !(r.passed && ks.lesson < MAX_LESSON);
};
$('#kr-again').addEventListener('click', startKoch);
$('#kr-next').addEventListener('click', () => { ks.lesson = Math.min(MAX_LESSON, ks.lesson + 1); saveKS(); go('koch-setup'); });

/* ================= home ================= */
enter.home = () => {
  $('#home-koch-meta').textContent = 'Lesson ' + ks.lesson + ' of ' + MAX_LESSON + ' · ' + kochChars(ks.lesson).join(' ');
};
// Start once every script (stats.js too) has registered its screens; honour a #screen link.
document.addEventListener('DOMContentLoaded', () => {
  const start = hashScreen();
  go(LINKABLE.has(start) ? start : SETUP_OF[start] || 'home');
});
