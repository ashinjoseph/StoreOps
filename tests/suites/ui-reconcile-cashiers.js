// ============================================================
//  ui-reconcile-cashiers — the Reconcile screen and the no-login page tell each cashier's result (card S1)
// ============================================================
//  Review item B1. In the Operations app a reconcile row carries `cashiers` (each till session's own
//  variance and the close's verdict), a minor variance's status is "minor", and cards nothing measured are
//  described as they were entered (credit and debit, or one total). The Reconcile screen shows each
//  cashier under the till's net, which it calls the net of N cashiers; the no-login 7-day page says the
//  same with no names, and "run again at" when a day was re-run.
//
//  Inside Apps Script none of this exists (the old answers carry no `cashiers`, no `cashierVars`, no
//  `rerunAt`), so the Reconcile screen's functions and the public page's reconcile section must render
//  byte-identically to frozen copies of them as they were before this card (commit 2851ce5):
//  _lib/recon-screen-before-s1.txt and _lib/public-reconcile-before-s1.txt.
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./_lib/harness');
const t = H.suite('Reconcile tells each cashier\'s result; Apps Script renders as before');

const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'recon-screen-before-s1.txt'), 'utf8');
const FROZEN_PUBLIC = fs.readFileSync(path.join(__dirname, '_lib', 'public-reconcile-before-s1.txt'), 'utf8');
const NEEDED = ['esc', 'money', 'todayMidnight', 'isoDate', 'fmtWin_', 'pairVar_', 'signedMoney_', 'reconGroupDetail_', 'reconRow_',
  'renderReconPanel', 'isOpsApp_', 'reconPastOffered_', 'reconRecordRow_', 'reconPastGroup_', 'reconDays_', 'reconDayNote_', 'torontoWall_',
  'reconCashiers_', 'reconCashierNote_', 'reconEnteredCards_'];
const HOSTILE = '<img src=x onerror="alert(1)">';

const cashier = (name, v, status, o) => Object.assign({ sessionId: 'CST-' + name, staffId: 'S_' + name, name, company: 'cstore', cashCounted: 500, cashVariance: v, status }, o || {});
const TWO = [cashier('Cleo Marsh', -12.4, 'minor'), cashier('Dara Vance', 15, 'minor')];

