// Generates the race-model garage panel mockups: node gen.mjs  (Node 22.18 or later: it imports the real theme)
// The helpers (theme, CSS, character-cell lines, panel frame, top bar) are copied from
// docs/design/2026-11-18-sp4.3f/gen.mjs (approved), not imported, as every round's generator does.
// Sample: Suzuka (track 13), a league race on 20 Nov, L23/53; our car Mercedes #12 (Kuhnlein), teammate #63 Asymetrisch,
// Ferrari #16 DR, two guests (Williams #55, McLaren #81). Entry keys from Plan 1 Task F8's owner table; every number is
// illustrative. Spec: docs/superpowers/specs/2026-11-20-race-model-profiles-design.md §9, §15; types: Plan 1 Task F1.
import { writeFileSync } from 'node:fs';
import { DEFAULT_THEME, FONT_FAMILY } from '../../../apps/ui/src/theme/themes.ts';

// ---------------------------------------------------------------- theme (the real one)
const R = DEFAULT_THEME.roles;
const FONT_PX = DEFAULT_THEME.fontPx;
const LINE = DEFAULT_THEME.density.lineHeight;
const BOLD = DEFAULT_THEME.table.boldWeight;
const CH = 0.6 * FONT_PX; // JetBrains Mono's advance (600/1000 em)
const ROW = FONT_PX * LINE;

// ---------------------------------------------------------------- wording (would live in the widget's text.ts)
const TEXT = {
  title: 'Garage',
  tabs: ['track', 'car', 'tyre', 'driver'],
  session: 'session',
  stored: 'stored',
  stale: 'stale',
  override: 'ᵒ',
  unknownMark: { notApplicable: '–', insufficientData: '…' },
  unknownReason: { notApplicable: 'not applicable', insufficientData: 'too few sessions, or an input that never varied' },
  skipped: { openRound: 'open round', excluded: 'excluded', notDriven: 'not driven', equalCars: 'equal cars', realism: 'realism' },
  unassigned: 'unassigned',
  none: '–',
};

// ---------------------------------------------------------------- CSS from the theme
const CSS = `
@font-face { font-family:'JetBrains Mono'; src:url('../../../apps/ui/src/theme/font/JetBrainsMono%5Bwght%5D.woff2') format('woff2'); font-weight:100 800; font-display:block; }
:root { ${Object.entries(R).map(([k, v]) => `--pw-${k}:${v};`).join(' ')} --pw-font:${FONT_FAMILY}; --pw-font-px:${FONT_PX}px; --pw-line:${LINE}; }
* { box-sizing:border-box; margin:0; padding:0; }
body { background:var(--pw-bg); color:var(--pw-text); font-family:var(--pw-font); font-size:var(--pw-font-px); line-height:var(--pw-line); font-variant-ligatures:none; padding:24px 28px 56px; }
h1 { font-size:var(--pw-font-px); font-weight:600; margin-bottom:4px; }
h2 { font-size:var(--pw-font-px); font-weight:500; color:var(--pw-textDim); margin:26px 0 8px; }
.note { color:var(--pw-textDim); max-width:150ch; margin-bottom:10px; }
.note b { color:var(--pw-text); font-weight:500; }
.row { display:flex; gap:24px; align-items:flex-start; flex-wrap:wrap; } .row > div { width:min-content; }
.panel { background:var(--pw-bgPanel); display:inline-block; vertical-align:top; outline:1px dashed var(--pw-border); }
.ph { display:flex; gap:1ch; padding:0 1ch; background:var(--pw-bgBand); white-space:nowrap; color:var(--pw-textFaint); }
.ph .t { color:var(--pw-textDim); } .ph .sp { flex:1; } .ph .lk { color:var(--pw-text); }
pre { font-family:inherit; font-size:inherit; line-height:inherit; padding:0 1ch; white-space:pre; }
pre svg { display:inline-block; vertical-align:top; }
.cap { color:var(--pw-textFaint); margin:4px 0 0; min-width:44ch; }
.t { color:var(--pw-text); } .d { color:var(--pw-textDim); } .f { color:var(--pw-textFaint); } .w { color:var(--pw-warning); } .cr { color:var(--pw-critical); }
.hi { color:var(--pw-ownCar); font-weight:${BOLD}; }
.me { color:var(--pw-ownCar); font-weight:${BOLD}; box-shadow:inset ${DEFAULT_THEME.table.barPx}px 0 0 var(--pw-text); }
.sel { background:var(--pw-bgBand); }
.tip { text-decoration:underline dotted var(--pw-textFaint); }
.fld { box-shadow:inset 0 0 0 ${DEFAULT_THEME.table.borderPx}px var(--pw-border); color:var(--pw-text); }
.fld.on { box-shadow:inset 0 0 0 ${DEFAULT_THEME.table.borderPx}px var(--pw-focus); color:var(--pw-ownCar); }
.fld.bad { box-shadow:inset 0 0 0 ${DEFAULT_THEME.table.borderPx}px var(--pw-warning); color:var(--pw-warning); }
.btn { color:var(--pw-textDim); }
.tab { color:var(--pw-textDim); } .tab.on { color:var(--pw-text); box-shadow:inset 0 -2px 0 var(--pw-text); }
.topbar { display:flex; justify-content:space-between; background:var(--pw-bgBand); padding:0 1ch; white-space:nowrap; width:150ch; color:var(--pw-textDim); }
.topbar .side { display:flex; gap:2ch; } .topbar .t { color:var(--pw-text); }
.layer { position:relative; }
.overlay { background:var(--pw-bgPanel); outline:1px solid var(--pw-border); position:absolute; }
`;

// ---------------------------------------------------------------- HTML helpers
const stripTags = (s) => s.replace(/<svg data-cells="(\d+)"[\s\S]*?<\/svg>/g, (_, n) => 'x'.repeat(Number(n))).replace(/<[^>]+>/g, '');
const vis = (s) => [...stripTags(s)].length;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const span = (cls, t, tip) => (cls || tip ? `<span${cls ? ` class="${cls}"` : ''}${tip ? ` title="${esc(tip)}"` : ''}>${t}</span>` : t);
const sp = (n) => ' '.repeat(Math.max(0, n));
const padR = (s, n) => s + sp(n - vis(s));
const padL = (s, n) => sp(n - vis(s)) + s;
const fit = (s, n, where) => {
  if (vis(s) > n) throw new Error(`${where ?? 'cell'} "${stripTags(s)}" is wider than ${n}`);
  return s;
};
const L = (s, n) => padR(fit(s, n), n);
const Rt = (s, n) => padL(fit(s, n), n);
/** '-' as the typographic minus in a number string. */
const m = (s) => (s ?? '').replace(/^-/, '−').replace(/ -/g, ' −');
const GEAR = '<svg width="14" height="14" viewBox="0 0 14 14" style="display:inline;vertical-align:-2px"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.1" stroke-dasharray="2 1.4"/><circle cx="7" cy="7" r="2.1" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>';

function panel({ cols, title = TEXT.title, state = '', lines, overlays = [] }) {
  lines.forEach((l, i) => { if (vis(l) > cols) throw new Error(`${title}: line ${i} wider than ${cols} (${vis(l)}): "${stripTags(l)}"`); });
  const ov = overlays.map((o) => `<div class="overlay" style="left:${o.col + 1}ch;top:${o.row * LINE}em;width:${o.width}ch"><pre style="padding:0">${o.lines.join('\n')}</pre></div>`).join('');
  return `<div class="panel" style="width:${cols + 2}ch"><div class="ph"><span class="t">${title}</span><span class="sp"></span><span>${state}</span><span>${GEAR}</span></div><div class="layer"><pre>${lines.join('\n')}</pre>${ov}</div></div>`;
}
const cap = (t) => `<div class="cap">${t}</div>`;
const fig = (p, c) => `<div>${p}${c ? cap(c) : ''}</div>`;
const page = (file, title, body) => {
  writeFileSync(new URL(file, import.meta.url), `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>${CSS}</style></head><body><h1>${title}</h1>${body}</body></html>\n`);
};
/** Two panes side by side: the left padded to `lw`, two cells apart. */
const zip = (left, right, lw) => Array.from({ length: Math.max(left.length, right.length) }, (_, i) => padR(left[i] ?? '', lw) + '  ' + (right[i] ?? ''));
/** The tab line: the profile types, then (in a session) the running session's association, then the stored sessions. */
function tabs(on, { counts = {}, session = false } = {}) {
  const names = [...TEXT.tabs, ...(session ? [TEXT.session] : []), TEXT.stored];
  return ' ' + names.map((n) => span(n === on ? 'tab on' : 'tab', n) + (counts[n] !== undefined ? ' ' + span('f', String(counts[n])) : '')).join('   ');
}
const COUNTS = { track: 27, car: 11, tyre: 10, driver: 26 };

