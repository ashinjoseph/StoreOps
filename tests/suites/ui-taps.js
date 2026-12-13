// ============================================================
//  ui-taps — a tap is seen at once, a slow call shows, sign-out is immediate (card R8)
// ============================================================
//  The owner tried the hosted app on an iPhone: "nothing happened, then it worked", signing out and a toast. Four
//  things, in the Operations app only (inside Apps Script the page renders and behaves exactly as it did):
//    1. Everything the finger can press dims the moment it lands (CSS under html.ops-app, opacity and brightness
//       only, so nothing moves); iOS needs one passive touch listener for :active on plain elements.
//    2. A call that has waited more than 150 ms shows one thin line at the top (transport.js, #opsProgress); it
//       counts every call in flight, and is off when none is left: after an answer, an error, a sign-out.
//    3. The same write is never sent twice while the first is on its way (transport.js joins the second ask to
//       the first): two taps 50 ms apart on the till open, the till close, a handover, a payment and sign-out send
//       one request.
//    4. Sign-out shows the sign-in page at once; the server is told afterwards and a failure of that is not shown;
//       an answer to a call sent under a person who is no longer signed in (signed out, or someone else signed in)
//       is dropped without a word. The reproduction of the owner's toast is the first block below: it fails on the
//       page as it was at 986e830 ("Session expired" over the sign-in page of someone who had just signed out).
//  The page's own call(), failedCall_, leaveApp, enterApp, the sign-out handler and openShiftForm/closeShiftForm run
//  here against the REAL ops/public/transport.js, over a scripted fetch whose answers the test releases when it
//  wants and a clock it moves. Run against src/Index.html and the Worker's built page.
// ============================================================
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('A tap is seen at once; a slow call shows; sign-out is immediate (card R8)');

const TRANSPORT = fs.readFileSync(path.join(__dirname, '..', '..', 'ops', 'public', 'transport.js'), 'utf8');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
// Wait for promises, but not for ever: a promise that is never answered must fail a check, not end the run silently.
const settled = async ps => Promise.race([Promise.all(ps), flush().then(() => 'still waiting')]);

// The page as it was at 986e830, by hash: what must stay byte for byte inside Apps Script.
const OLD = {
  call: '68444ce18d0c26a13f777a1f887313725900020ddcacff73e9e985d4d6b17019',
  signout: 'afd87fd092de81d89259289a2100a646c82c62415f2e345e0b9c759c85de28ee',
  leaveApp: 'e0c413ce1d9ce3a9056cae8684e7b674b64b993c9cab94a6c6ebcd332ef5043b',
  enterApp: '91286a8db465e624147175625e1ed3039ded1191471709327ddbd4cb01c44085',
  toast: '62da0ba6e4d6be70a9259785f45ae1d83b86a4626d79574a5baaf53d319ac4af',
};
const slice = (js, a, b) => { const i = js.indexOf(a); const j = js.indexOf(b, i); return i === -1 || j === -1 ? null : js.slice(i, j); };
const tryFn = (js, name) => { try { return H.fnSource(js, name); } catch (e) { return null; } };

