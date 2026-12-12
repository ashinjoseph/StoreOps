// ============================================================
//  ui-close-for — a manager or admin can close a till someone left open (card R3, review item A6)
// ============================================================
//  On My Shift a till open by someone else used to show a disabled "In use by another" to every role. In
//  the Operations app: an employee (or any role without the right) sees "In use by <name>" and no button;
//  an admin or manager sees whose till it is and since when, and a button "Close for <name>" that opens the
//  ordinary close sheet with a line saying whose cash it is and a required reason (3 to 300 characters),
//  and sends rpcCloseTillFor. Inside Apps Script the card renders exactly as it did (frozen copy, 574e51a).
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('Close for <name>: shown to a manager or admin only; the sheet says whose cash it is and asks why');

const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'screens-before-r3.txt'), 'utf8');
const ROLES = ['admin', 'manager', 'payroll_admin', 'employee'];
const HOSTILE = '<img src=x onerror="alert(1)">';
const pending = [];
const NEEDED = ['esc', 'money', 'fmtDate', 'fmtTime', 'fmtDuration', 'isOpsApp_', 'torontoWall_', 'torontoToday_', 'sinceText_', 'overnightText_', 'withCloseFor_', 'moneyInput', 'wireMoneyInputs',
  'renderShiftCard', 'renderShiftTab', 'loadShiftTab', 'closeShiftForm', 'tillCloseHTML_', 'cacheFresh', '_ckey', 'handleRpcError'];

const card = (company, st, extra) => Object.assign({ company, state: st, authorized: true, expectedFloat: company === 'cstore' ? 250 : 100, cardSplit: true,
  detail: st === 'open_by_other' ? { staffName: 'Jordan Reyes', startTime: '2026-12-04T14:02:00.000Z' } : st === 'open_by_me' ? { sessionId: 'S1', startTime: '2026-12-05T14:00:00.000Z', openingFloat: 100 } : null }, extra || {});
const TILL = { company: 'vape', sessionId: 'VAP-20261204-S_004', staffId: 'S_004', staffName: 'Jordan Reyes', startTime: '2026-12-04T14:02:00.000Z', openingFloat: 60 };
const STATE = o => Object.assign({ today: '2026-12-05', lotto: null, cashInHand: null, todaySummary: null, recentTill: [],
  cards: [card('cstore', 'closed'), card('vape', 'open_by_other')] }, o || {});

