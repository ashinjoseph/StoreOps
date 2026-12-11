// ============================================================
//  ui-sheet-history — a pop-up sheet never throws you out of the app (card K8)
// ============================================================
//  A design reviewer found (Dec 10, Chromium, the live code): on the Receipts screen, Keep the draft and Set aside
//  sent the browser Back, out of the app. closeSheet() stepped back off the sheet's history entry with
//  history.back(), which lands later; the next sheet opened at once and pushed its own entry first; the page's
//  count of its own steps then no longer matched the real history, and a later step went one entry too far.
//  What runs here: the page's REAL sheet code (openSheet, closeSheet, the discard question, the history entry, the
//  Back handler, the confirm sheet of card S4, the in-place sign-in of card R3), lifted from each copy of the page,
//  over a small browser that behaves like a real one where it matters:
//   - entries and an index; the first entry is "the page before the app": reaching it is leaving the app;
//   - pushState truncates the entries ahead, synchronously; history.state is the current entry's state;
//   - back() lands on a later tick (its lag is varied), and fires popstate only then; its target is taken when it
//     is called (Chromium: the browser counts from the entry it knows) or when it lands (WebKit / the HTML
//     standard's traversal queue): both are run; a step can also be lost (a page frozen into the back-forward
//     cache before it lands);
//   - an entry of another document (a reload) is a reload of the app when stepped onto: a changed screen.
//  Every flow of the page that closes a sheet and opens another (in the same tick, after a call, over an open sheet,
//  through a confirm sheet, closed twice, closed by a failed call's handler, around the re-sign-in form) is driven
//  by the page's own functions; after each step the index never reaches the page before the app and the page never
//  steps onto another document by itself. Then Back: with a sheet open it closes the sheet (asking if something was
//  typed) and nothing else; with none open, once things are still, one press leaves the app as it always did.
//  Apps Script: the page adds no history entry and no listener.
// ============================================================
const vm = require('vm');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('A pop-up sheet never throws you out of the app: one history entry under any open sheet, never a counted step (card K8)');

const slice = (js, a, b) => { const i = js.indexOf(a); const j = js.indexOf(b, i); return i === -1 || j === -1 ? null : js.slice(i, j); };
const macro = () => new Promise(r => setImmediate(r));

// ── A browser's session history, enough to fail the way the reviewer saw ──
function browser(opts) {
  opts = opts || {};
  const b = {
    mode: opts.mode || 'chromium', lag: opts.lag == null ? 4 : opts.lag, lose: opts.lose || 0,
    now: 0, seq: 0, tasks: [], doc: opts.doc || 1,
    entries: opts.entries || [{ before: true, state: null, doc: 0 }, { state: null, doc: 1 }],
    idx: opts.idx == null ? 1 : opts.idx,
    left: false, otherDoc: 0, scriptSteps: 0, userSteps: 0, pushes: 0, listeners: {}, log: [],
  };
  const clone = s => (s == null ? null : JSON.parse(JSON.stringify(s)));
  b.at = (ms, fn) => { const id = ++b.seq; b.tasks.push({ at: b.now + ms, id, fn }); return id; };
  b.cancel = id => { b.tasks = b.tasks.filter(x => x.id !== id); };
  const land = (target, byUser) => {
    if (b.left) return;
    if (target < 0 || target >= b.entries.length) return;
    const e = b.entries[target];
    b.log.push((byUser ? 'user ' : 'page ') + 'back lands on ' + target);
    if (e.before) { b.left = true; b.leftBy = byUser ? 'user' : 'page'; b.idx = target; return; }
    if (e.doc !== b.doc) { if (!byUser) b.otherDoc++; b.idx = target; b.gone = true; return; }
    b.idx = target;
    (b.listeners.popstate || []).forEach(fn => fn({ state: clone(e.state) }));
  };
  const step = byUser => {
    const fixed = b.idx - 1;
    if (!byUser && b.lose > 0) { b.lose--; return; }   // frozen into the back-forward cache before it landed: no step, no popstate
    b.at(b.lag, () => land(b.mode === 'chromium' || byUser ? fixed : b.idx - 1, byUser));
  };
  b.history = {
    get state() { return clone(b.entries[b.idx].state); },
    get length() { return b.entries.length; },
    pushState(s) { if (b.left || b.gone) throw new Error('pushState on a page that is gone'); b.entries.splice(b.idx + 1); b.entries.push({ state: clone(s), doc: b.doc }); b.idx++; b.pushes++; },
    replaceState(s) { b.entries[b.idx] = { state: clone(s), doc: b.doc }; },
    back() { b.scriptSteps++; step(false); },
  };
  b.userBack = () => { b.userSteps++; step(true); };
  b.onApp = () => !b.left && !b.gone;
  // Run the clock: every task due, in order, with the promise jobs each one starts run in between.
  b.run = async ms => {
    const until = b.now + ms;
    for (;;) {
      await macro();
      const due = b.tasks.filter(x => x.at <= until).sort((x, y) => x.at - y.at || x.id - y.id)[0];
      if (!due) break;
      b.tasks = b.tasks.filter(x => x !== due);
      b.now = Math.max(b.now, due.at);
      due.fn();
    }
    b.now = until;
    await macro();
  };
  b.settle = () => b.run(5000);
  return b;
}

