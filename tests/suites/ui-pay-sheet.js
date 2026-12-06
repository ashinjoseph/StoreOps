// ============================================================
//  ui-pay-sheet — the pay sheet stops promising a check it does not make; the pay toast counts rightly;
//  a commission rule names its person (card S1)
// ============================================================
//  Review item B9. docs/components/payroll.md said paying stops on a day whose scheduled and worked
//  hours differ and shows the days. It never did, in either app: the old server's owed summary reads
//  the schedule of a record that carries no schedule (Attendance.getUnpaidForStaff), so every shift's
//  `mismatch` is false, the server guard never throws and the page's "Schedule not reconciled" panel
//  (renderPayMismatch_) is never shown. The first section below shows that on the old code itself.
//  So the panel and the dead guard are gone, and nothing replaces them: no payroll answer carries a
//  day's real scheduled hours (they are always 0), so there is nothing to mark.
//
//  Also: "Pay $200 across two days" toasted "1 shifts settled (1 partial)"; in the Operations app it
//  now says "2 shifts (1 in part)". A commission rule for one person read "staff S_002"; in the
//  Operations app it names them.
//
//  Inside Apps Script the pay sheet, its toast and the Rules screen render exactly as before: frozen
//  copies of the functions at commit 2851ce5 (_lib/pay-sheet-before-s1.txt), for every answer the old
//  app can send.
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./_lib/harness');
const t = H.suite('The pay sheet: no promise of a check it does not make; the toast counts; rules name people');

// ── The old app's own guard, on the old code ──
t.section('The old app (src/Payments.gs): the schedule-mismatch guard cannot fire');
{
  const ATT = ['attendance_id', 'staff_id', 'date', 'scheduled_start', 'scheduled_end', 'actual_start', 'actual_end', 'hours_worked', 'rate_at_attendance', 'status',
    'notes', 'created_by', 'created_at', 'modified_by', 'modified_at', 'hours_basis'];
  // Scheduled 09:00-17:00 (8h), worked 09:00-15:30 (6.5h), nobody chose which counts (hours_basis blank).
  const day = ['A_20260915_S_003', 'S_003', new Date('2026-09-15T00:00:00'), '09:00', '17:00', new Date('2026-09-15T09:00:00'), new Date('2026-09-15T15:30:00'), 6.5, 18, 'worked', '', 'S_001', new Date(), '', '', ''];
  H.sheets({
    staff: { headers: ['staff_id', 'name', 'hourly_rate', 'active', 'role'], rows: [['S_003', 'Maya Chen', 18, true, 'employee']] },
    attendance: { headers: ATT, rows: [day] },
    payments: { headers: [], rows: [] },
    payment_items: { headers: [], rows: [] },
    bonuses: { headers: [], rows: [] },
    audit_log: { headers: [], rows: [] },
    config: {},
  });
  const M = H.load(['Setup.gs', 'Util.gs', 'AuditLog.gs', 'Staff.gs', 'Attendance.gs', 'Bonuses.gs', 'Payments.gs']);
  const rec = M.Attendance.getAll ? M.Attendance.getAll().find(a => a.attendanceId === 'A_20260915_S_003') : null;
  t.ok('the day itself differs: scheduled 8.00h, worked 6.50h, no basis chosen', rec && M.Attendance.scheduledHours(rec) === 8 && M.Attendance.actualHours(rec) === 6.5 && rec.hoursBasis === '');
  const owed = M.Payments.getOwedSummary('S_003');
  const s = owed.unpaidShifts[0] || {};
  t.ok('but the owed summary\'s record carries no schedule: scheduledHours 0, actualHours 0, no mismatch', s.scheduledHours === 0 && s.actualHours === 0 && s.hoursBasis === '' && s.mismatch === false && owed.hasMismatch === false && owed.mismatchCount === 0);
  let threw = null;
  try { M.Payments.payShifts({ staffId: 'S_003', amount: 50, method: 'cash', actorId: 'S_001' }); } catch (e) { threw = e.message; }
  t.ok('so paying goes ahead (no SCHEDULE_MISMATCH): the guard never fires', threw === null || threw.indexOf('SCHEDULE_MISMATCH') === -1);
}

const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'pay-sheet-before-s1.txt'), 'utf8');
const NEEDED = ['esc', 'money', 'fmtDate', 'isOpsApp_', 'moreBack', 'noRateDaysOf_', 'dayCount_', 'renderPayShiftsForm', 'paidShiftsText_', 'loadRulesTab', 'renderRulesTab', 'ruleTargetName_', 'torontoWall_', 'dayDate_',
  'confirmSheet_', 'reasonProblem_', 'reasonText_', 'payDaysOf_', 'askPayShifts_']; // card S4: in the Operations app the pay asks first, in the app's own sheet