// ---------------------------------------------------------------- the range strip (value ± spread; sessions' own values)
function rangeStrip(cells, { lo, hi, old, neu, own = [] }) {
  if (lo === undefined) {
    const xs = [...(old ? [old[0] - old[1], old[0] + old[1]] : []), ...(neu ? [neu[0] - neu[1], neu[0] + neu[1]] : []), ...own.map((o) => o.v)];
    const a = Math.min(...xs), b = Math.max(...xs), pad = (b - a) * 0.06;
    lo = a - pad; hi = b + pad;
  }
  const W = cells * CH;
  const x = (v) => Math.max(1, Math.min(W - 1, ((v - lo) / (hi - lo)) * W));
  let s = `<svg data-cells="${cells}" width="${W}" height="${ROW}" viewBox="0 0 ${W} ${ROW}">`;
  if (old) {
    const y = ROW / 2 - 4;
    s += `<line x1="${x(old[0] - old[1])}" x2="${x(old[0] + old[1])}" y1="${y}" y2="${y}" stroke="${old[2] ? R.warning : R.textFaint}" stroke-width="1"/>`;
    s += `<line x1="${x(old[0])}" x2="${x(old[0])}" y1="${y - 3}" y2="${y + 3}" stroke="${old[2] ? R.warning : R.textFaint}" stroke-width="1"/>`;
  }
  for (const o of own) {
    const col = o.flag ? R.warning : R.textDim;
    s += o.out
      ? `<circle cx="${x(o.v)}" cy="${ROW / 2 + 1}" r="2" fill="none" stroke="${col}" stroke-width="1"/>`
      : `<circle cx="${x(o.v)}" cy="${ROW / 2 + 1}" r="2" fill="${col}"/>`;
  }
  if (neu) {
    const y = ROW / 2 + 5;
    s += `<line x1="${x(neu[0] - neu[1])}" x2="${x(neu[0] + neu[1])}" y1="${y}" y2="${y}" stroke="${R.text}" stroke-width="2"/>`;
    s += `<line x1="${x(neu[0])}" x2="${x(neu[0])}" y1="${y - 4}" y2="${y + 3}" stroke="${R.text}" stroke-width="2"/>`;
  }
  return s + '</svg>';
}

// ================================================================ 1. the profile browser
// One entry row: marker, key, value (+ the override mark), ± total spread, unit, source, parent (name, value), stale.
// kind: learned (plain), declared (amber), override (plain + ᵒ), file (game-stated, plain), unknown (faint mark).
const E = { key: 31, val: 9, spr: 7, unit: 6, src: 20, pn: 16, pv: 7 };
const ENTRY_W = 2 + E.key + 1 + E.val + 1 + E.spr + 1 + E.unit + 1 + E.src + 1 + E.pn + 1 + E.pv + 1 + 5;
const entryHead = () => span('f', '  ' + L('ENTRY', E.key) + ' ' + Rt('VALUE', E.val - 1) + '  ' + Rt('±', E.spr) + ' ' + sp(E.unit) + ' ' + L('SOURCE', E.src) + ' ' + L('PARENT', E.pn + 1 + E.pv));
function entryRow(r) {
  const vc = r.kind === 'declared' ? 'w' : r.kind === 'unknown' ? 'f tip' : '';
  const mark = r.kind === 'override' ? span('d', TEXT.override) : ' ';
  const v = r.kind === 'unknown' ? sp(E.val - 2) + span(vc, TEXT.unknownMark[r.reason], TEXT.unknownReason[r.reason]) : span(vc, Rt(m(r.v), E.val - 1));
  const s = span(vc === 'f tip' ? 'f' : vc, Rt(r.s ?? '', E.spr));
  const key = r.sub ? span('d', L('  ' + r.key, E.key), r.full) : L(r.key, E.key);
  const line =
    span('d', r.open ? '▾' : ' ') + ' ' + key + ' ' + v + mark + ' ' + s + ' ' + span('d', L(r.u ?? '', E.unit)) + ' ' +
    span('d', L(r.src ?? '', E.src), r.srcTip) + ' ' + span('d', L(r.pn ?? '', E.pn), r.pnTip) + ' ' + span('d', Rt(m(r.pv), E.pv)) + ' ' +
    (r.stale ? span('cr', TEXT.stale) : '');
  return r.sel ? span('sel', padR(line, ENTRY_W)) : line;
}
const groupHead = (t) => span('f', '  ' + t);
/** The provenance lines under an open entry: labels faint, values plain. */
const prov = (pairs) => '    ' + pairs.map(([k, v]) => `${span('f', k)} ${v}`).join('   ');

// the driver list (left pane): driver defaults above the persons and the AI population, the AI drivers below it
const AI = ['Albon', 'Alonso', 'Antonelli', 'Bearman', 'Bortoleto', 'Colapinto', 'Gasly', 'Hadjar', 'Hamilton', 'Hülkenberg', 'Lawson', 'Leclerc', 'Norris', 'Ocon', 'Piastri', 'Russell', 'Sainz', 'Stroll', 'Tsunoda', 'Verstappen'];
const LW = 22;
function listRow(name, depth, { sel = false, stale = 0, dim = false } = {}) {
  const t = sp(1 + depth * 2) + name;
  const right = stale > 0 ? span('cr', String(stale)) : '';
  const line = padR(dim ? span('d', t) : t, LW - 3) + padL(right, 3);
  return sel ? span('sel', line) : line;
}
function driverList(selected) {
  const rows = [listRow('driver defaults', 0, { sel: selected === 'defaults' })];
  for (const [p, st] of [['Asymetrisch', 0], ['DR', 2], ['Kuhnlein', 0]]) rows.push(listRow(p, 1, { sel: selected === p, stale: st }));
  rows.push(listRow('AI population', 1, { sel: selected === 'ai-population' }));
  for (const a of AI) rows.push(listRow(a, 2, { sel: selected === a, stale: a === 'Verstappen' ? 1 : 0 }));
  rows.push(span('btn', ' + person'));
  return rows;
}
const profileHead = (name, id, pairs, actions) => ' ' + span('t', name) + '  ' + span('d', id) + '   ' + pairs.map(([k, v]) => `${span('f', k)} ${v}`).join('   ') + '   ' + actions.map((a) => span('btn', a)).join('  ');

