// ============================================================
//  ui-commission-recalc — "Recalculate this week" on the Commissions screen (card R6)
// ============================================================
//  In the Operations app an admin or a payroll admin can recalculate a past
//  week whose sales changed (ADR-0038). These assertions run the page's own
//  functions, lifted from both copies of the page:
//   - inside Apps Script the Commissions screen renders byte for byte what a
//     frozen copy of it rendered before card R6 (tests/suites/_lib/
//     commissions-before-r6.txt), for every role and every answer, even one
//     carrying the marks, and loading it makes the same calls;
//   - in the Operations app the week's first run row of an admin or a payroll
//     admin offers "Recalculate this week", says "Sales changed since this run"
//     when the server says so, and when and why the week was last
//     recalculated; a manager and an employee are offered none of it and the
//     marks are never asked for;
//   - the sheet: the preview in plain words (a table of three columns that
//     fits 390 wide), the reason required, "Recalculate" disabled when nothing
//     would change, the apply sent with the preview's fingerprint;
//   - every interpolated string is escaped.
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('Recalculate a past week: Operations app, admin and payroll admin; Apps Script renders as before');

const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'commissions-before-r6.txt'), 'utf8');
const FROZEN_NAMES = ['loadCommissionsTab', 'commissionRunPaused_', 'renderCommissionsTab', 'triggerCommissionRun'];
const NEEDED = ['esc', 'money', 'fmtDate', 'dayDate_', 'isOpsApp_', 'moreBack', 'commissionWeekMarks_', 'commissionRunRecalcHTML_', 'commissionRunPaused_',
  'renderCommissionsTab', 'loadCommissionsTab', 'triggerCommissionRun', 'commissionRecalcWhat_', 'commissionRecalcHTML_', 'openCommissionRecalc_', 'commissionRulesLinkHTML_'];
const ASYNC = ['commissionWeekMarks_', 'commissionRunPaused_', 'loadCommissionsTab', 'triggerCommissionRun', 'openCommissionRecalc_'];
const ROLES = ['admin', 'manager', 'payroll_admin', 'employee'];
const HOSTILE = '<img src=x onerror="alert(1)">';

// ── Answers ──
const run = o => Object.assign({ runId: 'CRN_1', weekStart: '2026-09-21T04:00:00.000Z', weekEnd: '2026-09-28T03:59:59.000Z', staffCount: 1, bonusesCreated: 1, totalCommissionAmount: 25, computedAt: '2026-09-28T13:00:00.000Z', computedBy: 'S_001', computedByName: 'Priya Nair', notes: '' }, o || {});
const RUNS = {
  'two weeks, one forced re-run': [
    run({ runId: 'CRN_3', weekStart: '2026-09-21T04:00:00.000Z', computedAt: '2026-09-30T15:00:00.000Z', notes: 'Forced re-run (previous: CRN_1)', bonusesCreated: 0, totalCommissionAmount: 0, staffCount: 0 }),
    run(),
    run({ runId: 'CRN_0', weekStart: '2026-09-14T04:00:00.000Z', weekEnd: '2026-09-21T03:59:59.000Z', computedAt: '2026-09-21T13:00:00.000Z', bonusesCreated: 2, staffCount: 2, totalCommissionAmount: 61.5 }),
  ],
  'none': [],
  'hostile text': [run({ runId: HOSTILE, computedByName: HOSTILE, notes: HOSTILE })],
};
const PROPOSED = [{ bonusId: 'B_1', staffName: 'Maya Chen', amount: 55, reason: 'Weekly commission: vape sales of $2100.00 over $1000.00 threshold @ 5%' }];
const mark = o => Object.assign({ weekStart: '2026-09-21', weekEnd: '2026-09-27', runIds: ['CRN_1', 'CRN_3'], firstRunId: 'CRN_1', firstComputedAt: '2026-09-28T13:00:00.000Z', lastComputedAt: '2026-09-30T15:00:00.000Z',
  recalculatedAt: null, recalculatedBy: '', recalculatedByName: '', recalculationReason: '', overpaid: 0, recalculable: true, salesChanged: true }, o || {});