const HOSTILE = '<img src=x onerror="alert(1)">';
const shift = o => Object.assign({ attendanceId: 'A_20260915_S_003', date: '2026-09-15T04:00:00.000Z', dateStr: '2026-09-15', hoursWorked: 6.5, rate: 17.6, value: 114.4, paid: 0, remaining: 114.4, scheduledHours: 0, actualHours: 0, hoursBasis: '', mismatch: false }, o || {});
const OWED = { staffId: 'S_003', shiftsOwed: 214.4, bonusesOwed: 0, totalOwed: 214.4, unpaidShifts: [shift(), shift({ attendanceId: 'A_20260916_S_003', dateStr: '2026-09-16', hoursWorked: 8.25, value: 145.2, paid: 45.2, remaining: 100 })], pendingBonuses: [], hasMismatch: false, mismatchCount: 0 };
const STAFF = { staffId: 'S_003', staffName: 'Maya Chen', hourlyRate: 17.6, shiftsOwed: 214.4, bonusesOwed: 0, totalOwed: 214.4, unpaidShiftCount: 2, pendingBonusCount: 0, hasMismatch: false, mismatchCount: 0 };
const rule = o => Object.assign({ ruleId: 'R_1', name: 'Vape weekly', company: 'vape', appliesTo: 'all_staff', staffId: '', ruleType: 'percentage', percentage: 5, threshold: 1000, fixedAmount: 0, effectiveFrom: '2026-09-01', effectiveTo: '', active: true, notes: '' }, o || {});
const RULES = [rule(), rule({ ruleId: 'R_2', name: 'Daniel\'s bonus', appliesTo: 'specific_staff', staffId: 'S_002', ruleType: 'fixed', fixedAmount: 50, threshold: 0 }), rule({ ruleId: 'R_3', name: 'Gone', appliesTo: 'specific_staff', staffId: 'S_099', active: false }), rule({ ruleId: HOSTILE, name: HOSTILE, appliesTo: 'specific_staff', staffId: HOSTILE, company: HOSTILE })];
const DIRECTORY = [{ staffId: 'S_001', name: 'Priya Nair' }, { staffId: 'S_002', name: 'Daniel Okafor' }, { staffId: 'S_003', name: 'Maya Chen' }, { staffId: HOSTILE, name: HOSTILE }];

