// ============================================================
//  ui-till-close — the vape close reads the till's own close (card P5-03)
// ============================================================
//  In the Operations app the vape close sheet asks the till (rpcGetTillClose) and, when the till's shift is
//  closed and counted, shows its figures to the cent with one button, "Close with the till's figures", which
//  sends rpcCloseFromTill with the session and the till shift shown. Every other answer is the server's words
//  with "Ask the till again"; the link switched off shows nothing. The typed form stays below in every case.
//  Apps Script, and the cstore sheet, are unchanged: no box, no call.
// ============================================================
const vm = require('vm');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('The vape close from the till: the till\'s figures, one tap, the typed form kept');

const HOSTILE = '<img src=x onerror="alert(1)">';
const NEEDED = ['esc', 'money', 'fmtDate', 'isOpsApp_', 'moneyInput', 'wireMoneyInputs', 'closeShiftForm', 'tillCloseHTML_'];
const READY = {
  state: 'ready',
  message: 'Closed on the till at 11:01 p.m.: counted $190.00, expected $184.15.',
  figures: { shiftId: '22222222-bbbb-4bbb-8bbb-000000000001', zNumber: 76, register: 'T1', openedAt: '2026-11-26T14:05:00.000Z', closedAt: '2026-11-27T04:01:00.000Z', openedBy: 'Maya Chen',
    floatCents: 6000, cashCents: 10415, creditCents: 11610, debitCents: 14381, doorCashOrders: 1, doorCashCents: 2000, expectedCents: 18415, countedCents: 19000, varianceCents: 585, etransferCents: 0, note: null, correctedAt: null },
};
const pending = [];
const tick = () => new Promise(r => setImmediate(r));

