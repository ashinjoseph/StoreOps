// ============================================================
//  ui-signin-devices — known phones and "Let them sign in" (card R1)
// ============================================================
//  ADR-0034. In the Operations app the sign-in page sends the phone's
//  device token for the chosen name (a third argument) and keeps the one
//  the server hands back, one per name, in localStorage; it never reaches
//  state.me, storeops_me, a toast or the screen, and signing out keeps it.
//  Inside Apps Script the page sends two arguments and stores what it
//  always stored: the handler is the old one byte for byte but for the two
//  lines that only run in the Operations app. The page shows the server's
//  words for every refusal. The Staff screen offers "Let them sign in" to
//  an admin for anyone switched on and to a manager for an employee, and
//  sends rpcAllowSignIn through `call` only.
//  Run against src/Index.html and the Worker's built page.
// ============================================================
const crypto = require('crypto');
const vm = require('vm');
const H = require('./_lib/harness');
const t = H.suite('Sign-in: known phones and "Let them sign in" (card R1)');

const OPEN = "  $('loginBtn').onclick = async () => {";
const END = '  // Submit on Enter from PIN';
/** SHA-256 of the handler as it was before card R1 (commit 574e51a), from OPEN up to END. */
const OLD_HANDLER_SHA256 = 'ecec3f20903433b614f6c2790515b13f56630f749457e367c9bc5507543c069f';
const R1_LINES = [
  "      // The Operations app also sends this phone's device token for the name (card R1); Apps Script, two arguments as always.\n",
  "      const res = isOpsApp_() ? await call('rpcLogin', name, pin, { deviceToken: deviceTokenFor_(name) }) : await call('rpcLogin', name, pin);\n",
  '      if (isOpsApp_()) keepDeviceToken_(name, res);\n',
];
const OLD_CALL = "      const res = await call('rpcLogin', name, pin);\n";
const KEEP = ['deviceTokensKept_', 'deviceTokenFor_', 'keepDeviceToken_'];
const TOKEN = 'a'.repeat(64);
const TOKEN2 = 'b'.repeat(64);
const MESSAGES = [
  'Invalid name or code',
  'This account is switched off: ask a manager.',
  'Too many wrong tries for this name. Try again in 54 minutes, or ask a manager to let you sign in.',
  'Too many wrong tries from this network. Try again in 39 minutes, or ask a manager to let you sign in.',
  'Sign-in on new phones is paused for 50 minutes: there have been too many wrong tries. A phone that has signed in here before still works, or ask a manager to let you sign in.',
  'Too many wrong tries on this phone. Try again in 1 minute, or ask a manager to let you sign in.',
];