// ── The page: its real sheet code over that browser ──
function page(js, b, opts) {
  opts = opts || {};
  const region = slice(js, '  function openSheet(opts) {', '  // ── One confirm sheet (card S4');
  const confirmPart = ['reasonText_', 'reasonProblem_', 'confirmSheet_'].map(n => H.fnSource(js, n)).join('\n\n');
  const reauth = 'let reauthPending_ = null;\n' + H.fnSource(js, 'signInAgainInPlace_');
  const nodes = {};
  let bodyIds = [], actionIds = [];
  let shown = false;
  const addAll = (h, track) => {
    const p = DOM.fromHTML(h);
    Object.keys(p.nodes).forEach(id => {
      const n = p.nodes[id];
      const m = new RegExp('<(input|select|textarea)\\b[^>]*\\bid="' + id + '"').exec(h);
      if (m) { n.tagName = m[1].toUpperCase(); n.type = 'text'; n.defaultValue = n.value; }
      nodes[id] = n; track.push(id);
    });
  };
  const sheetBody = { scrollTop: 0, _h: '' };
  Object.defineProperty(sheetBody, 'innerHTML', { get: () => sheetBody._h, set: h => { bodyIds.forEach(id => { delete nodes[id]; }); bodyIds = []; sheetBody._h = h; addAll(h, bodyIds); } });
  const sheetActions = { _h: '' };
  Object.defineProperty(sheetActions, 'innerHTML', { get: () => sheetActions._h, set: h => { actionIds.forEach(id => { delete nodes[id]; }); actionIds = []; sheetActions._h = h; addAll(h, actionIds); } });
  const classList = on => ({ add(c) { if (c === 'show') on(true); }, remove(c) { if (c === 'show') on(false); }, contains: c => c === 'show' && shown });
  const listeners = {};
  const sheetEl = { classList: classList(v => { shown = v; }), scrollTop: 0, addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    querySelectorAll: () => Object.keys(nodes).map(id => nodes[id]).filter(n => n.tagName) };
  const els = { sheet: sheetEl, sheetBody, sheetActions, sheetTitle: {}, sheetSubtitle: {}, backdrop: { classList: classList(() => {}) }, sheetClose: {} };
  const body = { children: [], appendChild(n) { body.children.push(n); } };
  const makeEl = () => {
    const n = { id: '', style: {}, _h: '', _dom: DOM.fromHTML(''), setAttribute() {}, addEventListener() {},
      remove() { body.children = body.children.filter(x => x !== n); }, querySelector(sel) { return n._dom.get(sel.replace(/^#/, '')); } };
    Object.defineProperty(n, 'innerHTML', { get: () => n._h, set: h => { n._h = h; n._dom = DOM.fromHTML(h); } });
    return n;
  };
  const docKeys = [];
  const winListeners = b.listeners;
  const w = {
    console: { log() {}, error() {}, warn() {} }, Date, Math, Number, String, JSON, Promise, Object, Array, Map, Error, RegExp,
    window: Object.assign(opts.apps ? {} : { STOREOPS_APP: 'ops' }, {
      history: b.history,
      addEventListener(type, fn) { (winListeners[type] = winListeners[type] || []).push(fn); },
    }),
    history: b.history,
    state: { token: 'tok', me: { staffId: 'S_001', name: 'Priya Nair', role: 'admin' } },
    toasts: [], calls: [], entered: 0,
    $: id => els[id] || nodes[id] || null,
    document: { body, createElement: makeEl, activeElement: null, getElementById: id => body.children.filter(c => c.id === id)[0] || null,
      addEventListener(type, fn) { if (type === 'keydown') docKeys.push(fn); } },
    setTimeout: (fn, ms) => b.at(ms || 0, fn), clearTimeout: id => b.cancel(id),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    haptic() {}, toast: (m, k) => w.toasts.push([m, k]), handleRpcError: e => w.toasts.push([e.message, 'error']), enterApp: () => { w.entered++; },
    opsHidePin_() {}, deviceTokenFor_: () => '', keepDeviceToken_() {}, esc: s => String(s == null ? '' : s),
    call: (method, ...args) => {
      w.calls.push([method].concat(args));
      if (method === 'rpcGetActiveStaffForLogin') return Promise.resolve({ success: true, staff: [] });
      if (method === 'rpcLogin') return Promise.resolve(opts.login || { success: true, token: 'tok2', staffId: 'S_001', name: 'Priya Nair', role: 'admin' });
      return Promise.resolve({});
    },
  };
  vm.createContext(w);
  vm.runInContext([H.fnSource(js, 'isOpsApp_'), region, confirmPart, reauth].join('\n\n'), w);
  Object.assign(w, {
    nodes, shown: () => shown, docKeys, listeners,
    asked: () => !!body.children.filter(c => c.id === 'discardAsk')[0],
    overlay: id => body.children.filter(c => c.id === id)[0] || null,
    fn: name => vm.runInContext(name, w),
    open: (title, fields) => w.fn('openSheet')({ title, subtitle: '', bodyHTML: fields ? '<input type="text" id="f_' + title + '" value="">' : '<div>' + title + '</div>',
      actionsHTML: '<button class="sheet-cancel" onclick="closeSheet()">Cancel</button><button class="sheet-submit" id="go_' + title + '">Save</button>' }),
    close: () => w.fn('closeSheet')(),
    type: (id, v) => { nodes[id].value = v; (listeners.input || []).forEach(fn => fn({ target: nodes[id] })); },
    tapCancel: () => {   // a Cancel button: the sheet's capture listener first, else its own onclick="closeSheet()"
      let stopped = false;
      const btn = { closest: s => (s === 'button.sheet-cancel' ? btn : null), getAttribute: a => (a === 'onclick' ? 'closeSheet()' : null) };
      (listeners.click || []).forEach(fn => fn({ target: btn, stopPropagation() { stopped = true; } }));
      if (!stopped) w.close();
    },
    tapBackdrop: () => els.backdrop.onclick(),
    key: k => docKeys.forEach(fn => fn({ key: k })),
    title: () => shown ? (els.sheetTitle.textContent || '') : '',
  });
  return w;
}

// What every step must keep: the app is still the page (never the page before it, never a reload it did itself).
function still(b) { return b.onApp() && b.otherDoc === 0; }

const MODES = ['chromium', 'webkit'];
const LAGS = [0, 1, 16, 120, 450, 1500];

// The flows of the page that close a sheet and open another, as the page's own code does them.
//   Each is (w, b, rpc) => async; rpc is how long a call takes. At the end no sheet is open.
const FLOWS = [
  ['sheet after sheet (Cancel, then open another a moment later)', async (w, b) => {
    w.open('A'); await b.run(30); w.tapCancel(); await b.run(200); w.open('B'); await b.run(30); w.tapCancel();
  }],
  ['a sheet closed and another opened in the same tick (the receipt sheet\'s Set aside / Enter by hand / Change business; the review\'s Set aside; Void / Add the Canadian amount)', async (w, b) => {
    w.open('Receipt'); await b.run(30); w.close(); w.open('Aside', true); await b.run(30); w.tapCancel();
  }],
  ['Keep the draft: the by-hand sheet (opened from the receipt sheet in the same tick) saves, closes, a toast, then the review opens after a call', async (w, b, rpc) => {
    w.open('Receipt'); await b.run(30);
    w.close(); w.open('ByHand', true); await b.run(30);
    w.type('f_ByHand', '12.50');
    await b.run(rpc);   // rpcEnterReceiptDraft
    w.close(); w.toast('✓ Draft kept', 'success');
    await b.run(rpc);   // rpcGetReceiptReview
    w.open('Review', true); await b.run(30);
    w.close(); w.open('Aside', true);         // the review's Set aside
    await b.run(30); w.tapCancel();
  }],
  ['a sheet replaced by another while open (a result sheet: Voided, Canadian amount added, a day corrected, a person saved)', async (w, b, rpc) => {
    w.open('Form', true); await b.run(30); w.type('f_Form', '9');
    await b.run(rpc);
    w.open('Result'); await b.run(30); w.tapCancel();
  }],
  ['a save that closes, then opens the result sheet in the same tick (Staff: a person saved)', async (w, b, rpc) => {
    w.open('Person', true); await b.run(30); w.type('f_Person', 'x');
    await b.run(rpc);
    w.close(); w.open('Saved'); await b.run(30); w.tapCancel();
  }],
  ['a confirm sheet over a sheet (card S4), confirmed: it closes, then a result sheet opens', async (w, b, rpc) => {
    w.open('Detail'); await b.run(30);
    w.fn('confirmSheet_')({ title: 'Void it?', action: 'Void', go: () => new Promise(r => b.at(rpc, () => r({}))), after: () => w.open('Voided') });
    await b.run(30);
    const go = w.nodes.confirmGo.onclick(); await b.run(rpc + 10); await go;
    await b.run(30); w.tapCancel();
  }],
  ['a confirm sheet over a sheet, cancelled; then the review\'s next one (close, then open after a call)', async (w, b, rpc) => {
    w.open('Detail'); await b.run(30);
    w.fn('confirmSheet_')({ title: 'Confirm?', action: 'Confirm', go: () => ({}) });
    await b.run(30); w.tapCancel(); await b.run(30);
    w.open('OnTheBooks'); await b.run(30);
    w.close(); await b.run(rpc); w.open('NextReview'); await b.run(30); w.tapCancel();
  }],
  ['a sheet closed twice (closeSheet then the ✕ wired to closeSheet), then the next sheet', async (w, b) => {
    w.open('A'); await b.run(30); w.close(); w.close(); w.open('B'); w.close(); w.close(); await b.run(10); w.open('C'); await b.run(30); w.tapCancel(); w.close();
  }],
  ['a sheet closed by a failed call\'s handler, and another opened from the same handler', async (w, b, rpc) => {
    w.open('A', true); await b.run(30); w.type('f_A', '1');
    await b.run(rpc); await Promise.reject(new Error('Could not reach the server.')).catch(e => { w.close(); w.toast(e.message, 'error'); w.open('Problem'); });
    await b.run(30); w.tapCancel();
  }],
  ['the re-sign-in form over a typed sheet: the same person signs in, the save goes on, closes, the result opens', async (w, b, rpc) => {
    w.open('Form', true); await b.run(30); w.type('f_Form', '5');
    const p = w.fn('signInAgainInPlace_')(); await b.run(10);
    const box = w.overlay('reauth'); box._dom.get('reauthPin').value = '1111';
    await box._dom.get('reauthGo').onclick(); await p;
    await b.run(rpc);
    w.close(); w.open('Result'); await b.run(30); w.tapCancel();
  }],
  ['the re-sign-in form: another person signs in, the sheet is closed under it, and a sheet is opened right after', async (w, b) => {
    w.open('Form', true); await b.run(30); w.type('f_Form', '5');
    w.state.me = { staffId: 'S_004', name: 'Dara Vance', role: 'employee' };   // the session was Dara's; Priya signs in
    const p = w.fn('signInAgainInPlace_')().catch(e => e); await b.run(10);
    const box = w.overlay('reauth'); box._dom.get('reauthPin').value = '5555';
    await box._dom.get('reauthGo').onclick(); await p;
    w.open('Welcome'); await b.run(30); w.tapCancel();
  }],
  ['quick taps: five sheets opened and closed with no pause, some over each other', async (w, b) => {
    for (let i = 0; i < 5; i++) { w.open('Q' + i); if (i % 2) w.open('Over' + i); w.close(); }
    w.open('Last'); await b.run(1); w.close(); await b.run(1); w.open('Again'); w.tapCancel();
  }],
];

const appsOnly = [];
H.uiScripts().forEach(([label, js]) => {
  appsOnly.push([label, async () => {
    t.section('Against ' + label);

    // ── 1. No flow ever leaves the page or reloads it, whatever the browser's timing ──
    {
      const bad = [];
      let runs = 0;
      for (const [name, flow] of FLOWS) {
        for (const mode of MODES) for (const lag of LAGS) for (const rpc of [0, 40, 700]) {
          const b = browser({ mode, lag });
          const w = page(js, b);
          // After every task the page is still the app: checked on each tick of the run.
          const run0 = b.run; let broke = '';
          b.run = async ms => { await run0(ms); if (!broke && !still(b)) broke = 'during the flow'; };
          try { await flow(w, b, rpc); } catch (e) { broke = broke || ('threw ' + e.message); }
          await b.settle();
          b.run = run0;
          runs++;
          if (!broke && !still(b)) broke = 'after it settled';
          if (!broke && w.shown()) broke = 'a sheet is still open';
          if (!broke && b.idx !== 1) broke = 'a leftover entry: Back with no sheet open would need ' + b.idx + ' presses';
          if (!broke) { b.userBack(); await b.settle(); if (!b.left) broke = 'one Back with no sheet open did not leave the app'; }
          if (broke) bad.push(name + ' [' + mode + ', back lands after ' + lag + ' ms, calls take ' + rpc + ' ms]: ' + broke + ' — ' + b.log.join(', '));
        }
      }
      t.ok(label + ': ' + runs + ' runs of ' + FLOWS.length + ' flows: no sequence of the app\'s own buttons leaves the page or reloads it; once still, no leftover entry, and one Back leaves the app as it always did' +
        (bad.length ? '\n      ' + bad.length + ' broke, first ones:\n      ' + bad.slice(0, 6).join('\n      ') : ''), bad.length === 0);
    }

    // ── 1b. The reviewer's exact presses (Chromium) ──
    for (const mode of MODES) {
      const b = browser({ mode, lag: 4 });
      const w = page(js, b);
      w.open('Receipt'); await b.run(50);
      w.close(); w.open('ByHand', true); await b.run(50);
      w.type('f_ByHand', '20.00');
      w.close(); w.open('Review', true);   // Keep the draft (the call answered in the same moment)
      await b.run(50);
      const keep = still(b);
      w.close(); w.open('Aside', true);    // Set aside in the review
      await b.run(50);
      const aside = still(b);
      w.type('f_Aside', 'not a receipt'); w.close();   // the aside saved
      await b.settle();
      t.ok(label + ': ' + mode + ': the receipt sheet → Enter by hand → Keep the draft → Set aside → saved: the app is still the page at every press', keep && aside && still(b) && b.idx === 1);
    }

    // ── 2. Back with a sheet open closes it, and nothing else ──
    for (const mode of MODES) for (const lag of [0, 16, 450]) {
      const tag = label + ': ' + mode + ', Back lands after ' + lag + ' ms: ';
      {
        const b = browser({ mode, lag }); const w = page(js, b);
        w.open('A'); await b.run(30);
        t.eq(tag + 'opening a sheet adds one entry', [b.pushes, b.idx], [1, 2]);
        w.open('B'); await b.run(30);
        t.eq(tag + 'a sheet replaced by another while open adds none', b.pushes, 1);
        w.close(); w.open('C'); await b.run(30);
        t.eq(tag + 'a sheet closed and another opened in the same tick reuses the entry: no step back, no new entry', [b.pushes, b.scriptSteps, b.idx], [1, 0, 2]);
        b.userBack(); await b.run(lag + 30);
        t.ok(tag + 'Back closes the open sheet, and the app is still the page', !w.shown() && still(b) && b.idx === 1);
        await b.settle();
        t.eq(tag + 'and the page takes no step of its own after it (the entry was used by Back)', [b.scriptSteps, b.idx], [0, 1]);
        b.userBack(); await b.settle();
        t.ok(tag + 'then one more Back leaves the app, as it always did', b.left && b.leftBy === 'user');
      }
      {
        const b = browser({ mode, lag }); const w = page(js, b);
        w.open('Typed', true); await b.run(30); w.type('f_Typed', '125.50');
        b.userBack(); await b.run(lag + 30);
        t.ok(tag + 'Back on a sheet with something typed asks, and the sheet stays, as typed', w.shown() && w.asked() && w.nodes.f_Typed.value === '125.50' && still(b));
        b.userBack(); await b.run(lag + 30);
        t.ok(tag + 'Back again asks again (its entry was put back), still in the app', w.shown() && w.asked() && still(b));
        w.overlay('discardAsk')._dom.get('discardGo').onclick();
        await b.settle();
        t.ok(tag + 'Discard closes it; the page steps off its entry by itself once nothing is open; one Back then leaves', !w.shown() && still(b) && b.idx === 1 && (b.userBack(), true));
        await b.settle();
        t.ok(tag + '(and that Back leaves)', b.left && b.leftBy === 'user');
      }
      {
        // A Back pressed in the moment after a sheet closed (its entry not yet stepped off) is a Back with no sheet open:
        // where the page's own step and the press cross (WebKit counts from where the first one landed) the person leaves
        // the app, as that Back always did; otherwise it costs one more press. Nothing opens, nothing reloads.
        const b = browser({ mode, lag }); const w = page(js, b);
        w.open('A'); await b.run(30); w.close(); b.userBack(); await b.settle();
        t.ok(tag + 'Back in the moment after a sheet closed: nothing opens, nothing reloads; the app stays or is left as a Back with no sheet open is', !w.shown() && b.otherDoc === 0 && (b.left || (still(b) && b.idx === 1)));
      }
      {
        // A sheet opened while the page's own step off the entry is on its way: its entry is added when that step lands.
        const b = browser({ mode, lag: Math.max(lag, 50) }); const w = page(js, b);
        w.open('A'); await b.run(30); w.close();
        for (let i = 0; i < 400 && b.scriptSteps === 0; i++) await b.run(5);   // the moment the page steps back
        w.open('B'); await b.settle();
        t.ok(tag + 'a sheet opened while the page\'s own step back is on its way gets its entry when the step lands', still(b) && w.shown() && b.idx === 2 && b.pushes === 2);
        b.userBack(); await b.settle();
        t.ok(tag + 'and Back closes it, in the app', still(b) && !w.shown() && b.idx === 1);
      }
    }

    // ── 3. A step that never lands (a page frozen into the back-forward cache, restored with its script state) ──
    for (const mode of MODES) {
      const b = browser({ mode, lag: 8, lose: 1 }); const w = page(js, b);
      w.open('A'); await b.run(30); w.close(); await b.settle();
      // The page is on the app's entry or on its own; either way the next sheet must be closable by Back.
      (b.listeners.pageshow || []).forEach(fn => fn({ persisted: true }));
      w.open('B'); await b.settle();
      b.userBack(); await b.settle();
      t.ok(label + ': ' + mode + ': a step of the page that never landed: the next sheet still closes on Back, in the app', still(b) && !w.shown());
      b.userBack(); await b.settle();
      t.ok(label + ': ' + mode + ': (and the Back after that leaves, or at most needs one more press: never a sheet left open)', still(b) || b.left);
    }

    // ── 4. A reload (or coming back to the tab) on a stale sheet entry opens, closes and loses nothing ──
    for (const mode of MODES) {
      // Before the reload: [before, app, sheet entry]; the reload made a new document of the sheet entry.
      const b = browser({ mode, lag: 4, doc: 2, idx: 2, entries: [{ before: true, state: null, doc: 0 }, { state: null, doc: 1 }, { state: { opsSheet: 'an-earlier-load' }, doc: 2 }] });
      const w = page(js, b);
      (b.listeners.pageshow || []).forEach(fn => fn({ persisted: false }));
      await b.settle();
      t.ok(label + ': ' + mode + ': a reload on a stale sheet entry: no sheet opens, no step, no entry', !w.shown() && b.scriptSteps === 0 && b.pushes === 0 && b.idx === 2 && still(b));
      w.open('A'); await b.run(30);
      t.eq(label + ': ' + mode + ': a sheet opened after it adds an entry of its own (the stale one is not taken for it)', [b.pushes, b.idx], [1, 3]);
      w.close(); await b.settle();
      t.ok(label + ': ' + mode + ': closed, the page steps back only onto its own document\'s entry, never onto the page before the reload', still(b) && b.idx === 2);
      (b.listeners.pageshow || []).forEach(fn => fn({ persisted: true }));   // the tab hidden and shown again
      await b.settle();
      t.ok(label + ': ' + mode + ': coming back to the tab changes nothing', still(b) && b.idx === 2 && !w.shown());
    }

    // ── 5. Apps Script: no history entry, no step, no listener ──
    {
      const b = browser({}); const w = page(js, b, { apps: true });
      w.open('A'); w.close(); w.open('B'); w.open('C'); w.close(); await b.settle();
      t.ok(label + ': Apps Script: the page adds no history entry, takes no step and listens for no popstate or pageshow',
        b.pushes === 0 && b.scriptSteps === 0 && !(b.listeners.popstate || []).length && !(b.listeners.pageshow || []).length && still(b));
    }
  }]);
});

(async () => {
  for (const [label, job] of appsOnly) {
    try { await job(); } catch (e) { t.ok(label + ': ran without throwing — ' + (e && e.stack || e), false); }
  }
  t.done();
})();