const learned = (n, d = '18 Nov') => `learned ${n} · ${d}`;
const VER = [
  { key: 'driver-pace.difficultySlope', v: '-0.031', s: '0.006', u: '%/pt', kind: 'learned', src: learned(9), pn: 'AI population', pnTip: 'driver:ai-population · session-levels.difficultySlope', pv: '-0.029' },
  { key: 'driver-pace.offset', v: '-0.412', s: '0.118', u: '%', kind: 'learned', src: learned(9), pn: 'rating 97', pnTip: 'rating-slope × (ratings.pace − r_ref)', pv: '-0.380', open: true, sel: true },
  { prov: [['own', '0.081'], ['df', '8'], ['rating-slope.qualifying', '×+7.0'], ['car-pace.offset', '×−1.00']] },
  { prov: [['sessions', '9'], ['Q', '18 Nov Texas'], ['R', '18 Nov Texas'], ['Q', '13 Nov Singapore'], ['…', '']] },
  { prov: [['estimator', 'v2'], ['game', '1.12'], ['against', 'car-sum-0@f1-25-teams']] },
  { key: 'driver-pace.raceMode', v: '+0.64', s: '0.21', u: '%', kind: 'learned', src: learned(6), pn: 'AI population', pv: '+0.70' },
  { key: 'fuel.burnFactor', v: '1.00', s: '0.04', u: '×', kind: 'declared', src: 'neutral', pn: 'AI population', pv: '1.00' },
  { key: 'imperfection.scale', v: '0.21', s: '0.05', u: 's', kind: 'learned', src: learned(9), pn: 'AI population', pv: '0.26' },
  { key: 'imperfection.shape', v: '1.60', s: '0.60', u: '', kind: 'declared', src: 'research 23 §4', pn: 'AI population', pv: '1.60' },
  { key: 'incident-rates.bigMistake', v: '0.002', s: '0.002', u: '/lap', kind: 'learned', src: learned(9), pn: 'AI population', pv: '0.004' },
  { key: 'incident-rates.bigMistakeSize', v: '6.8', s: '3.0', u: 's', kind: 'declared', src: 'research 26 §7', pn: 'AI population', pv: '6.8' },
  { key: 'incident-rates.retirement', v: '0.0008', s: '0.0006', u: '/lap', kind: 'declared', src: 'literature', srcTip: 'real-F1 retirement rate per lap, 2015–2024', pn: 'AI population', pv: '0.0010' },
  { key: 'pit-stop.stopMs', v: '3.31', s: '0.05', u: 's', kind: 'learned', src: learned(9), pn: 'AI population', pv: '3.30' },
  { key: 'race-interaction.racecraft', v: '+0.12', s: '0.09', u: '', kind: 'learned', src: learned(9), pn: 'zero point', pnTip: 'ai-racecraft-0', pv: '0' },
  { key: 'ratings.awareness', v: '79', s: '', u: '', kind: 'file', src: 'ratings file', srcTip: 'data/ratings · 2025 season, 2026-05-20', pn: '–' },
  { key: 'ratings.experience', v: '88', s: '', u: '', kind: 'file', src: 'ratings file', pn: '–' },
  { key: 'ratings.overall', v: '95', s: '', u: '', kind: 'file', src: 'ratings file', pn: '–' },
  { key: 'ratings.pace', v: '97', s: '', u: '', kind: 'file', src: 'ratings file', pn: '–' },
  { key: 'ratings.racecraft', v: '95', s: '', u: '', kind: 'file', src: 'ratings file', pn: '–' },
  { key: 'wear-factors.driver', v: '0.96', s: '0.04', u: '×', kind: 'learned', src: learned(7), pn: 'zero point', pnTip: 'ai-wear-1', pv: '1.00', stale: true },
  { key: 'wet-pace.kappa', v: '1.00', s: '0.30', u: '×', kind: 'declared', src: 'neutral', pn: 'AI population', pv: '1.00' },
];
const DR = [
  { key: 'driver-pace.difficultySlope', v: '-0.030', s: '0.015', u: '%/pt', kind: 'declared', src: 'research 25 §4', pn: 'AI population', pnTip: 'driver:ai-population · session-levels.difficultySlope', pv: '-0.029' },
  { key: 'driver-pace.offset', v: '+0.18', s: '0.25', u: '%', kind: 'learned', src: learned(4), pn: 'driver defaults', pv: '+0.30', stale: true },
  { key: 'driver-pace.raceMode', v: '+0.55', s: '0.40', u: '%', kind: 'learned', src: learned(3), pn: 'driver defaults', pv: '+0.62' },
  { key: 'fuel.burnFactor', v: '1.03', s: '0.02', u: '×', kind: 'override', src: 'override', srcTip: 'league lobby: fuel ×1.03', pn: 'driver defaults', pv: '1.00' },
  { key: 'imperfection.scale', v: '0.34', s: '0.08', u: 's', kind: 'learned', src: learned(4), pn: 'driver defaults', pv: '0.30', sel: true, edit: true },
  { key: 'imperfection.shape', v: '1.60', s: '0.60', u: '', kind: 'declared', src: 'research 23 §4', pn: 'driver defaults', pv: '1.60' },
  { key: 'incident-rates.bigMistake', v: '0.011', s: '0.006', u: '/lap', kind: 'learned', src: learned(4), pn: 'driver defaults', pv: '0.008' },
  { key: 'incident-rates.bigMistakeSize', v: '6.8', s: '3.0', u: 's', kind: 'declared', src: 'research 26 §7', pn: 'driver defaults', pv: '6.8' },
  { key: 'incident-rates.retirement', v: '0.0010', s: '0.0010', u: '/lap', kind: 'declared', src: 'literature', pn: 'driver defaults', pv: '0.0010' },
  { key: 'pit-stop.stopMs', v: '2.48', s: '0.09', u: 's', kind: 'learned', src: learned(4), pn: 'driver defaults', pv: '2.52' },
  { key: 'race-interaction.racecraft', v: '-0.05', s: '0.20', u: '', kind: 'learned', src: learned(4), pn: 'driver defaults', pv: '0.00' },
  { key: 'ratings.*', kind: 'unknown', reason: 'notApplicable', u: '', src: '', pn: '' },
  { key: 'wear-factors.driver', v: '1.07', s: '0.05', u: '×', kind: 'learned', src: learned(4), pn: 'driver defaults', pv: '1.04', stale: true },
  { key: 'wet-pace.kappa', v: '1.00', s: '0.30', u: '×', kind: 'declared', src: 'neutral', pn: 'driver defaults', pv: '1.00' },
];
const editLines = (value, total, note, bad) => [
  '    ' + span('f', 'value') + ' ' + span(bad ? 'fld bad' : 'fld on', padR(m(value), 8)) + '  ' + span('f', '±') + ' ' + span('fld', padR(total, 7)) + '  ' + span('f', 'note') + ' ' + span('fld', padR(note, 24)) + '  ' + span('btn', 'set') + '  ' + span('btn', 'cancel'),
  ...(bad ? ['    ' + span('w', bad)] : []),
];
const entryLines = (rows) => rows.flatMap((r) => (r.prov ? [prov(r.prov)] : r.edit ? [entryRow(r), ...editLines('-0.1', '', '', 'rejected: 0.00 to 2.00 s')] : [entryRow(r)]));

