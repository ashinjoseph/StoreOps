// ============================================================
//  ui-errors — a failed call is never a code on the screen (card R3, review item A9)
// ============================================================
//  When the session had ended and a cashier pressed Close shift, the page toasted "rpcCloseShift:
//  NOT_LOGGED_IN", kept the sheet, failed every retry, and leaving the sheet lost the figures. In the
//  Operations app there is now ONE path for a failed call (call() -> failedCall_):
//    - NOT_LOGGED_IN during a write from an open sheet: the sign-in form opens over the sheet (the sheet is
//      not touched, so every typed value stays); the SAME person signing in has the very same call sent
//      again, with the new token; a DIFFERENT person is signed in as themselves, the sheet closes, the kept
//      values are discarded and they are told; "Not now" keeps the sheet and says so.
//    - NOT_LOGGED_IN anywhere else: the sign-in page, once.
//    - NETWORK_ERROR, SERVER_ERROR, FORBIDDEN and any other code: plain words; the sheet and its values
//      stay and the button is enabled again.
//  Inside Apps Script (its transport has no NETWORK_ERROR and its codes were not proven the same) call()
//  is exactly what it was: the message goes through as it came.
// ============================================================
const vm = require('vm');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('A failed call: plain words, the sheet and its figures kept, sign in again in place');

const NEEDED = ['esc', 'money', 'moneyInput', 'wireMoneyInputs', 'isOpsApp_', 'isReadMethod_', 'call', 'rpcCodeOf_', 'plainRpcMessage_', 'sheetIsOpen_', 'handleRpcError', 'closeShiftForm', 'tillCloseHTML_', 'deviceTokensKept_', 'deviceTokenFor_', 'keepDeviceToken_', 'opsHidePin_'];   // opsHidePin_ (card S3): the in-place sign-in hides its PIN box
const ASYNC = ['failedCall_', 'signInAgainInPlace_'];
const tick = () => new Promise(r => setImmediate(r));
const jobs = [];

