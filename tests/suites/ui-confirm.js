// ============================================================
//  ui-confirm - every pay, undo and void asks first, in the app's own sheet, with a reason (card S4)
// ============================================================
//  Review item B5. On the older screens paying, undoing a payment and voiding a handover were one tap on the
//  browser's own OK box (confirm), with no reason asked; on a phone that box cannot show what will happen. In
//  the Operations app every confirm( of the page is now ONE sheet (confirmSheet_): a title that says the action,
//  the facts in plain words, a reason field where one is asked (3 to 300 characters, the server's own rule), Cancel
//  and the action button in the action's own words, the action never the default focus, the destructive ones red.
//  Commission Approve, which did not ask at all, asks too.
//
//  Inside Apps Script every confirm( stays exactly as it is: the ten functions that held one are compared byte for
//  byte with a frozen copy (_lib/confirm-before-s4.txt, at a84dc85) once their Operations-only lines are taken out,
//  and both are run there with the browser's box answering OK and Cancel: the same words, the same calls.
//
//  In the Operations app, for each of the 12 sites (the 11 that asked, and Approve): the sheet opens and no call is sent; Cancel is the sheet's own
//  Cancel (it sends nothing); the action sends exactly the call the old code sent, plus the reason where one is
//  asked; a bad reason is refused in the page; a double tap sends one call; after it, the sheet closes, a toast
//  says what happened and the screen is loaded again as before. And no confirm( is reachable there.
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./_lib/harness');
const t = H.suite('Every pay, undo and void asks first, in the app\'s own sheet, with a reason (card S4)');

const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'confirm-before-s4.txt'), 'utf8');
const SITE_FNS = ['editScheduleCell', 'clearShoppingList', 'generateShoppingList', 'deactivateProduct', 'renderPayShiftsForm', 'openPayOneBonusForm', 'renderCommissionsTab', 'renderRulesTab', 'renderCashTab', 'renderHistoryTab'];
const HELPERS = ['esc', 'money', 'fmtDate', 'fmtTime', 'dayDate_', 'isOpsApp_', 'dayCount_', 'paidShiftsText_', 'noRateDaysOf_', 'cashHandoverRow', 'ruleTargetName_', 'torontoWall_', 'torontoToday_',
  'scheduleCellOffers_', 'managerMayFix_', 'scheduleTarget_', 'scheduleTime_', 'scheduleOpsBoxesHTML_', 'scheduleSaveCheck_', 'scheduleSaveHandler_', 'commissionRunRecalcHTML_', 'commissionRulesLinkHTML_', 'triggerCommissionRun', 'moreBack'];
const NEW = ['confirmSheet_', 'reasonProblem_', 'reasonText_', 'payDaysOf_', 'lastWeekText_', 'askCancelShift_', 'askClearShoppingList_', 'askGenerateShoppingList_', 'askDeactivateProduct_', 'askPayShifts_', 'askPayBonus_',
  'askForceRun_', 'askCancelCommission_', 'askApproveCommission_', 'askRuleOff_', 'askVoidHandover_', 'askUndoPayment_'];
// The one line each site gained, by function: it hands the tap to the sheet in the Operations app and nowhere else.
// card K7 added two such lines to the cell sheet: its time boxes and its Save
const OPS_LINE = /^[ \t]*if \((?:saveBtn && )?isOpsApp_\(\)\) (?:return ask[A-Za-z]+_|bodyHTML = scheduleOpsBoxesHTML_|saveBtn\.onclick = scheduleSaveHandler_|html \+= commissionRulesLinkHTML_)\([^\n]*\);[ \t]*\n/gm;
const HOSTILE = '<img src=x onerror="alert(1)">';
const EMOJI = '\u{1F600}';
const LENGTH = 'A reason is required: 3 to 300 characters.';
const CONTROL = 'The reason cannot contain control characters (such as a line break).';

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); };
const tryFn = (js, name) => { try { const s = H.fnSource(js, name); const i = js.indexOf(s); return (js.slice(i - 6, i) === 'async ' ? 'async ' : '') + s; } catch (e) { return null; } };
const unesc = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const camel = s => s.replace(/-([a-z])/g, (m, c) => c.toUpperCase());