const TRACKS = ['Abu Dhabi', 'Bahrain', 'Baku', 'Barcelona', 'Budapest', 'Imola', 'Interlagos', 'Jeddah', 'Las Vegas', 'Melbourne', 'Mexico', 'Miami', 'Monaco', 'Montreal', 'Monza', 'Qatar', 'Shanghai', 'Silverstone', 'Silverstone R', 'Singapore', 'Spa', 'Spielberg', 'Spielberg R', 'Suzuka', 'Texas', 'Zandvoort', 'Zandvoort R'];
function trackList(selected) {
  return [listRow('track population', 0, { sel: selected === 'population' }), ...TRACKS.map((t) => listRow(t, 1, { sel: t === selected, stale: t === 'Texas' ? 3 : 0 }))];
}
const CMP = [[21, 'C0'], [20, 'C1'], [19, 'C2'], [18, 'C3'], [17, 'C4'], [16, 'C5'], [22, 'C6'], [7, 'inter'], [8, 'wet']];
const TC_LEARNED = { 20: ['1.04', '0.06'], 19: ['1.10', '0.05'], 18: ['1.13', '0.07'] };
const SUZ = [
  { key: 'fuel.base', v: '1.62', s: '0.15', u: 'kg/lap', kind: 'learned', src: learned(3), pn: 'track population', pv: '1.70' },
  { key: 'fuel.sc', v: '0.71', s: '0.20', u: 'kg/lap', kind: 'declared', src: 'research 23b §2', pn: 'track population', pv: '0.71' },
  { key: 'fuel.vsc', v: '0.98', s: '0.25', u: 'kg/lap', kind: 'declared', src: 'research 23b §2', pn: 'track population', pv: '0.98' },
  { key: 'pit-loss.inLapShare', v: '38', s: '10', u: '%', kind: 'declared', src: 'track file', srcTip: 'data/tracks/13.json', pn: 'track population', pv: '40' },
  { key: 'pit-loss.laneMs.green', v: '20.9', s: '0.6', u: 's', kind: 'learned', src: learned(3), pn: 'track population', pv: '21.8' },
  { key: 'pit-loss.laneMs.sc', v: '12.4', s: '3.0', u: 's', kind: 'declared', src: 'track file', pn: 'track population', pv: '12.0' },
  { key: 'pit-loss.laneMs.vsc', v: '15.1', s: '2.6', u: 's', kind: 'override', src: 'override', srcTip: 'measured by hand, 18 Nov', pn: 'track population', pv: '15.6' },
  { key: 'pit-stop.noiseMs', v: '0.42', s: '0.20', u: 's', kind: 'learned', src: learned(3), pn: 'track population', pv: '0.50' },
  { key: 'race-hazard.sc', v: '0.011', s: '0.008', u: '/lap', kind: 'learned', src: learned(3), pn: 'track population', pv: '0.014' },
  { key: 'race-hazard.scLaps', v: '3.4', s: '1.2', u: 'laps', kind: 'declared', src: 'research 23c §5', pn: 'track population', pv: '3.4' },
  { key: 'race-hazard.vsc', v: '0.008', s: '0.006', u: '/lap', kind: 'learned', src: learned(3), pn: 'track population', pv: '0.010' },
  { key: 'race-hazard.vscLaps', v: '2.1', s: '0.9', u: 'laps', kind: 'declared', src: 'research 23c §5', pn: 'track population', pv: '2.1' },
  { key: 'race-interaction.passDifficulty', v: '0.71', s: '0.12', u: '', kind: 'learned', src: learned(3), pn: 'track population', pv: '0.55' },
  { key: 'session-levels.base', v: '91.84', s: '0.60', u: 's', kind: 'learned', src: learned(3), pn: '–' },
  { key: 'track-evolution.evolution', v: '-0.004', s: '0.002', u: '%/lap', kind: 'learned', src: learned(3), pn: 'track population', pv: '-0.005' },
  { key: 'track-evolution.fuelEffect', v: '0.032', s: '0.006', u: '%/kg', kind: 'learned', src: learned(3), pn: 'track population', pv: '0.030' },
  { key: 'track-wetness.drying', v: '0.020', s: '0.010', u: '/lap', kind: 'declared', src: 'neutral', pn: 'track population', pv: '0.020' },
  { key: 'track-wetness.wetting', v: '0.050', s: '0.030', u: '/lap', kind: 'declared', src: 'neutral', pn: 'track population', pv: '0.050' },
  { key: 'wear-factors.trackCorrection', v: '1.08', s: '0.05', u: '×', kind: 'learned', src: learned(3), pn: 'zero point', pnTip: 'track-wear-1', pv: '1.00', open: true },
  ...CMP.map(([id, name]) => {
    const l = TC_LEARNED[id];
    const base = { key: `.${id} ${name}`, full: `wear-factors.trackCorrection.${id}`, sub: true, u: '×', pn: 'trackCorrection', pnTip: 'self · wear-factors.trackCorrection', pv: '1.08' };
    return l ? { ...base, v: l[0], s: l[1], kind: 'learned', src: learned(3) } : { ...base, v: '1.00', s: '0.15', kind: 'declared', src: 'neutral' };
  }),
];
const POP = [
  { group: 'POPULATION' },
  { key: 'rating-slope.family', v: '-0.040', s: '0.010', u: '%/pt', kind: 'learned', src: learned(12), pn: '–' },
  { key: 'rating-slope.practice', v: '-0.041', s: '0.006', u: '%/pt', kind: 'learned', src: learned(12), pn: 'family', pnTip: 'self · rating-slope.family', pv: '-0.040' },
  { key: 'rating-slope.qualifying', v: '-0.044', s: '0.005', u: '%/pt', kind: 'learned', src: learned(12), pn: 'family', pv: '-0.040' },
  { key: 'rating-slope.race', v: '-0.038', s: '0.007', u: '%/pt', kind: 'learned', src: learned(12), pn: 'family', pv: '-0.040' },
  { key: 'session-levels.difficultySlope', v: '-0.029', s: '0.004', u: '%/pt', kind: 'learned', src: learned(12), pn: '–' },
  { group: 'EACH' },
  { key: 'driver-pace.offset', v: '0.000', s: '0.150', u: '%', kind: 'learned', src: learned(12), pn: '–' },
  { key: '.tauBetween.ai', full: 'driver-pace.offset.tauBetween.ai', sub: true, v: '0.240', s: '0.050', u: '%', kind: 'learned', src: learned(12), pn: '–' },
  { key: '.tauRound.ai', full: 'driver-pace.offset.tauRound.ai', sub: true, v: '0.080', s: '0.030', u: '%', kind: 'learned', src: learned(12), pn: '–' },
  { key: '.tauSession.ai', full: 'driver-pace.offset.tauSession.ai', sub: true, v: '0.110', s: '0.020', u: '%', kind: 'learned', src: learned(12), pn: '–' },
  { key: 'pit-stop.stopMs', v: '3.30', s: '0.03', u: 's', kind: 'learned', src: learned(12), pn: '–' },
  { key: '.tauBetween.ai', full: 'pit-stop.stopMs.tauBetween.ai', sub: true, v: '0.06', s: '0.02', u: 's', kind: 'learned', src: learned(12), pn: '–' },
  { key: '.tauRound.ai', full: 'pit-stop.stopMs.tauRound.ai', sub: true, v: '0.01', s: '0.01', u: 's', kind: 'learned', src: learned(12), pn: '–' },
  { key: '.tauSession.ai', full: 'pit-stop.stopMs.tauSession.ai', sub: true, v: '0.50', s: '0.40', u: 's', kind: 'declared', src: 'neutral', pn: '–' },
  { key: 'wear-factors.driver', v: '1.00', s: '0.02', u: '×', kind: 'learned', src: learned(12), pn: '–' },
  { key: '.tauBetween.ai', full: 'wear-factors.driver.tauBetween.ai', sub: true, v: '0.05', s: '0.02', u: '×', kind: 'learned', src: learned(12), pn: '–' },
  { key: '.tauRound.ai', full: 'wear-factors.driver.tauRound.ai', sub: true, v: '0.04', s: '0.02', u: '×', kind: 'learned', src: learned(12), pn: '–' },
  { key: '.tauSession.ai', full: 'wear-factors.driver.tauSession.ai', sub: true, v: '0.03', s: '0.01', u: '×', kind: 'learned', src: learned(12), pn: '–' },
  { more: '⋮' },
];
const popLines = (rows) => rows.map((r) => (r.group ? groupHead(r.group) : r.more ? span('f', '  ' + r.more) : entryRow(r)));

{
  const BW = LW + 2 + ENTRY_W;
  const verRight = [
    profileHead('Max Verstappen', 'driver:ai:9', [['above', 'AI population'], ['excluded', '0']], ['learn']),
    '',
    entryHead(),
    ...entryLines(VER),
  ];
  const drRight = [profileHead('DR', 'driver:person:dr', [['above', 'driver defaults'], ['≈ ratings.pace', '91'], ['excluded', '1']], ['learn', 'rename']), '', entryHead(), ...entryLines(DR)];
  const suzRight = [profileHead('Suzuka', 'track:13', [['above', 'track population'], ['excluded', '0']], ['learn']), '', entryHead(), ...entryLines(SUZ)];
  const popRight = [profileHead('AI population', 'driver:ai-population', [['above', 'driver defaults']], ['learn']), '', entryHead(), ...popLines(POP)];
  const drv = (sel, right) => panel({ cols: BW, state: 'no session', lines: [tabs('driver', { counts: COUNTS }), '', ...zip(driverList(sel), right, LW)] });
  const trk = panel({ cols: BW, state: 'no session', lines: [tabs('track', { counts: COUNTS }), '', ...zip(trackList('Suzuka'), suzRight, LW)] });
  page('profile-browser.html', 'Race model · garage panel · profile browser', `
<div class="note">Sample: between sessions, after the Texas weekend (18 Nov). Entry keys from Plan 1 F8; every number illustrative. Value colours: <span class="w">declared default</span>, learned plain, override plain + <span class="d">ᵒ</span>, <span class="cr">stale</span>; ± is the total spread. Hovers (not visible in a screenshot): a parent's key, a source's note, a τ row's full key, an unknown's reason.</div>
<h2>Driver · an AI driver, one entry open (provenance)</h2><div class="row">${fig(drv('Verstappen', verRight))}</div>
<h2>Driver · a person: an override, two stale values, an override being entered (rejected)</h2><div class="row">${fig(drv('DR', drRight))}</div>
<h2>Track · Suzuka: the per-compound wear correction under its overall value</h2><div class="row">${fig(trk)}</div>
<h2>Driver · the AI population: population entries, τ entries under their entry</h2><div class="row">${fig(drv('ai-population', popRight))}</div>
`);
}