const pending = [];
H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const start = js.indexOf(OPEN);
  const end = js.indexOf(END, start);
  t.ok(label + ': the sign-in handler is found', start !== -1 && end > start);
  const handler = js.slice(start, end);

  // ── Apps Script: the old handler, byte for byte, but for the Operations-only lines ──
  {
    const reverted = handler.replace(R1_LINES[0] + R1_LINES[1], OLD_CALL).replace(R1_LINES[2], '');
    t.ok(label + ': the handler holds the three R1 lines once each', R1_LINES.every(l => handler.split(l).length === 2));
    t.eq(label + ': with them taken out, the handler is the old one byte for byte', crypto.createHash('sha256').update(reverted).digest('hex'), OLD_HANDLER_SHA256);
  }

  // A world: the real handler and the three helpers, over stubs that record what they are given.
  const lifted = KEEP.map(n => H.fnSource(js, n)).join('\n') + '\n' + handler.replace(OPEN, 'onLogin = async () => {');
  function world(ops, answer, kept) {
    const store = new Map(Object.entries(kept || {}));
    const w = {
      sent: [], writes: [], reads: [], said: [], entered: 0,
      JSON, Array, Error,
      state: {},
      onLogin: null,
      els: { loginName: { value: 'Priya Nair' }, loginPin: { value: '1234' }, loginBtn: { disabled: false, textContent: '' } },
      localStorage: {
        getItem: k => { w.reads.push(k); return store.has(k) ? store.get(k) : null; },
        setItem: (k, v) => { w.writes.push([k, v]); store.set(k, String(v)); },
        removeItem: k => store.delete(k),
      },
      store,
    };
    Object.assign(w, {
      $: id => w.els[id],
      hideLoginError: () => {},
      showLoginError: m => { w.said.push(m); },
      isOpsApp_: () => ops,
      enterApp: () => { w.entered++; },
      call: async (...args) => { w.sent.push(args); return answer(args); },
    });
    vm.createContext(w);
    vm.runInContext(lifted, w);
    return w;
  }
  const ok = extra => Object.assign({ success: true, token: 'tok123', staffId: 'S_001', name: 'Priya Nair', role: 'admin', companiesAuthorized: ['cstore'] }, extra || {});

  pending.push((async () => {
    // Apps Script: two arguments; the same three writes as always; the device store is never read or written.
    {
      const w = world(false, () => ok());
      await w.onLogin();
      t.eq(label + ': Apps Script sends rpcLogin(name, pin), nothing more', w.sent, [['rpcLogin', 'Priya Nair', '1234']]);
      t.eq(label + ': Apps Script stores what it always stored', w.writes.map(x => x[0]), ['storeops_last_name', 'storeops_token', 'storeops_me']);
      t.ok(label + ': Apps Script never reads or writes storeops_devices', w.reads.indexOf('storeops_devices') === -1 && !w.store.has('storeops_devices'));
      t.eq(label + ': and enters the app', w.entered, 1);
    }
    // The Operations app, a new phone: sends null; keeps the token it is given, under the name; never in state.me or storeops_me.
    {
      const w = world(true, () => ok({ deviceToken: TOKEN }));
      await w.onLogin();
      t.eq(label + ': a new phone sends a third argument with no token', w.sent, [['rpcLogin', 'Priya Nair', '1234', { deviceToken: null }]]);
      t.eq(label + ': the token is kept under the name', JSON.parse(w.store.get('storeops_devices')), { 'Priya Nair': TOKEN });
      t.ok(label + ': and nowhere else (not state.me, not storeops_me)', JSON.stringify(w.state).indexOf(TOKEN) === -1 && w.store.get('storeops_me').indexOf(TOKEN) === -1);
      t.eq(label + ': storeops_me is the old answer', Object.keys(JSON.parse(w.store.get('storeops_me'))).sort(), ['companiesAuthorized', 'name', 'role', 'staffId', 'success', 'token']);
    }
    // A known phone: sends the kept token for that name only; another name on the same phone sends none; tokens of several names are kept apart.
    {
      const w = world(true, args => ok({ deviceToken: args[1] === 'Priya Nair' ? TOKEN : TOKEN2, name: args[1] }), { storeops_devices: JSON.stringify({ 'Priya Nair': TOKEN }) });
      await w.onLogin();
      w.els.loginName.value = 'Daniel Okafor';
      w.els.loginPin.value = '2222'; // the handler empties the box after each try
      await w.onLogin();
      t.eq(label + ': the kept token goes only with its own name', w.sent.map(a => a[3]), [{ deviceToken: TOKEN }, { deviceToken: null }]);
      t.eq(label + ': one token per name on a shared phone', JSON.parse(w.store.get('storeops_devices')), { 'Priya Nair': TOKEN, 'Daniel Okafor': TOKEN2 });
    }
    // Damaged storage is no token, never a crash.
    {
      const w = world(true, () => ok({ deviceToken: TOKEN }), { storeops_devices: '{not json' });
      await w.onLogin();
      t.eq(label + ': unreadable storage sends no token and is replaced', [w.sent[0][3], JSON.parse(w.store.get('storeops_devices'))], [{ deviceToken: null }, { 'Priya Nair': TOKEN }]);
    }
    // Every refusal shows the server's words, and keeps nothing.
    for (const m of MESSAGES) {
      const w = world(true, () => ({ success: false, error: m }));
      await w.onLogin();
      t.eq(label + ': shows "' + m.slice(0, 40) + '…"', [w.said, w.entered, w.store.has('storeops_devices')], [[m], 0, false]);
    }
  })());

  // ── The token's reach in the page ──
  {
    const own = KEEP.map(n => H.fnSource(js, n)).join('\n');
    t.eq(label + ': storeops_devices is named only in the three helpers', js.split('storeops_devices').length, own.split('storeops_devices').length);
    t.ok(label + ': signing out does not forget the phone', H.fnSource(js, 'leaveApp').indexOf('storeops_devices') === -1);
    t.ok(label + ': no var in the new code', !/\bvar\b/.test(own + H.fnSource(js, 'staffAllowSignIn_')));
  }

  // ── The Staff screen's button ──
  {
    const lift = ['esc', 'money', 'staffRoleLabel_', 'staffTillsText_', 'staffRateText_', 'staffBadge_', 'staffRowHTML_', 'staffAllowSignIn_'].map(n => (n === 'staffAllowSignIn_' ? 'async ' : '') + H.fnSource(js, n)).join('\n');
    const consts = /  const STAFF_ROLES = [^\n]*\n/.exec(js)[0];
    const w = { sent: [], toasts: [], state: { token: 'tok' }, Intl, Number, String, Math, haptic: () => {}, handleRpcError: e => w.toasts.push([e.message, 'nl']) };
    w.toast = (m, k) => w.toasts.push([m, k]);
    w.call = async (...a) => { w.sent.push(a); if (a[2].staffId === 'S_X') throw new Error('A manager can let an employee sign in only: ask an admin.'); return { staffId: a[2].staffId }; };
    vm.createContext(w);
    vm.runInContext(consts + lift, w);
    const row = (p, isAdmin) => vm.runInContext('staffRowHTML_', w)(Object.assign({ companies: ['cstore'], hasPin: true, active: true, openTills: [], cashHeld: 0 }, p), isAdmin);
    const has = h => h.indexOf('data-allow-signin=') !== -1;
    t.eq(label + ': an admin sees the button on everyone switched on, whatever the role', ['admin', 'manager', 'payroll_admin', 'employee'].map(r => has(row({ staffId: 'S_1', name: 'A', role: r }, true))), [true, true, true, true]);
    t.eq(label + ': a manager sees it on employees only', ['admin', 'manager', 'payroll_admin', 'employee'].map(r => has(row({ staffId: 'S_1', name: 'A', role: r }, false))), [false, false, false, true]);
    t.ok(label + ': never on someone switched off', !has(row({ staffId: 'S_1', name: 'A', role: 'employee', active: false }, true)));
    t.ok(label + ': the button says so, and the id is escaped', /data-allow-signin="S_&lt;1&gt;"[^>]*>Let them sign in<\/button>/.test(row({ staffId: 'S_<1>', name: 'A', role: 'employee' }, false)));
    pending.push((async () => {
      const btn = { disabled: false };
      await vm.runInContext('staffAllowSignIn_', w)({ staffId: 'S_003', name: 'Maya Chen' }, btn);
      await vm.runInContext('staffAllowSignIn_', w)({ staffId: 'S_X', name: 'Priya Nair' }, btn);
      t.eq(label + ': it sends rpcAllowSignIn with the session and the person, through call', w.sent, [['rpcAllowSignIn', 'tok', { staffId: 'S_003' }], ['rpcAllowSignIn', 'tok', { staffId: 'S_X' }]]);
      t.eq(label + ': and says what happened, or the server\'s words', w.toasts, [['✓ Maya Chen can sign in once in the next 15 minutes', 'success'], ['A manager can let an employee sign in only: ask an admin.', 'error']]);
      t.ok(label + ': the button is usable again', btn.disabled === false);
    })());
  }
});

Promise.all(pending).then(() => t.done(), e => { t.ok('no error: ' + e.message, false); t.done(); });