// Elements found in a piece of markup by an attribute ([data-undo]) or a class (.x), as stubs a handler can be put on.
function queryAll(html, sel, mk) {
  const out = [];
  const re = /<(\w+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>/g;
  let m;
  while ((m = re.exec(html || ''))) {
    const attrs = {};
    m[2].replace(/([\w-]+)(?:="([^"]*)")?/g, (x, k, v) => { attrs[k] = v === undefined ? '' : unesc(v); return x; });
    const hit = sel[0] === '[' ? Object.prototype.hasOwnProperty.call(attrs, sel.slice(1, -1)) : sel[0] === '.' ? (attrs.class || '').split(/\s+/).indexOf(sel.slice(1)) !== -1 : false;
    if (!hit) continue;
    const e = mk(attrs.id || '');
    Object.keys(attrs).forEach(k => { if (k.indexOf('data-') === 0) e.dataset[camel(k.slice(5))] = attrs[k]; });
    out.push(e);
  }
  return out;
}

// ── The answers each screen is drawn from (fictional people and figures) ──
const WEEK = { weekStart: '2026-09-21', weekEnd: '2026-09-27', days: [], staff: [{ staffId: 'S_003', name: 'Maya Chen' }],
  cells: [{ staffId: 'S_003', staffName: 'Maya Chen', date: '2026-09-23', attendanceId: 'A_20260923_S_003', status: 'scheduled', scheduledStart: '10:00', scheduledEnd: '18:00', hoursWorked: 0, scheduledHours: 8, actualHours: 0, hoursBasis: '' }] };
const shift = o => Object.assign({ attendanceId: 'A_20260915_S_003', dateStr: '2026-09-15', hoursWorked: 6.5, rate: 20, value: 130, paid: 0, remaining: 130 }, o || {});
const OWED = { staffId: 'S_003', shiftsOwed: 240, bonusesOwed: 0, totalOwed: 240, unpaidShifts: [shift(), shift({ attendanceId: 'A_20260916_S_003', dateStr: '2026-09-16', hoursWorked: 8.25, value: 165, paid: 55, remaining: 110 })], pendingBonuses: [] };
const STAFF = { staffId: 'S_003', staffName: 'Maya Chen', hourlyRate: 20 };
const PROPOSED = [{ bonusId: 'B_77', staffId: 'S_003', staffName: 'Maya Chen', type: 'commission', amount: 52.32, reason: 'Vape weekly: 5% over $1,000.00 on $2,046.40', status: 'proposed', company: 'vape' }];
const RULES = [{ ruleId: 'CR_1', name: 'Vape weekly', company: 'vape', appliesTo: 'all_staff', staffId: '', ruleType: 'percentage', percentage: 5, threshold: 1000, fixedAmount: 0, effectiveFrom: '2026-09-01', effectiveTo: '', active: true, notes: '' }];
const HANDOVER = { handoverId: 'H_9', fromStaffId: 'S_003', fromName: 'Maya Chen', toStaffId: 'S_001', toName: 'Priya Nair', amount: 300, handedOnStr: '2026-09-14', recordedByName: 'Maya Chen', status: 'recorded', items: [{ sessionId: 'TS_1' }, { sessionId: 'TS_2' }] };
const CASH = { enabled: true, mine: { totalOutstanding: 0, unsettledSessions: [] }, cashManager: { staffId: 'S_001', name: 'Priya Nair' }, isCashManager: true, holders: [], grandTotal: 0, allRecent: [HANDOVER], stale: [] };
const PAYMENTS = [{ paymentId: 'P_42', staffId: 'S_003', staffName: 'Maya Chen', paidOn: '2026-09-18', method: 'cash', totalAmount: 240, items: [{ itemType: 'shift', refId: 'A_20260915_S_003', amount: 130 }, { itemType: 'shift', refId: 'A_20260916_S_003', amount: 110 }] }];

// Each site: how the tap is made, what the browser's box said, and what the sheet must do in the Operations app.
const SITES = [
  { key: 'cancel a scheduled shift', fn: 'editScheduleCell', tap: w => { w.run('editScheduleCell')('S_003', '2026-09-23', WEEK); return w.el('cancelSchedBtn').onclick(); },
    said: 'Cancel this scheduled shift?', call: ['rpcCancelScheduledShift', 'tok', 'A_20260923_S_003', 'Cancelled via UI'], reason: false, action: 'Cancel this shift', danger: true, words: ['Maya Chen', '10:00 to 18:00'], toast: '✓ Shift cancelled', reload: 'loadScheduleTab' },
  { key: 'clear the shopping list', fn: 'clearShoppingList', tap: w => w.run('clearShoppingList')(),
    said: 'Clear the entire list and start fresh? This removes all items (bought and to-buy).', call: ['rpcClearShoppingList', 'tok'], reason: false, action: 'Clear the list', danger: true, answer: { cleared: 4 }, words: ['bought and to-buy'], toast: '✓ Cleared 4 item(s)', reload: 'loadShoppingTab' },
  { key: 'generate and send the to-buy list', fn: 'generateShoppingList', tap: w => w.run('generateShoppingList')(),
    said: 'Generate the to-buy list and (if configured) send it via WhatsApp? The list stays as-is \u2014 items only leave when checked off or cleared.', call: ['rpcGenerateShoppingList', 'tok'], reason: false, action: 'Generate & send', danger: false, answer: { text: 'x', itemCount: 2, whatsapp: { sent: true } }, words: ['WhatsApp'], toast: '✓ Generated & sent', reload: 'loadShoppingTab' },
  { key: 'deactivate a product', fn: 'deactivateProduct', tap: w => w.run('deactivateProduct')('PRD_7'),
    said: 'Deactivate this product? It stays in the data (soft-delete) but won\'t appear in the active list.', call: ['rpcDeactivateProduct', 'tok', 'PRD_7'], reason: false, action: 'Deactivate this product', danger: true, words: ['active list'], toast: '✓ Product deactivated', reload: 'loadProductsTab' },
  { key: 'pay shifts', fn: 'renderPayShiftsForm', money: true, tap: w => { w.run('renderPayShiftsForm')(OWED, STAFF); w.el('payAmount').value = '200'; w.el('payMethod').value = 'etransfer'; w.el('payNotes').value = ' Sept 14-20 '; return w.el('paySubmitBtn').onclick(); },
    said: 'Pay $200.00 to Maya Chen?', call: ['rpcPayShifts', 'tok', { staffId: 'S_003', amount: 200, method: 'etransfer', notes: 'Sept 14-20' }], reason: false, action: 'Pay $200.00', danger: false,
    answer: { summary: { fullyPaidCount: 1, partialCount: 1 } }, words: ['Maya Chen', '$200.00', 'e-Transfer', 'Sep 15, 2026: $130.00, in full', 'Sep 16, 2026: $70.00 of $110.00', 'Sept 14-20'], toast: '✓ Paid $200.00 · 2 shifts (1 in part)', reload: 'loadPayrollTab' },
  { key: 'pay a bonus', fn: 'openPayOneBonusForm', money: true, tap: w => { w.run('openPayOneBonusForm')('B_5', 52.32, 'Maya Chen'); w.el('bonusAmount').value = '52.32'; w.el('bonusMethod').value = 'cash'; w.el('bonusNotes').value = ''; return w.el('bonusSubmitBtn').onclick(); },
    said: 'Pay $52.32 to Maya Chen?', call: ['rpcPayBonus', 'tok', { bonusId: 'B_5', amount: 52.32, method: 'cash', notes: '' }], reason: false, action: 'Pay $52.32', danger: false,
    answer: { isPartial: false }, words: ['Maya Chen', '$52.32', 'Cash', 'in full'], toast: '✓ Paid $52.32', reload: 'loadPayrollTab' },
  { key: 'force a commission re-run', fn: 'renderCommissionsTab', tap: w => { w.run('renderCommissionsTab')([], PROPOSED, false, []); return w.el('runEngineForceBtn').onclick(); },
    said: 'Force re-run? This will compute again for the same week even if a run already exists.', call: ['rpcRunCommissionEngine', 'tok', true], reason: true, action: 'Force re-run', danger: true,
    answer: { skipped: false, bonusesProposed: [{}, {}], totalAmount: 80 }, words: ['last full week', 'Nothing it proposes is payable until it is approved'], toast: '✓ Re-run: 2 commission(s) proposed, total $80.00', reload: 'loadCommissionsTab' },
  { key: 'cancel a proposed commission', fn: 'renderCommissionsTab', tap: w => { w.run('renderCommissionsTab')([], PROPOSED, false, []); return w.view('view-commissions', '[data-cancel]')[0].onclick(); },
    said: 'Cancel this proposed commission?', call: ['rpcCancelBonus', 'tok', 'B_77'], oldCall: ['rpcCancelBonus', 'tok', 'B_77', 'Cancelled from Commissions view'], reasonInPlace: true, reason: true, action: 'Cancel this commission', danger: true,
    words: ['Maya Chen', '$52.32', 'Vape weekly: 5% over $1,000.00 on $2,046.40'], toast: '✓ Commission cancelled', reload: 'loadCommissionsTab' },
  { key: 'approve a proposed commission', fn: 'renderCommissionsTab', approve: true, tap: w => { w.run('renderCommissionsTab')([], PROPOSED, false, []); return w.view('view-commissions', '[data-approve]')[0].onclick(); },
    said: null, call: ['rpcApproveBonus', 'tok', 'B_77'], reason: false, action: 'Approve $52.32', danger: false, words: ['Maya Chen', '$52.32', 'becomes payable', 'Payroll'], toast: '✓ Approved $52.32 for Maya Chen', reload: 'loadCommissionsTab' },
  { key: 'deactivate a commission rule', fn: 'renderRulesTab', tap: w => { w.run('renderRulesTab')(RULES); return w.view('view-rules', '[data-deactivate-rule]')[0].onclick(); },
    said: 'Deactivate this rule? It stays in the system but is no longer used by the engine.', call: ['rpcUpdateCommissionRule', 'tok', { ruleId: 'CR_1', active: false }], reasonInInput: true, reason: true, action: 'Deactivate this rule', danger: true,
    words: ['Vape weekly', 'vape', '5% over $1,000.00, to all staff'], toast: '✓ Rule deactivated', reload: 'loadRulesTab' },
  { key: 'void a cash handover', fn: 'renderCashTab', money: true, tap: w => { w.run('renderCashTab')(CASH); return w.view('view-cash', '[data-void]')[0].onclick(); },
    said: 'Void this handover? The row stays on the record, marked voided, and the cash goes back onto the cashier\'s balance.', call: ['rpcVoidCashHandover', 'tok', 'H_9'], reason: true, action: 'Void this handover', danger: true,
    words: ['Maya Chen', 'Priya Nair', '$300.00', '2026-09-14', 'back onto Maya Chen'], toast: '✓ Handover voided', reload: 'loadCashTab' },
  { key: 'undo a payment', fn: 'renderHistoryTab', money: true, tap: w => { w.run('renderHistoryTab')(PAYMENTS); return w.view('view-history', '[data-undo]')[0].onclick(); },
    said: 'Undo this payment? This cannot be redone automatically.', call: ['rpcUndoPayment', 'tok', 'P_42'], reason: true, action: 'Undo this payment', danger: true,
    words: ['Maya Chen', '$240.00', 'Sep 18, 2026', 'owed again', 'cannot be redone'], toast: '✓ Payment undone', reload: 'loadHistoryTab' },
];

const jobs = [];
H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const missing = NEW.filter(n => !tryFn(js, n));
  t.ok(label + ': the page has the one confirm sheet and the sites\' sheets (' + NEW.join(', ') + ')', missing.length === 0);
  if (missing.length) t.ok(label + ': missing ' + missing.join(', '), false);
  const consts = (/\n  (const PAY_METHOD_WORDS_ = [^\n]*)\n/.exec(js) || [])[1] || '';
  const lifted = consts + '\n' + HELPERS.concat(SITE_FNS, NEW).map(n => tryFn(js, n)).filter(Boolean).join('\n\n');

  function world(opts) {
    const els = {};
    const mk = id => {
      const e = { id, innerHTML: '', textContent: '', value: '', checked: false, style: {}, disabled: false, onclick: null, onchange: null, dataset: {}, focused: 0,
        focus() { e.focused++; }, addEventListener() {}, setAttribute() {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        querySelectorAll: sel => queryAll(e.innerHTML, sel, mk) };
      return e;
    };
    const el = id => els[id] || (els[id] = mk(id));
    const w = {
      sheets: [], toasts: [], calls: [], confirms: [], loads: [], closed: 0, shown: [],
      console: { log() {}, error() {}, warn() {} },
      Intl, Date, Math, Number, String, JSON, isNaN, Promise, parseFloat, Object, Array, RegExp, setTimeout: (f) => { w.shown.push(f); return 0; }, clearTimeout() {},
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {},
      state: { token: 'tok', me: { role: 'admin', staffId: 'S_001', name: 'Priya Nair' }, rulesShowInactive: false, rulesStaff: [] },
      $: el,
      openSheet: spec => {
        w.sheets.push(spec);
        const markup = (spec.bodyHTML || '') + (spec.actionsHTML || '');
        markup.replace(/<(input|select|textarea|button|div|span)\b([^>]*)>/g, (x, tag, attrs) => {
          const id = /\bid="([^"]*)"/.exec(attrs);
          if (!id) return x;
          const e = els[id[1]] = mk(id[1]);
          const v = /\bvalue="([^"]*)"/.exec(attrs);
          if (v) e.value = unesc(v[1]);
          if (tag === 'select') { const o = /<option value="([^"]*)"/.exec(markup.slice(markup.indexOf(x))); if (o) e.value = o[1]; }
          return x;
        });
        el('sheetBody').innerHTML = spec.bodyHTML || '';
        el('sheetActions').innerHTML = spec.actionsHTML || '';
        el('sheetTitle').textContent = spec.title || '';
        if (spec.onShown) w.shown.push(spec.onShown);
      },
      closeSheet: () => { w.closed++; },
      haptic: () => {},
      toast: (m, k) => w.toasts.push([m, k]),
      confirm: m => { w.confirms.push(m); if (opts.ops) throw new Error('confirm( reached in the Operations app'); return w.ok; },
      call: (name, ...args) => { w.calls.push([name, ...args]); return w.hold ? w.hold : Promise.resolve(w.answer || {}); },
      cachedCall: async () => ({}), cacheFresh: () => false, handleRpcError: () => {}, TTL_REF: 600000, TTL_SEMI: 60000,
      switchTab: () => {}, openDayCorrection_: () => {}, openStartedStill_: () => {}, openGiveShift_: () => {}, openCommissionRecalc_: () => {}, openRuleForm: () => {}, openHandoverSheet: () => {},
    };
    ['loadScheduleTab', 'loadShoppingTab', 'loadProductsTab', 'loadPayrollTab', 'loadCommissionsTab', 'loadRulesTab', 'loadCashTab', 'loadHistoryTab'].forEach(n => { w[n] = (...a) => { w.loads.push([n, ...a]); }; });
    w.ok = true;
    vm.createContext(w);
    vm.runInContext(lifted, w);
    if (opts.frozen) vm.runInContext(FROZEN, w); // the frozen functions replace the current ones, by name
    w.el = el;
    w.run = name => vm.runInContext(name, w);
    w.view = (id, sel) => queryAll(el(id).innerHTML, sel, () => mk('')).map((stub, i) => {
      // the handler is on the element the screen's own querySelectorAll handed out: find it again by its data
      const found = (w.handed[id] || []).filter(e => JSON.stringify(e.dataset) === JSON.stringify(stub.dataset))[0];
      return found || stub;
    });
    // Record what each view's querySelectorAll hands the screen, so the test taps the element that holds the handler.
    w.handed = {};
    const plain = el;
    w.$ = id => { const e = plain(id); if (/^view-/.test(id) && !e.wrapped) { e.wrapped = true; e.querySelectorAll = sel => { const list = queryAll(e.innerHTML, sel, mk); (w.handed[id] = w.handed[id] || []).push(...list); return list; }; } return e; };
    return w;
  }

  // ── 1. Apps Script: byte for byte, and the same box, the same words, the same calls ──
  {
    const frozenFns = SITE_FNS.map(n => [n, tryFn(FROZEN, n)]);
    const calls = src => (src.replace(/\/\/[^\n]*/g, '').match(/[^\w.]confirm\(/g) || []).length;
    t.ok(label + ': the frozen copy holds the ten functions, with the 11 confirm( of BASE', frozenFns.every(([, s]) => !!s) && calls(FROZEN) === 11);
    let lines = 0;
    const same = SITE_FNS.filter(n => {
      const now = tryFn(js, n);
      if (!now) return false;
      lines += (now.match(OPS_LINE) || []).length;
      return now.replace(OPS_LINE, '') === tryFn(FROZEN, n);
    });
    t.ok(label + ': with their Operations-only lines taken out (12 that ask, and Approve, plus the 2 of card K7: the time boxes of the cell sheet and its Save button, plus the Commission rules link of the Setup screen), the ten functions are the frozen ones byte for byte (' + same.length + ' of 10)', same.length === 10 && lines === 15);
    t.ok(label + ': the page still has its 11 confirm(, all inside those ten functions', calls(js) === 11 && SITE_FNS.reduce((n, f) => n + calls(tryFn(js, f) || ''), 0) === 11);
  }
  jobs.push(async () => {
    let n = 0, same = 0;
    for (const s of SITES) {
      for (const ok of [true, false]) {
        const runs = [];
        for (const frozen of [false, true]) {
          const w = world({ ops: false, frozen });
          w.ok = ok;
          w.answer = s.answer;
          try { await s.tap(w); } catch (e) { runs.push('threw ' + e.message); continue; }
          await flush();
          runs.push(JSON.stringify([w.confirms, w.calls, w.toasts, w.loads, w.closed, w.sheets.length]));
        }
        n++;
        if (runs[0] === runs[1] && runs[0].indexOf('threw') === -1) same++;
        else t.ok(label + ': Apps Script, ' + s.key + ' (OK ' + ok + ') behaves as before', false);
      }
      const w = world({ ops: false });
      w.ok = true;
      w.answer = s.answer;
      await s.tap(w);
      await flush();
      if (s.said) t.eq(label + ': Apps Script, ' + s.key + ': the browser\'s box, as before', w.confirms, [s.said]);
      else t.eq(label + ': Apps Script, ' + s.key + ': no box, as before', w.confirms, []);
    }
    t.ok(label + ': Apps Script: every site, answered OK and Cancel, asks the same and sends the same calls as the frozen copy (' + same + ' of ' + n + ')', n === 24 && same === n);
  });

  // ── 2. No confirm( is reachable in the Operations app ──
  {
    const body = js.replace(/\/\/[^\n]*/g, '');
    let reachable = 0;
    const re = /[^\w.]confirm\(/g;
    let m;
    while ((m = re.exec(body))) {
      // The handler that holds it: back to the nearest arrow or function opening at the start of a line.
      const before = body.slice(0, m.index);
      const start = Math.max(before.lastIndexOf('=> {\n'), before.lastIndexOf(') {\n'));
      if (start === -1 || !/\n[ \t]*if \(isOpsApp_\(\)\) return ask[A-Za-z]+_\(/.test(body.slice(start, m.index))) reachable++;
    }
    t.eq(label + ': scan: every confirm( of the page is after its handler\'s "if (isOpsApp_()) return ask..." line: none is reachable in the Operations app', reachable, 0);
  }

  // ── 3. The Operations app: each site, through the page's own code ──
  jobs.push(async () => {
    for (const s of SITES) {
      const reasonText = '  Paid the wrong week  ';
      const expectCall = s.reason ? (s.reasonInInput ? [s.call[0], s.call[1], Object.assign({}, s.call[2], { reason: 'Paid the wrong week' })] : s.call.concat(['Paid the wrong week'])) : s.call;
      // Open: the sheet, nothing sent, never the browser's box.
      const w = world({ ops: true });
      w.answer = s.answer;
      let threw = null;
      try { await s.tap(w); } catch (e) { threw = e.message; }
      await flush();
      const sheet = w.sheets[w.sheets.length - 1] || {};
      const go = w.el('confirmGo');
      t.ok(label + ': ' + s.key + ': the tap opens the app\'s sheet, not the browser\'s box, and sends nothing', !threw && w.confirms.length === 0 && w.calls.length === 0 && /id="confirmGo"/.test(sheet.actionsHTML || ''));
      const words = (sheet.title || '') + ' ' + (sheet.bodyHTML || '');
      const missingWords = s.words.filter(x => words.indexOf(x) === -1 && words.indexOf(x.replace(/'/g, '&#39;')) === -1);
      t.ok(label + ': ' + s.key + ': the sheet says what will happen, in plain words' + (missingWords.length ? ' (missing: ' + missingWords.join(' | ') + ')' : ''), missingWords.length === 0);
      const acts = sheet.actionsHTML || '';
      const goHTML = '<button type="button" class="sheet-submit' + (s.danger ? ' confirm-danger' : '') + '" id="confirmGo">' + s.action.replace(/&/g, '&amp;') + '</button>';
      t.ok(label + ': ' + s.key + ': Cancel is the sheet\'s own Cancel, then the action in its own words ("' + s.action + '")' + (s.danger ? ', in red' : ''),
        /^<button type="button" class="sheet-cancel" onclick="closeSheet\(\)">(Cancel|Keep it)<\/button>/.test(acts) && acts.slice(acts.indexOf('</button>') + 9) === goHTML);
      w.shown.forEach(f => f());
      t.ok(label + ': ' + s.key + ': the action button is never the default focus' + (s.reason ? '; the reason field is' : ''), go.focused === 0 && !/autofocus/.test(sheet.actionsHTML || '') && (!s.reason || w.el('confirmReason').focused > 0));
      t.ok(label + ': ' + s.key + ': ' + (s.reason ? 'a reason is asked (3 to 300 characters)' : 'no reason is asked'), s.reason === /id="confirmReason"/.test(sheet.bodyHTML || ''));
      // Cancel sends nothing: the sheet's own Cancel is closeSheet(), and nothing else ran.
      t.ok(label + ': ' + s.key + ': Cancel sends nothing', w.calls.length === 0 && w.loads.length === 0);
      // The action, with a reason where one is asked.
      if (s.reason) w.el('confirmReason').value = reasonText;
      if (typeof go.onclick === 'function') await go.onclick();
      await flush();
      t.eq(label + ': ' + s.key + ': the action sends exactly the old call' + (s.reason ? ' plus the reason' : ''), w.calls, [expectCall]);
      t.ok(label + ': ' + s.key + ': then the sheet closes, a toast says it ("' + s.toast + '") and the screen loads again', w.closed === 1 && w.toasts.length === 1 && w.toasts[0][0] === s.toast && w.loads.some(l => l[0] === s.reload));
    }
  });

  // ── 4. The reason field's refusals, in the page, and double taps ──
  jobs.push(async () => {
    const undo = SITES.find(s => s.key === 'undo a payment');
    const refusals = [['', LENGTH], ['ab', LENGTH], ['   ', LENGTH], ['y'.repeat(301), LENGTH], ['a' + EMOJI, LENGTH], ['one\ttwo', CONTROL], [EMOJI.repeat(301), LENGTH]];
    for (const [text, words] of refusals) {
      const w = world({ ops: true });
      await undo.tap(w);
      w.el('confirmReason').value = text;
      await w.el('confirmGo').onclick();
      await flush();
      t.ok(label + ': undo: the reason ' + JSON.stringify(text.length > 12 ? text.slice(0, 6) + '...(' + Array.from(text).length + ')' : text) + ' is refused in the page ("' + words + '") and nothing is sent', w.calls.length === 0 && w.el('confirmErr').textContent === words && w.closed === 0);
    }
    for (const text of ['ab' + EMOJI, EMOJI.repeat(300), 'y'.repeat(300)]) {
      const w = world({ ops: true });
      await undo.tap(w);
      w.el('confirmReason').value = text;
      await w.el('confirmGo').onclick();
      await flush();
      t.ok(label + ': undo: a reason of ' + Array.from(text).length + ' characters (' + text.length + ' UTF-16 units) is sent', w.calls.length === 1 && w.calls[0][3] === text);
    }
    // A double tap on the action sends one call (pay, undo, void).
    for (const key of ['pay shifts', 'undo a payment', 'void a cash handover']) {
      const s = SITES.find(x => x.key === key);
      const w = world({ ops: true });
      let release;
      await s.tap(w);
      w.hold = new Promise(r => { release = r; });
      if (s.reason) w.el('confirmReason').value = 'Paid the wrong week';
      const first = w.el('confirmGo').onclick();
      const second = w.el('confirmGo').onclick();
      await flush();
      const sent = w.calls.length;
      release(s.answer || {});
      await Promise.all([first, second]);
      await flush();
      t.ok(label + ': ' + key + ': two taps on the action send one call, and say it once', sent === 1 && w.calls.length === 1 && w.toasts.length === 1);
    }
    // A refusal from the server stays in the sheet, and the action can be tapped again.
    {
      const w = world({ ops: true });
      await undo.tap(w);
      w.hold = Promise.reject(new Error('Payment not found: P_42'));
      w.hold.catch(() => {});
      w.el('confirmReason').value = 'Paid the wrong week';
      await w.el('confirmGo').onclick();
      await flush();
      t.ok(label + ': undo: the server\'s refusal is said in the sheet, the sheet stays, the button works again', w.el('confirmErr').textContent === 'Payment not found: P_42' && w.closed === 0 && w.el('confirmGo').disabled === false && w.toasts.length === 0);
    }
    // Hostile text from the server is escaped on the sheet.
    {
      const w = world({ ops: true });
      w.run('renderHistoryTab')([Object.assign({}, PAYMENTS[0], { staffName: HOSTILE, method: HOSTILE })]);
      await w.view('view-history', '[data-undo]')[0].onclick();
      const sh = w.sheets[w.sheets.length - 1] || {};
      t.ok(label + ': hostile text is escaped on the sheet', (sh.bodyHTML || '').indexOf('<img') === -1 && (sh.bodyHTML || '').indexOf('&lt;img src=x') !== -1);
    }
  });

  // ── 5. Commission Approve and Cancel on a phone ──
  {
    const css = (/<style>([\s\S]*?)<\/style>/.exec(fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'Index.html'), 'utf8')) || [])[1] || '';
    t.ok(label + ': Approve and Cancel are 8 px apart and 44 px high in the Operations app', /html\.ops-app \.proposed-actions \{ gap: 8px; \}/.test(css) && /html\.ops-app :is\(button,[^)]*\) \{ min-height: 44px; min-width: 44px; \}/.test(css));
    t.ok(label + ': the red action button and the sheet\'s facts are styled under html.ops-app only, 12 px or more', /html\.ops-app \.sheet-submit\.confirm-danger \{[^}]*background: #b91c1c/.test(css) && !/(^|\n)\s*\.confirm-/.test(css));
  }
});

(async () => {
  for (const j of jobs) await j();
  t.done();
})().catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exitCode = 1; });
