// ============================================================
//  ui-schedule-corrections — "Correct this day" on the Schedule screen
// ============================================================
//  An admin in the Operations app can correct a past day (or add a day
//  worked) after the fact (card P4-10; ADR-0023). These assertions run the
//  page's own functions, lifted from both copies of the page:
//   - torontoInstant_ builds the instant from the date, the time and
//     TORONTO's offset for that date, whatever zone the browser is in (this
//     process is put in Auckland on purpose), across both clock changes;
//   - the correction controls are offered to an admin in the Operations app
//     only, for today or a past day only;
//   - inside Apps Script the Schedule screen (the grid and the cell sheet)
//     renders byte for byte what a frozen copy of it rendered before card R4,
//     for every role, and its old buttons still make the same calls;
//   - card R4: a manager in the Operations app is offered the same controls
//     as an admin on an employee's cell, and none on their own row or a
//     manager's or an admin's; "Started at…, still working" on today's empty
//     or scheduled cell; "Give this shift to…"; an earlier day still in
//     progress reads "still open: needs an end time"; a day in progress with
//     a till open can change only its start; a manager sees no pay;
//   - the correction sheet sends Toronto instants and shows the server's
//     "owed for the day: before → after";
//   - card R5: a manager is also offered the controls on their OWN row and on
//     another manager's (never an admin's or a payroll admin's); their own
//     day's sheet shows their pay; "Give this shift to…" offers them and the
//     managers too; inside Apps Script the screen is still the frozen one.
// ============================================================
process.env.TZ = 'Pacific/Auckland';
const vm = require('vm');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const fs = require('fs');
const path = require('path');
const t = H.suite('Schedule corrections — Operations app, admin and manager, Toronto time');
const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'schedule-sales-before-r4.txt'), 'utf8');

t.ok('this process is not in Toronto (so a browser-zone instant would be caught)', new Date(2026, 0, 15).getTimezoneOffset() !== 300 && new Date(2026, 6, 15).getTimezoneOffset() !== 240);

const NEEDED = ['esc', 'money', 'isOpsApp_', 'scheduleCellOffers_', 'managerMayFix_', 'torontoWall_', 'torontoToday_', 'torontoInstant_',
  'torontoLocalValue_', 'instantFromLocal_', 'correctionPrefill_', 'owedText_', 'dayCorrectionHTML_', 'correctionHoursText_',
  'openDayCorrection_', 'editScheduleCell', 'scheduleTarget_', 'scheduleTime_', 'scheduleOpsBoxesHTML_', 'scheduleSaveCheck_', 'scheduleSaveHandler_', 'scheduleRoles_', 'scheduleStillOpen_', 'openStartedStill_',
  'giveShiftPeople_', 'openGiveShift_', 'renderScheduleTab', 'scheduleShowToday_', 'loadScheduleTab', 'mondayOf', 'isoDate', 'addDays', 'todayMidnight', 'dayDate_'];
// Since card R3 the Schedule screen's "today" and "this week" are Toronto's in the Operations app (todayMidnight);
// the frozen copy (before R3 and R4) reads the device's day. So the frozen Operations-app world is given a clock
// whose "now" is noon on Toronto's day: the comparison then holds at every hour and in every process time zone.
const TORONTO_TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
class TorontoDayDate extends Date {
  constructor(...a) {
    if (a.length === 0) super(Number(TORONTO_TODAY.slice(0, 4)), Number(TORONTO_TODAY.slice(5, 7)) - 1, Number(TORONTO_TODAY.slice(8, 10)), 12);
    else super(...a);
  }
}
// Card K7 changed the Operations app's cell sheet in one place only: its two time boxes (a time picker, a sentence under
// them for a refusal). These comparisons are about the correction buttons, so the boxes are put back (ui-schedule-save.js pins them).
const k7Undone = h => h.replace(/ type="time"/g, ' type="text"').replace(/<label for="sched(Start|End)">/g, '<label>').replace(/<div class="sched-err" id="schedErr" role="alert"><\/div>/g, '');
const ASYNC = ['openDayCorrection_', 'scheduleRoles_', 'loadScheduleTab'];