H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lifted = NEEDED.map(n => (n === 'loadShiftTab' ? 'async ' : '') + H.fnSource(js, n)).join('\n\n');

  function world(opts) {
    const els = {};
    const el = id => els[id] || (els[id] = { id, innerHTML: '', textContent: '', value: '', style: {}, disabled: false, dataset: {}, querySelectorAll() { return []; }, querySelector() { return null; } });
    let dom = DOM.fromHTML('');
    const w = {
      console: { log() {}, error() {}, warn() {} }, Intl, Date, Math, Number, String, JSON, isNaN, Promise, parseFloat, Object, Array, Map,
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {},
      state: { token: 'tok', me: opts.role ? { role: opts.role, staffId: 'S_001' } : null, runningTimers: [], lotto: null, cardSplit: { vape: true, cstore: false } },
      rpcCache: new Map(), TTL_LIVE: 60000, calls: [], toasts: [], sheets: [], closed: 0,
      $: id => dom.$(id) || el(id), el, dom: () => dom,
      haptic() {}, setInterval() { return 1; }, setTimeout: fn => fn(), clearInterval() {}, switchTab() {}, openShiftForm() {},
      openSheet: spec => { w.sheets.push(spec); dom = DOM.fromHTML(String(spec.bodyHTML) + String(spec.actionsHTML || '')); },
      closeSheet: () => { w.closed++; },
      toast: (m, k) => w.toasts.push([m, k]),
      loadShiftTabAgain: 0,
      call: (method, ...args) => { w.calls.push([method, ...args]); return Promise.resolve(opts.answer ? opts.answer(method, args) : {}); },
      cachedCall: (method, args) => w.call(method, ...args),
    };
    w.window.STOREOPS_APP = opts.ops ? 'ops' : undefined;
    vm.createContext(w);
    vm.runInContext(lifted + '\nfunction loadShiftTabStub(){}', w);
    if (opts.frozen) vm.runInContext(FROZEN, w);
    return w;
  }
  const shiftHTML = (w, data) => { vm.runInContext('renderShiftTab', w)(data); return w.el('view-shift').innerHTML; };

  // ── Apps Script: the card is as it was, whatever the answer ──
  {
    const answers = [STATE(), STATE({ cards: [card('cstore', 'open_by_me'), card('vape', 'open_by_other')] }), STATE({ cards: [card('cstore', 'closed', { authorized: false }), card('vape', 'closed')] }),
      STATE({ cards: [card('cstore', 'open_by_other', { detail: { staffName: HOSTILE, startTime: '2026-12-04T14:02:00.000Z' } }), card('vape', 'open_by_other', { closeFor: TILL })] })];
    let same = 0, n = 0;
    ROLES.forEach(role => answers.forEach(a => { n++; if (shiftHTML(world({ ops: false, role }), a) === shiftHTML(world({ ops: false, role, frozen: true }), a) && shiftHTML(world({ ops: false, role }), a).length > 300) same++; }));
    t.ok('Apps Script: My Shift renders byte for byte as the frozen copy, every role and every state, even given a closeFor (' + same + ' of ' + n + ')', same === n);
    t.ok('Apps Script: the card says "In use by another" and has no Close for button', /In use by another<\/button>/.test(shiftHTML(world({ ops: false, role: 'admin' }), STATE())) && shiftHTML(world({ ops: false, role: 'admin' }), STATE({ cards: [card('vape', 'open_by_other', { closeFor: TILL })] })).indexOf('Close for') === -1);
  }

  // ── Operations app: the card ──
  {
    const h = shiftHTML(world({ ops: true, role: 'employee' }), STATE());
    t.ok('an employee sees the name and the day and time, and "In use by Jordan Reyes", disabled, with no button', /Open by:<\/strong> Jordan Reyes/.test(h) && /Since:<\/strong> Fri, Dec 4, 9:02 AM|Since:<\/strong> Fri, Dec 4/.test(h) && /<button class="card-btn card-btn-disabled" disabled>In use by Jordan Reyes<\/button>/.test(h) && h.indexOf('close-for') === -1 && h.indexOf('Close for') === -1);
    const withBtn = STATE({ cards: [card('cstore', 'closed'), card('vape', 'open_by_other', { closeFor: TILL })] });
    const m = shiftHTML(world({ ops: true, role: 'manager' }), withBtn);
    t.ok('a manager or admin given the session sees "Close for Jordan Reyes", with the till and session in the button', /<button class="card-btn card-btn-close" data-action="close-for" data-company="vape" data-session-id="VAP-20261204-S_004" data-for-name="Jordan Reyes" data-opening-float="60" data-expected="100">Close for Jordan Reyes<\/button>/.test(m));
    t.ok('the owner of a till that is open today reads "today, <time>", one from another day reads the day', /Since:<\/strong> today, /.test(shiftHTML(world({ ops: true, role: 'manager', now: 0 }), (() => { const d = STATE({ cards: [card('vape', 'open_by_other', { closeFor: TILL, detail: { staffName: 'Jordan Reyes', startTime: new Date().toISOString() } })] }); return d; })())));
    const hostile = shiftHTML(world({ ops: true, role: 'admin' }), STATE({ cards: [card('vape', 'open_by_other', { detail: { staffName: HOSTILE, startTime: '2026-12-04T14:02:00.000Z' }, closeFor: Object.assign({}, TILL, { staffName: HOSTILE }) })] }));
    t.ok('a hostile name is escaped everywhere on the card', hostile.indexOf(HOSTILE) === -1 && hostile.indexOf('&lt;img src=x') !== -1);
  }

  // ── Operations app: who is asked ──
  {
    const rows = [];
    ROLES.forEach(role => [true, false].forEach(ops => {
      const w = world({ ops, role, answer: m => (m === 'rpcGetMyShiftState' ? STATE() : m === 'rpcGetOpenTillsToClose' ? [TILL] : {}) });
      vm.runInContext('renderShiftTab = function (d) { this.last = d; }', w);
      return vm.runInContext('loadShiftTab', w)().then(() => rows.push([role, ops, w.calls.some(c => c[0] === 'rpcGetOpenTillsToClose'), !!(w.last && w.last.cards[1].closeFor)]));
    }));
    pending.push(Promise.resolve().then(() => new Promise(r => setImmediate(r))).then(() => {
      const askedBy = rows.filter(r => r[2]).map(r => r[0] + (r[1] ? ' (Operations app)' : ' (Apps Script)'));
      t.eq('only an admin or manager in the Operations app asks which session it is, and only then does the card get the button', askedBy.sort(), ['admin (Operations app)', 'manager (Operations app)']);
      t.ok('and every role that does not ask gets no closeFor on the card', rows.filter(r => !r[2]).every(r => r[3] === false) && rows.filter(r => r[2]).every(r => r[3] === true));
    }));
    // The question failing leaves the card as an employee sees it.
    const w = world({ ops: true, role: 'manager', answer: m => { if (m === 'rpcGetOpenTillsToClose') throw new Error('FORBIDDEN'); return STATE(); } });
    vm.runInContext('renderShiftTab = function (d) { this.last = d; }', w);
    pending.push(vm.runInContext('loadShiftTab', w)().then(() => t.ok('if the answer cannot be had, the card has no button (and no error)', w.last && !w.last.cards[1].closeFor && w.toasts.length === 0)));
    // Not asked when no till is held by someone else.
    const w2 = world({ ops: true, role: 'admin', answer: m => (m === 'rpcGetMyShiftState' ? STATE({ cards: [card('cstore', 'closed'), card('vape', 'open_by_me')] }) : []) });
    vm.runInContext('renderShiftTab = function (d) { this.last = d; }', w2);
    pending.push(vm.runInContext('loadShiftTab', w2)().then(() => t.ok('nobody else holds a till: nothing more is asked', !w2.calls.some(c => c[0] === 'rpcGetOpenTillsToClose'))));
  }

  // ── The close sheet ──
  {
    const open = (opts, forOther) => {
      const w = world({ ops: opts.ops !== false, role: 'manager', answer: m => (m === 'rpcGetMyShiftState' ? STATE() : { variance: 0 }) });
      vm.runInContext('closeShiftForm', w)(forOther ? TILL.sessionId : 'MINE', 'vape', 100, forOther);
      return w;
    };
    const own = open({}, null);
    t.ok('an ordinary close sheet has no "closing for" line and no reason field', !own.dom().has('closeForNote') && !own.dom().has('closeReason'));
    const other = open({}, { forName: 'Jordan Reyes', openingFloat: 60 });
    const note = /id="closeForNote"[^>]*>([^<]*)</.exec(other.sheets[0].bodyHTML);
    t.eq('the sheet says whose till it is and whose cash it is, in the owner\'s words', note && note[1], 'You are closing Jordan Reyes\'s till. The cash counted is recorded against Jordan Reyes.');
    t.ok('and asks for a reason of 3 to 300 characters (max 300 on the field)', other.dom().has('closeReason') && /id="closeReason" maxlength="300"/.test(other.sheets[0].bodyHTML));
    const esc = open({}, { forName: HOSTILE, openingFloat: 0 });
    t.ok('the name in that line is escaped', esc.sheets[0].bodyHTML.indexOf(HOSTILE) === -1);

    pending.push((async () => {
      const w = open({}, { forName: 'Jordan Reyes', openingFloat: 60 });
      const d = w.dom();
      d.type('closeCash', '150'); d.type('closeCredit', '60'); d.type('closeDebit', '40'); d.type('closeCount', '210');
      await new Promise(r => setImmediate(r));
      d.fire(d.get('closeCount'), 'input');
      t.eq('the expected cash starts from the opening float the till was opened with (60 + 150)', d.get('sumExpected').textContent, '$210.00');
      // No reason, a two-letter one and a 301-character one: nothing is sent.
      for (const reason of ['', '  ', 'ab', 'x'.repeat(301)]) {
        d.get('closeReason').value = reason;
        await d.get('closeSubmit').onclick();
      }
      t.ok('no reason, a blank, 2 characters or 301: nothing is sent, and the toast says why', !w.calls.some(c => c[0] === 'rpcCloseTillFor' || c[0] === 'rpcCloseShift') && w.toasts.length === 4 && w.toasts.every(x => /why you are closing it: 3 to 300/.test(x[0])) && d.get('closeSubmit').disabled === false);
      d.get('closeReason').value = '  went home sick  ';
      await d.get('closeSubmit').onclick();
      const sent = w.calls.filter(c => c[0] === 'rpcCloseTillFor');
      t.ok('with a reason: rpcCloseTillFor, the session token, the session, the reason trimmed, and every figure of the close', sent.length === 1 && sent[0][1] === 'tok' && sent[0][2].sessionId === TILL.sessionId && sent[0][2].reason === 'went home sick' && sent[0][2].cashSales === 150 && sent[0][2].creditCardSales === 60 && sent[0][2].debitCardSales === 40 && sent[0][2].physicalCount === 210);
      t.ok('and it is not the ordinary close', !w.calls.some(c => c[0] === 'rpcCloseShift') && w.closed === 1);
      t.ok('the toast names who it was closed for', w.toasts.some(x => /VAPE closed for Jordan Reyes · variance \$0\.00/.test(x[0])));

      // An ordinary close is exactly what it was: rpcCloseShift, no reason key.
      const m = open({}, null);
      const md = m.dom();
      md.type('closeCash', '150'); md.type('closeCredit', '60'); md.type('closeDebit', '40'); md.type('closeCount', '210');
      await md.get('closeSubmit').onclick();
      const mine = m.calls.filter(c => c[0] === 'rpcCloseShift');
      t.ok('an ordinary close sends rpcCloseShift with no reason', mine.length === 1 && !('reason' in mine[0][2]) && !m.calls.some(c => c[0] === 'rpcCloseTillFor'));
      t.ok('and the toast is the one it always was', m.toasts.some(x => x[0] === '✓ VAPE closed · variance $0.00'));
    })());
  }
});

Promise.all(pending).then(() => t.done());