H.uiScripts().forEach(([label, js]) => {
  // (the sections are announced when each copy of the page is run, one after the other)
  const lifted = 'let reauthPending_ = null;\n' + NEEDED.map(n => H.fnSource(js, n)).join('\n\n') + '\n' + ASYNC.map(n => 'async ' + H.fnSource(js, n)).join('\n');

  function world(opts) {
    let dom = DOM.fromHTML('');
    let shown = false;
    const sheetEl = { classList: { contains: c => c === 'show' && shown } };
    const body = { children: [], appendChild(n) { body.children.push(n); n._attached = true; } };
    const makeEl = () => {
      const n = { style: {}, _html: '', _dom: DOM.fromHTML(''), setAttribute() {}, remove() { body.children = body.children.filter(x => x !== n); n._attached = false; },
        querySelector(sel) { return n._dom.get(sel.replace(/^#/, '')); } };
      Object.defineProperty(n, 'innerHTML', { get: () => n._html, set: h => { n._html = h; n._dom = DOM.fromHTML(h); Object.keys(n._dom.nodes).forEach(id => { n._dom.nodes[id].setAttribute = () => {}; }); } });
      return n;
    };
    const answers = opts.answers.slice();
    const w = {
      console: { log() {}, error() {}, warn() {} }, Intl, Date, Math, Number, String, JSON, isNaN, Promise, parseFloat, Object, Array, Map, Error,
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {},
      state: { token: 'tok', me: { staffId: 'S_003', name: 'Cleo Marsh', role: 'employee' }, lotto: null, cardSplit: { vape: true } },
      rpcCache: new Map(), TTL_LIVE: 60000, calls: [], toasts: [], sheets: [], closed: 0, left: 0, entered: 0, stored: {},
      $: id => (id === 'sheet' ? sheetEl : dom.$(id)), dom: () => dom, body,
      document: { body, createElement: makeEl, documentElement: { classList: { add() {} } } },
      localStorage: { getItem: k => (k in w.stored ? w.stored[k] : null), setItem: (k, v) => { w.stored[k] = v; }, removeItem: k => { delete w.stored[k]; } },
      haptic() {}, setTimeout: fn => { fn(); return 1; },
      openSheet: spec => { shown = true; w.sheets.push(spec); dom = DOM.fromHTML(String(spec.bodyHTML) + String(spec.actionsHTML || '')); },
      closeSheet: () => { shown = false; w.closed++; },
      toast: (m, k) => w.toasts.push([m, k]),
      leaveApp: () => { w.left++; w.state.token = null; w.state.me = null; },
      enterApp: () => { w.entered++; },
      loadShiftTab: () => {}, TTL: 0,
      cachedCall: () => Promise.resolve({ cards: [{ company: 'vape', state: 'open_by_me', expectedFloat: 100, detail: { openingFloat: 100 } }] }),
    };
    w.sheetShown = () => shown;
    // The page's own transport, scripted: each call takes the next answer.
    const run = (success, failure) => new Proxy({}, { get: (_, name) => {
      if (name === 'withSuccessHandler') return fn => run(fn, failure);
      if (name === 'withFailureHandler') return fn => run(success, fn);
      return (...args) => {
        w.calls.push([name, ...args]);
        // Card P5-03: the vape sheet asks the till first; these checks are about the typed close, so the till's
        // link reads as switched off and the scripted answers are kept for the calls they are written for.
        if (name === 'rpcGetTillClose') { Promise.resolve().then(() => success && success({ state: 'off', message: '', figures: null })); return; }
        const a = answers.length ? answers.shift() : { ok: true, result: {} };
        const ans = typeof a === 'function' ? a(name, args) : a;
        Promise.resolve().then(() => { if (ans.ok) success && success(ans.result); else failure && failure(new Error(ans.message)); });
      };
    } });
    w.google = { script: { run: run(null, null) } };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    return w;
  }

  const FIGS = d => { d.type('closeCash', '150'); d.type('closeCredit', '60'); d.type('closeDebit', '40'); d.type('closeMiscCash', '5'); d.type('closeCount', '210'); d.get('closeMiscNotes').value = 'bag'; };
  const SAME = { ok: true, result: { success: true, token: 'tok2', staffId: 'S_003', name: 'Cleo Marsh', role: 'employee' } };
  const STAFF = { ok: true, result: { success: true, staff: [{ name: 'Cleo Marsh' }, { name: 'Sam Patel' }] } };
  const gone = { ok: false, message: 'rpcCloseShift: NOT_LOGGED_IN' };
  const overlay = w => w.body.children[0] || null;
  const open = w => { vm.runInContext('closeShiftForm', w)('VAP-1', 'vape', 100); const d = w.dom(); FIGS(d); return d; };
  const figures = d => ['closeCash', 'closeCredit', 'closeDebit', 'closeMiscCash', 'closeCount', 'closeMiscNotes'].map(i => d.get(i).value);
  const send = async (w, d) => { const p = d.get('closeSubmit').onclick(); await Promise.race([p, tick().then(tick).then(tick)]); };

  jobs.push([label, async () => {
    // ── Expired mid-close, the same person signs back in ──
    {
      const w = world({ ops: true, answers: [gone, STAFF, SAME, { ok: true, result: { variance: 0 } }] });
      const d = open(w);
      const before = figures(d);
      const p = send(w, d); // (the handler waits for the sign-in, so this resolves when the form is up)
      await p;
      const o = overlay(w);
      t.ok('expired mid-close: the sign-in form is over the sheet, nobody is sent to the sign-in page, and no toast shows a code', !!o && w.left === 0 && w.toasts.length === 0 && w.sheetShown() && o.innerHTML.indexOf('Your session has ended') !== -1);
      t.eq('the sheet\'s typed values are all still there', figures(d), before);
      t.ok('and the sign-in form names the person who was signed in', o.innerHTML.indexOf('Cleo Marsh') !== -1 && !/NOT_LOGGED_IN/.test(o.innerHTML));
      o._dom.get('reauthPin').value = '3333';
      o._dom.get('reauthName').value = 'Cleo Marsh';
      await o._dom.get('reauthGo').onclick();
      await tick(); await tick();
      const closes = w.calls.filter(c => c[0] === 'rpcCloseShift');
      t.ok('same person: the very same close is sent again with the new token, and the figures are the ones typed', closes.length === 2 && closes[1][1] === 'tok2' && JSON.stringify(closes[1].slice(2)) === JSON.stringify(closes[0].slice(2)));
      t.ok('and it worked: the sheet closes, the person is told, nothing was lost, the form is gone', w.closed === 1 && w.toasts.some(x => /VAPE closed · variance \$0\.00/.test(x[0])) && !o._attached && w.body.children.length === 0);
      t.ok('the new sign-in is kept (token and person) for the rest of the session', w.state.token === 'tok2' && w.stored.storeops_token === 'tok2' && JSON.parse(w.stored.storeops_me).staffId === 'S_003' && w.left === 0);
      t.eq('the calls, in order', w.calls.map(c => c[0]).filter(n => n !== 'rpcGetTillClose'), ['rpcCloseShift', 'rpcGetActiveStaffForLogin', 'rpcLogin', 'rpcCloseShift', 'rpcReconcileDay']);
    }

    // ── The sign-in over the sheet is a known phone's sign-in too (cards R1 and R3 together) ──
    //  A cashier whose name a stranger has locked must still get back in mid-close from their own phone: the
    //  form sends this phone's device token for the name, keeps the new one, and never puts it in the session.
    {
      const KEPT = 'd'.repeat(64), NEXT = 'e'.repeat(64);
      const same = { ok: true, result: { success: true, token: 'tok2', staffId: 'S_003', name: 'Cleo Marsh', role: 'employee', deviceToken: NEXT } };
      const w = world({ ops: true, answers: [gone, STAFF, same, { ok: true, result: { variance: 0 } }] });
      w.stored.storeops_devices = JSON.stringify({ 'Cleo Marsh': KEPT });
      const d = open(w);
      await send(w, d);
      const o = overlay(w);
      o._dom.get('reauthPin').value = '3333';
      o._dom.get('reauthName').value = 'Cleo Marsh';
      await o._dom.get('reauthGo').onclick();
      await tick(); await tick();
      const login = w.calls.find(c => c[0] === 'rpcLogin');
      t.eq('the sign-in over the sheet sends this phone\'s device token for the name', login && login.slice(1), ['Cleo Marsh', '3333', { deviceToken: KEPT }]);
      t.eq('the new device token is kept for the name', JSON.parse(w.stored.storeops_devices), { 'Cleo Marsh': NEXT });
      t.ok('and it is never put into the session or the remembered person', !('deviceToken' in w.state.me) && w.stored.storeops_me.indexOf(NEXT) === -1 && w.stored.storeops_me.indexOf('deviceToken') === -1);
    }

    // ── A wrong PIN keeps the form; then the right one works ──
    {
      const w = world({ ops: true, answers: [gone, STAFF, { ok: true, result: { success: false, error: 'Wrong PIN' } }, SAME, { ok: true, result: { variance: 3 } }] });
      const d = open(w);
      await send(w, d);
      const o = overlay(w);
      o._dom.get('reauthPin').value = '9999'; o._dom.get('reauthName').value = 'Cleo Marsh';
      await o._dom.get('reauthGo').onclick();
      t.ok('a wrong PIN: the form stays with the server\'s words, the sheet is untouched', overlay(w) === o && /Wrong PIN/.test(o._dom.get('reauthErr').textContent) && w.sheetShown() && o._dom.get('reauthGo').disabled === false);
      o._dom.get('reauthPin').value = '3333';
      await o._dom.get('reauthGo').onclick();
      await tick(); await tick();
      t.ok('then the right one finishes the close', w.closed === 1 && w.calls.filter(c => c[0] === 'rpcCloseShift').length === 2);
    }

    // ── A different person signs in ──
    {
      const w = world({ ops: true, answers: [gone, STAFF, { ok: true, result: { success: true, token: 'tokS', staffId: 'S_005', name: 'Sam Patel', role: 'employee' } }] });
      const d = open(w);
      await send(w, d);
      const o = overlay(w);
      o._dom.get('reauthPin').value = '5555'; o._dom.get('reauthName').value = 'Sam Patel';
      await o._dom.get('reauthGo').onclick();
      await tick(); await tick();
      t.ok('a different person: nothing is sent again, the sheet is closed, the typed values are not kept', w.calls.filter(c => c[0] === 'rpcCloseShift').length === 1 && w.closed === 1 && !w.sheetShown() && w.body.children.length === 0);
      t.ok('they are signed in as themselves (token, person, the app entered fresh)', w.state.token === 'tokS' && w.state.me.name === 'Sam Patel' && w.stored.storeops_token === 'tokS' && w.entered === 1);
      t.ok('and told, in words naming both', w.toasts.some(x => x[0] === 'Signed in as Sam Patel. What Cleo Marsh had typed was not saved and has been discarded.'));
    }

    // ── "Not now" ──
    {
      const w = world({ ops: true, answers: [gone, STAFF, { ok: true, result: { variance: 0 } }] });
      const d = open(w);
      const before = figures(d);
      await send(w, d);
      await overlay(w)._dom.get('reauthCancel').onclick();
      await tick();
      t.ok('"Not now": the sheet stays with its values, the button is back, and the person is told in words', w.sheetShown() && JSON.stringify(figures(d)) === JSON.stringify(before) && d.get('closeSubmit').disabled === false && d.get('closeSubmit').textContent === 'Close shift' &&
        w.toasts.length === 1 && w.toasts[0][0] === 'Your session has ended. Sign in again to save this.' && w.body.children.length === 0 && w.left === 0);
    }

    // ── The network is down / a server error / forbidden / anything else ──
    const words = [
      ['rpcCloseShift: NETWORK_ERROR', 'NETWORK_ERROR', 'Could not reach the server. Your figures are still here: try again.'],
      ['NETWORK_ERROR', 'NETWORK_ERROR', 'Could not reach the server. Your figures are still here: try again.'],
      ['SERVER_ERROR', 'SERVER_ERROR', 'The server hit a problem and did not save this. Your figures are still here: try again.'],
      ['rpcCloseShift: FORBIDDEN: only the cashier who opened, or an admin/manager, can close this shift', 'FORBIDDEN', 'You are not allowed to do that.'],
      ['FORBIDDEN: can only open your own shift', 'FORBIDDEN', 'You are not allowed to do that.'],
      ['NOT_FOUND', 'NOT_FOUND', 'Something went wrong talking to the server. Your figures are still here: try again.'],
      ['BAD_REQUEST', 'BAD_REQUEST', 'Something went wrong talking to the server. Your figures are still here: try again.'],
    ];
    for (const [raw, , expected] of words) {
      const w = world({ ops: true, answers: [{ ok: false, message: raw }, { ok: true, result: { variance: 0 } }] });
      const d = open(w);
      const before = figures(d);
      await send(w, d);
      t.ok('"' + raw.slice(0, 40) + '": the toast says "' + expected.slice(0, 44) + '…", the sheet and its values stay, the button is enabled again', w.toasts.length === 1 && w.toasts[0][0] === expected && w.toasts[0][1] === 'error' && w.sheetShown() &&
        JSON.stringify(figures(d)) === JSON.stringify(before) && d.get('closeSubmit').disabled === false && d.get('closeSubmit').textContent === 'Close shift' && w.left === 0 && w.body.children.length === 0);
      if (raw === 'NETWORK_ERROR') {
        await send(w, d);
        t.ok('and trying again works: the same figures go, the sheet closes', w.calls.filter(c => c[0] === 'rpcCloseShift').length === 2 && w.closed === 1);
      }
    }
    {
      const w = world({ ops: true, answers: [{ ok: false, message: 'rpcCloseShift: Session is not open (status: closed)' }] });
      const d = open(w);
      await send(w, d);
      t.ok('a plain server message is shown as written, without the function name in front', w.toasts[0][0] === 'Session is not open (status: closed)');
    }

    // ── Not from a sheet: the sign-in page, once ──
    {
      const w = world({ ops: true, answers: [{ ok: false, message: 'rpcGetMyShiftState: NOT_LOGGED_IN' }, { ok: false, message: 'rpcGetWeekSchedule: NOT_LOGGED_IN' }] });
      const r = vm.runInContext('call', w);
      const errs = await Promise.all([r('rpcGetMyShiftState', 'tok').catch(e => e), r('rpcGetWeekSchedule', 'tok', '2026-12-01').catch(e => e)]);
      t.ok('a read with an ended session: the sign-in page, once, with the toast it always had; no form over a sheet', w.left === 1 && w.toasts.length === 1 && w.toasts[0][0] === 'Session expired — please sign in again' && w.body.children.length === 0);
      t.ok('and the error that comes back is plain words, handled, and never shown again by handleRpcError', errs.every(e => e.message === 'Your session has ended. Please sign in again.' && e.handled === true && e.code === 'NOT_LOGGED_IN'));
      const w2 = world({ ops: true, answers: [{ ok: false, message: 'rpcSetShoppingItemBought: NOT_LOGGED_IN' }] });
      const e2 = await vm.runInContext('call', w2)('rpcSetShoppingItemBought', 'tok', 'X', true).catch(e => e);
      vm.runInContext('handleRpcError', w2)(e2, { innerHTML: '' });
      t.ok('a write with no sheet open (a tick box): the sign-in page, no form, and nothing printed twice', w2.left === 1 && w2.body.children.length === 0 && w2.toasts.length === 1);
    }

    // ── Inside Apps Script: call() is what it was ──
    {
      const w = world({ ops: false, answers: [gone] });
      const d = open(w);
      const before = figures(d);
      await send(w, d);
      t.ok('Apps Script: the message goes through as it came, no form, no sign-in page from call(), the sheet kept and the button back (as before)', w.toasts.length === 1 && w.toasts[0][0] === 'rpcCloseShift: NOT_LOGGED_IN' && w.body.children.length === 0 && w.left === 0 &&
        JSON.stringify(figures(d)) === JSON.stringify(before) && d.get('closeSubmit').disabled === false);
      const w2 = world({ ops: false, answers: [{ ok: false, message: 'NETWORK_ERROR' }] });
      const e = await vm.runInContext('call', w2)('rpcX', 'tok').catch(x => x);
      t.ok('Apps Script: any message is rejected exactly as it came', e.message === 'NETWORK_ERROR' && !('code' in e) && !('handled' in e));
      const w3 = world({ ops: false, answers: [] });
      let handled = null;
      vm.runInContext('toast = function (m, k) { this.toasts.push([m, k]); }; leaveApp = function () { this.left++; };', w3);
      vm.runInContext('handleRpcError', w3)(new Error('rpcX: NOT_LOGGED_IN'), null);
      handled = w3.left === 1 && w3.toasts[0][0] === 'Session expired — please sign in again';
      t.ok('Apps Script: handleRpcError still sends the person to sign in', handled);
    }
  }]);
});

(async () => { for (const [label, job] of jobs) { t.section('Against ' + label); await job(); } t.done(); })();