const jobs = [];
const srcHtml = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'Index.html'), 'utf8');
const builtHtml = () => require('child_process').execFileSync(process.execPath, [path.join(__dirname, '..', '..', 'ops', 'tools', 'build-ui.mjs'), '--stdout'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
H.uiScripts().forEach(([label, js]) => {
  const html = /^src\//.test(label) ? srcHtml : builtHtml();
  jobs.push([label, async () => {
    t.section('Against ' + label);

    // ── 1. Apps Script: what must not change ──
    {
      t.eq(label + ': call() is byte for byte what it was (the new behaviour is in the Operations transport, which Apps Script never loads)', sha(slice(js, '  function call(method, ...args) {', '  // ── A failed call (Operations app)')), OLD.call);
      const out = slice(js, "  $('logoutBtn').onclick = async () => {", '  // Order categories') || '';
      const opsBlock = out.slice(out.indexOf('    if (isOpsApp_()) {'), out.indexOf('    try { await call'));
      t.ok(label + ': the sign-out handler holds one Operations-only block', opsBlock.length > 100 && out.split('if (isOpsApp_()) {').length === 2);
      t.eq(label + ': with that block taken out, the sign-out handler is the old one byte for byte', sha(out.replace(opsBlock, '')), OLD.signout);
      const leave = slice(js, '  function leaveApp() {', '  $(\'logoutBtn\').onclick');
      const LEAVE_LINE = '    if (isOpsApp_()) opsSessionChanged_();\n';
      t.ok(label + ': leaveApp holds the one Operations-only line', leave.split(LEAVE_LINE).length === 2);
      t.eq(label + ': with it taken out, leaveApp is the old one byte for byte', sha(leave.replace(LEAVE_LINE, '')), OLD.leaveApp);
      const enter = slice(js, '  function enterApp() {', '  // Background cache warm-up');
      t.ok(label + ': enterApp holds the one Operations-only line', enter.split(LEAVE_LINE).length === 2);
      // Dec 12: the corrections notice adds one Operations-only line (clear the strip, ask again).
      const NOTICE_LINE = "    if (isOpsApp_()) { const cn = $('corrNotice'); if (cn) { cn.style.display = 'none'; cn.innerHTML = ''; } state.corrNotices = null; state.corrNoticeOpen = false; setTimeout(refreshCorrectionNotices_, 900); }\n";
      t.ok(label + ': enterApp holds the corrections notice line once', enter.split(NOTICE_LINE).length === 2);
      t.eq(label + ': with both taken out, enterApp is the old one byte for byte', sha(enter.replace(LEAVE_LINE, '').replace(NOTICE_LINE, '')), OLD.enterApp);
      const toast = slice(js, '  let toastHideTimer = null;', '  // ============================================================\n  //  Modal helpers') || '';
      const added = toast.slice(toast.indexOf('  // Operations app only (card R8): the toast goes'));
      t.ok(label + ': the toast code holds one Operations-only block, after the old code', added.length > 100 && toast.indexOf('  // Operations app only (card R8): the toast goes') > 0);
      t.eq(label + ': with it taken out, toast() and its dismissal are the old code byte for byte', sha(toast.replace(added.slice(0, -1), '')), OLD.toast);
    }

    // ── 2. The CSS: only under html.ops-app, and every kind of tappable thing is on the list ──
    {
      const css = slice(html, '  /* ── Operations app only (card R8): a tap is seen at once', '  /* Product Master tab */') || '';
      t.ok(label + ': the pressed look and the progress line are in the page', css.length > 500);
      const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
      const selectors = [];
      rules.replace(/([^{}@]+)\{([^{}]*)\}/g, (m, sel) => { selectors.push(sel.trim()); return m; });
      t.ok(label + ': every selector of the block starts with html.ops-app (Apps Script gets none of it)', selectors.length >= 6 && selectors.every(s => /^html\.ops-app\b/.test(s) || /^(from|to)$/.test(s)));
      const list = (/:is\(([^)]*\[style\*="cursor: pointer"\])\)/.exec(rules) || [])[1] || '';
      const need = ['button', '[role="button"]', 'summary', 'label.btn-primary', 'label.payroll-btn', '.tab', '.more-item', '.schedule-cell', '.sc-col', '.day-head', '.cash-inhand-strip', '.cash-mini', '[style*="cursor:pointer"]', '[style*="cursor: pointer"]'];
      t.eq(label + ': the pressed list names the bottom tabs, the More rows, the schedule cells, the buttons, the sheet actions (buttons), the labels that act as buttons and every inline cursor:pointer row', need.filter(n => list.split(', ').indexOf(n) === -1), []);
      t.ok(label + ': the pressed state is :active, not disabled, opacity and brightness only (no transform, no size: nothing moves)', /:not\(:disabled\):active\s*\{\s*opacity: 0\.6; filter: brightness\(0\.88\); transition: none;\s*\}/.test(rules) && !/:active[^}]*(transform|margin|padding|width|height|border)/.test(rules));
      // Every class the page's CSS gives cursor:pointer to that is not a <button> is on the list (a new one added
      // to the page without joining the list fails here).
      const style = slice(html, '<style>', '</style>') || '';
      const pointerClasses = new Set();
      style.replace(/([^{}]+)\{([^{}]*cursor:\s*pointer[^{}]*)\}/g, (m, sel) => { sel.replace(/\.[a-z][a-z0-9-]*/g, c => pointerClasses.add(c)); return m; });
      const NOT_BUTTONS = ['.tab', '.more-item', '.schedule-cell', '.sc-col', '.day-head', '.cash-inhand-strip', '.cash-mini'];
      t.eq(label + ': the classes the page gives cursor:pointer that are not buttons are all on the pressed list', NOT_BUTTONS.filter(c => pointerClasses.has(c) && list.split(', ').indexOf(c) === -1), []);
      t.ok(label + ': (and the page does give them cursor:pointer, so the check is looking at something)', NOT_BUTTONS.filter(c => pointerClasses.has(c)).length >= 5);
    }

    // ── 3. A world: the page's own functions over the REAL transport, a scripted fetch and a clock ──
    const NEEDED = ['isOpsApp_', 'isReadMethod_', 'call', 'rpcCodeOf_', 'plainRpcMessage_', 'sheetIsOpen_', 'leaveApp', 'enterApp', 'esc', 'money', 'moneyInput', 'wireMoneyInputs', 'handleRpcError', 'closeShiftForm', 'tillCloseHTML_', 'tillOpenHTML_', 'openShiftForm', 'deviceTokensKept_', 'deviceTokenFor_', 'keepDeviceToken_'];
    const OPTIONAL = ['opsSessionChanged_', 'hideToast_'];   // not in the page as it was at 986e830: stubbed so the owner's sequence can still run there
    const ASYNC = ['failedCall_', 'signInAgainInPlace_'];
    const havePage = {};
    const parts = ['let reauthPending_ = null;', 'let toastHideTimer = null;'];
    NEEDED.forEach(n => parts.push(H.fnSource(js, n)));
    OPTIONAL.forEach(n => { const s = tryFn(js, n); havePage[n] = !!s; parts.push(s || 'function ' + n + '() {}'); });
    ASYNC.forEach(n => parts.push('async ' + H.fnSource(js, n)));
    const OPEN = "  $('logoutBtn').onclick = async () => {";
    const signoutSrc = slice(js, OPEN, '  // Order categories');
    parts.push(signoutSrc.replace(OPEN, 'onLogout = async () => {').replace(/\n  \};\s*$/, '\n  };'));
    const lifted = parts.join('\n\n');

    function world(opts) {
      opts = opts || {};
      const w = { pending: [], timers: [], now: 0, nextTimer: 1, toasts: [], left: 0, entered: 0, rendered: [], loginShown: false, appShown: true, bars: [], stored: {} };
      w.console = { log() {}, error() {}, warn() {} };
      Object.assign(w, { Intl, Date, Math, Number, String, JSON, isNaN, Promise, parseFloat, Object, Array, Map, Set, Error, encodeURIComponent });
      w.window = { STOREOPS_APP: opts.apps ? undefined : 'ops' };
      w.state = { token: 'tokA', me: { staffId: 'S_001', name: 'Priya Nair', role: 'admin' }, lotto: null, cardSplit: { vape: true }, lastGenerated: null };
      w.rpcCache = new Map(); w.rpcInflight = new Map(); w.TTL_LIVE = 60000;
      const el = id => (w.els[id] = w.els[id] || DOM.fromHTML('').get && { id, classList: { add() {}, remove() {}, contains: () => false }, style: {} });
      w.els = {};
      const toastEl = { _c: ['show'], textContent: '', get className() { return this._c.join(' '); }, set className(v) { this._c = String(v).split(' '); }, classList: { add(c) { if (toastEl._c.indexOf(c) === -1) toastEl._c.push(c); }, remove(c) { toastEl._c = toastEl._c.filter(x => x !== c); }, contains: c => toastEl._c.indexOf(c) !== -1 } };
      w.toastEl = toastEl;
      const screenEl = name => ({ classList: { add(c) { if (c === 'active') w[name === 'loginScreen' ? 'loginShown' : 'appShown'] = true; }, remove(c) { if (c === 'active') w[name === 'loginScreen' ? 'loginShown' : 'appShown'] = false; }, contains: () => false } });
      w.screens = { loginScreen: screenEl('loginScreen'), appScreen: screenEl('appScreen') };
      let dom = DOM.fromHTML('');
      let shown = false;
      const sheetEl = { classList: { contains: c => c === 'show' && shown } };
      w.$ = id => id === 'toast' ? toastEl : id === 'sheet' ? sheetEl : id === 'loginScreen' || id === 'appScreen' ? w.screens[id] : id === 'userPill' ? { textContent: '' } : dom.$(id);
      w.dom = () => dom;
      w.body = { children: [], appendChild(n) { w.body.children.push(n); } };
      w.document = { body: w.body, createElement: () => ({ id: '', _c: [], style: {}, setAttribute() {}, remove() {}, classList: { toggle(c, on) { this._on = on; }, _on: false }, querySelector: () => null, set innerHTML(v) {}, }), documentElement: { classList: { add() {} } }, addEventListener() {} };
      w.document.createElement = () => { const n = { id: '', style: {}, setAttribute() {}, remove() {}, appendChild() {}, querySelector: () => null, classList: { toggle(c, on) { n.on = !!on; }, add() {}, remove() {} } }; w.bars.push(n); return n; };
      w.localStorage = { getItem: k => (k in w.stored ? w.stored[k] : null), setItem: (k, v) => { w.stored[k] = v; }, removeItem: k => { delete w.stored[k]; } };
      w.haptic = () => {};
      w.toast = (m, k) => w.toasts.push([m, k]);
      w.loginLoads = 0;
      w.loadLoginScreen = () => { w.loginLoads++; };
      w.setupRoleVisibility = () => {};
      w.switchTab = () => {};
      w.prefetchTabs = () => {};
      w.refreshCorrectionNotices_ = () => {};
      w.loadShiftTab = () => {};
      w.openSheet = spec => { shown = true; dom = DOM.fromHTML(String(spec.bodyHTML) + String(spec.actionsHTML || '')); };
      w.closeSheet = () => { shown = false; w.closed = (w.closed || 0) + 1; };
      w.cachedCall = () => Promise.resolve({});
      // The clock the transport's timers run on.
      w.setTimeout = (fn, ms) => { const id = w.nextTimer++; w.timers.push({ id, fn, at: w.now + ms }); return id; };
      w.clearTimeout = id => { w.timers = w.timers.filter(x => x.id !== id); };
      w.advance = async ms => {
        const to = w.now + ms;
        for (;;) {
          const due = w.timers.filter(x => x.at <= to).sort((a, b) => a.at - b.at)[0];
          if (!due) break;
          w.timers = w.timers.filter(x => x !== due);
          w.now = due.at; due.fn();
        }
        w.now = to;
        await flush();
      };
      // The scripted network: every request waits until the test answers it.
      w.fetch = (url, init) => new Promise(resolve => {
        const p = { url, name: decodeURIComponent(url.replace('/rpc/', '')), args: JSON.parse(init.body).args, answered: false };
        p.reply = (body, status) => { p.answered = true; resolve({ ok: (status || 200) < 300, status: status || 200, text: () => Promise.resolve(JSON.stringify(body)) }); };
        p.ok = result => p.reply({ ok: true, result });
        p.fail = message => p.reply({ ok: false, error: { message } });
        p.network = () => { p.answered = true; resolve({ ok: false, status: 502, text: () => Promise.resolve('bad gateway') }); };
        w.pending.push(p);
      });
      w.sent = name => w.pending.filter(p => !name || p.name === name);
      vm.createContext(w);
      if (opts.apps) {
        // Apps Script: no transport is loaded; google.script.run is Google's, scripted here.
        const run = (success, failure) => new Proxy({}, { get: (_, name) => {
          if (name === 'withSuccessHandler') return fn => run(fn, failure);
          if (name === 'withFailureHandler') return fn => run(success, fn);
          return (...args) => { const p = { name, args, ok: r => { p.answered = true; success && success(r); }, fail: m => { p.answered = true; failure && failure(new Error(m)); } }; w.pending.push(p); };
        } });
        w.google = { script: { run: run(null, null) } };
      } else {
        vm.runInContext(TRANSPORT, w);
        w.google = w.window.google;
      }
      vm.runInContext(lifted, w);
      w.onLogout = vm.runInContext('onLogout', w);
      w.barOn = () => { const b = w.bars[0]; return !!(b && b.on); };
      return w;
    }
    const swallow = p => p.then(() => 'ok', e => 'failed: ' + e.message);

    t.ok(label + ': the page has opsSessionChanged_ and hideToast_ (the Operations-only helpers)', havePage.opsSessionChanged_ === true && havePage.hideToast_ === true);

    // ── 4. The owner's toast ──
    {
      const w = world();
      w.onLogout();                                       // the tap on sign-out
      t.ok(label + ': the tap shows the sign-in page at once, before the server has said anything', w.loginShown === true && w.appShown === false && w.state.token === null && w.state.me === null);
      t.ok(label + ': and the server is told, once, with the token of the person who left', w.sent('rpcLogout').length === 1 && w.sent('rpcLogout')[0].args[0] === 'tokA');
      // The person, not yet seeing anything on a slow phone, presses refresh: a read goes out under the old session.
      const read = swallow(w.window.google ? vm.runInContext("call('rpcGetWeekSchedule', 'tokA', '2026-06-08')", w) : Promise.resolve());
      await flush();
      const readReq = w.sent('rpcGetWeekSchedule')[0];
      readReq.fail('rpcGetWeekSchedule: NOT_LOGGED_IN');   // the server has ended that session already
      await flush();
      w.sent('rpcLogout')[0].ok({ success: true });
      await flush();
      t.eq(label + ': the answer of the old session is dropped: no "Session expired" toast over the sign-in page of someone who just signed out', w.toasts, []);
      t.ok(label + ': they are on the sign-in page, signed out once', w.loginShown === true && w.loginLoads === 1 && w.state.me === null);
      void read;
    }

    // A second tap on sign-out finds nobody signed in.
    {
      const w = world();
      w.onLogout();
      await w.advance(300);
      w.onLogout();
      await flush();
      t.eq(label + ': sign-out tapped twice, 300 ms apart: one request to the server', w.sent('rpcLogout').length, 1);
      w.sent('rpcLogout')[0].ok({ success: true });
      await flush();
      t.eq(label + ': ... and no toast', w.toasts, []);
    }

    // A failure of the sign-out call is not shown.
    for (const how of ['network', 'server', 'notlogged']) {
      const w = world();
      w.onLogout();
      await flush();
      const req = w.sent('rpcLogout')[0];
      if (how === 'network') req.network(); else if (how === 'server') req.reply({ ok: false, error: { message: 'SERVER_ERROR', id: 'x' } }, 500); else req.fail('NOT_LOGGED_IN');
      await flush();
      t.ok(label + ': the sign-out call fails (' + how + '): nothing is shown, the person stays on the sign-in page', w.toasts.length === 0 && w.loginShown === true && w.state.me === null);
    }

    // A toast of the last session does not sit over the sign-in page.
    {
      const w = world();
      w.toastEl._c = ['toast', 'success', 'show'];
      w.onLogout();
      t.ok(label + ': a toast still showing when someone signs out is hidden at once', !w.toastEl.classList.contains('show'));
    }

    // ── 5. Signed in again as someone else: the old session's answers are not theirs ──
    {
      const w = world();
      const seen = [];
      vm.runInContext("call('rpcGetMyShiftState', 'tokA').then(d => rendered.push(d), () => {})", Object.assign(w, { rendered: seen }));
      const slowRead = w.sent('rpcGetMyShiftState')[0];
      w.onLogout();
      await flush();
      w.sent('rpcLogout')[0].ok({ success: true });
      await flush();
      // Someone else signs in
      w.state.token = 'tokB'; w.state.me = { staffId: 'S_003', name: 'Maya Chen', role: 'employee' };
      vm.runInContext('enterApp()', w);
      slowRead.ok({ cards: ['Priya\'s till'] });
      await flush();
      t.eq(label + ': an answer sent under the old person arrives after another has signed in: it is not shown to them', seen, []);
      const w2 = world();
      vm.runInContext("call('rpcGetWeekSchedule', 'tokA', 'd').catch(() => {})", w2);
      const stale = w2.sent('rpcGetWeekSchedule')[0];
      w2.onLogout();
      await flush();
      w2.state.token = 'tokB'; w2.state.me = { staffId: 'S_003', name: 'Maya Chen', role: 'employee' };
      vm.runInContext('enterApp()', w2);
      stale.fail('rpcGetWeekSchedule: NOT_LOGGED_IN');
      await flush();
      t.ok(label + ': and a NOT_LOGGED_IN of the old session does not sign the new person out or toast at them', w2.toasts.length === 0 && w2.state.me !== null && w2.state.token === 'tokB');
    }
    // The same person's session is still theirs: a call under it is answered as before.
    {
      const w = world();
      const seen = [];
      vm.runInContext("call('rpcGetMyShiftState', 'tokA').then(d => rendered.push(d), () => {})", Object.assign(w, { rendered: seen }));
      w.sent('rpcGetMyShiftState')[0].ok({ cards: [] });
      await flush();
      t.eq(label + ': with nobody changing, an answer arrives as it always did', seen, [{ cards: [] }]);
      // An ended session in the middle of ordinary use still sends the person to the sign-in page, with its words.
      const w2 = world();
      vm.runInContext("call('rpcGetMyShiftState', 'tokA').catch(() => {})", w2);
      w2.sent('rpcGetMyShiftState')[0].fail('rpcGetMyShiftState: NOT_LOGGED_IN');
      await flush();
      t.ok(label + ': a session that really ended still shows the sign-in page with "Session expired" (not touched)', w2.toasts.length === 1 && /Session expired/.test(w2.toasts[0][0]) && w2.loginShown === true);
    }

    // ── 6. The progress line ──
    {
      const w = world();
      const a = swallow(vm.runInContext("call('rpcGetWeekSchedule', 'tokA', 'd')", w));
      await w.advance(149);
      t.ok(label + ': a call that has waited 149 ms shows nothing', !w.barOn());
      await w.advance(2);
      t.ok(label + ': past 150 ms the line is on', w.barOn());
      const b = swallow(vm.runInContext("call('rpcGetMyOwedSummary', 'tokA')", w));
      w.sent('rpcGetWeekSchedule')[0].ok({});
      await flush();
      t.ok(label + ': one of two calls answered: the line stays on (they are counted)', w.barOn());
      w.sent('rpcGetMyOwedSummary')[0].ok({});
      await flush();
      t.ok(label + ': the last answer: the line is off', !w.barOn());
      void a; void b;
    }
    {
      const w = world();
      swallow(vm.runInContext("call('rpcGetWeekSchedule', 'tokA', 'd')", w));
      await w.advance(400);
      t.ok(label + ': (a slow call)', w.barOn());
      w.sent('rpcGetWeekSchedule')[0].fail('rpcGetWeekSchedule: FORBIDDEN');
      await flush();
      t.ok(label + ': a call that ends in an error: the line is off', !w.barOn());
      swallow(vm.runInContext("call('rpcGetMyOwedSummary', 'tokA')", w));
      await w.advance(400);
      w.sent('rpcGetMyOwedSummary')[0].network();
      await flush();
      t.ok(label + ': a call that ends in a network error: the line is off', !w.barOn());
      swallow(vm.runInContext("call('rpcGetPaymentHistory', 'tokA', 25)", w));
      await w.advance(400);
      t.ok(label + ': (another slow call)', w.barOn());
      w.onLogout();
      t.ok(label + ': sign-out switches the line off at once, though a call is still on its way', !w.barOn());
      w.sent('rpcGetPaymentHistory')[0].ok({});
      await flush();
      t.ok(label + ': and its late answer does not switch it on or off again', !w.barOn());
    }
    {
      const w = world();
      swallow(vm.runInContext("call('rpcGetWeekSchedule', 'tokA', 'd')", w));
      await w.advance(1000);
      t.ok(label + ': a call that never answers: on while it waits', w.barOn());
      await w.advance(90000);
      t.ok(label + ': ... and not for ever (given up after 90 s)', !w.barOn());
    }
    {
      // A write is shown too, and a slow answer to a retried call
      const w = world();
      swallow(vm.runInContext("call('rpcRecordCashHandover', 'tokA', { amount: 5 })", w));
      await w.advance(160);
      t.ok(label + ': a write that waits is shown as a read is', w.barOn());
    }

    // ── 7. The same write twice ──
    {
      const w = world();
      const one = swallow(vm.runInContext("call('rpcRecordCashHandover', 'tokA', { fromStaffId: 'S_003', toStaffId: 'S_002', amount: 40, handedOn: '2026-12-05', notes: '' })", w));
      await w.advance(50);
      const two = swallow(vm.runInContext("call('rpcRecordCashHandover', 'tokA', { fromStaffId: 'S_003', toStaffId: 'S_002', amount: 40, handedOn: '2026-12-05', notes: '' })", w));
      await flush();
      t.eq(label + ': a handover tapped twice, 50 ms apart: one request', w.sent('rpcRecordCashHandover').length, 1);
      w.sent('rpcRecordCashHandover')[0].ok({ amount: 40, outstandingAfter: 0 });
      await flush();
      t.eq(label + ': both taps get the one answer', await settled([one, two]), ['ok', 'ok']);
      // Not blocked for good: the same write after the first has finished is sent
      vm.runInContext("call('rpcRecordCashHandover', 'tokA', { fromStaffId: 'S_003', toStaffId: 'S_002', amount: 40, handedOn: '2026-12-05', notes: '' }).catch(() => {})", w);
      await flush();
      t.eq(label + ': once it has finished, the same write can be made again', w.sent('rpcRecordCashHandover').length, 2);
      // A different write is not joined to it
      vm.runInContext("call('rpcRecordCashHandover', 'tokA', { fromStaffId: 'S_003', toStaffId: 'S_002', amount: 41, handedOn: '2026-12-05', notes: '' }).catch(() => {})", w);
      await flush();
      t.eq(label + ': and a write with other figures is its own request', w.sent('rpcRecordCashHandover').length, 3);
    }
    {
      const w = world();
      vm.runInContext("call('rpcPayShifts', 'tokA', { staffId: 'S_003', attendanceIds: ['A1', 'A2'] }).catch(() => {})", w);
      await w.advance(50);
      vm.runInContext("call('rpcPayShifts', 'tokA', { staffId: 'S_003', attendanceIds: ['A1', 'A2'] }).catch(() => {})", w);
      await flush();
      t.eq(label + ': a payment tapped twice, 50 ms apart: one request', w.sent('rpcPayShifts').length, 1);
      vm.runInContext("call('rpcGetMyShiftState', 'tokA').catch(() => {})", w);
      vm.runInContext("call('rpcGetMyShiftState', 'tokA').catch(() => {})", w);
      await flush();
      t.eq(label + ': reads are not merged by the transport (cachedCall already does)', w.sent('rpcGetMyShiftState').length, 2);
    }
    {
      // The till open and the till close, through the page's own sheets, the buttons NOT stopping the second tap
      // (the page also disables them; this is the second line of defence, for any button that does not).
      const w = world();
      vm.runInContext("openShiftForm('vape', 100)", w);
      const d = w.dom();
      d.type('openCount', '100');
      const go = d.get('openSubmit');
      const first = go.onclick();
      await w.advance(50);
      const second = go.onclick();   // a tap that reached the handler although the button was disabled
      await flush();
      t.eq(label + ': the till open, two taps 50 ms apart: one rpcOpenShift', w.sent('rpcOpenShift').length, 1);
      w.sent('rpcOpenShift')[0].ok({ sessionId: 'VAP-1' });
      await flush();
      t.eq(label + ': both taps get the one answer (and the sheet closes)', await settled([first, second]) !== 'still waiting' && w.closed >= 1, true);   // (both continuations ran: two closeSheet calls are harmless)
    }
    {
      const w = world();
      vm.runInContext("closeShiftForm('VAP-1', 'vape', 100)", w);
      const d = w.dom();
      d.type('closeCash', '150'); d.type('closeCredit', '60'); d.type('closeDebit', '40'); d.type('closeMiscCash', '5'); d.type('closeCount', '210');
      const go = d.get('closeSubmit');
      const first = go.onclick();
      await w.advance(50);
      const second = go.onclick();
      await flush();
      t.eq(label + ': the till close, two taps 50 ms apart: one rpcCloseShift', w.sent('rpcCloseShift').length, 1);
      w.sent('rpcCloseShift')[0].ok({ variance: 0 });
      await flush();
      await settled([first, second]);
      t.eq(label + ': ... and the figures sent are the ones typed', w.sent('rpcCloseShift')[0].args[1].physicalCount, 210);
    }
    {
      // The audit: every write button of the page goes through call(); the guard is in the one place all of them use.
      const raw = (js.match(/call\('rpc[A-Za-z]+'/g) || []).filter(x => !/rpcGet/.test(x));
      const viaFetch = (js.match(/fetch\(/g) || []).length;
      t.ok(label + ': the page sends its writes only through call() (' + raw.length + ' call sites, no fetch of its own for an rpc)', raw.length > 60 && !/fetch\(['"`]\/rpc/.test(js) && viaFetch >= 0);
      t.ok(label + ': the handover and the payment buttons are among them', /call\('rpcRecordCashHandover'/.test(js) && /call\('rpcPayShifts'/.test(js));
    }

    // ── 8. Toasts ──
    {
      // A second toast replaces the first cleanly (the real toast()).
      const w = world();
      const src = 'let toastHideTimer = null;\n' + slice(js, '  function toast(msg, kind, action) {', '  // Dismiss toast on tap');
      let raf = [];
      const tw = Object.assign({}, { requestAnimationFrame: fn => raf.push(fn), setTimeout: w.setTimeout, clearTimeout: w.clearTimeout, Math, document: { createElement: () => { const b = { _k: [], className: '', textContent: '', onclick: null }; return b; } } });
      const kids = [];
      const toastEl = { _c: [], _text: '', get textContent() { return this._text; }, set textContent(v) { this._text = v; kids.length = 0; }, appendChild(n) { kids.push(n); }, offsetWidth: 0, classList: { add(c) { if (toastEl._c.indexOf(c) === -1) toastEl._c.push(c); }, remove(c) { toastEl._c = toastEl._c.filter(x => x !== c); }, contains: c => toastEl._c.indexOf(c) !== -1 } };
      Object.defineProperty(toastEl, 'className', { get: () => toastEl._c.join(' '), set: v => { toastEl._c = String(v).split(' ').filter(Boolean); } });
      tw.$ = () => toastEl;
      vm.createContext(tw);
      vm.runInContext(src + '\nthis.toast = toast;', tw);
      let undone = 0;
      tw.toast('Shift opened', 'success', { label: 'Undo', onClick: () => { undone++; } });
      raf.splice(0).forEach(f => f());
      t.ok(label + ': a toast with Undo shows, with its button', toastEl.classList.contains('show') && kids.length === 1 && toastEl.className.indexOf('success') !== -1);
      t.eq(label + ': (the Undo toast keeps itself up for 5 seconds: one timer)', w.timers.map(x => x.at), [5000]);
      tw.toast('Could not save', 'error');
      raf.splice(0).forEach(f => f());
      t.ok(label + ': a second toast replaces it: its words and colour, no Undo button left, shown', toastEl.textContent === 'Could not save' && kids.length === 0 && toastEl.className === 'toast error show');
      t.eq(label + ': and only the second one\'s hide timer is left running (the first cannot hide it early)', w.timers.map(x => x.at), [3000]);
      await w.advance(3001);
      t.ok(label + ': which hides it after its own 3 seconds', !toastEl.classList.contains('show'));
      t.eq(label + ': (the Undo of the replaced toast was never pressed)', undone, 0);
    }
    {
      // Tapping a toast dismisses it at once on touch (Operations app); Apps Script keeps the old click-only dismissal.
      for (const ops of [true, false]) {
        const block = slice(js, '  // Operations app only (card R8): the toast goes', '  // ============================================================\n  //  Modal helpers');
        const listeners = {};
        const el = { classList: { remove: c => { el.hidden = c === 'show' || el.hidden; }, contains: () => true }, addEventListener: (type, fn) => { listeners[type] = fn; } };
        const domReady = [];
        const cleared = [];
        const ctx = { clearTimeout: id => cleared.push(id), toastHideTimer: 7, document: { getElementById: () => el, addEventListener: (type, fn) => { if (type === 'DOMContentLoaded') domReady.push(fn); } }, $: () => el, isOpsApp_: () => ops };
        vm.createContext(ctx);
        vm.runInContext('let toastHideTimer = 7;\n' + block, ctx);
        domReady.forEach(f => f());
        if (ops) {
          t.ok(label + ': Operations app: the toast listens for the first touch (pointerdown)', typeof listeners.pointerdown === 'function');
          listeners.pointerdown({ target: { closest: () => null } });
          t.ok(label + ': ... which hides it at once and stops its timer', el.hidden === true && cleared.length === 1);
          el.hidden = false; cleared.length = 0;
          listeners.pointerdown({ target: { closest: s => (s === '.toast-action' ? {} : null) } });
          t.ok(label + ': ... except on its Undo button, which keeps its own tap', el.hidden === false && cleared.length === 0);
        } else {
          t.ok(label + ': Apps Script: no touch listener on the toast (the old click dismissal is all there is)', listeners.pointerdown === undefined);
        }
      }
    }

    // ── 9. iOS: :active on a plain element needs a touch listener ──
    {
      const line = (js.match(/^ {2}if \(isOpsApp_\(\)\) document\.addEventListener\('touchstart', function \(\) \{\}, \{ passive: true \}\);$/m) || [])[0];
      t.ok(label + ': the page adds ONE passive touchstart listener, for the Operations app only', !!line);
      for (const ops of [true, false]) {
        const seen = [];
        vm.runInContext(line, vm.createContext({ isOpsApp_: () => ops, document: { addEventListener: (type, fn, opts) => seen.push([type, typeof fn, opts && opts.passive]) } }));
        t.eq(label + ': ' + (ops ? 'Operations app' : 'Apps Script') + ': listeners added', seen, ops ? [['touchstart', 'function', true]] : []);
      }
    }

    // ── 10. Inside Apps Script none of it runs: the old sign-out waits for the server, then leaves ──
    {
      const w = world({ apps: true });
      t.ok(label + ': Apps Script: isOpsApp_() is false', vm.runInContext('isOpsApp_()', w) === false);
      w.onLogout();
      await flush();
      t.ok(label + ': Apps Script: the tap on sign-out leaves the person where they are until the server has answered (as it always did)', w.loginShown === false && w.state.me !== null && w.sent('rpcLogout').length === 1);
      w.sent('rpcLogout')[0].ok({ success: true });
      await flush();
      t.ok(label + ': Apps Script: then the sign-in page, once', w.loginShown === true && w.state.me === null && w.loginLoads === 1);
      const w2 = world({ apps: true });
      vm.runInContext("call('rpcRecordCashHandover', 'tokA', { amount: 5 }).catch(() => {})", w2);
      vm.runInContext("call('rpcRecordCashHandover', 'tokA', { amount: 5 }).catch(() => {})", w2);
      await flush();
      t.eq(label + ': Apps Script: call() does not join two identical writes (it never did)', w2.sent('rpcRecordCashHandover').length, 2);
      t.ok(label + ': Apps Script: no progress line is made', w2.bars.length === 0);
    }
  }]);
});

(async () => {
  for (const [label, job] of jobs) {
    try { await job(); } catch (e) { t.ok(label + ': ran without throwing — ' + (e && e.stack || e), false); }
  }
  t.done();
})();