const pending = [];
H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lifted = NEEDED.map(n => (ASYNC.includes(n) ? 'async ' : '') + H.fnSource(js, n)).join('\n\n');

  function world(opts) {
    let dom = DOM.fromHTML('');
    let viewHTML = '';
    const view = {
      get innerHTML() { return viewHTML; },
      set innerHTML(h) { viewHTML = h; dom = DOM.fromHTML(h); },
      querySelectorAll: () => [],
      querySelector: () => null, // card K6: the Operations app looks for today's column to scroll to; this stand-in has no layout
    };
    const w = {
      sheets: [], calls: [], opened: [], toasts: [], reloads: 0,
      console: { log() {}, error() {}, warn() {} },
      Intl, Date: opts.ops && opts.frozen ? TorontoDayDate : Date, Math, Number, String, JSON, isNaN, Promise,
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {},
      navigator: {},
      state: { token: 'tok', me: { role: opts.role, staffId: opts.me || 'S_ME' }, scheduleRoles: opts.roles },
      TTL_SEMI: 1, TTL_REF: 2,
      cacheFresh: () => true,
      cachedCall: (method, args) => { w.calls.push([method].concat(args)); return Promise.resolve(opts.answer ? opts.answer(method, args) : {}); },
      $: id => (id === 'view-schedule' ? view : dom.$(id)),
      view: () => viewHTML,
      dom: () => dom,
      openSheet: spec => { w.sheets.push(spec); dom = DOM.fromHTML(String(spec.bodyHTML) + String(spec.actionsHTML || '')); },
      closeSheet: () => {},
      haptic: () => {},
      toast: (m, k) => w.toasts.push([m, k]),
      confirm: () => true,
      handleRpcError: e => w.toasts.push([e.message, 'error']),
      loadScheduleTab: () => { w.reloads++; },
      call: (method, ...args) => { w.calls.push([method].concat(args)); return Promise.resolve(opts.answer ? opts.answer(method, args) : {}); },
    };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    if (opts.frozen) vm.runInContext(FROZEN, w); // the frozen functions replace the current ones, by name
    if (!opts.realLoad) vm.runInContext("loadScheduleTab = function () { reloads++; };", w); // the sheets reload the week: counted, not run
    if (opts.stubCorrection) vm.runInContext('openDayCorrection_ = function (s, d) { opened.push([s, d]); }; openStartedStill_ = function (s, n, d) { opened.push(["still", s, d]); }; openGiveShift_ = function (s, n, d) { opened.push(["give", s, d]); };', w);
    return w;
  }
  const fn = (w, name) => vm.runInContext(name, w);

  // ── torontoInstant_ ──────────────────────────────────────
  {
    const w = world({ role: 'admin', ops: true });
    const ti = fn(w, 'torontoInstant_');
    const cases = [
      ['summer', '2026-07-01', '09:00', '2026-07-01T09:00:00-04:00', '2026-07-01T13:00:00.000Z'],
      ['winter', '2026-01-15', '09:00', '2026-01-15T09:00:00-05:00', '2026-01-15T14:00:00.000Z'],
      ['the evening before spring forward', '2026-03-07', '23:00', '2026-03-07T23:00:00-05:00', '2026-03-08T04:00:00.000Z'],
      ['spring forward, just before', '2026-03-08', '01:59', '2026-03-08T01:59:00-05:00', '2026-03-08T06:59:00.000Z'],
      ['spring forward, the skipped hour (read with the offset from before)', '2026-03-08', '02:30', '2026-03-08T02:30:00-05:00', '2026-03-08T07:30:00.000Z'],
      ['spring forward, just after', '2026-03-08', '03:00', '2026-03-08T03:00:00-04:00', '2026-03-08T07:00:00.000Z'],
      ['spring forward, the evening', '2026-03-08', '21:00', '2026-03-08T21:00:00-04:00', '2026-03-09T01:00:00.000Z'],
      ['fall back, just before', '2026-11-01', '00:59', '2026-11-01T00:59:00-04:00', '2026-11-01T04:59:00.000Z'],
      ['fall back, the repeated hour (the first one)', '2026-11-01', '01:30', '2026-11-01T01:30:00-04:00', '2026-11-01T05:30:00.000Z'],
      ['fall back, just after', '2026-11-01', '02:00', '2026-11-01T02:00:00-05:00', '2026-11-01T07:00:00.000Z'],
      ['fall back, the evening', '2026-11-01', '21:00', '2026-11-01T21:00:00-05:00', '2026-11-02T02:00:00.000Z'],
    ];
    cases.forEach(([name, d, hm, want, utc]) => {
      const got = ti(d, hm);
      t.eq('torontoInstant_ ' + name, [got, got && new Date(got).toISOString()], [want, utc]);
    });
    t.eq('torontoInstant_ refuses what is not a date and a time', [ti('2026-7-1', '09:00'), ti('2026-07-01', '9:00'), ti('', ''), ti('2026-07-01', '24:00')], [null, null, null, null]);
    const tw = fn(w, 'torontoWall_');
    t.eq('torontoWall_ reads an instant on Toronto\'s clock', [tw('2026-11-01T05:30:00Z'), tw('2026-11-01T06:30:00Z')].map(x => [x.date, x.time, x.offsetMin]),
      [['2026-11-01', '01:30', -240], ['2026-11-01', '01:30', -300]]);
    t.eq('a datetime-local value round-trips through Toronto time', fn(w, 'instantFromLocal_')(fn(w, 'torontoLocalValue_')('2026-06-08T21:00:00.000Z')), '2026-06-08T17:00:00-04:00');
  }

  // ── Who is offered what ──────────────────────────────────
  {
    const w = world({ role: 'admin', ops: true });
    const offers = fn(w, 'scheduleCellOffers_');
    const today = '2026-06-10';
    const got = [];
    ['admin', 'manager', 'employee', 'payroll_admin'].forEach(role => [true, false].forEach(ops =>
      [['2026-06-08', 'worked'], ['2026-06-08', null], [today, 'scheduled'], [today, null], ['2026-06-11', 'scheduled'], ['2026-06-11', null]].forEach(([d, st]) => {
        const o = offers(role, ops, st, d, today);
        if (o.correct || o.addWorked) got.push([role, ops, d, st, o.correct ? 'correct' : 'add']);
      })));
    t.eq('only an admin in the Operations app, only today or before: correct a day with a row, add one without',
      got, [['admin', true, '2026-06-08', 'worked', 'correct'], ['admin', true, '2026-06-08', null, 'add'], ['admin', true, today, 'scheduled', 'correct'], ['admin', true, today, null, 'add']]);
  }

  // ── The cell sheet: unchanged outside the Operations app ──
  {
    const today = fn(world({ role: 'admin', ops: true }), 'torontoToday_')();
    t.ok('torontoToday_ is a YYYY-MM-DD day', /^\d{4}-\d{2}-\d{2}$/.test(today));
    const PAST = '2020-01-06';
    const FUTURE = '2999-01-07';
    const cellsFor = date => [
      { staffId: 'S1', date, attendanceId: 'A1', status: 'worked', scheduledStart: '09:00', scheduledEnd: '17:00', hoursWorked: 8.5, scheduledHours: 8, actualHours: 8.5, hoursBasis: '' },
      { staffId: 'S2', date, attendanceId: 'A2', status: 'scheduled', scheduledStart: '10:00', scheduledEnd: '14:00', hoursWorked: 0, scheduledHours: 4, actualHours: 0, hoursBasis: '' },
      { staffId: 'S3', date, attendanceId: null, status: null, scheduledStart: '', scheduledEnd: '', hoursWorked: 0, scheduledHours: 0, actualHours: 0, hoursBasis: '' },
    ];
    const week = { staff: [{ staffId: 'S1', name: 'Cleo Marsh' }, { staffId: 'S2', name: 'Eli Stone' }, { staffId: 'S3', name: 'Dara Vance' }],
      cells: [PAST, today, FUTURE].reduce((a, d) => a.concat(cellsFor(d)), []) };
    const sheetOf = (role, ops, staffId, date) => {
      const w = world({ role, ops, stubCorrection: true });
      fn(w, 'editScheduleCell')(staffId, date, week);
      return { w, html: (ops ? k7Undone : (x => x))(w.sheets[0].bodyHTML) + '|' + w.sheets[0].actionsHTML };
    };
    const BTN = /<button type="button" class="btn-primary" id="correctDayBtn"[^>]*>(Correct this day|Add a day worked)<\/button>/;
    const R4BTNS = /<button type="button" class="btn-primary" id="(startStillBtn|giveShiftBtn)"[^>]*>[^<]*<\/button>/g;
    let same = true, onlyButton = true, labels = [];
    ['S1', 'S2', 'S3'].forEach(s => [PAST, today, FUTURE].forEach(d => {
      const scriptAdmin = sheetOf('admin', false, s, d).html;
      const scriptManager = sheetOf('manager', false, s, d).html;
      const opsManager = sheetOf('manager', true, s, d).html;
      const opsAdmin = sheetOf('admin', true, s, d).html;
      if (!(scriptAdmin === scriptManager && scriptManager === opsManager && scriptAdmin.indexOf('correctDayBtn') === -1)) same = false;
      if (opsAdmin.replace(BTN, '').replace(R4BTNS, '') !== scriptAdmin) onlyButton = false;
      const m = BTN.exec(opsAdmin);
      labels.push([s, d === PAST ? 'past' : d === today ? 'today' : 'future', m ? m[1] : null]);
    }));
    t.ok('inside Apps Script the sheet is the same for an admin and a manager, with no correction control', same);
    t.ok('in the Operations app an admin\'s sheet is the Apps Script sheet plus the correction buttons, nothing else', onlyButton);
    t.eq('the button: correct a day with a row, add a day worked on an empty cell, never on a future day', labels, [
      ['S1', 'past', 'Correct this day'], ['S1', 'today', 'Correct this day'], ['S1', 'future', null],
      ['S2', 'past', 'Correct this day'], ['S2', 'today', 'Correct this day'], ['S2', 'future', null],
      ['S3', 'past', 'Add a day worked'], ['S3', 'today', 'Add a day worked'], ['S3', 'future', null],
    ]);

    // The old controls still make the same calls (Apps Script, admin).
    const pend = [];
    {
      const { w } = sheetOf('admin', false, 'S2', PAST);
      w.dom().get('schedStart').value = '11:00';
      w.dom().get('schedEnd').value = '15:00';
      pend.push(Promise.resolve(w.dom().fire(w.dom().get('saveSchedBtn'), 'click')).then(() => new Promise(r => setImmediate(r))).then(() =>
        t.eq('Save on a scheduled cell: cancel and schedule again, as before', w.calls,
          [['rpcCancelScheduledShift', 'tok', 'A2', 'Replaced'], ['rpcScheduleShift', 'tok', { staffId: 'S2', date: PAST, scheduledStart: '11:00', scheduledEnd: '15:00' }]])));
    }
    {
      const { w } = sheetOf('manager', false, 'S2', FUTURE);
      w.dom().fire(w.dom().get('cancelSchedBtn'), 'click');
      pend.push(new Promise(r => setImmediate(r)).then(() => t.eq('Cancel shift, as before', w.calls, [['rpcCancelScheduledShift', 'tok', 'A2', 'Cancelled via UI']])));
    }
    {
      const { w } = sheetOf('admin', false, 'S1', PAST);
      w.dom().fire(w.dom().get('useActualBtn'), 'click');
      pend.push(new Promise(r => setImmediate(r)).then(() => t.eq('Use actual hours, as before', w.calls, [['rpcAdjustAttendanceHours', 'tok', 'A1', 'actual']])));
    }
    {
      const { w } = sheetOf('admin', true, 'S3', PAST);
      w.dom().fire(w.dom().get('correctDayBtn'), 'click');
      t.eq('the new button opens the correction sheet for that person and day', w.opened, [['S3', PAST]]);
    }
    pending.push(...pend);
  }

  // ── The correction sheet ─────────────────────────────────
  {
    const DAY = '2026-06-08';
    const base = {
      staffId: 'S_003', name: 'Cleo Marsh', active: true, date: DAY,
      record: { attendanceId: 'A_20260608_S_003', status: 'worked', scheduledStart: '09:00', scheduledEnd: '17:00', actualStart: '2026-06-08T13:00:00.000Z', actualEnd: '2026-06-08T21:00:00.000Z', hoursWorked: 8, rateAtAttendance: 20, hoursBasis: null, notes: null },
      currentRate: 20, paid: 0,
      tillSessions: [{ sessionId: 'CST-20260608-S_003', company: 'cstore', status: 'closed', startTime: '2026-06-08T13:00:00.000Z', endTime: '2026-06-08T21:00:00.000Z' }],
      canCorrect: true, blockedBy: null,
    };
    const answer = day => (method) => method === 'rpcGetAttendanceDay' ? day
      : { record: Object.assign({}, day.record, { hoursWorked: 5 }), created: false, owedBefore: 160, owedAfter: 100 };

    const blocked = world({ role: 'admin', ops: true, answer: answer(Object.assign({}, base, { paid: 50, canCorrect: false, blockedBy: 'Cannot correct: $50.00 has been paid against this day. Undo the payment first.' })) });
    pending.push(fn(blocked, 'openDayCorrection_')('S_003', DAY).then(() => {
      const s = blocked.sheets[blocked.sheets.length - 1];
      t.ok('a blocked day says why', s.bodyHTML.indexOf('Cannot correct: $50.00 has been paid against this day.') !== -1);
      t.ok('a blocked day offers no Save', s.actionsHTML.indexOf('corrSave') === -1 && s.bodyHTML.indexOf('corrReason') === -1);
      t.ok('it shows what was paid', s.bodyHTML.indexOf('Paid against this day: <strong>$50.00</strong>') !== -1);
    }));

    const w = world({ role: 'admin', ops: true, answer: answer(base) });
    pending.push(fn(w, 'openDayCorrection_')('S_003', DAY).then(() => {
      t.eq('it loads the day first', w.calls[0], ['rpcGetAttendanceDay', 'tok', 'S_003', DAY]);
      const s = w.sheets[w.sheets.length - 1];
      t.ok('it shows the till that day, in Toronto time', s.bodyHTML.indexOf('cstore: 09:00 → 17:00') !== -1);
      const d = w.dom();
      t.eq('the actual times are prefilled from the record, in Toronto time', [d.get('corrStart').value, d.get('corrEnd').value], ['2026-06-08T09:00', '2026-06-08T17:00']);
      // The stub document has no <select> semantics: set the choice a browser shows first.
      d.get('corrStatus').value = 'worked';
      d.fire(d.get('corrStatus'), 'change');
      t.ok('it shows the hours the times make', /8\.00h<\/strong> × \$20\.00\/h = \$160\.00/.test(d.get('corrHours').innerHTML));
      d.type('corrEnd', '2026-06-08T14:00');
      t.ok('and updates them as the times change', /5\.00h<\/strong> × \$20\.00\/h = \$100\.00/.test(d.get('corrHours').innerHTML));
      d.get('corrSchedStart').value = '09:00';
      d.get('corrSchedEnd').value = '17:00';
      d.get('corrReason').value = '  Left at 14:00, Eli covered ';
      d.fire(d.get('corrSave'), 'click');
      return new Promise(r => setImmediate(r));
    }).then(() => {
      t.eq('Save sends every field, the times as Toronto instants', w.calls[1], ['rpcCorrectAttendance', 'tok', {
        staffId: 'S_003', date: DAY, status: 'worked', scheduledStart: '09:00', scheduledEnd: '17:00',
        actualStart: '2026-06-08T09:00:00-04:00', actualEnd: '2026-06-08T14:00:00-04:00', reason: 'Left at 14:00, Eli covered' }]);
      const done = w.sheets[w.sheets.length - 1];
      t.ok('then shows the server\'s owed for the day, before and after',
        done.bodyHTML.indexOf('This changes what Cleo Marsh is owed for the day from <strong>$160.00</strong> to <strong>$100.00</strong>.') !== -1);
      t.eq('and reloads the week', w.reloads, 1);
    }));

    // A stand-in with no row: prefilled from nothing; "did not work" sends no times.
    const empty = Object.assign({}, base, { staffId: 'S_005', name: 'Eli <Stone>', record: null, tillSessions: [], currentRate: null });
    const w2 = world({ role: 'admin', ops: true, answer: answer(empty) });
    pending.push(fn(w2, 'openDayCorrection_')('S_005', DAY).then(() => {
      const s = w2.sheets[w2.sheets.length - 1];
      t.ok('a name is escaped', s.title === 'Add a day worked: Eli <Stone>' && s.bodyHTML.indexOf('<Stone>') === -1);
      t.ok('no rate set is said, not $0.00', s.bodyHTML.indexOf('Current rate: no rate set') !== -1);
      const d = w2.dom();
      t.eq('nothing to prefill from', [d.get('corrStart').value, d.get('corrEnd').value], ['', '']);
      d.get('corrStatus').value = 'cancelled';
      d.get('corrReason').value = 'Did not come';
      d.fire(d.get('corrSave'), 'click');
      return new Promise(r => setImmediate(r));
    }).then(() => {
      t.eq('"Did not work" sends no actual times', [w2.calls[1][2].status, w2.calls[1][2].actualStart, w2.calls[1][2].actualEnd], ['cancelled', null, null]);
    }));
    const owed = fn(world({ role: 'admin', ops: true }), 'owedText_');
    pending.push(Promise.resolve().then(() => {
      t.eq('a blank owed figure is said in words, never $0.00',
        [owed(0, { status: 'scheduled' }), owed(null, null), owed(null, { status: 'cancelled' }), owed(null, { status: 'worked' }), owed(140.8, { status: 'worked' })],
        ['$0.00', 'nothing (no day recorded)', 'nothing (did not work)', 'nothing (no hours recorded, or no rate set)', '$140.80']);
    }));
    // The day's own rate: blank reads "no rate set" (the same words as Payroll and My Pay); a real 0 is $0.00/h.
    const dayHTML = fn(world({ role: 'admin', ops: true }), 'dayCorrectionHTML_');
    pending.push(Promise.resolve().then(() => {
      const withRate = v => dayHTML(Object.assign({}, base, { record: Object.assign({}, base.record, { rateAtAttendance: v }), canCorrect: false, blockedBy: 'x' }));
      t.ok('a blank day rate reads "Rate: no rate set"', withRate(null).indexOf('Rate: no rate set') !== -1);
      t.ok('a real 0 day rate reads $0.00/h, never "no rate set"', withRate(0).indexOf('Rate: $0.00/h') !== -1 && withRate(0).indexOf('Rate: no rate set') === -1);
      t.ok('no screen of this sheet says "recorded" about a rate', ['none recorded', 'no rate recorded'].every(x => withRate(null).indexOf('Rate: ' + x) === -1));
    }));
  }

  // ── Card R4: who is offered what, on whose cell ──────────
  {
    const offers = fn(world({ role: 'admin', ops: true }), 'scheduleCellOffers_');
    const today = '2026-06-10';
    const TARGETS = {
      employee: { self: false, role: 'employee' }, own: { self: true, role: 'manager' }, manager: { self: false, role: 'manager' },
      admin: { self: false, role: 'admin' }, payroll: { self: false, role: 'payroll_admin' }, unknown: { self: false, role: null }, none: null,
    };
    const CELLS = [['2026-06-08', 'worked'], ['2026-06-08', 'in_progress'], ['2026-06-08', 'cancelled'], ['2026-06-08', null], [today, 'scheduled'], [today, null], [today, 'in_progress'], [today, 'worked'], ['2026-06-11', 'scheduled'], ['2026-06-11', null]];
    const WANT = ['correct+give', 'correct+give', 'correct', 'addWorked', 'correct+startStill+give', 'addWorked+startStill', 'correct+give', 'correct+give', '-', '-'];
    const name = o => ['correct', 'addWorked', 'startStill', 'give'].filter(k => o[k]).join('+') || '-';
    const row = (role, ops, target) => CELLS.map(([d, st]) => name(offers(role, ops, st, d, today, target)));
    t.eq('an admin, on anyone\'s cell (their own and a manager\'s included): correct, add, started-still on today, give', Object.keys(TARGETS).map(k => row('admin', true, TARGETS[k])), Object.keys(TARGETS).map(() => WANT));
    t.eq('a manager on an employee\'s cell: the same as an admin', row('manager', true, TARGETS.employee), WANT);
    // Card R5: their own row and another manager's too.
    t.eq('a manager on their own row and on another manager\'s: the same as an admin (card R5)', [row('manager', true, TARGETS.own), row('manager', true, TARGETS.manager)], [WANT, WANT]);
    t.eq('a manager on an admin\'s, a payroll admin\'s, or a person whose role is unknown: nothing',
      ['admin', 'payroll', 'unknown', 'none'].map(k => row('manager', true, TARGETS[k]).join(',')), ['admin', 'payroll', 'unknown', 'none'].map(() => CELLS.map(() => '-').join(',')));
    t.ok('their own row is theirs whatever role the list says for it (it is the session that is a manager)', row('manager', true, { self: true, role: null }).join(',') === WANT.join(','));
    t.ok('an employee and a payroll admin: nothing, on any cell; inside Apps Script nobody is offered anything',
      ['employee', 'payroll_admin'].every(r => Object.keys(TARGETS).every(k => row(r, true, TARGETS[k]).every(x => x === '-'))) &&
      ['admin', 'manager', 'employee', 'payroll_admin'].every(r => Object.keys(TARGETS).every(k => row(r, false, TARGETS[k]).every(x => x === '-'))));
    const still = fn(world({ role: 'admin', ops: true }), 'scheduleStillOpen_');
    t.eq('"still open: needs an end time": an earlier day in progress, for a manager or an admin',
      [still({ status: 'in_progress' }, '2026-06-08', 'admin', today), still({ status: 'in_progress' }, '2026-06-08', 'manager', today), still({ status: 'in_progress' }, '2026-06-08', 'employee', today),
        still({ status: 'in_progress' }, today, 'admin', today), still({ status: 'worked' }, '2026-06-08', 'admin', today), still(null, '2026-06-08', 'admin', today)],
      [true, true, false, false, false, false]);
  }

  // ── Card R4: the grid and the cell sheet, Apps Script byte for byte as before; the Operations app ──
  {
    const today = fn(world({ role: 'admin', ops: true }), 'torontoToday_')();
    const PAST = '2020-01-06';
    const dayBefore = (() => { const x = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10)) - 1)); return x.toISOString().slice(0, 10); })();
    const HOSTILE = '<img src=x onerror="alert(1)">';
    const STAFF = [['S1', 'Maya Chen', 'employee'], ['S2', 'Sam Patel', 'employee'], ['S3', HOSTILE, 'employee'], ['S_ME', 'Daniel Okafor', 'manager'], ['SM', 'Hal Brook', 'manager'], ['SA', 'Priya Nair', 'admin']];
    const roles = {};
    STAFF.forEach(([id, , r]) => { roles[id] = r; });
    const cell = (staffId, date, status, o) => Object.assign({ staffId, date, attendanceId: status ? 'A_' + staffId + date : null, status, scheduledStart: '', scheduledEnd: '', hoursWorked: 0, scheduledHours: 0, actualHours: 0, hoursBasis: '' }, o || {});
    const cells = [];
    [dayBefore, today].forEach(d => STAFF.forEach(([id], i) => {
      const kinds = [
        ['worked', { scheduledStart: '09:00', scheduledEnd: '17:00', hoursWorked: 8.5, scheduledHours: 8, actualHours: 8.5 }],
        ['scheduled', { scheduledStart: '10:00', scheduledEnd: '14:00', scheduledHours: 4 }],
        [null, {}],
        ['in_progress', {}],
        ['cancelled', { scheduledStart: '09:00', scheduledEnd: '13:00', scheduledHours: 4 }],
        ['in_progress', { scheduledStart: '08:00', scheduledEnd: '16:00', scheduledHours: 8 }],
      ];
      const [st, o] = kinds[(i + (d === today ? 1 : 0)) % kinds.length];
      cells.push(cell(id, d, st, o));
    }));
    const days = [];
    for (let i = 0; i < 7; i++) {
      const x = new Date(Date.UTC(Number(dayBefore.slice(0, 4)), Number(dayBefore.slice(5, 7)) - 1, Number(dayBefore.slice(8, 10)) + i - 1));
      days.push({ date: x.toISOString().slice(0, 10), dayName: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i] });
    }
    const week = { weekStart: days[0].date, weekEnd: days[6].date, days, staff: STAFF.map(([staffId, name]) => ({ staffId, name })), cells };
    const ROLES = ['admin', 'manager', 'payroll_admin', 'employee'];
    const grid = o => { const w = world(o); fn(w, 'renderScheduleTab')(week); return w.view(); };
    const sheet = (o, staffId, date) => { const w = world(Object.assign({ stubCorrection: true }, o)); fn(w, 'editScheduleCell')(staffId, date, week); const s = w.sheets[0]; return JSON.stringify([s.title, s.subtitle, o.ops ? k7Undone(s.bodyHTML) : s.bodyHTML, s.actionsHTML]); };

    let n = 0, same = 0;
    ROLES.forEach(role => {
      const A = { role, ops: false, me: 'S_ME', roles }, F = { role, ops: false, me: 'S_ME', roles, frozen: true };
      n++; if (grid(A) === grid(F) && grid(A).length > 100) same++;
      STAFF.forEach(([id]) => [dayBefore, today, PAST].forEach(d => { n++; if (sheet(A, id, d) === sheet(F, id, d)) same++; }));
    });
    t.ok('Apps Script: the Schedule grid and every cell sheet render byte for byte as the frozen copy (before card R4), for every role (' + same + ' of ' + n + ')', n === 4 * (1 + 18) && same === n);
    t.ok('Apps Script: never "still open", "Started at" or "Give this shift"', ROLES.every(role => {
      const w = [grid({ role, ops: false, roles })].concat(STAFF.map(([id]) => sheet({ role, ops: false, roles }, id, today))).join('');
      return w.indexOf('still open') === -1 && w.indexOf('startStillBtn') === -1 && w.indexOf('giveShiftBtn') === -1;
    }));

    const adminGrid = grid({ role: 'admin', ops: true, roles });
    const flags = (adminGrid.match(/still open: needs an end time/g) || []).length;
    const earlierInProgress = cells.filter(c => c.date === dayBefore && c.status === 'in_progress').length;
    t.ok('Operations app: an earlier day in progress reads "still open: needs an end time" for an admin and a manager (' + flags + ')',
      earlierInProgress === 2 && flags === 2 && (grid({ role: 'manager', ops: true, roles }).match(/still open: needs an end time/g) || []).length === 2);
    // Card K6 changed three things in the Operations app only: the differ flag's words, a line saying the days scroll,
    // and the scroll to today (not markup). Put the first two back and the grid is the frozen one (ui-schedule-phone.js pins them).
    const k6Undone = h => h.replace(/<div class="sched-swipe">[^<]*<\/div>/g, '').replace(/⚠︎ hours differ/g, '⚠︎ sched≠worked');
    t.ok('Operations app: an employee\'s and a payroll admin\'s grid is the frozen one (but for card K6\'s two wordings)', ['employee', 'payroll_admin'].every(role => k6Undone(grid({ role, ops: true, roles })) === grid({ role, ops: true, roles, frozen: true })));
    t.ok('Operations app: names are escaped on the grid', adminGrid.indexOf('<img') === -1);

    // A manager's sheet: an admin's on an employee's cell, their own row and another manager's (card R5); the Apps Script one on an admin's.
    let asAdmin = true, asScript = true, n5 = 0;
    STAFF.forEach(([id, , role]) => [dayBefore, today].forEach(d => {
      const m = sheet({ role: 'manager', ops: true, me: 'S_ME', roles }, id, d);
      if (role === 'employee' || role === 'manager') { n5++; if (m !== sheet({ role: 'admin', ops: true, me: 'SA', roles }, id, d)) asAdmin = false; }
      else if (m !== sheet({ role: 'manager', ops: false, me: 'S_ME', roles }, id, d)) asScript = false;
    }));
    t.ok('Operations app: a manager on an employee\'s cell, their own row or another manager\'s is offered exactly what an admin is (' + n5 + ' sheets)', asAdmin && n5 === 10);
    t.ok('Operations app: a manager on an admin\'s row is offered nothing (the Apps Script sheet)', asScript);
    t.ok('Operations app: their own row offers "Correct this day"', /correctDayBtn/.test(sheet({ role: 'manager', ops: true, me: 'S_ME', roles }, 'S_ME', dayBefore)));
    t.ok('Operations app: a manager who could not load the roles is offered nothing but on their own row (card R5: theirs whatever the list says)', STAFF.every(([id]) => (sheet({ role: 'manager', ops: true, me: 'S_ME', roles: undefined }, id, today) === sheet({ role: 'manager', ops: false, me: 'S_ME' }, id, today)) === (id !== 'S_ME')));
    const labelsOf = (o, id, d) => (sheet(o, id, d).match(/id=\\"(correctDayBtn|startStillBtn|giveShiftBtn)\\"[^>]*>([^<]*)</g) || []).map(x => x.replace(/^.*>/, '').replace(/<$/, ''));
    t.eq('Operations app: today\'s scheduled cell offers all three, an earlier worked day two, today\'s empty cell two',
      [labelsOf({ role: 'manager', ops: true, me: 'S_ME', roles }, 'S1', today), labelsOf({ role: 'manager', ops: true, me: 'S_ME', roles }, 'S1', dayBefore), labelsOf({ role: 'admin', ops: true, roles }, 'S2', today)],
      [['Correct this day', 'Started at…, still working', 'Give this shift to…'], ['Correct this day', 'Give this shift to…'], ['Add a day worked', 'Started at…, still working']]);

    const w = world({ role: 'manager', ops: true, me: 'S_ME', roles, stubCorrection: true });
    fn(w, 'editScheduleCell')('S1', today, week);
    w.dom().fire(w.dom().get('startStillBtn'), 'click');
    w.dom().fire(w.dom().get('giveShiftBtn'), 'click');
    t.eq('the two new buttons open their sheets for that person and day', w.opened, [['still', 'S1', today], ['give', 'S1', today]]);

    // loadScheduleTab: the roles are asked for only in the Operations app, only by a manager.
    const loads = ROLES.map(role => [true, false].map(ops => {
      const lw = world({ role, ops, me: 'S_ME', realLoad: true, answer: m => (m === 'rpcGetWeekSchedule' ? week : { viewerRole: 'manager', staff: STAFF.map(([staffId, name, r]) => ({ staffId, name, role: r })) }) });
      return fn(lw, 'loadScheduleTab')().then(() => [role, ops, lw.calls.map(c => c[0]).join(','), JSON.stringify(vm.runInContext('state.scheduleRoles', lw) || null)]);
    }));
    pending.push(Promise.all([].concat(...loads)).then(got => {
      const want = [];
      ROLES.forEach(role => [true, false].forEach(ops => want.push([role, ops, ops && role === 'manager' ? 'rpcGetWeekSchedule,rpcGetStaffAdmin' : 'rpcGetWeekSchedule', ops && role === 'manager' ? JSON.stringify(roles) : 'null'])));
      t.eq('loadScheduleTab asks for the roles only for a manager in the Operations app', got, want);
    }));

    // Who a shift can be given to.
    const people = fn(world({ role: 'admin', ops: true }), 'giveShiftPeople_');
    const gw = { staff: STAFF.map(([staffId, name]) => ({ staffId, name })), cells: [cell('S1', today, 'scheduled', { scheduledStart: '16:00', scheduledEnd: '22:00' }), cell('S2', today, 'scheduled', { scheduledStart: '09:00', scheduledEnd: '13:00' }), cell('S3', today, 'worked'), cell('SM', today, 'cancelled')] };
    t.eq('give: a manager may give a shift to an employee, a manager or themself who is free, never an admin (card R5; a scheduled one\'s times named)',
      JSON.parse(JSON.stringify(people('S1', today, gw, 'manager', roles, 'S_ME'))), [{ staffId: 'S2', name: 'Sam Patel', scheduled: '09:00–13:00' }, { staffId: 'S_ME', name: 'Daniel Okafor', scheduled: '' }, { staffId: 'SM', name: 'Hal Brook', scheduled: '' }]);
    t.eq('give: an admin may give it to anyone free, a manager or an admin included',
      people('S1', today, gw, 'admin', roles, 'SA').map(p => p.staffId), ['S2', 'S_ME', 'SM', 'SA']);
  }

  // ── Card R4: the two new sheets ──────────────────────────
  {
    const DAY = '2026-06-10';
    const sw = world({ role: 'manager', ops: true, me: 'S_ME' });
    fn(sw, 'openStartedStill_')('S_005', 'Sam <Patel>', DAY, { scheduledStart: '09:00', scheduledEnd: '17:00' });
    const s1 = sw.sheets[0];
    t.ok('"Started at…": a time and a reason; the name escaped', s1.bodyHTML.indexOf('id="stillStart"') !== -1 && s1.bodyHTML.indexOf('id="stillReason"') !== -1 && s1.bodyHTML.indexOf('<Patel>') === -1);
    sw.dom().get('stillStart').value = '08:15';
    sw.dom().get('stillReason').value = 'ab';
    sw.dom().fire(sw.dom().get('stillSave'), 'click');
    sw.dom().get('stillReason').value = '  Covering the floor ';
    sw.dom().fire(sw.dom().get('stillSave'), 'click');
    pending.push(new Promise(r => setImmediate(r)).then(() => {
      t.eq('"Started at…" sends an in-progress day from that Toronto time, keeping the schedule; a short reason sends nothing', sw.calls, [['rpcCorrectAttendance', 'tok', {
        staffId: 'S_005', date: DAY, status: 'in_progress', scheduledStart: '09:00', scheduledEnd: '17:00', actualStart: '2026-06-10T08:15:00-04:00', reason: 'Covering the floor' }]]);
      t.eq('and reloads the week', sw.reloads, 1);
    }));

    const roles = { S_005: 'employee', S_003: 'employee', S_004: 'employee', S_ME: 'manager' };
    const week = { staff: [{ staffId: 'S_005', name: 'Sam Patel' }, { staffId: 'S_003', name: 'Maya Chen' }, { staffId: 'S_004', name: 'Jordan Reyes' }, { staffId: 'S_ME', name: 'Daniel Okafor' }],
      cells: [{ staffId: 'S_005', date: DAY, status: 'scheduled', scheduledStart: '16:00', scheduledEnd: '22:00' }, { staffId: 'S_003', date: DAY, status: 'scheduled', scheduledStart: '09:00', scheduledEnd: '13:00' }] };
    const gw = world({ role: 'manager', ops: true, me: 'S_ME', roles });
    fn(gw, 'openGiveShift_')('S_005', 'Sam Patel', DAY, week);
    const g1 = gw.sheets[0];
    t.ok('"Give this shift to…": those who are free, the manager themself included since card R5, never the person giving it', g1.bodyHTML.indexOf('value="S_003"') !== -1 && g1.bodyHTML.indexOf('value="S_004"') !== -1 && g1.bodyHTML.indexOf('value="S_ME"') !== -1 && g1.bodyHTML.indexOf('value="S_005"') === -1);
    gw.dom().get('giveTo').value = 'S_003';
    gw.dom().fire(gw.dom().get('giveTo'), 'change');
    t.eq('choosing someone scheduled says their times are replaced', gw.dom().get('giveNote').innerHTML, 'Maya Chen\'s scheduled 09:00–13:00 is replaced.');
    gw.dom().get('giveReason').value = 'Swapped shifts';
    gw.dom().fire(gw.dom().get('giveSave'), 'click');
    pending.push(new Promise(r => setImmediate(r)).then(() => {
      t.eq('Give sends the day, the person and the reason in one call', gw.calls, [['rpcCorrectAttendance', 'tok', { staffId: 'S_005', date: DAY, giveTo: 'S_003', reason: 'Swapped shifts' }]]);
      t.ok('then says who took it', gw.toasts.some(x => x[0] === '✓ Shift given to Maya Chen'));
    }));

    // A day in progress with its till open, as a manager sees it: the start only, no pay.
    const going = {
      staffId: 'S_004', name: 'Jordan Reyes', active: true, date: DAY,
      record: { attendanceId: 'A_20260610_S_004', status: 'in_progress', scheduledStart: null, scheduledEnd: null, actualStart: '2026-06-10T13:30:00.000Z', actualEnd: null, hoursWorked: 0, rateAtAttendance: null, hoursBasis: null, notes: null },
      currentRate: null, paid: null, payHidden: true, tillOpen: true,
      tillSessions: [{ sessionId: 'VAP-20260610-S_004', company: 'vape', status: 'open', startTime: '2026-06-10T13:30:00.000Z', endTime: null }],
      canCorrect: true, blockedBy: null,
    };
    const cw = world({ role: 'manager', ops: true, answer: m => (m === 'rpcGetAttendanceDay' ? going : { record: Object.assign({}, going.record, { actualStart: '2026-06-10T12:45:00.000Z' }), created: false, owedBefore: null, owedAfter: null, payHidden: true }) });
    pending.push(fn(cw, 'openDayCorrection_')('S_004', DAY).then(() => {
      const s = cw.sheets[cw.sheets.length - 1];
      t.ok('a till open: says only the start can change, and offers "Still working" only', s.bodyHTML.indexOf('id="corrTillOpen"') !== -1 && s.bodyHTML.indexOf('<option value="in_progress" selected>Still working</option>') !== -1 && s.bodyHTML.indexOf('value="worked"') === -1 && s.bodyHTML.indexOf('value="cancelled"') === -1);
      t.ok('a manager sees no rate and no amount paid', s.bodyHTML.indexOf('Rate:') === -1 && s.bodyHTML.indexOf('Current rate') === -1 && s.bodyHTML.indexOf('Paid against') === -1);
      const d = cw.dom();
      t.eq('the start is prefilled in Toronto time, the end left empty', [d.get('corrStart').value, d.get('corrEnd').value], ['2026-06-10T09:30', '']);
      d.get('corrStatus').value = 'in_progress';
      d.fire(d.get('corrStatus'), 'change');
      t.eq('the end is hidden', d.get('corrEndField').style.display, 'none');
      d.type('corrStart', '2026-06-10T08:45');
      d.get('corrReason').value = 'Started before the till';
      d.fire(d.get('corrSave'), 'click');
      return new Promise(r => setImmediate(r));
    }).then(() => {
      t.eq('Save sends the new start and no end', cw.calls[1], ['rpcCorrectAttendance', 'tok', {
        staffId: 'S_004', date: DAY, status: 'in_progress', scheduledStart: '', scheduledEnd: '', actualStart: '2026-06-10T08:45:00-04:00', actualEnd: null, reason: 'Started before the till' }]);
      const done = cw.sheets[cw.sheets.length - 1];
      t.ok('the result says Saved, with no owed figures', done.bodyHTML.indexOf('Saved.') !== -1 && done.bodyHTML.indexOf('owed') === -1);
    }));

    // An in-progress day with no till (an admin): Still working, Worked or Did not work; the hours shown with pay.
    const free = Object.assign({}, going, { tillOpen: false, payHidden: false, currentRate: 18, tillSessions: [] });
    const fw = world({ role: 'admin', ops: true, answer: m => (m === 'rpcGetAttendanceDay' ? free : { record: free.record, created: false, owedBefore: 0, owedAfter: 135 }) });
    pending.push(fn(fw, 'openDayCorrection_')('S_004', DAY).then(() => {
      const s = fw.sheets[fw.sheets.length - 1];
      t.ok('no till open: "Still working" (chosen), "Worked" and "Did not work" are offered', /<option value="in_progress" selected>Still working<\/option><option value="worked">Worked<\/option><option value="cancelled">Did not work \(cancelled\)<\/option>/.test(s.bodyHTML) && s.bodyHTML.indexOf('corrTillOpen') === -1);
      const d = fw.dom();
      d.get('corrStatus').value = 'worked';
      d.fire(d.get('corrStatus'), 'change');
      d.type('corrEnd', '2026-06-10T17:00');
      t.ok('choosing Worked shows the end and the hours with pay', d.get('corrEndField').style.display === '' && /7\.50h<\/strong> × \$18\.00\/h = \$135\.00/.test(d.get('corrHours').innerHTML));
    }));

    // Card R5: a manager's OWN day, as the server answers it (payHidden false): their rate, what was paid and owed.
    const ownDay = {
      staffId: 'S_ME', name: 'Daniel Okafor', active: true, date: '2026-06-08',
      record: { attendanceId: 'A_20260608_S_ME', status: 'worked', scheduledStart: null, scheduledEnd: null, actualStart: '2026-06-08T13:00:00.000Z', actualEnd: '2026-06-08T16:00:00.000Z', hoursWorked: 3, rateAtAttendance: 21, hoursBasis: null, notes: null },
      currentRate: 21, paid: 0, payHidden: false, tillOpen: false, tillSessions: [], canCorrect: true, blockedBy: null,
    };
    const ow = world({ role: 'manager', ops: true, me: 'S_ME', answer: m => (m === 'rpcGetAttendanceDay' ? ownDay : { record: Object.assign({}, ownDay.record, { hoursWorked: 4 }), created: false, owedBefore: 63, owedAfter: 84 }) });
    pending.push(fn(ow, 'openDayCorrection_')('S_ME', '2026-06-08').then(() => {
      const s = ow.sheets[ow.sheets.length - 1];
      t.ok('a manager\'s own day: their rate and what was paid are shown', s.bodyHTML.indexOf('Rate: $21.00/h') !== -1 && s.bodyHTML.indexOf('Current rate') !== -1 && s.bodyHTML.indexOf('Paid against') !== -1);
      const d = ow.dom();
      d.get('corrStatus').value = 'worked';
      d.fire(d.get('corrStatus'), 'change');
      d.type('corrEnd', '2026-06-08T13:00');
      t.ok('and the hours with their pay', /4\.00h<\/strong> × \$21\.00\/h = \$84\.00/.test(d.get('corrHours').innerHTML));
      d.get('corrReason').value = 'Stayed an hour longer';
      d.fire(d.get('corrSave'), 'click');
      return new Promise(r => setImmediate(r));
    }).then(() => {
      t.eq('Save sends their own day', [ow.calls[1][0], ow.calls[1][2].staffId], ['rpcCorrectAttendance', 'S_ME']);
      t.ok('then shows what they are owed for the day, before and after', ow.sheets[ow.sheets.length - 1].bodyHTML.indexOf('from <strong>$63.00</strong> to <strong>$84.00</strong>') !== -1);
    }));
  }

  t.section('The page wires it');
  t.ok('editScheduleCell asks scheduleCellOffers_ with the session role, isOpsApp_() and (only in the Operations app) whose cell it is',
    /scheduleCellOffers_\(state\.me\.role, isOpsApp_\(\), cell \? cell\.status : null, date, torontoToday_\(\), isOpsApp_\(\) \? scheduleTarget_\(staffId\) : null\)/.test(H.fnSource(js, 'editScheduleCell')));
  t.ok('the roles are fetched only in the Operations app, only for a manager', /if \(isOpsApp_\(\) && state\.me && state\.me\.role === 'manager'\) state\.scheduleRoles = await scheduleRoles_\(\);/.test(H.fnSource(js, 'loadScheduleTab')));
  t.ok('the Schedule screen still lets only admins and managers tap a cell', /const canEdit = role === 'admin' \|\| role === 'manager';/.test(H.fnSource(js, 'renderScheduleTab')));
  t.ok('the screen is in this copy of the page', js.indexOf('function loadScheduleTab(') !== -1 && js.indexOf('function openDayCorrection_(') !== -1);
});

Promise.all(pending).then(() => t.done()).catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exit(1); });
