'use strict';
/* Morse data, item catalogue, answer checking and pair detection. */
const Morse = (() => {
  const LETTERS = {
    A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..',
    J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.',
    S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
  };
  const NUMBERS = {
    0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-',
    5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.',
  };
  const SIGNS = {
    '.': ['.-.-.-', 'Period'], ',': ['--..--', 'Comma'], '?': ['..--..', 'Question mark'],
    "'": ['.----.', 'Apostrophe'], '!': ['-.-.--', 'Exclamation mark'], '/': ['-..-.', 'Slash'],
    '(': ['-.--.', 'Open parenthesis'], ')': ['-.--.-', 'Close parenthesis'], '&': ['.-...', 'Ampersand'],
    ':': ['---...', 'Colon'], ';': ['-.-.-.', 'Semicolon'], '=': ['-...-', 'Equals / break'],
    '+': ['.-.-.', 'Plus'], '-': ['-....-', 'Hyphen'], '_': ['..--.-', 'Underscore'],
    '"': ['.-..-.', 'Quotation mark'], '$': ['...-..-', 'Dollar'], '@': ['.--.-.', 'At sign'],
  };
  // Prosigns: letters sent run together with no letter gap.
  const PROSIGNS = [
    ['AR', '.-.-.', 'End of message'], ['AS', '.-...', 'Wait / stand by'],
    ['BT', '-...-', 'Break / new paragraph'], ['KN', '-.--.', 'Go ahead, named station only'],
    ['SK', '...-.-', 'End of contact'], ['VE', '...-.', 'Understood'],
    ['KA', '-.-.-', 'Attention / start'], ['HH', '........', 'Error / correction'],
    ['SOS', '...---...', 'Distress'],
  ];
  // Common abbreviations and Q-codes: sent as normal letters with letter gaps.
  const ABBREVIATIONS = [
    ['CQ', 'Calling any station'], ['DE', 'From / this is'], ['QTH', 'My location is'],
    ['QRZ', 'Who is calling me?'], ['QSL', 'I confirm receipt'], ['QRM', 'Man-made interference'],
    ['QRN', 'Static / natural noise'], ['QSB', 'Signal is fading'], ['QRS', 'Send slower'],
    ['QRQ', 'Send faster'], ['QRT', 'Stop sending / closing'], ['QRV', 'I am ready'],
    ['QSO', 'A contact'], ['QSY', 'Change frequency'], ['QRP', 'Low power'],
    ['RST', 'Signal report'], ['73', 'Best regards'], ['88', 'Love and kisses'],
    ['TNX', 'Thanks'], ['FB', 'Fine business (great)'], ['OM', 'Old man (operator)'],
    ['YL', 'Young lady (operator)'], ['UR', 'Your / you are'], ['ES', 'And'],
    ['HR', 'Here'], ['GM', 'Good morning'], ['GE', 'Good evening'], ['PSE', 'Please'],
    ['AGN', 'Again'], ['WX', 'Weather'], ['ANT', 'Antenna'], ['CUL', 'See you later'],
  ];

  const CHAR = { ...LETTERS, ...NUMBERS };
  for (const [c, [code]] of Object.entries(SIGNS)) CHAR[c] = code;

  // Koch order as used by LCWO / G4FON.
  const KOCH = ['K','M','U','R','E','S','N','A','P','T','L','W','I','.','J','Z','=','F','O','Y',
    ',','V','G','5','/','Q','9','2','H','3','8','B','?','4','7','C','1','D','6','0','X'];

  const SETS = {
    letters: Object.entries(LETTERS).map(([c, code]) => ({ id: 'L' + c, label: c, code, kind: 'letter' })),
    numbers: Object.entries(NUMBERS).map(([c, code]) => ({ id: 'N' + c, label: c, code, kind: 'number' }))
      .sort((a, b) => ((+a.label + 9) % 10) - ((+b.label + 9) % 10)), // 1..9,0
    signs: Object.entries(SIGNS).map(([c, [code, meaning]]) => ({ id: 'S' + c, label: c, code, kind: 'sign', meaning })),
    shortcodes: [
      ...PROSIGNS.map(([l, code, meaning]) => ({ id: 'P' + l, label: l, code, kind: 'prosign', meaning })),
      ...ABBREVIATIONS.map(([l, meaning]) => ({
        id: 'A' + l, label: l, code: l.split('').map(c => CHAR[c]).join(' '), kind: 'abbr', meaning,
      })),
    ],
  };
  const ALL_ITEMS = Object.values(SETS).flat();

  const norm = s => String(s).toUpperCase().replace(/[<>\s]/g, '');
  const LOOKUP = {};
  for (const it of ALL_ITEMS) (LOOKUP[norm(it.label)] ||= []).push(it);

  function items(sets) {
    return Object.keys(SETS).filter(k => sets[k]).flatMap(k => SETS[k]);
  }

  /** Did the typed answer name this item? Accepts aliases with an identical code (e.g. "+" for AR). */
  function matches(input, item) {
    const n = norm(input);
    if (!n) return false;
    if (n === norm(item.label)) return true;
    return (LOOKUP[n] || []).some(o => o.code === item.code);
  }

  const strip = c => c.replace(/\s+/g, '');
  const codeMatches = (keyed, item) => strip(keyed) === strip(item.code);

  const invert = c => c.replace(/[.-]/g, s => (s === '.' ? '-' : '.'));
  const reverse = c => c.split('').reverse().join('');

  /** Group items whose codes are inversions (dot<->dash) or reversals of each other. */
  function pairGroups(pool) {
    const byCode = new Map();
    pool.forEach(it => { if (!byCode.has(it.code)) byCode.set(it.code, it); });
    const parent = new Map(pool.map(it => [it.id, it.id]));
    const find = x => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
    const rel = new Map(); // "idA|idB" -> Set(types)
    for (const a of pool) {
      for (const [type, fn] of [['inverted', invert], ['reversed', reverse]]) {
        const b = byCode.get(fn(a.code));
        if (!b || b.code === a.code) continue;
        const [x, y] = [a, b].sort((p, q) => pool.indexOf(p) - pool.indexOf(q));
        const key = x.id + '|' + y.id;
        if (!rel.has(key)) rel.set(key, { a: x, b: y, types: new Set() });
        rel.get(key).types.add(type);
        parent.set(find(a.id), find(b.id));
      }
    }
    const groups = new Map();
    for (const it of pool) {
      const r = find(it.id);
      if (!groups.has(r)) groups.set(r, { items: [], relations: [] });
      groups.get(r).items.push(it);
    }
    for (const r of rel.values()) groups.get(find(r.a.id)).relations.push({ a: r.a, b: r.b, types: [...r.types] });
    return [...groups.values()].filter(g => g.items.length > 1);
  }

  /** Items in the pool whose code is this item's code inverted and/or reversed. */
  function partners(item, pool) {
    const out = new Map();
    for (const [type, fn] of [['inverted', invert], ['reversed', reverse]]) {
      const target = fn(item.code);
      if (target === item.code) continue;
      for (const o of pool) {
        if (o.code !== target || o.id === item.id) continue;
        if (!out.has(o.id)) out.set(o.id, { item: o, types: [] });
        out.get(o.id).types.push(type);
      }
    }
    return [...out.values()];
  }

  /** Convert plain text (Koch groups) into an array of codes; ' ' marks a word gap. */
  const textToCodes = text => [...text].map(c => (c === ' ' ? ' ' : CHAR[c])).filter(Boolean);

  return { CHAR, KOCH, SETS, items, matches, codeMatches, pairGroups, partners, textToCodes, norm };
})();

