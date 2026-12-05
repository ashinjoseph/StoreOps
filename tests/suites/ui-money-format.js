// ============================================================
//  ui-money-format — money that can be read (card R3, review item A10)
// ============================================================
//  The Operations app prints $238,076.51 where it printed $238076.51 (the sign still before the dollar
//  sign: -$1,234.50), in every money formatter the page has: money(), compactMoney() and signedMoney_().
//  Inside Apps Script each prints exactly what it printed before (compared with the copy frozen at 574e51a).
//  A blank is still read as 0 by money() (sums all over the page rely on it); what changes is the Sales
//  day row, which says "cash not entered" for a till whose cash sales were left blank, in the Operations app.
//  Money typed into a field is never formatted, and no displayed money text is read back as a number.
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./_lib/harness');
const t = H.suite('Money is printed with thousands separators in the Operations app and as it was in Apps Script');

const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'screens-before-r3.txt'), 'utf8');
const NAMES = ['money', 'compactMoney', 'signedMoney_', 'isOpsApp_', 'esc', 'dayParts', 'tillFigure_', 'renderSalesBody', 'tillRowOffers_', 'tillRowControl_', 'missedShiftOffers_', 'missedShiftControl_',
  'salesTillWanted_', 'salesTillHostHTML_', 'salesTillDayHostHTML_', 'loadSalesTill_', 'torontoWall_', 'torontoToday_', 'torontoInstant_', 'instantFromLocal_'];

// [input, money in the Operations app, money in Apps Script, compactMoney in the Operations app, compactMoney in Apps Script, signedMoney_ in the Operations app]
const TABLE = [
  [0, '$0.00', '$0.00', '$0', '$0', '+$0.00'],
  [0.5, '$0.50', '$0.50', '$1', '$1', '+$0.50'],
  [999.99, '$999.99', '$999.99', '$1000', '$1000', '+$999.99'],
  [1000, '$1,000.00', '$1000.00', '$1.0k', '$1.0k', '+$1,000.00'],
  [1234567.891, '$1,234,567.89', '$1234567.89', '$1235k', '$1235k', '+$1,234,567.89'],
  [-5, '-$5.00', '-$5.00', '-$5', '-$5', '-$5.00'],
  [-1234.5, '-$1,234.50', '-$1234.50', '-$1.2k', '-$1.2k', '-$1,234.50'],
  ['', '$0.00', '$0.00', '$0', '$0', '+$0.00'],
  [null, '$0.00', '$0.00', '$0', '$0', '+$0.00'],
  [undefined, '$0.00', '$0.00', '$0', '$0', '+$0.00'],
  ['abc', '$0.00', '$0.00', '$0', '$0', '+$0.00'],
  ['12.5', '$12.50', '$12.50', '$13', '$13', '+$12.50'],
  ['1234.5', '$1,234.50', '$1234.50', '$1.2k', '$1.2k', '+$1,234.50'],
  [238076.51, '$238,076.51', '$238076.51', '$238k', '$238k', '+$238,076.51'],
  [10000000, '$10,000,000.00', '$10000000.00', '$10000k', '$10000k', '+$10,000,000.00'],
  [-0.001, '$0.00', '-$0.00', '$0', '$0', '+$0.00'], // the Operations app never prints -$0.00
  [-0.4, '-$0.40', '-$0.40', '$0', '-$0', '-$0.40'],
  [100, '$100.00', '$100.00', '$100', '$100', '+$100.00'],
];