// ================================================================ 2. the learning preview
// VALUES: old → new per entry, Δ, and a strip (old faint / amber if declared, new white, each session's own value a dot).
// SESSIONS: per session the selected entry's own value, its SE, its distance to the new value in σ; skipped reasons.
const V = { key: 29, side: 21, d: 7, strip: 24 };
const VAL_W = 2 + V.key + 1 + V.side + 3 + V.side + 1 + V.d + 2 + V.strip;
const side = (v, s, u, cls, mark = ' ') => span(cls, padL(m(v), 7)) + span('d', mark) + span(cls, padR(s === '' ? '' : ` ±${s}`, 8)) + span('d', padR(u === '' ? '' : ' ' + u, 5));
function valueRow(r) {
  const oldCls = r.oldKind === 'declared' ? 'w' : '';
  const old = side(r.old[0], r.old[1], r.u, oldCls, r.oldKind === 'override' ? TEXT.override : ' ');
  const neu = r.neu ? side(r.neu[0], r.neu[1], r.u, '') : sp(6) + span('f tip', TEXT.unknownMark.insufficientData, TEXT.unknownReason.insufficientData) + sp(V.side - 7);
  const d = r.neu ? Rt(m(r.d), V.d) : sp(V.d);
  const strip = r.strip ? rangeStrip(V.strip, r.strip) : sp(V.strip);
  const line = span('d', r.sel ? '▸' : ' ') + ' ' + L(r.key, V.key) + ' ' + fit(old, V.side) + span('d', ' → ') + fit(neu, V.side) + ' ' + span('d', d) + '  ' + strip + (r.stale ? ' ' + span('cr', TEXT.stale) : '');
  return r.sel ? span('sel', padR(line, VAL_W + 6)) : line;
}
const valHead = () => span('f', '  ' + L('VALUES', V.key) + ' ' + L('  OLD', V.side) + '   ' + L('  NEW', V.side) + ' ' + Rt('Δ', V.d));
const S = { use: 3, kind: 2, date: 6, track: 10, seat: 4, laps: 4, own: 7, se: 6, z: 6, why: 12 };
const sesHead = (ownHead) => span('f', ' ' + L('', S.use) + ' ' + L('SESSIONS', S.kind + 1 + S.date + 1 + S.track) + ' ' + L('SEAT', S.seat) + ' ' + Rt('LAPS', S.laps) + ' ' + Rt(ownHead, S.own) + ' ' + Rt('SE', S.se) + ' ' + Rt('Δσ', S.z));
function sesRow(r) {
  const use = r.skip && r.skip !== 'excluded' ? ' – ' : r.skip === 'excluded' ? '[ ]' : '[x]';
  const dim = r.skip ? 'd' : '';
  const zc = r.z !== undefined && Math.abs(Number(m(r.z).replace('−', '-'))) > 3 ? 'w' : r.skip ? 'd' : '';
  return (
    ' ' + span(r.skip && r.skip !== 'excluded' ? 'f' : '', use) + ' ' + span(dim, L(r.kind, S.kind) + ' ' + L(r.date, S.date) + ' ' + L(r.track, S.track)) + ' ' +
    span('d', L(r.seat ?? '', S.seat)) + ' ' + span(dim, Rt(r.laps ?? '', S.laps)) + ' ' + span(dim, Rt(m(r.own) ?? '', S.own)) + ' ' + span('d', Rt(r.se ?? '', S.se)) + ' ' +
    span(zc, Rt(m(r.z) ?? '', S.z)) + (r.skip ? '  ' + span(r.skip === 'excluded' ? 'd' : 'f', TEXT.skipped[r.skip]) : '')
  );
}
// DR: the sessions' own driver-pace.offset values (%), the result +0.24 ± 0.14
const DR_SES = [
  { kind: 'R', date: '18 Nov', track: 'Texas', seat: '#16', laps: '52', own: '+0.21', se: '0.09', z: '-0.2' },
  { kind: 'Q', date: '18 Nov', track: 'Texas', seat: '#16', laps: '9', own: '+0.08', se: '0.20', z: '-0.7' },
  { kind: 'FP', date: '17 Nov', track: 'Texas', seat: '#16', laps: '21', own: '+0.35', se: '0.15', z: '+0.5' },
  { kind: 'R', date: '13 Nov', track: 'Singapore', seat: '#16', laps: '58', own: '+0.44', se: '0.10', z: '+1.2' },
  { kind: 'Q', date: '13 Nov', track: 'Singapore', seat: '#16', laps: '10', own: '+0.30', se: '0.18', z: '+0.3' },
  { kind: 'R', date: '10 Nov', track: 'Zandvoort', seat: '#16', laps: '71', own: '+1.12', se: '0.11', z: '+4.9', skip: 'excluded' },
  { kind: 'Q', date: '10 Nov', track: 'Zandvoort', seat: '#16', laps: '11', own: '+0.12', se: '0.22', z: '-0.5' },
  { kind: 'R', date: '04 Nov', track: 'Texas', seat: '#16', laps: '56', own: '+0.19', se: '0.10', z: '-0.3' },
  { kind: 'FP', date: '04 Nov', track: 'Texas', seat: '#16', laps: '18', own: '+0.40', se: '0.17', z: '+0.7' },
  { kind: 'R', date: '20 Nov', track: 'Suzuka', seat: '#16', skip: 'openRound' },
  { kind: 'Q', date: '20 Nov', track: 'Suzuka', seat: '#16', skip: 'openRound' },
  { kind: 'FP', date: '06 Nov', track: 'Monza', skip: 'notDriven' },
  { kind: 'R', date: '01 Nov', track: 'Monza', seat: '#16', skip: 'equalCars' },
  { kind: 'Q', date: '01 Nov', track: 'Monza', seat: '#16', skip: 'equalCars' },
];
const dots = (vals, flagged = []) => vals.map((v, i) => ({ v, flag: flagged.includes(i) }));
const DR_VALUES = [
  { key: 'driver-pace.offset', old: ['+0.18', '0.25'], neu: ['+0.24', '0.14'], d: '+0.06', u: '%', sel: true, stale: true,
    strip: { old: [0.18, 0.25], neu: [0.24, 0.14], own: [...dots([0.21, 0.08, 0.35, 0.44, 0.3, 0.12, 0.19, 0.4]), { v: 1.12, flag: true, out: true }] } },
  { key: 'driver-pace.raceMode', old: ['+0.55', '0.40'], neu: ['+0.61', '0.28'], d: '+0.06', u: '%', strip: { old: [0.55, 0.4], neu: [0.61, 0.28], own: dots([0.48, 0.71, 0.66]) } },
  { key: 'fuel.burnFactor', old: ['0.99', '0.03'], neu: ['1.01', '0.02'], d: '+0.02', u: '×', strip: { old: [0.99, 0.03], neu: [1.01, 0.02], own: dots([1.0, 1.02, 1.01, 1.03]) } },
  { key: 'imperfection.scale', old: ['0.34', '0.08'], neu: ['0.31', '0.06'], d: '-0.03', u: 's', strip: { old: [0.34, 0.08], neu: [0.31, 0.06], own: dots([0.28, 0.36, 0.3, 0.27, 0.33, 0.29, 0.35, 0.3]) } },
  { key: 'imperfection.shape', oldKind: 'declared', old: ['1.60', '0.60'], neu: ['1.45', '0.40'], d: '-0.15', u: '', strip: { old: [1.6, 0.6, true], neu: [1.45, 0.4], own: dots([1.3, 1.7, 1.2, 1.5]) } },
  { key: 'incident-rates.bigMistake', old: ['0.011', '0.006'], neu: ['0.009', '0.004'], d: '-0.002', u: '/lap', strip: { old: [0.011, 0.006], neu: [0.009, 0.004], own: dots([0.008, 0.012, 0.0, 0.014, 0.006]) } },
  { key: 'incident-rates.bigMistakeSize', oldKind: 'declared', old: ['6.8', '3.0'], neu: ['5.9', '2.1'], d: '-0.9', u: 's', strip: { old: [6.8, 3, true], neu: [5.9, 2.1], own: dots([5.2, 7.1, 4.8]) } },
  { key: 'incident-rates.retirement', oldKind: 'declared', old: ['0.0010', '0.0010'], neu: null, u: '/lap' },
  { key: 'pit-stop.stopMs', old: ['2.48', '0.09'], neu: ['2.47', '0.07'], d: '-0.01', u: 's', strip: { old: [2.48, 0.09], neu: [2.47, 0.07], own: dots([2.45, 2.51, 2.44, 2.49, 2.46]) } },
  { key: 'race-interaction.racecraft', old: ['-0.05', '0.20'], neu: ['-0.02', '0.15'], d: '+0.03', u: '', strip: { old: [-0.05, 0.2], neu: [-0.02, 0.15], own: dots([0.05, -0.1, 0.02, -0.06]) } },
  { key: 'wear-factors.driver', old: ['1.07', '0.05'], neu: ['1.05', '0.04'], d: '-0.02', u: '×', stale: true, strip: { old: [1.07, 0.05], neu: [1.05, 0.04], own: dots([1.04, 1.08, 1.03, 1.06, 1.05]) } },
  { key: 'wet-pace.kappa', oldKind: 'declared', old: ['1.00', '0.30'], neu: null, u: '×' },
];
// the car block: car-pace.offset of the ten teams, solved together (Σ over f1-25-teams = 0)
const TEAMS = ['Mercedes', 'Ferrari', 'Red Bull', 'Williams', 'Aston Martin', 'Alpine', 'Racing Bulls', 'Haas', 'McLaren', 'Sauber'];
const CAR_NEW = [-0.21, -0.12, -0.17, 0.14, 0.23, 0.31, 0.09, 0.18, -0.52];
CAR_NEW.push(-CAR_NEW.reduce((a, b) => a + b, 0));
const CAR_SE = [0.06, 0.06, 0.07, 0.07, 0.08, 0.08, 0.07, 0.07, 0.06, 0.08];
const f2 = (v) => (v >= 0 ? '+' : '-') + Math.abs(v).toFixed(2);
const CAR_VALUES = TEAMS.map((t, i) => ({
  key: `car:${i}  ${t}`, oldKind: 'declared', old: ['0.00', '0.80'], neu: [f2(CAR_NEW[i]), CAR_SE[i].toFixed(2)], d: f2(CAR_NEW[i]), u: '%', sel: i === 1,
  strip: { lo: -1, hi: 1, old: [0, 0.8, true], neu: [CAR_NEW[i], CAR_SE[i]], own: dots([0, 1, 2, 3].map((k) => CAR_NEW[i] + [0.05, -0.08, 0.11, -0.03][(k + i) % 4])) },
}));
const CAR_SES = [
  { kind: 'R', date: '18 Nov', track: 'Texas', laps: '112', own: '-0.09', se: '0.05', z: '+0.4' },
  { kind: 'Q', date: '18 Nov', track: 'Texas', laps: '24', own: '-0.20', se: '0.09', z: '-0.7' },
  { kind: 'R', date: '13 Nov', track: 'Singapore', laps: '118', own: '-0.15', se: '0.05', z: '-0.4' },
  { kind: 'R', date: '10 Nov', track: 'Zandvoort', laps: '140', own: '-0.04', se: '0.05', z: '+1.0' },
  { kind: 'R', date: '01 Nov', track: 'Monza', skip: 'equalCars' },
  { kind: 'R', date: '20 Nov', track: 'Suzuka', skip: 'openRound' },
];
{
  const W = VAL_W + 12;
  const pick = (name, extra = []) => ' ' + span('f', 'profile') + ' ' + span('fld', padR(` ${name}`, 18) + '▾ ') + '  ' + extra.join('  ');
  const dr = panel({
    cols: W, state: 'no session',
    lines: [
      tabs('driver', { counts: COUNTS }), '',
      pick('DR', [span('f', 'sessions') + ' 8/14', span('btn', 'fit everything')]) + sp(10) + span('btn', 'save') + '  ' + span('btn', 'cancel'),
      '', valHead(), ...DR_VALUES.map(valueRow), '', sesHead('OFFSET'), ...DR_SES.map(sesRow),
    ],
  });
  const car = panel({
    cols: W, state: 'no session',
    lines: [
      tabs('car', { counts: COUNTS }), '',
      pick('Ferrari', [span('f', 'block') + ' car-pace.offset · 10', span('f', 'sessions') + ' 21/26']) + sp(2) + span('btn', 'save') + '  ' + span('btn', 'cancel'),
      '', valHead(), ...CAR_VALUES.map(valueRow), '  ' + span('f', L('Σ f1-25-teams', V.key)) + ' ' + span('w', padL('0.00', 7)) + sp(V.side - 7) + span('d', ' → ') + padL('0.00', 7),
      '', sesHead('OFFSET'), ...CAR_SES.map(sesRow), span('f', '  ⋮'),
    ],
  });
  const busy = panel({
    cols: 90, state: 'no session',
    lines: [tabs('driver', { counts: COUNTS }), '', pick('Asymetrisch', [span('f', 'sessions') + ' 11/15', span('d', 'preview 5/11')]), '', valHead().slice(0), ...[['driver-pace.offset', '+0.42', '0.30', '%'], ['driver-pace.raceMode', '+0.80', '0.45', '%'], ['pit-stop.stopMs', '2.51', '0.10', 's']].map(([k, v, s, u]) => '  ' + L(k, V.key) + ' ' + side(v, s, u, '') + span('d', ' → ') + span('f', padL('…', 7))), span('f', '  ⋮')],
  });
  page('learning-preview.html', 'Race model · garage panel · learning preview', `
<div class="note">Sample: learning after the Texas weekend; the Suzuka weekend (20 Nov) is open (its race not stored complete). One entry selected (▸): the SESSIONS columns show its per-session own value. Strip per entry: old value ± total spread (thin; <span class="w">amber</span> if declared), each used session's own value (dot; hollow = excluded; <span class="w">amber</span> = beyond 3σ), new value ± total spread (white). Nothing is saved until <b>save</b>.</div>
<h2>A person (DR): one session excluded by the user (4.9σ), skipped sessions with their reason, two entries without enough data</h2><div class="row">${fig(dr)}</div>
<h2>A block: Ferrari picked, the ten car offsets solved together (first learning: every old value declared)</h2><div class="row">${fig(car)}</div>
<h2>Preview being computed</h2><div class="row">${fig(busy)}</div>
`);
}

