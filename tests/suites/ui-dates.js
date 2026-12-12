// ============================================================
//  ui-dates — a day is shown as that day, on every phone (card R3, review item A5)
// ============================================================
//  The server sends a day as text, "2026-12-05". `new Date("2026-12-05")` is midnight UTC, which a phone in
//  Toronto reads as Dec 4: a till closed on Saturday showed as Friday in Recent shifts, the lotto log and
//  the close sheet's hint. In the Operations app the page now reads the day's three numbers and never
//  applies a time zone; and "today" is Toronto's day, not the device's. Inside Apps Script every screen
//  renders as it did (byte for byte, against the copy frozen at 574e51a), whatever the answer.
//
//  The date table below runs in THIS process, and the suite runs itself again under four other zones
//  (Toronto, UTC, Kiritimati UTC+14, Pago Pago UTC-11) and asserts the Operations app's result is the same
//  in all of them: it does not depend on the process's time zone. The frozen Apps Script rendering is
//  compared in each zone too.
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const H = require('./_lib/harness');

const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'screens-before-r3.txt'), 'utf8');
const ZONES = ['America/Toronto', 'UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Every month end, the year's turn, both Feb 29s, a month start, the two clock-change days (Toronto 2026: Mar 8 and Nov 1),
// and the day the card is about.
const DAYS = ['2026-01-31', '2026-02-28', '2024-02-29', '2028-02-29', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30', '2026-07-31',
  '2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30', '2026-12-31', '2027-01-01', '2026-03-08', '2026-03-07', '2026-03-09',
  '2026-11-01', '2026-10-31', '2026-11-02', '2026-12-05', '2026-12-04', '2026-01-01'];

const NOW = Date.parse('2026-12-06T02:30:00Z'); // Saturday 21:30 Dec 5 in Toronto; already Dec 6 in UTC, Tokyo, Kiritimati
const NOW_LATE = Date.parse('2026-12-05T10:30:00Z'); // 05:30 Dec 5 in Toronto; still Dec 4 in Pago Pago (23:30 Dec 4)

/** What one copy of the page computes, in this process: a plain table of strings. */
function compute(js) {
  const names = ['esc', 'money', 'fmtDate', 'fmtTime', 'fmtDuration', 'dayDate_', 'dayParts', 'todayMidnight', 'todayISO', 'isoDate', 'mondayOf', 'addDays',
    'isOpsApp_', 'torontoWall_', 'torontoToday_', 'seedSalesFilters_', 'sinceText_', 'renderShiftCard', 'renderShiftTab', 'costDate_', 'fmtWin_'];
  const lifted = names.map(n => H.fnSource(js, n)).join('\n\n') + '\nconst COST_MONTHS_ = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];';

  function world(opts) {
    const at = opts.now || NOW;
    class FakeDate extends Date {
      constructor(...a) { if (a.length === 0) super(at); else super(...a); }
      static now() { return at; }
    }
    const els = {};
    const el = id => els[id] || (els[id] = { id, innerHTML: '', textContent: '', value: '', style: {}, disabled: false, dataset: {}, querySelectorAll() { return []; }, querySelector() { return null; } });
    const w = {
      console: { log() {}, error() {}, warn() {} },
      Intl, Math, Number, String, JSON, isNaN, Promise, parseFloat, Object, Array,
      Date: FakeDate,
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {},
      state: { token: 'tok', me: { role: opts.role || 'admin' }, salesFilters: { startDate: null, endDate: null }, lotto: null, cardSplit: {}, runningTimers: [] },
      $: el, haptic() {}, setInterval() { return 1; }, clearInterval() {},
      openShiftForm() {}, closeShiftForm() {}, switchTab() {},
      SALES_DEFAULT_DAYS: 60, els, el,
    };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    if (opts.frozen) vm.runInContext(FROZEN, w);
    return w;
  }
  const run = (w, code) => vm.runInContext(code, w);
  const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

  const out = { fmtOps: {}, fmtApps: {}, dayDate: {}, today: {}, shift: {}, costs: {} };
  const ops = world({ ops: true }), apps = world({ ops: false });
  DAYS.forEach(s => {
    out.fmtOps[s] = run(ops, 'fmtDate')(s);
    out.fmtApps[s] = run(apps, 'fmtDate')(s);
    const d = run(ops, 'dayDate_')(s);
    out.dayDate[s] = d ? [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()] : null;
  });
  out.refused = [null, undefined, '', 'Dec 5', '2026-12-05T00:00:00Z', '2026-1-5', 5, {}].map(v => run(ops, 'dayDate_')(v));
  // "Today": the device's clock says one thing; the server means Toronto's.
  [['Dec 5 21:30 Toronto', NOW], ['Dec 5 05:30 Toronto', NOW_LATE]].forEach(([label, at]) => {
    const o = world({ ops: true, now: at }), a = world({ ops: false, now: at });
    out.today[label] = {
      opsMidnight: ymd(run(o, 'todayMidnight')()), opsISO: run(o, 'todayISO')(), opsMonday: ymd(run(o, 'mondayOf')(run(o, 'todayMidnight')())),
      opsSales: (run(o, 'seedSalesFilters_')(), [o.state.salesFilters.startDate, o.state.salesFilters.endDate]),
      appsMidnight: ymd(run(a, 'todayMidnight')()),
    };
  });
  out.costs.thisYear = run(world({ ops: true, now: Date.parse('2026-12-31T23:30:00Z') }), 'costDate_')('2026-11-20') + ' | ' +
    run(world({ ops: true, now: Date.parse('2026-12-31T23:30:00Z') }), 'costDate_')('2027-01-05');

  // The shift screen: Recent shifts, the lotto log, the lotto hint in the close sheet (the date is built here, in renderShiftTab).
  const DATA = {
    today: '2026-12-05', lotto: { enabled: true, expected: 500, lastCounted: 480, lastCountedDate: '2026-12-05', diagnostic: null,
      entries: [{ date: '2026-12-05', staffName: 'Maya Chen', counted: 480, shortfall: 20, topup: 0, note: '' }, { date: '2026-11-30', staffName: 'Jordan Reyes', counted: 500, shortfall: 0, topup: 25, note: 'refilled' }] },
    cards: [{ company: 'cstore', state: 'closed', authorized: true, expectedFloat: 250, cardSplit: false, detail: null }, { company: 'vape', state: 'closed', authorized: true, expectedFloat: 100, cardSplit: true, detail: null }],
    cashInHand: null, todaySummary: null,
    recentTill: [{ sessionId: 'CST-20261205-S_003', company: 'cstore', date: '2026-12-05', startTime: '2026-12-05T14:00:00.000Z', endTime: '2026-12-05T22:00:00.000Z', variance: 0, varianceStatus: 'OK' },
      { sessionId: 'VAP-20261204-S_004', company: 'vape', date: '2026-12-04', startTime: '2026-12-04T14:00:00.000Z', endTime: '2026-12-04T22:00:00.000Z', variance: -42.5, varianceStatus: 'investigate' }],
  };
  const render = (w, data) => { run(w, 'renderShiftTab')(data); return w.el('view-shift').innerHTML; };
  // Times of day: the store's (Toronto), whatever zone the phone is in.
  out.times = { ops: [run(ops, 'fmtTime')('2026-12-05T14:00:00.000Z'), run(ops, 'fmtTime')('2026-07-05T22:05:00.000Z'), run(ops, 'fmtWin_')('2026-12-05T14:00:00.000Z', '2026-12-05T22:00:00.000Z')] };
  out.shift.ops = render(world({ ops: true }), DATA);
  out.shift.apps = render(world({ ops: false }), DATA);
  out.shift.frozen = render(world({ ops: false, frozen: true }), DATA);
  return out;
}

// ── Child mode: print the table for this process's zone ──
if (process.argv[2] === '--emit') {
  const res = {};
  H.uiScripts().forEach(([label, js]) => { res[label] = compute(js); });
  process.stdout.write(JSON.stringify(res));
  process.exit(0);
}

const t = H.suite('Days are shown on the right day; today is Toronto\'s; Apps Script renders as before');
const here = {};
H.uiScripts().forEach(([label, js]) => { here[label] = compute(js); });

Object.keys(here).forEach(label => {
  const r = here[label];
  t.section('Against ' + label + ' (process time zone ' + (process.env.TZ || 'unset') + ')');

  // The date table.
  let wrong = [];
  DAYS.forEach(s => {
    const [y, m, d] = s.split('-').map(Number);
    if (r.fmtOps[s] !== MON[m - 1] + ' ' + d + ', ' + y) wrong.push(s + ' -> ' + r.fmtOps[s]);
    if (JSON.stringify(r.dayDate[s]) !== JSON.stringify([y, m, d, 0, 0])) wrong.push(s + ' dayDate ' + JSON.stringify(r.dayDate[s]));
  });
  t.ok('Operations app: fmtDate shows each day as that day, and dayDate_ reads its three numbers (' + DAYS.length + ' days: month ends, Dec 31/Jan 1, both Feb 29s, both clock changes)', wrong.length === 0);
  if (wrong.length) console.log('    ' + wrong.slice(0, 6).join('\n    '));
  t.eq('Dec 5 reads Dec 5', r.fmtOps['2026-12-05'], 'Dec 5, 2026');
  t.eq('dayDate_ refuses anything that is not a day (a time, a Date, null, text)', r.refused, [null, null, null, null, null, null, null, null]);

  // Inside Apps Script: exactly the old fmtDate (a day as text is still read as UTC there, as it always was).
  const frozenFmt = (() => { const w = vm.createContext({ Date, Intl }); vm.runInContext(FROZEN, w); return vm.runInContext('fmtDate', w); })();
  t.ok('Apps Script: fmtDate is the frozen one for every day of the table', DAYS.every(s => r.fmtApps[s] === frozenFmt(s)));

  // "Today".
  const a = r.today['Dec 5 21:30 Toronto'], b = r.today['Dec 5 05:30 Toronto'];
  t.eq('Operations app: todayMidnight, todayISO and the week all follow Toronto (21:30 Dec 5 there)', [a.opsMidnight, a.opsISO, a.opsMonday], ['2026-12-05', '2026-12-05', '2026-11-30']);
  t.eq('and at 05:30 Dec 5 there, when a phone in Pago Pago still says Dec 4', [b.opsMidnight, b.opsISO], ['2026-12-05', '2026-12-05']);
  t.eq('the Sales screen\'s default range ends on Toronto\'s day and starts 59 days before', a.opsSales, ['2026-10-07', '2026-12-05']);
  t.eq('Apps Script: todayMidnight is the device\'s own day (it always was)', a.appsMidnight, (() => { const d = new Date(NOW); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })());
  t.eq('the Costs screen\'s "this year" is Toronto\'s year: at 18:30 Dec 31 there it is still 2026', r.costs.thisYear, 'Nov 20 | Jan 5, 2027');

  // The shift screen.
  t.ok('Apps Script: Recent shifts, the lotto log and the lotto hint render byte for byte as the frozen copy', r.shift.apps === r.shift.frozen && r.shift.apps.length > 500);
  t.ok('Operations app: Recent shifts and the lotto log say Dec 5 and Dec 4 (the days the tills were closed), never Dec 4 and Dec 3',
    /CSTORE<\/strong> · Dec 5, 2026/.test(r.shift.ops) && /VAPE<\/strong> · Dec 4, 2026/.test(r.shift.ops) &&
    /<strong>Dec 5, 2026<\/strong>/.test(r.shift.ops) && /<strong>Nov 30, 2026<\/strong>/.test(r.shift.ops) && r.shift.ops.indexOf('Dec 3') === -1);
  t.ok('Operations app: the heading is the day the server named', /Saturday, December 5/.test(r.shift.ops));
});

// ── The same table in four other zones ──
t.section('The result does not depend on the process time zone');
const tables = {};
ZONES.forEach(zone => {
  tables[zone] = JSON.parse(execFileSync(process.execPath, [__filename, '--emit'], { env: Object.assign({}, process.env, { TZ: zone }), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
});
const opsPart = z => JSON.stringify(Object.keys(tables[z]).map(l => [tables[z][l].fmtOps, tables[z][l].dayDate, Object.keys(tables[z][l].today).map(k => { const x = tables[z][l].today[k]; return [x.opsMidnight, x.opsISO, x.opsMonday, x.opsSales]; }), tables[z][l].costs, tables[z][l].shift.ops.replace(/class="recent-meta">[^<]*</g, 'class="recent-meta">T<')]));
ZONES.forEach(z => t.ok(z + ': every Operations-app result is the same as in ' + ZONES[0], opsPart(z) === opsPart(ZONES[0])));
ZONES.forEach(z => t.ok(z + ': Apps Script renders the shift screen as the frozen copy does', Object.keys(tables[z]).every(l => tables[z][l].shift.apps === tables[z][l].shift.frozen)));
t.ok('the date table is right in each zone (the same strings the first assertion checks)', ZONES.every(z => Object.keys(tables[z]).every(l => DAYS.every(s => {
  const [y, m, d] = s.split('-').map(Number);
  return tables[z][l].fmtOps[s] === MON[m - 1] + ' ' + d + ', ' + y;
}))));
t.ok('Operations app: times of day are Toronto\'s in every zone (9:00 AM, 6:05 PM in summer, the window 09:00–17:00), and Recent shifts says 9:00 AM – 5:00 PM',
  ZONES.concat([null]).every(z => Object.keys(z ? tables[z] : here).every(l => {
    const r = (z ? tables[z] : here)[l];
    return JSON.stringify(r.times.ops) === JSON.stringify(['9:00 AM', '6:05 PM', '09:00–17:00']) && /9:00 AM – 5:00 PM/.test(r.shift.ops);
  })));
t.ok('in Apps Script the old reading really does move a day in at least one zone (so the table above can fail): Pago Pago or Toronto',
  ['Pacific/Pago_Pago', 'America/Toronto'].some(z => Object.keys(tables[z]).some(l => tables[z][l].fmtApps['2026-12-05'] === 'Dec 4, 2026')));

t.done();