/* Audio: sidetone for keying and scheduled playback with Farnsworth timing. */
const Sound = (() => {
  let ctx = null, out = null;
  const RAMP = 0.005;
  const cfg = { volume: 0.45 };

  function ac() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      out = ctx.createGain();
      out.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  /** PARIS timing in seconds. eff < wpm stretches character and word gaps (Farnsworth). */
  function timing(wpm, eff = wpm) {
    const u = 1.2 / wpm;
    const t = { dot: u, dash: 3 * u, intra: u, charGap: 3 * u, wordGap: 7 * u };
    if (eff && eff < wpm) {
      const ta = (60 * wpm - 37.2 * eff) / (eff * wpm);
      t.charGap = (3 * ta) / 19;
      t.wordGap = (7 * ta) / 19;
    }
    return t;
  }

  /** Continuous tone until the returned function is called (straight-key sidetone). */
  function tone(freq) {
    const c = ac();
    if (!c) return () => {};
    const o = c.createOscillator(), g = c.createGain();
    o.frequency.value = freq;
    const t = c.currentTime;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(cfg.volume, t + RAMP);
    o.connect(g).connect(out);
    o.start(t);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const n = c.currentTime;
      g.gain.cancelScheduledValues(n);
      g.gain.setValueAtTime(cfg.volume, n);
      g.gain.linearRampToValueAtTime(0, n + RAMP);
      o.stop(n + RAMP + 0.02);
    };
  }

  /**
   * Play an array of codes (".-", "-.-. --.-" with inner letter gaps, or " " for a word gap).
   * Returns {stop, done, times[{start,end}], t0, end, now()}.
   */
  function play(codes, { wpm = 20, eff = wpm, freq = 600, startDelay = 0.12 } = {}) {
    const c = ac();
    if (!c) return { stop() {}, done: Promise.resolve(), times: [], t0: 0, end: 0, now: () => 0 };
    const T = timing(wpm, eff);
    const o = c.createOscillator(), g = c.createGain();
    o.frequency.value = freq;
    g.gain.value = 0;
    o.connect(g).connect(out);
    const t0 = c.currentTime + startDelay;
    let t = t0;
    const times = [];
    const env = (s, d) => {
      g.gain.setValueAtTime(0, s);
      g.gain.linearRampToValueAtTime(cfg.volume, s + RAMP);
      g.gain.setValueAtTime(cfg.volume, s + d - RAMP);
      g.gain.linearRampToValueAtTime(0, s + d);
    };
    for (const code of codes) {
      if (code === ' ') { times.push({ start: t, end: t }); t += T.wordGap - T.charGap; continue; }
      const start = t;
      for (const s of code) {
        if (s === ' ') { t += T.charGap - T.intra; continue; }
        const d = s === '.' ? T.dot : T.dash;
        env(t, d);
        t += d + T.intra;
      }
      t -= T.intra;
      times.push({ start, end: t });
      t += T.charGap;
    }
    const end = t;
    o.start(t0);
    o.stop(end + 0.05);
    let resolve;
    const done = new Promise(r => (resolve = r));
    o.onended = () => resolve();
    return {
      t0, end, times, done,
      now: () => c.currentTime,
      stop() {
        try {
          const n = c.currentTime;
          g.gain.cancelScheduledValues(n);
          g.gain.setValueAtTime(0, n);
          o.stop(n + 0.01);
        } catch (e) { /* already stopped */ }
      },
    };
  }

  return { tone, play, timing, cfg, unlock: ac };
})();