// ================================================================ 2b. the learning run (R37, design revision 3: learning always fits everything)
// One run over the chosen sessions learns every profile; the summary ranks the profiles by their largest move (in units of
// the old total spread); a row opens the approved per-profile preview (section 2) as its drill-down; one save for the run.
const RUN = { sel: 1, prof: 16, n: 3, key: 33, side: 16, z: 5, flag: 9 };
const RUN_W = RUN.sel + 1 + RUN.prof + 1 + RUN.n + 1 + RUN.key + 1 + RUN.side + 3 + RUN.side + 1 + RUN.z + 2 + RUN.flag;
const runHead = () => span('f', ' ' + L('', RUN.sel) + L('PROFILE', RUN.prof) + ' ' + Rt('N', RUN.n) + ' ' + L('LARGEST MOVE', RUN.key) + ' ' + L('  OLD', RUN.side) + '   ' + L('  NEW', RUN.side) + ' ' + Rt('Δσ', RUN.z));
const runSide = (v, s, u, cls) => span(cls, padL(m(v), 6)) + span(cls, padR(` ±${s}`, 7)) + span('d', padR(u ? ' ' + u : '', 3));
function runRow(r) {
  const oldCls = r.declared ? 'w' : '';
  const zc = Math.abs(Number(r.z)) >= 2 ? 't' : 'd';
  const flags = [r.isNew ? span('d', 'new') : '', r.stale ? span('cr', TEXT.stale) : ''].filter(Boolean).join(' ');
  const line = span('d', r.sel ? '▸' : ' ') + L(r.prof, RUN.prof) + ' ' + span('d', Rt(String(r.n), RUN.n)) + ' ' + L(r.key, RUN.key) + ' ' +
    fit(runSide(r.old[0], r.old[1], r.u, oldCls), RUN.side) + span('d', ' → ') + fit(runSide(r.neu[0], r.neu[1], r.u, ''), RUN.side) + ' ' + span(zc, Rt(r.z, RUN.z)) + '  ' + flags;
  return r.sel ? span('sel', padR(line, RUN_W + 2)) : line;
}
const byMove = (rows) => [...rows].sort((a, b) => Number(b.z) - Number(a.z));
const runGroup = (t, count) => span('f', ' ' + t + (count !== undefined ? '  ' + count : ''));
// after the Suzuka round (20 Nov) is stored complete: FP, Q and R are the run's new sessions
const RUN_DRIVERS = [
  { prof: 'DR', n: 6, key: 'driver-pace.offset', old: ['+0.24', '0.14'], neu: ['+0.37', '0.12'], u: '%', z: '0.9', sel: true, isNew: true },
  { prof: 'Asymetrisch', n: 5, key: 'pit-stop.stopMs', old: ['2.62', '0.20'], neu: ['2.49', '0.12'], u: 's', z: '0.7', isNew: true },
  { prof: 'Kuhnlein', n: 4, key: 'wear-factors.driver', old: ['1.12', '0.08'], neu: ['1.07', '0.06'], u: '×', z: '0.6', isNew: true },
  { prof: 'Tsunoda', n: 3, key: 'driver-pace.offset', old: ['+0.31', '0.09'], neu: ['+0.43', '0.08'], u: '%', z: '1.3', isNew: true },
  { prof: 'Colapinto', n: 2, key: 'incident-rates.bigMistake', old: ['0.008', '0.004'], neu: ['0.014', '0.004'], u: '', z: '1.5', isNew: true },
  { prof: 'Hadjar', n: 2, key: 'driver-pace.raceMode', old: ['+0.40', '0.30'], neu: ['+0.62', '0.24'], u: '%', z: '0.7', isNew: true },
];
const RUN_CARS = [
  { prof: 'Williams', n: 1, key: 'car-pace.offset', old: ['+0.14', '0.07'], neu: ['+0.05', '0.06'], u: '%', z: '1.3', isNew: true },
  { prof: 'Alpine', n: 1, key: 'car-pace.offset', old: ['+0.31', '0.08'], neu: ['+0.26', '0.07'], u: '%', z: '0.6', isNew: true },
];
const RUN_TRACKS = [
  { prof: 'Suzuka', n: 7, key: 'pit-loss.laneMs.green', declared: true, old: ['17.9', '4.0'], neu: ['19.6', '0.6'], u: 's', z: '0.4', isNew: true },
];
const RUN_TYRES = [
  { prof: 'C2', n: 2, key: 'tyre-warmup.lap1', old: ['0.62', '0.15'], neu: ['0.81', '0.11'], u: 's', z: '1.3', isNew: true },
  { prof: 'C1', n: 1, key: 'wear-factors.tyre', old: ['0.64', '0.04'], neu: ['0.66', '0.03'], u: '×', z: '0.5', isNew: true },
];
const RUN_POPS = [
  { prof: 'AI drivers', n: 3, key: 'driver-pace.offset.tauSession.ai', old: ['0.38', '0.06'], neu: ['0.40', '0.05'], u: '%', z: '0.3' },
  { prof: 'driver defaults', n: 2, key: 'pit-stop.stopMs.tauBetween.human', old: ['0.21', '0.10'], neu: ['0.15', '0.08'], u: 's', z: '0.6' },
];
const RUN_OLD = [
  { prof: 'Leclerc', n: 1, key: 'driver-pace.offset', old: ['-0.08', '0.06'], neu: ['-0.07', '0.06'], u: '%', z: '0.2' },
  { prof: 'Texas', n: 2, key: 'track-evolution.evolution', old: ['-0.020', '0.006'], neu: ['-0.019', '0.006'], u: '%', z: '0.2' },
];
{
  const W = RUN_W + 4;
  const learnTabs = (on) => ' ' + [...TEXT.tabs, 'learn', TEXT.stored].map((n) => span(n === on ? 'tab on' : 'tab', n) + (COUNTS[n] !== undefined ? ' ' + span('f', String(COUNTS[n])) : '')).join('   ');
  const hyper = span('f', 'half-life') + ' AI ' + span('fld', ' 365 ') + ' d  human ' + span('fld', ' 90 ') + ' d   ' + span('f', 'ν') + ' ' + span('fld', ' 4 ');
  const sessions = span('f', 'sessions') + ' 63/70 ' + span('btn', 'choose') + '   ' + span('f', 'new') + ' 3 ' + span('d', '(Suzuka FP Q R)');
  const filters = (on) => span('f', 'show') + ' ' + ['new sessions', 'moved ≥ 0.5σ', 'all'].map((f) => span(f === on ? 'tab on' : 'tab', f)).join('  ');
  const head = (on, counts) => [
    learnTabs('learn'), '',
    ' ' + sessions + sp(6) + hyper,
    ' ' + span('f', 'run') + ' 20 Nov 21:44 · 1 min 52 s' + sp(10) + filters(on) + sp(6) + span('btn', 'save all') + '  ' + span('btn', 'cancel'),
    ' ' + span('d', counts), '', runHead(),
  ];
  const summary = panel({
    cols: W, state: 'no session',
    lines: [
      ...head('new sessions', '71 profiles · 46 ≥ 0.5σ · 31 new · 4 stale'),
      runGroup('drivers', '18'), ...byMove(RUN_DRIVERS).map(runRow), span('f', '   ⋮ 12'),
      runGroup('cars', '10'), ...byMove(RUN_CARS).map(runRow), span('f', '   ⋮ 8'),
      runGroup('track', '1'), ...RUN_TRACKS.map(runRow),
      runGroup('tyres', '3'), ...byMove(RUN_TYRES).map(runRow), span('f', '   ⋮ 1'),
      runGroup('populations', '5'), ...byMove(RUN_POPS).map(runRow), span('f', '   ⋮ 3'),
    ],
  });
  const all = panel({
    cols: W, state: 'no session',
    lines: [
      ...head('all', '71 profiles · 46 ≥ 0.5σ · 31 new · 4 stale'),
      runGroup('drivers', '26'), ...byMove(RUN_DRIVERS).slice(0, 3).map((r) => runRow({ ...r, sel: false })), span('f', '   ⋮ 22'), ...RUN_OLD.slice(0, 1).map(runRow),
      runGroup('tracks', '27'), ...RUN_TRACKS.map(runRow), span('f', '   ⋮ 25'), ...RUN_OLD.slice(1).map(runRow),
    ],
  });
  const running = panel({
    cols: W, state: 'no session',
    lines: [
      learnTabs('learn'), '', ' ' + sessions + sp(6) + hyper,
      ' ' + span('f', 'run') + ' ' + span('f', 'measure') + ' 2/3   ' + span('f', 'estimate') + ' 0/22' + sp(4) + span('btn', 'cancel'),
    ],
  });
  page('learning-run.html', 'Race model · garage panel · learning run (fit everything)', `
<div class="note">Design revision 3, R33 and R37: learning always fits everything. You choose the sessions (63 of 70 used, 3 new: the Suzuka round, now stored complete) and the learning pipeline's hyperparameters (two half-lives, AI and human, and the tail's ν), and the run learns every profile. The summary lists, per type, the profiles whose values move, biggest move first. Δσ is the move in units of the old total spread. <span class="w">Amber</span> old value: a declared default. <b>new</b>: the profile has data in the new sessions. <span class="cr">stale</span>: the saved value is stale. A row (▸) opens that profile's preview, the approved <b>learning-preview</b> page: its entries old → new, the session columns driven by one selected entry, flags, and per-profile session exclusion. One <b>save all</b> saves the whole run; excluding a session for one profile means a rerun. Every number is illustrative.</div>
<h2>After one race: the new sessions' profiles (DR selected; opens the per-profile preview)</h2><div class="row">${fig(summary)}</div>
<h2>Every profile (every older session is one race older, so values shift a little; the smallest moves sit at the bottom of each type)</h2><div class="row">${fig(all)}</div>
<h2>A run in progress (only the new sessions are measured, the rest are cached statistics; the saved values stay in use until save all)</h2><div class="row">${fig(running)}</div>
`);
}

