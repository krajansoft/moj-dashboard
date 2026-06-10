import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const HTML = readFileSync(join(__dirname, '..', 'analytics.html'), 'utf8');

function grab(name) {
  const i = HTML.indexOf('function ' + name);
  assert.ok(i >= 0, `Brak funkcji ${name} w analytics.html`);
  const b = HTML.slice(i);
  let d = 0, started = false, end = 0;
  for (let k = 0; k < b.length; k++) {
    if (b[k] === '{') { d++; started = true; }
    else if (b[k] === '}') { d--; if (started && d === 0) { end = k + 1; break; } }
  }
  return b.slice(0, end);
}

const api = new Function(
  grab('parseValueComment') +
  grab('computeROI') +
  grab('roiRows') +
  grab('roiSummary') +
  grab('buildROIByType') +
  grab('roiInsight') +
  '; return { parseValueComment, computeROI, roiRows, roiSummary, buildROIByType, roiInsight };'
)();

// — parseValueComment —

test('parseValueComment: parsuje pełny komentarz z oceną 1-5', () => {
  const r = api.parseValueComment(
    '⭐ Wartość: 4/5 — świetna jakość\nKategoria: jakość\nTyp: feature'
  );
  assert.equal(r.value, 4);
  assert.equal(r.reason, 'świetna jakość');
  assert.equal(r.category, 'jakość');
  assert.equal(r.type, 'feature');
});

test('parseValueComment: autonomiczny tryb — daje null dla wartości —', () => {
  const r = api.parseValueComment('⭐ Wartość: —/5 — do oceny przez użytkownika\nTyp: analytics');
  assert.equal(r.value, null, 'wartość — powinna dać null');
  assert.equal(r.type, 'analytics');
});

test('parseValueComment: zwraca null gdy to nie ten komentarz', () => {
  assert.equal(api.parseValueComment('💰 Koszt sesji #1'), null);
  assert.equal(api.parseValueComment(null), null);
  assert.equal(api.parseValueComment(''), null);
});

test('parseValueComment: odrzuca wartości poza zakresem 1-5', () => {
  const r6 = api.parseValueComment('⭐ Wartość: 6/5 — zbyt wysoko');
  assert.equal(r6.value, null, '6 poza zakresem → null');
  const r0 = api.parseValueComment('⭐ Wartość: 0/5 — zero');
  assert.equal(r0.value, null, '0 poza zakresem → null');
});

test('parseValueComment: brak kategorii → pusty string', () => {
  const r = api.parseValueComment('⭐ Wartość: 3/5 — ok\nTyp: bugfix');
  assert.equal(r.category, '');
  assert.equal(r.type, 'bugfix');
});

// — computeROI —

test('computeROI: wzór (wartość × 20) / koszt_PLN', () => {
  const roi = api.computeROI(4, 2.0);
  assert.equal(roi, 40, 'ROI = 4×20 / 2.0 = 40');
});

test('computeROI: null gdy brak wartości', () => {
  assert.equal(api.computeROI(null, 2.0), null);
  assert.equal(api.computeROI(undefined, 2.0), null);
});

test('computeROI: null gdy zerowy lub ujemny koszt', () => {
  assert.equal(api.computeROI(3, 0), null);
  assert.equal(api.computeROI(3, -1), null);
});

// — roiRows —

const ITEMS = [
  { task: { id: 'a', content: 'Task A' }, value: { value: 5, category: 'czas', type: 'feature' }, totalCostPLN: 2.0, totalSessions: 2 },
  { task: { id: 'b', content: 'Task B' }, value: { value: 2, category: 'koszt', type: 'bugfix' }, totalCostPLN: 4.0, totalSessions: 1 },
  { task: { id: 'c', content: 'Task C' }, value: null, totalCostPLN: 1.0, totalSessions: 1 },
  { task: { id: 'd', content: 'Task D' }, value: { value: null, category: '', type: 'analytics' }, totalCostPLN: 1.0, totalSessions: 1 },
];

test('roiRows: filtruje tylko itemy z oceną wartości i niezerowym kosztem', () => {
  const rows = api.roiRows(ITEMS);
  assert.equal(rows.length, 2, 'C (null value) i D (value=null) odfiltrowane');
  assert.ok(rows.every((r) => r.roi != null));
});

test('roiRows: poprawnie liczy ROI per row', () => {
  const rows = api.roiRows(ITEMS);
  const a = rows.find((r) => r.id === 'a');
  assert.equal(a.roi, 50, 'A: 5×20/2=50');
  const b = rows.find((r) => r.id === 'b');
  assert.equal(b.roi, 10, 'B: 2×20/4=10');
});

test('roiRows: pusty wejść → pusta tablica', () => {
  assert.deepEqual(api.roiRows([]), []);
  assert.deepEqual(api.roiRows(null), []);
});

// — roiSummary —

test('roiSummary: wskazuje najlepszy i najgorszy, liczy średnią', () => {
  const rows = api.roiRows(ITEMS);
  const s = api.roiSummary(rows);
  assert.equal(s.n, 2);
  assert.equal(s.best.id, 'a', 'ROI 50 > 10');
  assert.equal(s.worst.id, 'b', 'ROI 10 < 50');
  assert.equal(s.avgROI, 30, '(50+10)/2');
  assert.equal(s.totalValuePts, 5 * 20 + 2 * 20, '140 pkt łącznie');
  assert.ok(s.totalCostPLN > 0);
});

test('roiSummary: puste wejście → n:0, brak bestWorst', () => {
  const s = api.roiSummary([]);
  assert.equal(s.n, 0);
  assert.equal(s.best, null);
  assert.equal(s.worst, null);
  assert.equal(s.avgROI, 0);
});

// — buildROIByType —

test('buildROIByType: grupuje wg typu i sortuje malejąco wg ROI', () => {
  const rows = api.roiRows(ITEMS);
  const by = api.buildROIByType(rows);
  assert.ok(by.length > 0);
  for (let i = 0; i < by.length - 1; i++) {
    assert.ok(by[i].avgROI >= by[i + 1].avgROI, 'sortowanie malejące ROI');
  }
  const feat = by.find((t) => t.type === 'feature');
  assert.equal(feat.avgROI, 50);
  assert.equal(feat.count, 1);
});

// — roiInsight —

test('roiInsight: ostrzega gdy ROI < 5', () => {
  const weakRows = [
    { type: 'bugfix', count: 1, avgCost: 5, avgValue: 1, avgROI: 4 },
  ];
  const msg = api.roiInsight(weakRows);
  assert.match(msg, /bugfix/);
  assert.match(msg, /ROI < 5/);
});

test('roiInsight: OK gdy wszystkie ROI ≥ 5', () => {
  const goodRows = [
    { type: 'feature', count: 2, avgCost: 2, avgValue: 4, avgROI: 40 },
  ];
  const msg = api.roiInsight(goodRows);
  assert.match(msg, /✅/);
});

test('roiInsight: pusty zbiór → pusty string', () => {
  assert.equal(api.roiInsight([]), '');
});