for (const [label, js] of H.uiScripts()) {
  t.section('Against ' + label);
  const lifted = NEEDED.map(n => H.fnSource(js, n)).join('\n\n');
  function world(opts) {
    const out = { innerHTML: '', onclick: null, disabled: false, textContent: '', querySelectorAll() { return []; } };
    const ctx = {
      console: { log() {}, error() {}, warn() {} },
      state: { reconHistOpen: true, me: { role: 'admin' } },
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {}, $: () => out,
      haptic: () => {}, toast: () => {}, call: async () => ({}), loadReconPanel: () => {}, openReconPast_: () => {},
      Intl, Date, Math, Number, String, JSON, Object, Array,
    };
    vm.createContext(ctx);
    vm.runInContext(lifted, ctx);
    if (opts.frozen) vm.runInContext(FROZEN, ctx);
    return { ctx, out };
  }
  const W = world({ ops: false });
  const TODAY = vm.runInContext('isoDate(todayMidnight())', W.ctx);
  const row = o => Object.assign({
    businessDate: TODAY, windowStart: TODAY + 'T12:00:00.000Z', windowEnd: TODAY + 'T23:00:00.000Z', merchant: '(not configured)', companies: 'cstore', status: 'OK',
    cashSales: 600, cashCounted: 1102.6, cashVariance: 2.6, cashierCard: 400, cashierCredit: null, cashierDebit: null, cloverCredit: null, cloverDebit: null,
    cloverCard: null, cardVariance: null, mode: 'manual', validatedAt: TODAY + 'T23:10:00.000Z', validatedBy: 'S_001',
  }, o || {});
  const detail = (opts, r) => vm.runInContext('reconGroupDetail_', world(opts).ctx)(r);
  const panel = (opts, rows) => { const w = world(opts); vm.runInContext('renderReconPanel', w.ctx)(rows); return w.out.innerHTML; };
  const past = (opts, r) => vm.runInContext('reconPastGroup_', world(opts).ctx)(r);
  const text = h => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

  // ── Inside Apps Script: byte-identical to the frozen copy ──
  {
    const A = { ops: false }, F = { ops: false, frozen: true };
    const rows = [
      row(), row({ status: 'investigate', cashVariance: -40 }), row({ companies: 'vape', cashierCredit: 60, cashierDebit: 40, cashierCard: 100 }),
      row({ companies: 'vape', status: 'clover_unavailable', cashierCredit: 60, cashierDebit: 40, cashierCard: 100 }),
      row({ companies: 'vape', cloverCard: 100, cloverCredit: 60, cloverDebit: 40, cashierCredit: 60, cashierDebit: 40, cashierCard: 100, cardVariance: 0 }),
      row({ companies: HOSTILE, status: HOSTILE }),
      // An answer the old app cannot send (the added key, a minor status) still renders as it always did there.
      row({ status: 'minor', cashiers: TWO }),
    ];
    let n = 0, same = 0;
    rows.forEach(r => { n++; if (detail(A, r) === detail(F, r) && detail(A, r).length > 40) same++; });
    rows.forEach(r => { n++; if (past(A, r) === past(F, r) && past(A, r).length > 40) same++; });
    const lists = [rows, rows.map(r => Object.assign({}, r, { businessDate: '2026-09-01' })), []];
    lists.forEach(l => { n++; if (panel(A, l) === panel(F, l) && panel(A, l).length > 40) same++; });
    t.ok('Apps Script: the today detail, the answer sheet\'s group and the panel render byte-identically (' + same + ' of ' + n + ')', n === 17 && same === n);
    const h = panel(A, [row({ status: 'minor', cashiers: TWO, companies: 'vape', cashierCredit: 60, cashierDebit: 40 })]);
    t.ok('Apps Script: never "net of", never a cashier line, the old card words', h.indexOf('net of') === -1 && h.indexOf('Cleo Marsh') === -1 && /single total, not verified/.test(h) && h.indexOf('credit $60.00') === -1);
  }

  // ── In the Operations app ──
  {
    const O = { ops: true };
    const two = detail(O, row({ status: 'minor', cashiers: TWO }));
    t.ok('two cashiers: the till\'s cash is called their net', /Cash, net of 2 cashiers \$1,100\.00 \/ \$1,102\.60 \(var \+\$2\.60\)/.test(text(two)));
    t.ok('two cashiers: each one is named with their own variance and verdict', /Cleo Marsh cstore var -\$12\.40 minor/.test(text(two)) && /Dara Vance cstore var \+\$15\.00 minor/.test(text(two)));
    t.ok('two cashiers: the shortage is on screen as a shortage (never only "+$2.60")', /-\$12\.40/.test(text(two)));
    t.ok('the till\'s badge says minor, in the warning colour', /recon-badge warn">minor/.test(two));
    t.ok('each cashier\'s badge: minor is a warning, investigate is bad, OK is ok',
      /recon-badge warn">minor/.test(detail(O, row({ cashiers: [cashier('A', -2, 'minor'), cashier('B', 40, 'investigate'), cashier('C', 0, 'OK')] }))) &&
      /recon-badge bad">investigate/.test(detail(O, row({ cashiers: [cashier('A', -2, 'minor'), cashier('B', 40, 'investigate')] }))) &&
      /recon-badge ok">OK/.test(detail(O, row({ cashiers: [cashier('A', 0, 'OK'), cashier('B', 0, 'OK')] }))));
    const one = detail(O, row({ cashVariance: -12.4, cashCounted: 537.6, status: 'minor', cashiers: [TWO[0]] }));
    t.ok('one cashier: the line reads as before, with no list', /Cash \(recorded \/ counted\) \$550\.00 \/ \$537\.60 \(var -\$12\.40\)/.test(text(one)) && one.indexOf('recon-cashier') === -1);
    t.ok('vape with Clover off: credit and debit, not verified', /Cards \$100\.00 credit \$60\.00 · debit \$40\.00, not verified/.test(text(detail(O, row({ companies: 'vape', cashierCredit: 60, cashierDebit: 40, cashierCard: 100 })))));
    t.ok('cstore\'s one total, not verified: "single total" as before', /Cards \$400\.00 single total, not verified/.test(text(detail(O, row()))));
    t.ok('the answer sheet of a past day says the same', /net of 2 cashiers/.test(past(O, row({ cashiers: TWO }))) && /credit \$60\.00 · debit \$40\.00, not verified/.test(past(O, row({ companies: 'vape', cashierCredit: 60, cashierDebit: 40, cashierCard: 100 }))));
    const hist = panel(O, [row(), row({ businessDate: '2026-09-01', status: 'minor', cashiers: TWO })]);
    t.ok('the history: the cash cell says the net of 2 and each cashier', /net of 2 · Cleo Marsh -\$12\.40 minor · Dara Vance \+\$15\.00 minor/.test(hist));
    t.ok('the history: a minor row\'s badge reads minor', /recon-badge warn">minor/.test(hist));
    const evil = detail(O, row({ cashiers: [cashier(HOSTILE, -2, HOSTILE, { company: HOSTILE }), cashier('B', 2, 'minor')] })) + panel(O, [row({ businessDate: '2026-09-01', cashiers: [cashier(HOSTILE, -2, HOSTILE), cashier('B', 2, 'minor')] })]);
    t.ok('hostile names, tills and verdicts are escaped', evil.indexOf('<img') === -1 && evil.indexOf('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;') !== -1);
    t.ok('the new helpers use no var and no template tag', ['reconCashiers_', 'reconCashierNote_', 'reconEnteredCards_'].every(n => !/\bvar\s+[A-Za-z_$]/.test(H.fnSource(js, n)) && H.fnSource(js, n).indexOf('<?') === -1));
  }
}

// ── The no-login 7-day page (src/Public.html, shared by both apps) ──
t.section('src/Public.html');
{
  const html = fs.readFileSync(path.join(H.SRC, 'Public.html'), 'utf8');
  const js = H.clientScriptFrom(html);
  const helpers = ['esc', 'money', 'signed', 'unavailable'].map(n => H.fnSource(js, n)).join('\n\n');
  const run = (frozen, section) => {
    const ctx = { Math, Number, String, JSON };
    vm.createContext(ctx);
    vm.runInContext(helpers + '\n\n' + (frozen ? FROZEN_PUBLIC : H.fnSource(js, 'reconcileHtml')), ctx);
    return vm.runInContext('reconcileHtml', ctx)(section);
  };
  const rec = o => Object.assign({ dateStr: '2026-09-12', companies: 'cstore', cashClaimed: 1100, cashMeasured: 1102.6, cashVar: 2.6, cardClaimed: 400, cardMeasured: null, cardVar: null, status: 'investigate' }, o || {});
  const OLD = [
    { rows: [rec(), rec({ status: 'OK', cashVar: 0 }), rec({ companies: HOSTILE, status: HOSTILE })], okCount: 1, flagged: 2 },
    { rows: [], note: 'Nothing reconciled in this window yet.' },
    { unavailable: 'not available' },
  ];
  t.ok('Apps Script\'s payload (no added fields) renders byte-identically to the frozen copy', OLD.every(s => run(false, s) === run(true, s)));
  const mine = run(false, { rows: [rec({ status: 'minor', cashierCount: 2, cashierVars: [-12.4, 15], rerunAt: '20:10' }), rec({ status: 'OK', cashierCount: 1, rerunAt: null })], okCount: 1, flagged: 1 });
  const words = mine.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  t.ok('Operations app: "cash is the net of 2 cashiers: -$12.40, +$15.00 · run again at 20:10"', words.indexOf('cash is the net of 2 cashiers: -$12.40, +$15.00 · run again at 20:10') !== -1);
  t.ok('Operations app: minor is a warning pill', /pill warn">minor/.test(mine));
  t.ok('Operations app: one cashier and no re-run add nothing', (mine.match(/class="meta" style="padding:0 0 6px"/g) || []).length === 1);
  t.ok('the page holds no template tag but its one payload tag', html.split('<?').length === 2 && html.indexOf('<?!= payload ?>') !== -1);
}

t.done();