const MARKS = [mark(), mark({ weekStart: '2026-09-14', weekEnd: '2026-09-20', runIds: ['CRN_0'], firstRunId: 'CRN_0', salesChanged: false, recalculatedAt: '2026-09-23T14:00:00.000Z', recalculatedBy: 'S_006', recalculatedByName: 'Jordan Reyes', recalculationReason: 'Till of the 15th corrected', overpaid: 30 })];

const line = o => Object.assign({ staffId: 'S_003', staffName: 'Maya Chen', company: 'vape', ruleId: 'CR_001', ruleName: 'Vape 5%', ruleType: 'percentage', salesNow: 2100, was: 25, bonuses: [], committed: 0, open: 25, now: 55, action: 'replace', propose: 55, cancel: ['B_1'], overpaid: 0, personCancelled: false, words: 'Maya Chen (Vape 5%, vape): $25.00 (proposed) is cancelled and $55.00 is proposed for approval.' }, o || {});
const PREVIEW = {
  weekStart: '2026-09-21', weekEnd: '2026-09-27', runId: 'CRN_1', changes: 3, fingerprint: 'f'.repeat(64),
  lines: [
    line(),
    line({ staffId: 'S_004', staffName: 'Jordan Reyes', ruleId: 'CR_002', ruleName: 'Cstore fee', company: 'cstore', ruleType: 'fixed', salesNow: null, was: 50, committed: 50, open: 0, now: 50, action: 'none', propose: 0, cancel: [], words: 'Jordan Reyes (Cstore fee, cstore): $50.00, no change.' }),
    line({ staffId: 'S_005', staffName: 'Sam Patel', was: 55, committed: 55, open: 0, now: 75, action: 'adjust', propose: 20, cancel: [], words: 'Sam Patel (Vape 5%, vape): $55.00 already paid; the corrected sales give $75.00: $20.00 more is proposed for approval.' }),
    line({ staffId: 'S_006', staffName: 'Daniel Okafor', was: 75, committed: 75, open: 0, now: 40, action: 'overpaid', propose: 0, cancel: [], overpaid: 35, words: 'Daniel Okafor was paid $35.00 more than the corrected sales give. Nothing is taken back automatically.' }),
  ],
  totals: { proposed: 75, cancelled: 25, overpaid: 35, before: 205, after: 220 },
};
PREVIEW.words = PREVIEW.lines.filter(l => l.action !== 'none').map(l => l.words);
const NOTHING = Object.assign({}, PREVIEW, { changes: 0, words: [], lines: [PREVIEW.lines[1]], totals: { proposed: 0, cancelled: 0, overpaid: 0, before: 50, after: 50 } });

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
    };
    const els = {};
    const el = id => els[id] || (els[id] = { id, innerHTML: '', textContent: '', value: '', style: {}, disabled: false, onclick: null, dataset: {} });
    const w = {
      sheets: [], toasts: [], calls: [], cached: [], reloads: [], closed: 0,
      console: { log() {}, error() {}, warn() {} },
      Intl, Date, Math, Number, String, JSON, isNaN, Promise, Object, Array,
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {},
      state: { token: 'tok', me: { role: opts.role || 'admin' } },
      TTL_SEMI: 1,
      cacheFresh: () => false,
      cachedCall: (method, args) => { w.cached.push(method); return Promise.resolve(opts.answer ? opts.answer(method, args) : []); },
      call: async (method, ...args) => { w.calls.push([method].concat(args)); if (opts.call) return opts.call(method, args); return {}; },
      $: id => (id === 'view-commissions' ? view : el(id)),
      openSheet: spec => { w.sheets.push(spec); el('sheetBody').innerHTML = spec.bodyHTML; const m = /id="crApply"([^>]*)>/.exec(spec.actionsHTML || ''); el('crApply').disabled = !!(m && /disabled/.test(m[1])); },
      closeSheet: () => { w.closed++; }, haptic: () => {}, toast: (m, k) => w.toasts.push([m, k]), confirm: () => true,
      handleRpcError: (e, v) => { if (v) v.innerHTML = 'ERR ' + e.message; },
    };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    if (opts.frozen) vm.runInContext(FROZEN, w); // the frozen functions replace the current ones, by name
    vm.runInContext('loadCommissionsTab', w); // defined
    w.el = el;
    w.view = () => viewHTML;
    return w;
  }
  const render = (o, runs, proposed, paused, marks) => { const w = world(o); vm.runInContext('renderCommissionsTab', w)(runs, proposed, paused, marks); return w.view(); };
  const answer = marks => (method) => (method === 'rpcGetCommissionRuns' ? RUNS['two weeks, one forced re-run'] : method === 'rpcGetProposedBonuses' ? PROPOSED : method === 'rpcGetCommissionWeekMarks' ? marks : method === 'rpcGetCommissionRunPaused' ? { paused: false } : []);

  t.ok('the frozen copy names the four functions it replaces', FROZEN_NAMES.every(n => FROZEN.indexOf('function ' + n + '(') !== -1));
  t.ok('the frozen copy has no Apps Script scriptlet opener', FROZEN.indexOf('<' + '?') === -1);

  // ── Inside Apps Script: byte-identical to the frozen copy ──
  {
    let n = 0, same = 0;
    const check = (name, a, b) => { n++; if (a === b && a.length > 40) same++; else t.ok('Apps Script: ' + name + ' renders as before', false); };
    ROLES.forEach(role => {
      const A = { ops: false, role }, F = { ops: false, role, frozen: true };
      Object.keys(RUNS).forEach(k => {
        check(role + ', ' + k, render(A, RUNS[k], PROPOSED, false), render(F, RUNS[k], PROPOSED, false));
        // Even handed the marks (Apps Script never sends any), nothing new is shown.
        check(role + ', ' + k + ', with marks', render(A, RUNS[k], PROPOSED, false, MARKS), render(F, RUNS[k], PROPOSED, false, MARKS));
        check(role + ', ' + k + ', nothing proposed', render(A, RUNS[k], [], true, MARKS), render(F, RUNS[k], [], true));
      });
    });
    t.ok('Apps Script: the Commissions screen renders byte-identically for every role and answer (' + same + ' of ' + n + ')', n === 36 && same === n);
    const html = render({ ops: false, role: 'admin' }, RUNS['two weeks, one forced re-run'], PROPOSED, false, MARKS);
    t.ok('Apps Script: never "Recalculate this week" or "Sales changed"', html.indexOf('Recalculate') === -1 && html.indexOf('Sales changed') === -1 && html.indexOf('data-recalc-week') === -1);

    ROLES.forEach(role => {
      const a = world({ ops: false, role, answer: answer(MARKS) });
      const f = world({ ops: false, role, frozen: true, answer: answer(MARKS) });
      pending.push(Promise.all([vm.runInContext('loadCommissionsTab', a)(true), vm.runInContext('loadCommissionsTab', f)(true)]).then(() => {
        t.ok('Apps Script (' + label + '), ' + role + ': loading the screen makes the same calls and renders the same', JSON.stringify(a.cached) === JSON.stringify(f.cached) && a.view() === f.view() && a.cached.indexOf('rpcGetCommissionWeekMarks') === -1);
      }));
    });
  }

  // ── In the Operations app ──
  {
    const R = RUNS['two weeks, one forced re-run'];
    ['admin', 'payroll_admin'].forEach(role => {
      const html = render({ ops: true, role }, R, PROPOSED, false, MARKS);
      const d = DOM.fromHTML(html);
      const buttons = (html.match(/data-recalc-week="[^"]*"/g) || []);
      t.ok(role + ': each week\'s first run offers "Recalculate this week" (two weeks, two buttons; the forced re-run row none)', buttons.length === 2 && buttons[0] === 'data-recalc-week="2026-09-21"' && buttons[1] === 'data-recalc-week="2026-09-14"' && (html.match(/>Recalculate this week</g) || []).length === 2);
      const rows = html.split('<div class="history-item">').slice(1);
      t.ok(role + ': the forced re-run row is as before; the first run of its week carries the mark', rows[0].indexOf('Recalculate') === -1 && rows[1].indexOf('Sales changed since this run') !== -1 && rows[1].indexOf('data-recalc-week="2026-09-21"') !== -1);
      t.ok(role + ': a week not changed is not marked', rows[2].indexOf('Sales changed') === -1);
      t.ok(role + ': when, by whom and why it was last recalculated, and what was paid more', rows[2].indexOf(' · recalculated ') !== -1 && rows[2].indexOf('by Jordan Reyes: Till of the 15th corrected') !== -1 &&
        rows[2].indexOf('Paid $30.00 more than the corrected sales give. Nothing is taken back automatically.') !== -1);
      t.ok(role + ': the old Run and Force buttons are still there', !!d.get('runEngineBtn') && !!d.get('runEngineForceBtn'));
    });
    const notOld = render({ ops: true, role: 'admin' }, R, PROPOSED, false, [mark({ recalculable: false, salesChanged: false })]);
    t.ok('a week too old to recalculate: no button', notOld.indexOf('data-recalc-week') === -1);
    ['manager', 'employee'].forEach(role => {
      const html = render({ ops: true, role }, R, [], false, MARKS);
      t.ok(role + ': offered nothing of it, even handed the marks', html.indexOf('Recalculate') === -1 && html.indexOf('Sales changed') === -1 && html.indexOf('recalculated') === -1 && html.indexOf('Paid $') === -1);
      const w = world({ ops: true, role, answer: answer(MARKS) });
      pending.push(vm.runInContext('loadCommissionsTab', w)(true).then(() => {
        t.ok('Operations app (' + label + '), ' + role + ': the marks are never asked for', w.cached.indexOf('rpcGetCommissionWeekMarks') === -1 && w.view().indexOf('Recalculate') === -1);
      }));
    });
    ['admin', 'payroll_admin'].forEach(role => {
      const w = world({ ops: true, role, answer: answer(MARKS) });
      pending.push(vm.runInContext('loadCommissionsTab', w)(true).then(() => {
        t.ok('Operations app (' + label + '), ' + role + ': loading asks for the marks and shows them', w.cached.indexOf('rpcGetCommissionWeekMarks') !== -1 && w.view().indexOf('Sales changed since this run') !== -1);
      }));
    });
    // Escaping in the row.
    const evil = render({ ops: true, role: 'admin' }, [run()], [], false, [mark({ weekStart: HOSTILE, recalculatedAt: '2026-09-30T14:00:00.000Z', recalculatedByName: HOSTILE, recalculationReason: HOSTILE })]);
    t.ok('the row\'s added text is escaped', evil.indexOf('<img') === -1 && evil.indexOf('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;') !== -1);

    // ── The sheet ──
    const opened = (o, preview) => {
      const w = world(Object.assign({ ops: true, role: 'admin' }, o, { call: (m) => (m === 'rpcPreviewCommissionRecalc' ? preview : { applied: true, proposedBonusIds: ['B_9', 'B_10'] }) }));
      w.loadCommissionsTab = (f) => w.reloads.push(f);
      return vm.runInContext('openCommissionRecalc_', w)('2026-09-21').then(() => w);
    };
    pending.push(opened({}, PREVIEW).then(async w => {
      const s = w.sheets[w.sheets.length - 1];
      t.eq('Operations app (' + label + '): the preview is asked for the week', w.calls[0], ['rpcPreviewCommissionRecalc', 'tok', { weekStart: '2026-09-21' }]);
      t.ok('the sheet is titled with the week', s.title === 'Recalculate this week' && s.subtitle === '2026-09-21');
      const d = DOM.fromHTML(s.bodyHTML);
      t.ok('a table of three columns (who; was → now; what happens), fixed to the sheet\'s width', /<table id="crTable" style="width:100%;[^"]*table-layout:fixed">/.test(s.bodyHTML) && (s.bodyHTML.match(/<th /g) || []).length === 3);
      t.ok('a row per line with old and new amounts and what happens, in words', s.bodyHTML.indexOf('$25.00 → $55.00') !== -1 && s.bodyHTML.indexOf('Cancel $25.00, propose $55.00') !== -1 &&
        s.bodyHTML.indexOf('Propose $20.00 more ($55.00 paid)') !== -1 && s.bodyHTML.indexOf('Paid $35.00 more: nothing taken back') !== -1 && s.bodyHTML.indexOf('No change') !== -1);
      t.ok('a blank sales figure reads "no sales recorded", never $0.00', s.bodyHTML.indexOf('no sales recorded') !== -1 && s.bodyHTML.indexOf('sales $2,100.00') !== -1);
      t.ok('the server\'s sentences, the "paid more" one included', s.bodyHTML.indexOf('<li>Daniel Okafor was paid $35.00 more than the corrected sales give. Nothing is taken back automatically.</li>') !== -1 && (s.bodyHTML.match(/<li>/g) || []).length === 3);
      t.ok('the totals', s.bodyHTML.indexOf('To propose for approval: <strong>$75.00</strong> · to cancel: <strong>$25.00</strong> · paid more than the corrected sales give: <strong>$35.00</strong>') !== -1);
      t.ok('a reason field, and Recalculate offered', !!d.get('crReason') && /id="crApply"/.test(s.actionsHTML) && !w.el('crApply').disabled);
      // No reason: refused on the page, nothing sent.
      w.el('crReason').value = ' a ';
      await w.el('crApply').onclick();
      t.ok('a reason under 3 characters: told, nothing sent', w.calls.length === 1 && w.toasts.length === 1 && w.toasts[0][1] === 'error');
      w.el('crReason').value = '  Till of the 22nd corrected ';
      await w.el('crApply').onclick();
      t.eq('Recalculate sends the week, the reason and the preview\'s fingerprint', w.calls[1], ['rpcRecalculateCommissionWeek', 'tok', { weekStart: '2026-09-21', reason: 'Till of the 22nd corrected', fingerprint: 'f'.repeat(64) }]);
      t.ok('then closes, says how many were proposed for approval, and reloads the screen (the proposals to approve)', w.closed === 1 && w.toasts[1][0] === '✓ Week recalculated: 2 proposed for approval' && w.reloads.length === 1 && w.reloads[0] === true);
    }));
    pending.push(opened({}, NOTHING).then(w => {
      const s = w.sheets[w.sheets.length - 1];
      t.ok('Operations app (' + label + '): nothing would change: said so, Recalculate disabled, no reason asked', s.bodyHTML.indexOf('Nothing would change.') !== -1 && /id="crApply" disabled/.test(s.actionsHTML) && s.bodyHTML.indexOf('crReason') === -1 && s.bodyHTML.indexOf('$50.00, no change') === -1 && s.bodyHTML.indexOf('No change') !== -1);
    }));
    pending.push((async () => {
      const w = world({ ops: true, role: 'admin', call: (m) => { if (m === 'rpcPreviewCommissionRecalc') return PREVIEW; throw new Error('Something changed since you looked: look again.'); } });
      w.loadCommissionsTab = () => w.reloads.push(1);
      await vm.runInContext('openCommissionRecalc_', w)('2026-09-21');
      w.el('crReason').value = 'Corrected';
      await w.el('crApply').onclick();
      t.ok('Operations app (' + label + '): a refused apply is told in the server\'s words and can be tried again', w.toasts[0][0] === 'Something changed since you looked: look again.' && !w.el('crApply').disabled && w.closed === 0);
    })());
    const evilPreview = Object.assign({}, PREVIEW, { weekStart: HOSTILE, words: [HOSTILE], lines: [line({ staffName: HOSTILE, ruleName: HOSTILE, company: HOSTILE })] });
    const w0 = world({ ops: true, role: 'admin' });
    const evilHTML = vm.runInContext('commissionRecalcHTML_', w0)(evilPreview);
    t.ok('the sheet escapes every name and word', evilHTML.indexOf('<img') === -1 && (evilHTML.match(/&lt;img src=x/g) || []).length === 5);
  }
});

Promise.all(pending).then(() => t.done()).catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exit(1); });