// ================================================================ 3. the running session's association, the top bar
// cars of the sample: slot, race number, team, AI driver (null where the slot never drove AI), person (null = unassigned)
const CARS = [
  { n: 1, team: 'Red Bull', ai: 'Verstappen' }, { n: 22, team: 'Red Bull', ai: 'Tsunoda' },
  { n: 12, team: 'Mercedes', human: 'Kuhnlein', own: true }, { n: 63, team: 'Mercedes', human: 'Asymetrisch', set: 'L3' },
  { n: 16, team: 'Ferrari', human: 'DR' }, { n: 44, team: 'Ferrari', ai: 'Hamilton' },
  { n: 4, team: 'McLaren', ai: 'Norris' }, { n: 81, team: 'McLaren', human: null },
  { n: 23, team: 'Williams', ai: 'Albon' }, { n: 55, team: 'Williams', human: null, picker: true },
  { n: 14, team: 'Aston Martin', ai: 'Alonso' }, { n: 18, team: 'Aston Martin', ai: 'Stroll' },
  { n: 10, team: 'Alpine', ai: 'Gasly' }, { n: 43, team: 'Alpine', ai: 'Colapinto' },
  { n: 6, team: 'Racing Bulls', ai: 'Hadjar' }, { n: 30, team: 'Racing Bulls', ai: 'Lawson' },
  { n: 31, team: 'Haas', ai: 'Ocon' }, { n: 87, team: 'Haas', ai: 'Bearman' },
  { n: 27, team: 'Sauber', ai: 'Hülkenberg' }, { n: 5, team: 'Sauber', ai: 'Bortoleto' },
];
const A = { n: 3, team: 12, car: 12, ai: 11, human: 12, h: 3, a: 3, now: 6, set: 9 };
const roleHead = () => span('f', ' ' + L('ROLE', 14) + ' ' + L('PROFILE', 12));
const roleRow = (role, prof, setv = 'start') => ' ' + span('d', L(role, 14)) + ' ' + L(prof, 12) + ' ' + span('d', setv);
function carHead(stored) {
  return span('f', ' ' + Rt('#', A.n) + ' ' + L('TEAM', A.team) + ' ' + L('CAR', A.car) + ' ' + L('AI DRIVER', A.ai) + ' ' + L('PERSON', A.human) + ' ' + (stored ? Rt('H', A.h) + ' ' + Rt('AI', A.a) + ' ' : L('NOW', A.now) + ' ') + L('SET', A.set));
}
function carRow(c, { stored = false, corrected = {}, laps = 53 } = {}) {
  const human = c.human === undefined ? span('f', L(TEXT.none, A.human)) : c.human === null ? span(corrected[c.n] ? '' : 'w', L(corrected[c.n] ?? TEXT.unassigned, A.human)) : L(c.human, A.human);
  const ai = c.ai ? L(c.ai, A.ai) : span('f', L(TEXT.none, A.ai));
  const isHuman = c.human !== undefined;
  const setv = corrected[c.n] ? span('t', 'corrected') : span('d', isHuman ? (c.set ?? 'start') : 'start');
  const mid = stored
    ? span('d', Rt(isHuman ? String(c.hl ?? laps) : '0', A.h)) + ' ' + span('d', Rt(isHuman ? String(c.al ?? 0) : String(laps), A.a)) + ' '
    : span('d', L(isHuman ? 'human' : 'AI', A.now)) + ' ';
  const line = ' ' + Rt(String(c.n), A.n) + ' ' + L(c.team, A.team) + ' ' + L(c.team, A.car) + ' ' + ai + ' ' + human + ' ' + mid + setv;
  return c.own ? span('me', line) : c.picker ? span('sel', line) : line;
}
const personPicker = (current) => ['none', 'Asymetrisch', 'DR', 'Kuhnlein', '+ person'].map((p) => (p === current ? span('sel', padR(' ' + p, 14)) : p.startsWith('+') ? span('btn', ' ' + p) : ' ' + p));
const TYRES = [[20, 'C1'], [19, 'C2'], [18, 'C3'], [7, 'inter'], [8, 'wet']];
const carColHuman = 1 + A.n + 1 + A.team + 1 + A.car + 1 + A.ai + 1; // column where PERSON starts
const bar = (left, right = '<span>feed ok · 0.1 % loss</span><span>realism on</span>') => `<div class="topbar"><div class="side">${left}</div><div class="side">${right}</div></div>`;
const raceLeft = (extra) => `<span class="t">race</span><span>Suzuka race</span><span class="t">RACE</span><span class="t">L23/53</span><span>0:41:12</span><span>green</span>${extra}`;
{
  const W = 1 + A.n + 1 + A.team + 1 + A.car + 1 + A.ai + 1 + A.human + 1 + A.now + 1 + A.set + 2;
  const lines = [
    tabs('session', { counts: COUNTS, session: true }), '',
    roleHead(), roleRow('track', 'Suzuka'), ...TYRES.map(([id, n]) => roleRow(`tyre ${id}`, n)), '',
    carHead(false), ...CARS.map((c) => carRow(c)),
  ];
  const pickerRow = lines.findIndex((l) => stripTags(l).includes(' 55 Williams')) + 1;
  const run = panel({ cols: W, state: 'Suzuka · R · L23/53', lines, overlays: [{ col: carColHuman, row: pickerRow, width: 14, lines: personPicker('none') }] });
  page('association.html', 'Race model · garage panel · association in a running session · top bar', `
<div class="note">Sample: Suzuka race, L23/53. Our car Mercedes #12 (Kuhnlein, white); #63 Asymetrisch assigned by an association decision at L3; two guests unassigned (<span class="w">amber</span>; they read driver defaults). The picker is open on Williams #55; a pick commits <code>profiles.association.set</code> (an association decision, every feed of the session). SET: <code>start</code> = start association, <code>L3</code> = the lap of the decision.</div>
<h2>The session tab (only while a session runs)</h2><div class="row">${fig(run)}</div>
<h2>Top bar · two human roles unassigned (a click opens the session tab)</h2>${bar(raceLeft('<span>unassigned <span class="t">2</span></span>'))}
<h2>Top bar · every human role assigned: no segment</h2>${bar(raceLeft(''))}
<h2>Top bar · a profile edited during the session (a new run snapshot from L12)</h2>${bar(raceLeft('<span>profiles <span class="t">L12</span></span><span>unassigned <span class="t">1</span></span>'))}
`);
}