const pending = [];
H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lifted = (/\n  (const PAY_METHOD_WORDS_ = [^\n]*)\n/.exec(js) || ['', ''])[1] + '\n' + NEEDED.map(n => (n === 'loadRulesTab' ? 'async ' : '') + H.fnSource(js, n)).join('\n\n');
  function world(opts) {
    const els = {};
    const el = id => els[id] || (els[id] = { id, innerHTML: '', textContent: '', value: '', checked: false, style: {}, disabled: false, onclick: null, onchange: null, dataset: {}, addEventListener() {}, querySelectorAll() { return []; } });
    const w = {
      sheets: [], toasts: [], calls: [],
      console: { log() {}, error() {}, warn() {} },
      Intl, Date, Math, Number, String, JSON, isNaN, Promise, parseFloat, Object, Array,
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {},
      state: { token: 'tok', me: { role: opts.role || 'admin' }, rulesShowInactive: true },
      $: el,
      openSheet: spec => { w.sheets.push(spec); el('sheetBody').innerHTML = spec.bodyHTML; el('sheetActions').innerHTML = spec.actionsHTML || ''; },
      closeSheet: () => {}, haptic: () => {}, toast: (m, k) => w.toasts.push([m, k]), confirm: () => true,
      call: async (name, ...args) => { w.calls.push([name, args]); return w.answer || {}; },
      cachedCall: async name => (name === 'rpcGetCommissionRules' ? RULES : name === 'rpcGetStaffDirectory' ? DIRECTORY : {}),
      cacheFresh: () => false, handleRpcError: () => {}, TTL_REF: 600000, TTL_SEMI: 60000,
      loadPayrollTab: () => {}, switchTab: () => {}, mondayOf: d => d, openRuleForm: () => {},
    };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    if (opts.frozen) vm.runInContext(FROZEN, w);
    w.el = el;
    return w;
  }
  const form = (opts, owed) => { const w = world(opts); vm.runInContext('renderPayShiftsForm', w)(owed, STAFF); const s = w.sheets[0] || {}; return JSON.stringify([s.title, s.subtitle, s.bodyHTML, s.actionsHTML, w.el('sheetBody').innerHTML, w.el('sheetActions').innerHTML, w.el('sheetTitle').textContent]); };
  async function toastFor(opts, summary) {
    const w = world(opts);
    w.answer = { summary, skippedNoRate: [] };
    vm.runInContext('renderPayShiftsForm', w)(OWED, STAFF);
    w.el('payAmount').value = '200';
    await w.el('paySubmitBtn').onclick();
    if (opts.ops) await w.el('confirmGo').onclick(); // card S4: the pay asks first, in the app's own sheet
    return (w.toasts[0] || [''])[0];
  }
  async function rulesFor(opts) {
    const w = world(opts);
    await vm.runInContext('loadRulesTab', w)(false);
    return w.el('view-rules').innerHTML;
  }

  // ── Inside Apps Script: as before ──
  {
    const A = { ops: false }, F = { ops: false, frozen: true };
    t.ok('the frozen copy names the four functions it replaces', ['renderPayShiftsForm', 'renderPayMismatch_', 'loadRulesTab', 'renderRulesTab'].every(n => FROZEN.indexOf('function ' + n + '(') !== -1));
    const owedCases = [OWED, Object.assign({}, OWED, { unpaidShifts: [shift({ dateStr: HOSTILE })] }), Object.assign({}, OWED, { unpaidShifts: [], shiftsOwed: 0 })];
    t.ok('Apps Script: the pay sheet renders byte-identically for every answer the old app can send (no shift is ever a mismatch)', owedCases.every(o => form(A, o) === form(F, o) && form(A, o).length > 40));
    pending.push((async () => {
      const summaries = [{ fullyPaidCount: 1, partialCount: 1 }, { fullyPaidCount: 2, partialCount: 0 }, { fullyPaidCount: 0, partialCount: 1 }];
      const same = [];
      for (const s of summaries) same.push((await toastFor(A, s)) === (await toastFor(F, s)));
      t.ok('Apps Script (' + label + '): the pay toast reads as before ("1 shifts settled (1 partial)")', same.every(Boolean) && (await toastFor(A, summaries[0])) === '✓ Paid $200.00 · 1 shifts settled (1 partial)');
      for (const role of ['admin', 'payroll_admin']) {
        const a = await rulesFor({ ops: false, role });
        const f = await rulesFor({ ops: false, role, frozen: true });
        t.ok('Apps Script (' + label + '): the Rules screen renders byte-identically as ' + role + ' ("staff S_002" as before)', a === f && a.indexOf('to staff S_002') !== -1);
      }
    })());
  }

  // ── In the Operations app ──
  {
    const O = { ops: true };
    const sheet = form(O, Object.assign({}, OWED, { unpaidShifts: [shift({ mismatch: true, scheduledHours: 8, actualHours: 6.5 })] }));
    t.ok('no "Schedule not reconciled" panel, whatever a shift says: the pay sheet is the pay sheet', sheet.indexOf('Schedule not reconciled') === -1 && sheet.indexOf('Override') === -1 && sheet.indexOf('UNPAID SHIFTS') !== -1);
    t.ok('the page has no renderPayMismatch_ and sends no overrideMismatch', js.indexOf('function renderPayMismatch_(') === -1 && js.indexOf('overrideMismatch') === -1);
    pending.push((async () => {
      const toast = s => toastFor(O, s);
      t.eq('Operations app (' + label + '): $200 across two days, one in part', await toast({ fullyPaidCount: 1, partialCount: 1 }), '✓ Paid $200.00 · 2 shifts (1 in part)');
      t.eq('Operations app (' + label + '): one day settled', await toast({ fullyPaidCount: 1, partialCount: 0 }), '✓ Paid $200.00 · 1 shift');
      t.eq('Operations app (' + label + '): two days settled', await toast({ fullyPaidCount: 2, partialCount: 0 }), '✓ Paid $200.00 · 2 shifts');
      t.eq('Operations app (' + label + '): one day in part', await toast({ fullyPaidCount: 0, partialCount: 1 }), '✓ Paid $200.00 · 1 shift (in part)');
      const rules = await rulesFor({ ops: true, role: 'admin' });
      t.ok('Operations app (' + label + '): a one-person rule names them ("to Daniel Okafor"), never "staff S_002"', rules.indexOf('to Daniel Okafor') !== -1 && rules.indexOf('S_002') === -1);
      t.ok('Operations app (' + label + '): someone the staff list does not have keeps their id', rules.indexOf('staff S_099') !== -1);
      t.ok('Operations app (' + label + '): hostile names are escaped', rules.indexOf('<img') === -1 && rules.indexOf('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;') !== -1);
      const lost = world({ ops: true });
      lost.cachedCall = async name => { if (name === 'rpcGetStaffDirectory') throw new Error('NETWORK'); return RULES; };
      await vm.runInContext('loadRulesTab', lost)(false);
      t.ok('Operations app (' + label + '): with no staff list the rules still render, with ids', lost.el('view-rules').innerHTML.indexOf('staff S_002') !== -1);
    })());
    t.ok('the new helpers use no var and no template tag', ['paidShiftsText_', 'ruleTargetName_'].every(n => !/\bvar\s+[A-Za-z_$]/.test(H.fnSource(js, n)) && H.fnSource(js, n).indexOf('<?') === -1));
  }
});

Promise.all(pending).then(() => t.done()).catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exit(1); });