H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lifted = NEEDED.map(n => H.fnSource(js, n)).join('\n\n');

  function world(opts) {
    const els = {};
    const el = id => els[id] || (els[id] = { id, innerHTML: '', textContent: '', value: '', style: {}, disabled: false, dataset: {}, focus() {}, querySelectorAll() { return []; }, querySelector() { return null; } });
    let dom = DOM.fromHTML('');
    // The box redraws itself (innerHTML); an id inside it is found in its current HTML.
    const inner = new Map();
    const fromBox = id => {
      const box = dom.$('tillCloseBox');
      if (!box || !new RegExp('id="' + id + '"').test(String(box.innerHTML))) return null;
      const key = String(box.innerHTML);
      if (!inner.has(key)) inner.set(key, DOM.fromHTML(key));
      return inner.get(key).$(id);
    };
    const answers = opts.answers || {};
    const w = {
      console: { log() {}, error() {}, warn() {} }, Intl, Date, Math, Number, String, JSON, isNaN, Promise, parseFloat, Object, Array, Map, RegExp,
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {},
      state: { token: 'tok', me: { role: opts.role || 'employee', staffId: 'S_004' }, lotto: null, cardSplit: { vape: true, cstore: false } },
      TTL_LIVE: 60000, calls: [], toasts: [], sheets: [], closed: 0, reloaded: 0,
      $: id => fromBox(id) || dom.$(id) || el(id),
      haptic() {}, setTimeout: fn => fn(), loadShiftTab: () => { w.reloaded++; },
      notSentToast_() {},
      openSheet: spec => { w.sheets.push(spec); dom = DOM.fromHTML(String(spec.bodyHTML) + String(spec.actionsHTML || '')); },
      closeSheet: () => { w.closed++; },
      toast: (m, k) => w.toasts.push([m, k]),
      call: (method, ...args) => {
        w.calls.push([method, ...args]);
        const a = answers[method];
        try {
          const v = typeof a === 'function' ? a(args, w) : a;
          return v instanceof Error ? Promise.reject(v) : Promise.resolve(v === undefined ? {} : v);
        } catch (e) { return Promise.reject(e); }
      },
      cachedCall: (method, args) => w.call(method, ...args),
      dom: () => dom,
    };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    return w;
  }
  const open = (w, company, forOther) => vm.runInContext('closeShiftForm', w)('VAP-20261126-S_004', company || 'vape', 60, forOther || undefined);
  const named = (w, m) => w.calls.filter(c => c[0] === m);

  pending.push((async () => {
    // ── Apps Script and the cstore sheet: nothing new ──
    {
      const w = world({ ops: false });
      open(w);
      await tick();
      t.ok('Apps Script: the vape sheet has no till box, asks nothing of the till, and keeps its subtitle', !/tillCloseBox/.test(w.sheets[0].bodyHTML) && named(w, 'rpcGetTillClose').length === 0 && w.sheets[0].subtitle === 'Enter sales and count cash');
      const c = world({ ops: true });
      open(c, 'cstore');
      await tick();
      t.ok('the cstore sheet in the Operations app: no till box, no call', !/tillCloseBox/.test(c.sheets[0].bodyHTML) && named(c, 'rpcGetTillClose').length === 0);
    }

    // ── Ready: the till's figures and one tap ──
    {
      const w = world({ ops: true, answers: { rpcGetTillClose: READY, rpcCloseFromTill: { variance: 5.85, counted: 190 }, rpcReconcileDay: { ready: false } } });
      open(w);
      const s = w.sheets[0];
      t.ok('the vape sheet starts by asking the till, under the usual subtitle', s.subtitle === 'Enter sales and count cash' && /Asking the till for this shift/.test(s.bodyHTML));
      t.ok('the typed form is still there, below the box', s.bodyHTML.indexOf('id="tillCloseBox"') < s.bodyHTML.indexOf('id="closeCash"') && /id="closeCount"/.test(s.bodyHTML) && /id="closeSubmit"/.test(s.actionsHTML));
      await tick();
      t.eq('it asks the till once, for this session', named(w, 'rpcGetTillClose').map(c => c.slice(1)), [['tok', { sessionId: 'VAP-20261126-S_004' }]]);
      const box = w.dom().$('tillCloseBox').innerHTML;
      const text = box.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      t.ok('the box shows the till\'s figures to the cent: cash, credit, debit, the door cash, float, expected, counted and the variance',
        /Cash sales \$104\.15/.test(text) && /Credit card sales \$116\.10/.test(text) && /Debit card sales \$143\.81/.test(text) && /Delivery cash at the door \(1 order\) \$20\.00/.test(text) &&
        /Float \$60\.00/.test(text) && /Expected cash \$184\.15/.test(text) && /Counted on the till \$190\.00/.test(text) && /Variance \+\$5\.85/.test(text));
      t.ok('no e-transfer row when the till took none', !/E-transfer/.test(text));
      const et = vm.runInContext('tillCloseHTML_', w)(Object.assign({}, READY, { figures: Object.assign({}, READY.figures, { etransferCents: 2260 }) }));
      t.ok('an e-transfer shows as its own row, said not to be in the drawer', /E-transfer \(not in the drawer\)<\/span><span[^>]*>\$22\.60/.test(et));
      t.ok('it says when the till closed, and the Z number', /Closed on the till at 11:01 p\.m\.: counted \$190\.00, expected \$184\.15\. Z 76, T1\./.test(text));
      t.eq('once the till answers, the subtitle says to close and count on the till first', w.$('sheetSubtitle').textContent, 'Close and count on the till first, then confirm here');
      t.ok('one button, and the way back to typing', /id="tillCloseGo"[^>]*>Close with the till's figures</.test(box) && /Enter the close by hand below/.test(text));
      await w.$('tillCloseGo').onclick();
      await tick();
      t.eq('the tap sends the session and the till shift shown, nothing typed', named(w, 'rpcCloseFromTill').map(c => c.slice(1)), [['tok', { sessionId: 'VAP-20261126-S_004', shiftId: READY.figures.shiftId }]]);
      t.ok('then as every close: the sheet closes, the variance is said, My Shift reloads, the day is reconciled', w.closed === 1 && w.toasts.some(x => x[0] === '✓ VAPE closed · variance $5.85') && w.reloaded === 1 && named(w, 'rpcReconcileDay').length === 1);
      t.ok('and the typed close is never sent', named(w, 'rpcCloseShift').length === 0);
    }

    // ── The link switched off: nothing shown, the typed form is the close ──
    {
      const w = world({ ops: true, answers: { rpcGetTillClose: { state: 'off', message: 'off', figures: null } } });
      open(w);
      await tick();
      t.eq('the link switched off (or not set up): the box is empty, the typed form is the close', w.dom().$('tillCloseBox').innerHTML, '');
      t.ok('and the subtitle does not send the cashier to the till', w.$('sheetSubtitle').textContent !== 'Close and count on the till first, then confirm here');
    }

    // ── The till can't be used for this close (a person not matched, a shift it can't record): the subtitle stays the usual one ──
    for (const st of ['cannot', 'not_found', 'no_store', 'unreachable', 'refused', 'bad_answer']) {
      const w = world({ ops: true, answers: { rpcGetTillClose: { state: st, message: 'Enter the close by hand.', figures: null } } });
      open(w);
      await tick();
      t.eq('a till answer that sends the cashier to the typed form (' + st + '): the subtitle is the usual one', w.$('sheetSubtitle').textContent, 'Enter sales and count cash');
    }
    {
      let n = 0;
      const w = world({ ops: true, answers: { rpcGetTillClose: () => (++n === 1 ? { state: 'till_open', message: 'Your shift is still open on the till.', figures: null } : { state: 'cannot', message: 'Enter the close by hand.', figures: null }) } });
      open(w);
      await tick();
      t.eq('a till still open: the subtitle says to close on the till first', w.$('sheetSubtitle').textContent, 'Close and count on the till first, then confirm here');
      w.$('tillCloseAgain').onclick();
      await tick();
      t.eq('asked again and now it cannot be used: the subtitle goes back to the usual one', w.$('sheetSubtitle').textContent, 'Enter sales and count cash');
    }

    // ── Not ready: the server's words, escaped, and ask again ──
    {
      let n = 0;
      const w = world({ ops: true, answers: { rpcGetTillClose: () => (++n === 1 ? { state: 'till_open', message: 'Your shift is still open on the till. ' + HOSTILE, figures: null } : READY) } });
      open(w);
      await tick();
      const box = w.dom().$('tillCloseBox').innerHTML;
      t.ok('a till still open: the server\'s words, escaped, with "Ask the till again" and no close button', /still open on the till/.test(box) && box.indexOf(HOSTILE) === -1 && /&lt;img/.test(box) && /id="tillCloseAgain"/.test(box) && !/tillCloseGo/.test(box));
      w.$('tillCloseAgain').onclick();
      await tick();
      t.ok('"Ask the till again" asks again, and a closed shift then offers the one tap', n === 2 && /id="tillCloseGo"/.test(w.dom().$('tillCloseBox').innerHTML));
    }
    {
      const w = world({ ops: true, answers: { rpcGetTillClose: new Error('NETWORK_ERROR: no connection') } });
      open(w);
      await tick();
      t.ok('the question itself failing: said in the box, with ask again, the typed form below', /NETWORK_ERROR: no connection/.test(w.dom().$('tillCloseBox').innerHTML) && /tillCloseAgain/.test(w.dom().$('tillCloseBox').innerHTML));
    }

    // ── Closing someone else's till: the reason first ──
    {
      const w = world({ ops: true, role: 'manager', answers: { rpcGetTillClose: READY, rpcCloseFromTill: { variance: 5.85 } } });
      open(w, 'vape', { forName: 'Jordan Reyes', openingFloat: 60 });
      await tick();
      await w.$('tillCloseGo').onclick();
      t.ok('for someone else, no reason: refused on the page, nothing sent', named(w, 'rpcCloseFromTill').length === 0 && w.toasts.some(x => /3 to 300 characters/.test(x[0])));
      w.$('closeReason').value = 'Jordan closed the till and went home';
      await w.$('tillCloseGo').onclick();
      await tick();
      t.eq('with a reason: sent with it', named(w, 'rpcCloseFromTill').map(c => c[2]), [{ sessionId: 'VAP-20261126-S_004', shiftId: READY.figures.shiftId, reason: 'Jordan closed the till and went home' }]);
    }

    // ── A refusal at the tap: said, and the till asked again ──
    {
      let asked = 0;
      const w = world({ ops: true, answers: { rpcGetTillClose: () => { asked++; return READY; }, rpcCloseFromTill: new Error('The till\'s figures changed since they were shown. Look at them again before closing.') } });
      open(w);
      await tick();
      await w.$('tillCloseGo').onclick();
      await tick();
      t.ok('a refusal is a toast in the server\'s words, the sheet stays open, and the till is asked again', w.toasts.some(x => /changed since they were shown/.test(x[0]) && x[1] === 'error') && w.closed === 0 && asked === 2);
    }
  })());
});

Promise.all(pending).then(() => t.done(), (e) => { t.ok('the suite ran without throwing: ' + (e && e.stack), false); t.done(); });
