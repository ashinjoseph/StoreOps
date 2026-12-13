// ============================================================
//  ui-till-open — the vape open reads the float from the till (the owner, Dec 13)
// ============================================================
//  In the Operations app the vape open sheet asks the till (rpcGetTillOpen) and, when the person's shift is open
//  there, shows the till's float with one button, "Open with the till's float", which sends rpcOpenFromTill with
//  the till shift shown (and the note, needed when the float is not the expected one). Every other answer is the
//  server's words with "Ask the till again"; the link switched off shows nothing. The typed float stays below in
//  every case. Apps Script, and the cstore sheet, are unchanged: no box, no call. Invented figures.
// ============================================================
const vm = require('vm');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('The vape open from the till: the till\'s float, one tap, the typed float kept');

const HOSTILE = '<img src=x onerror="alert(1)">';
const NEEDED = ['esc', 'money', 'isOpsApp_', 'moneyInput', 'wireMoneyInputs', 'openShiftForm', 'tillOpenHTML_'];
const READY = {
  state: 'ready',
  message: 'Opened on the till at 9:05 a.m. with a float of $60.00.',
  figures: { shiftId: '33333333-cccc-4ccc-8ccc-000000000001', register: 'T1', openedAt: '2026-11-26T14:05:00.000Z', floatCents: 6000, expectedCents: 6000 },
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
    const inner = new Map();
    const fromBox = id => {
      const box = dom.$('tillOpenBox');
      if (!box || !new RegExp('id="' + id + '"').test(String(box.innerHTML))) return null;
      const key = String(box.innerHTML);
      if (!inner.has(key)) inner.set(key, DOM.fromHTML(key));
      return inner.get(key).$(id);
    };
    const answers = opts.answers || {};
    const w = {
      console: { log() {}, error() {}, warn() {} }, Intl, Date, Math, Number, String, JSON, isNaN, Promise, parseFloat, Object, Array, Map, RegExp,
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {},
      state: { token: 'tok', me: { role: 'employee', staffId: 'S_004' } },
      calls: [], toasts: [], sheets: [], closed: 0, reloaded: 0,
      $: id => fromBox(id) || dom.$(id) || el(id),
      haptic() {}, setTimeout: fn => fn(), loadShiftTab: () => { w.reloaded++; },
      notSentToast_: (...a) => w.notSent.push(a), notSent: [],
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
      dom: () => dom,
    };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    return w;
  }
  const open = (w, company) => vm.runInContext('openShiftForm', w)(company || 'vape', 60);
  const named = (w, m) => w.calls.filter(c => c[0] === m);

  pending.push((async () => {
    // ── Apps Script and the cstore sheet: nothing new ──
    {
      const w = world({ ops: false });
      open(w);
      await tick();
      t.ok(label + ': Apps Script: the vape sheet has no till box, asks nothing, keeps its subtitle', !/tillOpenBox/.test(w.sheets[0].bodyHTML) && named(w, 'rpcGetTillOpen').length === 0 && w.sheets[0].subtitle === 'Count the cash in the till');
      const c = world({ ops: true });
      open(c, 'cstore');
      await tick();
      t.ok(label + ': the cstore sheet in the Operations app: no till box, no call', !/tillOpenBox/.test(c.sheets[0].bodyHTML) && named(c, 'rpcGetTillOpen').length === 0);
    }

    // ── Ready: the till's float and one tap ──
    {
      const w = world({ ops: true, answers: { rpcGetTillOpen: READY, rpcOpenFromTill: { status: 'open' }, rpcNotifyShiftOpen: { sent: true } } });
      open(w);
      const s = w.sheets[0];
      t.ok(label + ': the vape sheet starts by asking the till', /Asking the till for your shift/.test(s.bodyHTML));
      t.ok(label + ': the typed float is still there, below the box', s.bodyHTML.indexOf('id="tillOpenBox"') < s.bodyHTML.indexOf('id="openCount"') && /id="openSubmit"/.test(s.actionsHTML));
      await tick();
      t.eq(label + ': it asks the till once', named(w, 'rpcGetTillOpen').map(c => c.slice(1)), [['tok']]);
      const box = w.dom().$('tillOpenBox').innerHTML;
      const text = box.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      t.ok(label + ': the box shows when the till opened, the float and the expected float', /Opened on the till at 9:05 a\.m\. with a float of \$60\.00\. T1\./.test(text) && /Float on the till \$60\.00/.test(text) && /Expected float \$60\.00/.test(text));
      t.ok(label + ': no note asked for when the float is the expected one', !/say why in the note/.test(text));
      t.eq(label + ': the subtitle says to open on the till first', w.$('sheetSubtitle').textContent, 'Open your shift and enter the float on the till first, then confirm here');
      t.ok(label + ': one button, and the way back to typing', /id="tillOpenGo"[^>]*>Open with the till's float</.test(box) && /Count the float by hand below/.test(text));
      await w.$('tillOpenGo').onclick();
      await tick();
      t.eq(label + ': the tap sends the till shift shown, nothing typed', named(w, 'rpcOpenFromTill').map(c => c.slice(1)), [['tok', { shiftId: READY.figures.shiftId, openingNote: '' }]]);
      t.ok(label + ': then as every open: the sheet closes, a toast, My Shift reloads, the open message is sent', w.closed === 1 && w.toasts.some(x => x[0] === '✓ VAPE shift opened') && w.reloaded === 1 && named(w, 'rpcNotifyShiftOpen').length === 1);
      t.ok(label + ': and the typed open is never sent', named(w, 'rpcOpenShift').length === 0);
    }

    // ── A float that is not the expected one: the note first ──
    {
      const odd = Object.assign({}, READY, { figures: Object.assign({}, READY.figures, { floatCents: 8000 }) });
      const w = world({ ops: true, answers: { rpcGetTillOpen: odd, rpcOpenFromTill: { status: 'open' } } });
      open(w);
      await tick();
      t.ok(label + ': a different float says to write why in the note', /The till's float is not the expected one: say why in the note below, then tap\./.test(w.dom().$('tillOpenBox').innerHTML));
      await w.$('tillOpenGo').onclick();
      t.ok(label + ': without a note the tap is refused before any call', named(w, 'rpcOpenFromTill').length === 0 && w.toasts.some(x => x[1] === 'error' && /say why in the note first/.test(x[0])));
      w.dom().$('openNote').value = 'Extra change from the bank';
      await w.$('tillOpenGo').onclick();
      await tick();
      t.eq(label + ': with a note it is sent with the note', named(w, 'rpcOpenFromTill').map(c => c[2]), [{ shiftId: READY.figures.shiftId, openingNote: 'Extra change from the bank' }]);
    }

    // ── The link off: nothing; any other answer: the words, escaped, and ask again ──
    {
      const w = world({ ops: true, answers: { rpcGetTillOpen: { state: 'off', message: 'off', figures: null } } });
      open(w);
      await tick();
      t.eq(label + ': the link switched off: the box is empty, the typed float is the open', w.dom().$('tillOpenBox').innerHTML, '');
      t.eq(label + ': and the subtitle stays the usual one', w.$('sheetSubtitle').textContent, 'Count the cash in the till');
    }
    {
      let n = 0;
      const w = world({ ops: true, answers: { rpcGetTillOpen: () => (++n === 1 ? { state: 'not_found', message: 'The till has no open shift for you today. ' + HOSTILE, figures: null } : READY) } });
      open(w);
      await tick();
      const box = w.dom().$('tillOpenBox').innerHTML;
      t.ok(label + ': no open shift: the server\'s words, escaped, "Ask the till again", no open button', /no open shift for you today/.test(box) && box.indexOf(HOSTILE) === -1 && /&lt;img/.test(box) && /id="tillOpenAgain"/.test(box) && !/id="tillOpenGo"/.test(box));
      t.eq(label + ': and the subtitle says to open on the till first', w.$('sheetSubtitle').textContent, 'Open your shift and enter the float on the till first, then confirm here');
      w.$('tillOpenAgain').onclick();
      await tick();
      t.ok(label + ': asked again, now ready: the button appears', /id="tillOpenGo"/.test(w.dom().$('tillOpenBox').innerHTML) && named(w, 'rpcGetTillOpen').length === 2);
    }
    for (const st of ['cannot', 'no_store', 'unreachable', 'refused', 'bad_answer']) {
      const w = world({ ops: true, answers: { rpcGetTillOpen: { state: st, message: 'Enter the float by hand.', figures: null } } });
      open(w);
      await tick();
      t.eq(label + ': an answer that sends the cashier to the typed float (' + st + '): the usual subtitle', w.$('sheetSubtitle').textContent, 'Count the cash in the till');
    }
    // ── The open message (the owner, Dec 13): one once both tills are open, so waiting is not a failure ──
    for (const [reason, loud] of [['waiting', false], ['already_sent', false], ['disabled', false], ['not_configured', true]]) {
      const w = world({ ops: true, answers: { rpcGetTillOpen: READY, rpcOpenFromTill: { status: 'open' }, rpcNotifyShiftOpen: { sent: false, reason } } });
      open(w);
      await tick();
      await w.$('tillOpenGo').onclick();
      await tick(); await tick();
      t.eq(label + ': the open message answers "' + reason + '": ' + (loud ? 'the cashier is told it was not sent' : 'nothing is said'), w.notSent.length, loud ? 1 : 0);
    }

    // ── A failed tap: its words, then the till is asked again ──
    {
      const w = world({ ops: true, answers: { rpcGetTillOpen: READY, rpcOpenFromTill: new Error("The till's shift changed since it was shown. Look at it again before opening.") } });
      open(w);
      await tick();
      await w.$('tillOpenGo').onclick();
      await tick();
      t.ok(label + ': a refused tap says why and asks the till again; the sheet stays open', w.toasts.some(x => /shift changed since it was shown/.test(x[0])) && named(w, 'rpcGetTillOpen').length === 2 && w.closed === 0);
    }
  })());
});

Promise.all(pending).then(() => t.done(), (e) => { t.ok('the suite ran without throwing: ' + (e && e.stack), false); t.done(); });
