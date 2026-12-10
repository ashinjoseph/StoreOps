// ============================================================
//  read-only — the old app frozen after the move (card K1, ADR-0044)
// ============================================================
//  While the config tab's app_read_only is TRUE the old app changes nothing
//  and sends nothing. This suite holds down the parts that can be read from
//  the source: every rpc* is classified as a read or a write in ONE list in
//  WebApp.gs; a write's first statement is the guard, so it refuses before
//  any module (or even the session) is touched; the setting's parsing; the
//  Notifier, the Monday trigger and the public pages while frozen; the page's
//  read-only line (Apps Script only, never in the Operations app); and that
//  nothing gains a field while NOT frozen. The whole-app proof (every call,
//  every tab cell for cell) is ops/test/old-app-frozen.test.ts.
// ============================================================
const H = require('./_lib/harness');
const t = H.suite('read-only: the old app frozen after the move');

const WEB = H.read('WebApp.gs');
const MOVED = 'https://ops.example.test/';
const SENTENCE = 'StoreOps has moved to ' + MOVED + ' This copy is read-only now, so nothing was saved.';
// A regression should report every assertion it breaks, not die on the first
// missing function: each section runs inside guard().
const guard = (label, fn) => { try { fn(); } catch (e) { t.ok(label + ' — threw: ' + e.message, false); } };
const SENTENCE_NO_ADDRESS = 'StoreOps has moved to its new app. This copy is read-only now, so nothing was saved.';