// ================================================================ 4. a stored session's association correction
const STORED = [
  { date: '20 Nov', kind: 'R', track: 'Suzuka', open: true }, { date: '20 Nov', kind: 'Q', track: 'Suzuka', un: 2 }, { date: '19 Nov', kind: 'FP', track: 'Suzuka', un: 1 },
  { date: '18 Nov', kind: 'R', track: 'Texas', corr: true, sel: true, un: 2 }, { date: '18 Nov', kind: 'Q', track: 'Texas' }, { date: '17 Nov', kind: 'FP', track: 'Texas' },
  { date: '13 Nov', kind: 'R', track: 'Singapore' }, { date: '13 Nov', kind: 'Q', track: 'Singapore', un: 1 }, { date: '10 Nov', kind: 'R', track: 'Zandvoort' },
  { date: '10 Nov', kind: 'Q', track: 'Zandvoort' }, { date: '06 Nov', kind: 'FP', track: 'Monza' }, { date: '04 Nov', kind: 'R', track: 'Texas', un: 1 },
  { date: '04 Nov', kind: 'FP', track: 'Texas' }, { date: '01 Nov', kind: 'R', track: 'Monza' }, { date: '01 Nov', kind: 'Q', track: 'Monza' },
];
const SW = 32;
const storedHead = () => span('f', ' ' + L('SESSION', 20) + ' ' + Rt('UNAS', 4) + ' ' + L('', 3));
function storedRow(s) {
  const line = ' ' + L(`${s.date} ${padR(s.kind, 2)} ${s.track}`, 20) + ' ' + Rt(s.un ? span('w', String(s.un)) : '', 4) + ' ' + L(s.corr ? span('d', 'ᶜ') : s.open ? span('f', 'open') : '', 4);
  return s.sel ? span('sel', padR(line, SW)) : line;
}
{
  // Texas race 18 Nov: the same grid as the sample, Ferrari #16's person corrected from unassigned to DR,
  // McLaren #81 a guest handed to AI at L31 (human 30 laps, AI 26 laps), Williams #55 being corrected (picker open).
  const CARS_TX = CARS.map((c) => ({ ...c, human: c.n === 16 ? null : c.human, set: c.n === 63 ? 'L1' : c.set, hl: c.n === 81 ? 30 : 56, al: c.n === 81 ? 26 : 0, ai: c.n === 81 ? 'Piastri' : c.ai }));
  const right = [
    ' ' + span('t', 'R 18 Nov Texas') + '   ' + span('f', 'session') + ' ' + span('d', '1231189886') + '   ' + span('f', 'weekend') + ' ' + span('d', '41') + '   ' + span('btn', 'reset'),
    '',
    roleHead(), roleRow('track', 'Texas'), ...[[19, 'C2'], [18, 'C3'], [17, 'C4'], [7, 'inter'], [8, 'wet']].map(([id, n]) => roleRow(`tyre ${id}`, n)), '',
    carHead(true), ...CARS_TX.map((c) => carRow(c, { stored: true, corrected: { 16: 'DR' }, laps: 56 })),
    '',
    ' ' + span('f', 'stale') + ' ' + 'DR ' + span('cr', '4') + '   ' + 'driver defaults ' + span('cr', '6'),
  ];
  const lines = [tabs('stored', { counts: COUNTS }), '', ...zip([storedHead(), ...STORED.map(storedRow)], right, SW)];
  const W = SW + 2 + 1 + A.n + 1 + A.team + 1 + A.car + 1 + A.ai + 1 + A.human + 1 + A.h + 1 + A.a + 1 + A.set + 1;
  const pickerRow = lines.findIndex((l) => stripTags(l).includes(' 55 Williams')) + 1;
  const corr = panel({ cols: W, state: 'no session', lines, overlays: [{ col: SW + 2 + carColHuman, row: pickerRow, width: 14, lines: personPicker('none') }] });
  page('association-correction.html', 'Race model · garage panel · correcting a stored session’s association', `
<div class="note">Sample: between sessions. The stored tab lists every stored session (UNAS = human roles unassigned in its final association, <span class="w">amber</span>; ᶜ = corrected; <code>open</code> = still running or its race not complete). Texas race 18 Nov selected: Ferrari #16 corrected from unassigned to DR (SET <code>corrected</code>); the picker open on Williams #55. H, AI: laps driven in each role (McLaren #81: a guest, AI from L31). A correction commits <code>profiles.association.correct</code> (bridge data, never a fact); <code>stale</code> counts the learned values that rest on this session and are now stale, per profile.</div>
<h2>The stored tab</h2><div class="row">${fig(corr)}</div>
`);
}