H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lifted = NAMES.map(n => (n === 'loadSalesTill_' ? 'async ' : '') + H.fnSource(js, n)).join('\n\n');
  const world = (ops, frozen) => {
    const out = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
    const w = vm.createContext({ console: { log() {}, error() {} }, Intl, Date, Math, Number, String, JSON, isNaN, Promise, Object, Array, parseFloat,
      window: ops ? { STOREOPS_APP: 'ops' } : {}, state: { me: { role: 'admin' }, salesData: null, salesExpandedDays: {} }, $: () => out, haptic() {}, focusSalesChart_() {}, out });
    vm.runInContext(lifted, w);
    if (frozen) vm.runInContext(FROZEN, w);
    return w;
  };
  const ops = world(true), apps = world(false), old = world(false, true);
  const f = (w, n) => vm.runInContext(n, w);

  const bad = [];
  TABLE.forEach(([v, mOps, mApps, cOps, cApps, sOps]) => {
    const got = [f(ops, 'money')(v), f(apps, 'money')(v), f(ops, 'compactMoney')(v), f(apps, 'compactMoney')(v), f(ops, 'signedMoney_')(v)];
    const want = [mOps, mApps, cOps, cApps, sOps];
    if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(JSON.stringify(v) + ' got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
  });
  t.ok('the table: money, compactMoney and signedMoney_ in both apps (' + TABLE.length + ' figures)', bad.length === 0);
  if (bad.length) console.log('    ' + bad.slice(0, 5).join('\n    '));

  // Inside Apps Script: the frozen functions, for every figure, and a few thousand more.
  const spread = [];
  for (let i = -3000; i <= 3000; i += 7) spread.push(i * 1.37);
  spread.push(...TABLE.map(r => r[0]), 1e9, -1e9, 99999.995, 0.005, -0.005, NaN, Infinity, true, [], {}, '  7 ', '1e3');
  t.ok('Apps Script: money, compactMoney and signedMoney_ print exactly what the frozen copy prints (' + spread.length + ' values)',
    spread.every(v => ['money', 'compactMoney', 'signedMoney_'].every(n => Object.is(f(apps, n)(v), f(old, n)(v)))));
  // Operations app: the same figures with the commas taken out are the same figures (nothing else moved), except where -$0.00 is dropped.
  t.ok('Operations app: money() is the old text with commas, apart from never printing -$0.00',
    spread.every(v => { const o = f(ops, 'money')(v), a = f(old, 'money')(v); return o === a.replace(/(\d)(?=(\d{3})+\.)/g, '$1,') || (a === '-$0.00' && o === '$0.00'); }));
  t.ok('Operations app: a figure with commas reads back as the same number (so a pasted figure is not misread)',
    spread.filter(v => typeof v === 'number' && isFinite(v)).every(v => { const o = Number(f(ops, 'money')(v).replace(/[$,]/g, '')); return Math.abs(o - Number(Math.abs(v).toFixed(2)) * (v < 0 ? -1 : 1)) < 1e-9 || o === 0; }));
  t.ok('the sign comes before the dollar sign in every formatter', ['money', 'compactMoney', 'signedMoney_'].every(n => /^[-+]\$/.test(f(ops, n)(-1234.5)) || /^-\$/.test(f(ops, n)(-1234.5))));
  t.ok('a blank is zero for money() and compactMoney() in both apps (sums rely on it), and money(null) is not changed', f(ops, 'money')(null) === '$0.00' && f(apps, 'money')(null) === '$0.00' && f(ops, 'compactMoney')(null) === '$0');

  // ── The Sales day row: a blank cash figure ──
  const sales = rows => ({
    totals: { total: 450, cash: 100, credit: 0, debit: 0, cardAll: 350, misc: 0 }, companies: ['cstore'],
    daily: [{ dateStr: '2026-12-03', total: 450, sessionCount: rows.length, byCompany: { cstore: 450 } }],
    rows, rowCount: rows.length,
  });
  const row = o => Object.assign({ sessionId: 'CST-20261203-S_003', staffName: 'Maya Chen', company: 'cstore', date: '2026-12-03', cash: 100, credit: null, debit: null, card: 350, misc: 0, total: 450, miscNotes: '' }, o || {});
  const render = (w, data) => { w.state.salesData = data; vm.runInContext('renderSalesBody', w)(); return w.out.innerHTML; };
  const ANSWERS = {
    'a figure': sales([row()]),
    'a real zero': sales([row({ cash: 0, total: 350 })]),
    'a blank cash (flag false)': sales([row({ cash: 0, cashEntered: false, total: 350 })]),
    'a flag true': sales([row({ cashEntered: true })]),
  };
  Object.keys(ANSWERS).forEach(k => t.ok('Apps Script: the Sales day with ' + k + ' renders as the frozen copy does', render(apps, ANSWERS[k]) === render(old, ANSWERS[k]) && render(apps, ANSWERS[k]).indexOf('class="ds-sub"') !== -1));
  t.ok('Apps Script: a blank flag changes nothing (it never arrives there)', render(apps, ANSWERS['a blank cash (flag false)']).indexOf('cash $0.00') !== -1);
  t.ok('Operations app: a blank cash says "cash not entered", not "cash $0.00"', /ds-sub"[^>]*>cash not entered · card \$350\.00/.test(render(ops, ANSWERS['a blank cash (flag false)'])) && render(ops, ANSWERS['a blank cash (flag false)']).indexOf('cash $0.00') === -1);
  t.ok('Operations app: a real 0 is still $0.00, and a figure is a figure', /cash \$0\.00 · card/.test(render(ops, ANSWERS['a real zero'])) && /cash \$100\.00 · card/.test(render(ops, ANSWERS['a figure'])) && /cash \$100\.00 · card/.test(render(ops, ANSWERS['a flag true'])));
  t.ok('Operations app: the totals still add the blank as 0 (the Cash tile reads $100.00 in the fixture)', /sales-total-label">Cash<\/div><div class="sales-total-amount">\$100\.00</.test(render(ops, ANSWERS['a blank cash (flag false)'])));

  // ── Nothing reads displayed money back as a number ──
  t.section('Nothing parses a money string (' + label + ')');
  const noComments = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  t.ok('no replace(/[$,]/) or replace(/\\$/) anywhere in the page', !/replace\(\s*\/\[?\\?\$/.test(noComments));
  t.ok('no number is read from a .textContent or .innerText', !/(parseFloat|Number|parseInt)\([^)]*\.(textContent|innerText)/.test(noComments));
  t.ok('no money() text is put into a value="..." or placeholder="..." attribute', !/(value|placeholder)="'\s*\+\s*(esc\()?money\(/.test(noComments));
  t.ok('no money() text is put into a data-* attribute', !/data-[a-z-]+="'\s*\+\s*(esc\()?money\(/.test(noComments));
});

t.done();