// ── The one list ────────────────────────────────────────────
guard('The one list', () => {
t.section('Every rpc* is a read or a write, in one list');
const rpcNames = [];
{
  const re = /^function (rpc[A-Za-z0-9_]*)\s*\(/gm;
  let m;
  while ((m = re.exec(WEB))) rpcNames.push(m[1]);
}
let ACCESS = null;
{
  const m = /^const RPC_ACCESS_ = (\{[\s\S]*?\n\});/m.exec(WEB);
  t.ok('WebApp.gs declares const RPC_ACCESS_ = { read: [...], write: [...] }', !!m);
  if (m) ACCESS = new Function('return ' + m[1])();
}
ACCESS = ACCESS || { read: [], write: [] };
const reads = ACCESS.read || [], writesList = ACCESS.write || [];
t.ok('there are 62 rpc* functions (the contract\'s count)', rpcNames.length === 62);
t.eq('every rpc* function is in exactly one class',
     rpcNames.filter(n => (reads.indexOf(n) !== -1) + (writesList.indexOf(n) !== -1) !== 1), []);
t.eq('every name in the list is an rpc* function of WebApp.gs',
     reads.concat(writesList).filter(n => rpcNames.indexOf(n) === -1), []);
t.eq('no name is listed twice', reads.concat(writesList).filter((n, i, a) => a.indexOf(n) !== i), []);
t.ok('signing in and out are reads (they still work while frozen)',
     ['rpcLogin', 'rpcLogout', 'rpcGetActiveStaffForLogin'].every(n => reads.indexOf(n) !== -1));
t.ok('the money writes are writes',
     ['rpcPayShifts', 'rpcPayBonus', 'rpcUndoPayment', 'rpcCloseShift', 'rpcOpenShift', 'rpcRecordCashHandover',
      'rpcVoidCashHandover', 'rpcRunCommissionEngine', 'rpcReconcileDay', 'rpcNotifyShiftOpen'].every(n => writesList.indexOf(n) !== -1));

t.section('A write\'s first statement is the guard');
const firstStatement = name => {
  const src = H.fnSource(WEB, name);
  const body = src.slice(src.indexOf('{') + 1)
    .replace(/^\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*/g, '').trimStart();
  return body.slice(0, body.indexOf(';') + 1);
};
t.eq('every write starts with _refuseWhileReadOnly(); (before its session, its role, its try)',
     writesList.filter(n => rpcNames.indexOf(n) !== -1 && firstStatement(n) !== '_refuseWhileReadOnly();'), []);
t.eq('no read calls the guard (a read must keep working)',
     reads.filter(n => rpcNames.indexOf(n) !== -1 && /_refuseWhileReadOnly\(/.test(H.fnSource(WEB, n))), []);

// Loaded for real: every module a write could reach is a trap. Frozen, each
// write must throw the sentence and touch nothing, not even the session.
const MODULES = ['Staff', 'Auth', 'TillSessions', 'Attendance', 'Sales', 'Payments', 'Bonuses', 'Reconcile',
  'CashHandling', 'Commissions', 'CommissionRules', 'Suppliers', 'OrderCatalog', 'ShoppingList',
  'ProductMaster', 'ProductTypes', 'Notifier', 'AuditLog', 'PublicReport'];
let touched = [];
const traps = {};
MODULES.forEach(name => {
  traps[name] = new Proxy({}, { get: (_, p) => (typeof p === 'string' ? (...a) => { touched.push(name + '.' + p); throw new Error('TRAP'); } : undefined) });
});
const frozenConfig = moved => ({ app_read_only: 'TRUE', app_moved_to_url: moved || '' });
H.sheets({ config: frozenConfig('') });
let W = H.load(['Util.gs', 'WebApp.gs'], Object.assign({}, traps));
const refusedWith = (name, expected) => {
  touched = [];
  let msg = null;
  try { W[name]('a-token', { staffId: 'S_003', amount: 10, sessionId: 'X', company: 'vape' }, 'x'); }
  catch (e) { msg = e.message; }
  return msg === expected && touched.length === 0 ? null : { name, msg, touched };
};
t.eq('frozen, no address: every write throws the sentence and reaches no module',
     writesList.filter(n => typeof W[n] === 'function').map(n => refusedWith(n, SENTENCE_NO_ADDRESS)).filter(Boolean), []);
H.sheets({ config: frozenConfig(MOVED) });
t.eq('frozen, with the new address: the sentence names it',
     writesList.filter(n => typeof W[n] === 'function').map(n => refusedWith(n, SENTENCE)).filter(Boolean), []);
t.ok('the sentence is plain words: no code in front, no "rpcX:" prefix', !/^[A-Z_]+:|^rpc/.test(SENTENCE));
});

// ── The setting ─────────────────────────────────────────────
guard('The setting', () => {
t.section('The setting: only a true value freezes');
const roFor = (value, moved) => {
  const cfg = {};
  if (value !== undefined) cfg.app_read_only = value;
  if (moved !== undefined) cfg.app_moved_to_url = moved;
  H.sheets({ config: cfg });
  return H.load(['Util.gs']).Util.readOnly();
};
t.eq('TRUE', roFor('TRUE'), { movedTo: '' });
t.eq('true (any case, spaces around)', roFor(' True '), { movedTo: '' });
t.eq('a ticked checkbox (boolean true)', roFor(true), { movedTo: '' });
[undefined, '', 'FALSE', 'false', false, 'yes', '1', 1, 'TRUE!'].forEach(v =>
  t.eq('not frozen: ' + JSON.stringify(v === undefined ? '(no row)' : v), roFor(v), null));
t.eq('the new address is kept when it is a web address', roFor('TRUE', ' ' + MOVED + ' '), { movedTo: MOVED });
t.eq('anything else is no address (never a javascript: link)', roFor('TRUE', 'javascript:alert(1)'), { movedTo: '' });
t.eq('no config tab: not frozen', (() => { H.sheets({}); return H.load(['Util.gs']).Util.readOnly(); })(), null);
});

// ── Nothing gains a field while NOT frozen ─────────────────
guard('Nothing gains a field while NOT frozen', () => {
t.section('The page learns it is frozen only from fields sent while frozen');
const pageStubs = {
  Auth: { validate: () => ({ staffId: 'S_003', name: 'Maya Chen', role: 'employee', companiesAuthorized: ['vape'] }), require() {} },
  Staff: { getActive: () => [{ staffId: 'S_003', name: 'Maya Chen' }], getAll: () => [] },
};
const bootAndLogin = cfg => {
  H.sheets({ config: cfg });
  const w = H.load(['Util.gs', 'WebApp.gs'], pageStubs);
  const quiet = console.error; console.error = () => {};
  try { return { boot: w.rpcGetBootstrap('tok'), login: w.rpcGetActiveStaffForLogin() }; }
  finally { console.error = quiet; }
};
let r = bootAndLogin({ app_read_only: 'FALSE', app_moved_to_url: MOVED });
t.eq('not frozen: rpcGetBootstrap has exactly the keys it always had', Object.keys(r.boot), ['me', 'shift']);
t.eq('not frozen: rpcGetActiveStaffForLogin has exactly the keys it always had', Object.keys(r.login), ['success', 'staff']);
r = bootAndLogin({ app_read_only: 'TRUE', app_moved_to_url: MOVED });
t.eq('frozen: rpcGetBootstrap carries readOnly with the new address', r.boot.readOnly, { movedTo: MOVED });
t.eq('frozen: rpcGetActiveStaffForLogin carries it too (the sign-in screen shows the line)', r.login.readOnly, { movedTo: MOVED });
});

// ── Notifier ────────────────────────────────────────────────
guard('Notifier', () => {
t.section('No WhatsApp message leaves while frozen; the check says why');
const NCFG = {
  notifier_enabled: 'true', whatsapp_api_url: 'https://graph.facebook.com/v21.0/100000000000001/messages',
  whatsapp_api_token: 'TOKEN', whatsapp_target_number: '14165550100', whatsapp_template_shift_open: 'shift_open',
};
let fetched = [];
const notifier = extra => {
  fetched = [];
  H.sheets({ config: Object.assign({}, NCFG, extra) });
  return H.load(['Util.gs', 'Notifier.gs'], {
    UrlFetchApp: { fetch: url => { fetched.push(url); return { getResponseCode: () => 200, getContentText: () => '{}' }; } },
  }).Notifier;
};
let N = notifier({ app_read_only: 'TRUE' });
t.eq('sendOp: not sent, reason read_only', N.sendOp('shift_open', ['a', 'b', 'c'], 'plain'), { sent: false, reason: 'read_only' });
t.eq('sendWhatsApp: not sent', N.sendWhatsApp('hello').reason, 'read_only');
t.eq('sendTemplate: not sent', N.sendTemplate('shift_open', ['a']).reason, 'read_only');
const d = N.diagnose();
t.eq('nothing was fetched (not even the check\'s question to Meta)', fetched, []);
t.ok('diagnose names the freeze first, as a failed check', d.checks[0] && d.checks[0].name === 'read_only' && d.checks[0].ok === false && d.ok === false);
t.ok('in plain words', /read-only|frozen/i.test(d.checks[0].label + ' ' + d.checks[0].detail));
N = notifier({ app_read_only: 'FALSE' });
t.eq('not frozen: sendOp sends, as before', N.sendOp('shift_open', ['a', 'b', 'c'], 'plain').sent, true);
t.ok('not frozen: diagnose has no read_only check', N.diagnose().checks.every(c => c.name !== 'read_only'));
});

// ── The Monday trigger ─────────────────────────────────────
guard('The Monday trigger', () => {
t.section('The Monday commission trigger does nothing while frozen');
const trigger = cfg => {
  H.sheets({ config: cfg });
  const audit = [];
  const M = H.load(['Util.gs', 'CommissionRules.gs', 'Bonuses.gs', 'Commissions.gs'], { AuditLog: { write: e => audit.push(e) } });
  let ran = 0;
  M.Commissions.runForPreviousWeek = () => { ran++; return {}; };
  M.commissionsTriggerHandler();
  return { ran, audit: audit.length };
};
t.eq('frozen: no run, no audit row', trigger({ app_read_only: 'TRUE' }), { ran: 0, audit: 0 });
t.eq('not frozen: it runs', trigger({ app_read_only: 'FALSE' }), { ran: 1, audit: 0 });
});

// ── The public pages ───────────────────────────────────────
guard('The public pages', () => {
t.section('The public pages say they stopped (no address, no new scriptlet)');
const pageOut = (file, payload) => {
  const js = H.clientScriptFrom(H.read(file)).replace(/<\?!= payload \?>/, 'PAYLOAD');
  const app = { innerHTML: '' };
  H.sandbox(js, {
    PAYLOAD: payload,
    document: { getElementById: () => app, querySelector: () => null },
    console: { log() {}, error() {} },
  });
  return app.innerHTML;
};
const STOPPED = /stopped on 2026-11-20[^<]*StoreOps moved[\s\S]*newest message/;
const recon = { days: 7, fromStr: '2026-11-14', toStr: '2026-11-20', generatedAt: '',
  reserve: { unavailable: 'x' }, cash: { unavailable: 'x' }, reconcile: { unavailable: 'x' } };
const sales = { days: 60, unavailable: 'Report temporarily unavailable.' };
['Public.html', 'PublicSales.html'].forEach(file => {
  const base = file === 'Public.html' ? recon : sales;
  t.ok(file + ': frozen, the line names the day it stopped and the newest message',
       STOPPED.test(pageOut(file, Object.assign({}, base, { frozen: { lastDay: '2026-11-20' } }))));
  t.ok(file + ': the day is escaped', !/<b>x/.test(pageOut(file, Object.assign({}, base, { frozen: { lastDay: '<b>x' } }))));
  t.ok(file + ': not frozen, no line', !/StoreOps moved/.test(pageOut(file, base)));
  const html = H.read(file);
  t.eq(file + ': still exactly one scriptlet', (html.match(/<\?/g) || []).length, 1);
  t.ok(file + ': no new-app address on the page', !/\bmovedTo\b|app_moved_to_url/.test(html));
});
const publicPayload = (fnName, cfg) => {
  H.sheets({ config: cfg });
  let captured = null;
  const w = H.load(['Util.gs', 'WebApp.gs'], {
    PublicReport: { build: () => ({ days: 7 }), buildSales: () => ({ days: 60 }) },
    TillSessions: { getAll: () => [{ date: new Date(2026, 10, 19) }, { date: new Date(2026, 10, 20) }, { date: '' }] },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
      createTemplateFromFile: () => { const tpl = { evaluate: () => { captured = tpl.payload; const c = { setTitle: () => c, setXFrameOptionsMode: () => c, addMetaTag: () => c }; return c; } }; return tpl; },
    },
  });
  w[fnName]({ parameter: {} });
  return captured;
};
['publicReconPage_', 'publicSalesPage_'].forEach(fn => {
  const frozen = publicPayload(fn, { app_read_only: 'TRUE', app_moved_to_url: MOVED });
  t.ok(fn + ': frozen, the payload says the last day with a shift', JSON.parse(frozen).frozen.lastDay === '2026-11-20');
  t.ok(fn + ': and never the new address', frozen.indexOf('ops.example.test') === -1);
  t.ok(fn + ': not frozen, no frozen field', !('frozen' in JSON.parse(publicPayload(fn, { app_read_only: 'FALSE' }))));
});
});

// ── The page's line ────────────────────────────────────────
guard("The page's line", () => {
t.section('Every screen of the old app shows the line; the Operations app never does');
const INDEX = H.read('Index.html');
const lineCode = ['esc', 'readOnlyLineHtml_', 'noteReadOnly_'].map(n => H.fnSource(INDEX, n)).join('\n');
t.ok('the sign-in screen hands its staff list to noteReadOnly_', /call\('rpcGetActiveStaffForLogin'\);\s*if \(!res\.success\)[^\n]*\n\s*noteReadOnly_\(res\);/.test(H.fnSource(INDEX, 'loadLoginScreen')));
  t.ok('the boot (a session restored) hands its answer to noteReadOnly_', /call\('rpcGetBootstrap', savedToken\);\s*noteReadOnly_\(boot\);/.test(INDEX));
  t.ok('call() itself is untouched (no noteReadOnly_ in it)', H.fnSource(INDEX, 'call').indexOf('noteReadOnly_') === -1);
const lineFor = (res, ops) => {
  const body = { children: [], firstChild: null, insertBefore(el) { this.children.unshift(el); this.firstChild = el; } };
  const made = [];
  const doc = {
    body,
    getElementById: id => made.find(e => e.id === id) || null,
    createElement: () => { const e = { id: '', style: {}, innerHTML: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }; made.push(e); return e; },
  };
  const c = H.sandbox(lineCode + '\nfunction isOpsApp_() { return ' + (ops ? 'true' : 'false') + '; }', { document: doc });
  c.noteReadOnly_(res);
  c.noteReadOnly_(res);   // a second answer does not add a second line
  return body.children;
};
let shown = lineFor({ me: {}, readOnly: { movedTo: MOVED } }, false);
t.eq('Apps Script, frozen: one line, at the top of the page', shown.length, 1);
t.ok('it says the copy is read-only since the move', shown[0] && /read-only since the move/.test(shown[0].innerHTML));
t.ok('and links the new address (opening outside the Apps Script frame)',
     shown[0] && shown[0].innerHTML.indexOf('href="' + MOVED + '" target="_top"') !== -1);
shown = lineFor({ readOnly: { movedTo: '' } }, false);
t.ok('no address set: the line, with no link', shown.length === 1 && shown[0].innerHTML.indexOf('href') === -1);
shown = lineFor({ readOnly: { movedTo: 'javascript:alert(1)' } }, false);
t.ok('a non-web address is never a link', shown.length === 1 && shown[0].innerHTML.indexOf('href') === -1);
shown = lineFor({ readOnly: { movedTo: 'https://x.test/"><img src=x onerror=1>' } }, false);
t.ok('the address is escaped', shown.length === 1 && shown[0].innerHTML.indexOf('<img') === -1);
t.eq('Apps Script, not frozen: no line', lineFor({ me: {}, shift: null }, false).length, 0);
t.eq('answers that are not objects: no line', lineFor(null, false).length + lineFor([1], false).length + lineFor('x', false).length, 0);
t.eq('the Operations app, even with readOnly in an answer: no line', lineFor({ readOnly: { movedTo: MOVED } }, true).length, 0);
});

t.done();
