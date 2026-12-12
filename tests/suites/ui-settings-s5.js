// ============================================================
//  ui-settings-s5 — the Settings screen's warnings and names, and a message that was not sent in plain words (card S5)
// ============================================================
//  Operations app only; inside Apps Script every screen is exactly as it was:
//   - Settings: each warning the server sends is one amber line under its own group, escaped, in the form of the
//     till key's and the lockout's; the cash manager shows by name (the stored value stays the id); a screen with no
//     warnings is what it was. Inside Apps Script the same data draws the same HTML as the frozen copy of the screen
//     at a84dc85 (tests/suites/_lib/settings-before-s5.txt): no warning, the raw value.
//   - A message that was not sent: the open message, the close message after the day is reconciled and the
//     Reconcile today button. A cashier and a manager are told "The close message could not be sent. The close
//     itself is saved. Tell a manager." (no template name, code, number or Meta's words). An admin is told the same,
//     then the cause in plain words from the setup check (a second call, rpcCheckWhatsApp, for an admin only). Inside
//     Apps Script the toast is the old developer's line and no setup check is asked for.
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('Settings warnings and names; a message that was not sent, in plain words');

const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'settings-before-s5.txt'), 'utf8');
const tick = () => new Promise(r => setImmediate(r));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const count = (s, n) => s.split(n).length - 1;
const HOSTILE = '<img src=x onerror="alert(1)">';

(async () => {
  for (const [label, js] of H.uiScripts()) {
    t.section('Against ' + label);

    // ── The Settings screen ──
    {
      const NAMES = ['esc', 'settingShown_', 'settingsWarnHTML_', 'tillWarnHTML_', 'lockoutWarnHTML_', 'backupLineHTML_', 'reportLinkHTML_', 'renderSettingsTab', 'isOpsApp_'];
      const own = ['settingsWarnHTML_', 'renderSettingsTab', 'notSentToast_', 'sendFailedWords_', 'sendFailedCause_', 'sendFailedDetail_'].map(n => H.fnSource(js, n)).join('\n');
      t.ok('no var, no storage and no template tag in the new functions', !/\bvar\b/.test(own) && !/localStorage|sessionStorage/.test(own) && own.indexOf('<?') === -1);
      const lifted = ['let backupNote_ = null;', 'let reportLinkMade_ = null;', ...NAMES.map(n => H.fnSource(js, n))].join('\n');
      const world = (ops, extra) => {
        const w = { html: '', state: { token: 'tok', me: { role: 'admin' } }, window: ops ? { STOREOPS_APP: 'ops' } : {}, Number, String, JSON, Promise, Error, RegExp, Array, Object, Math, Date, Intl,
          moreBack: () => '', haptic() {}, toast() {}, openSettingSheet() {}, loadSettingsTab() {}, handleRpcError() {}, closeSheet() {}, openSheet() {},
          $: id => (id === 'view-settings' ? { set innerHTML(h) { w.html = h; }, get innerHTML() { return w.html; }, querySelectorAll: () => [] } : null) };
        Object.assign(w, extra || {});
        vm.createContext(w);
        vm.runInContext(lifted, w);
        w.render = data => { vm.runInContext('renderSettingsTab', w)(data); return w.html; };
        return w;
      };
      const row = (key, group, extra) => Object.assign({ key, value: null, default: '', blankReads: '', read: 'text', description: 'About ' + key, isDefault: true, group }, extra || {});
      const SETTINGS = [
        row('cash_manager_staff_id', 'Tills and cash', { value: 'S_002', isDefault: false, shown: 'Bram Hale' }),
        row('cstore_card_split', 'Tills and cash', { read: 'boolean', value: 'true', isDefault: false }),
        row('notifier_enabled', 'WhatsApp', { read: 'boolean', value: 'true', isDefault: false }),
        row('till_enabled', 'Till', { read: 'boolean', value: 'true', isDefault: false }),
        row('receipt_archive_after_days', 'Other', { read: 'number', value: '31', isDefault: false }),
      ];
      const WARNINGS = [
        { group: 'Tills and cash', text: 'The cstore is set to report one card total from 2026-11-20, but its close sheet still asks for credit and debit.' },
        { group: 'WhatsApp', text: 'Messages are on but cannot be sent: the access token is not set.' },
        { group: 'Other', text: 'Receipt files count as archived after 31 days. ' + HOSTILE },
      ];
      const data = o => Object.assign({ settings: SETTINGS, other: [], secrets: [], warnings: WARNINGS, reportLink: { secretSet: true, inMessages: true, warning: null } }, o || {});

      const ops = world(true).render(data());
      t.eq('each warning is one amber line, with the till key\'s form (3 of them)', count(ops, 'data-setting-warning="1" role="alert" style="background:#fef3c7;color:#92400e;border:1px solid #f59e0b'), 3);
      const at = s => ops.indexOf(s);
      t.ok('the card-layout warning is in Tills and cash: after its heading, before the WhatsApp heading', at('>Tills and cash<') < at('report one card total from 2026-11-20') && at('report one card total from 2026-11-20') < at('>WhatsApp<'));
      t.ok('the messages warning is under WhatsApp, before its first setting', at('>WhatsApp<') < at('access token is not set') && at('access token is not set') < at('About notifier_enabled'));
      t.ok('the archive warning is under Other', at('>Other<') < at('Receipt files count as archived after 31 days.'));
      t.ok('a warning\'s text is escaped where it is shown', ops.indexOf(HOSTILE) === -1 && ops.indexOf('&lt;img src=x') !== -1);
      t.ok('a warning with no group on the screen is not shown twice or lost: the Till group has none', count(ops, 'data-setting-warning="1"') === 3 && at('>Till<') > 0);
      t.ok('the cash manager is shown by name, not as a staff id', ops.indexOf('>Bram Hale<') !== -1 && ops.indexOf('S_002') === -1);
      t.eq('no warnings from the server: no warning line', count(world(true).render(data({ warnings: [] })), 'data-setting-warning'), 0);
      t.eq('an answer with no `warnings` at all (an older server) draws no warning and does not fail', count(world(true).render(data({ warnings: undefined })), 'data-setting-warning'), 0);
      t.ok('the till key and lockout warnings are as they were', world(true).render(data({ tillKeyExpiry: { warn: true, message: 'The till\'s key expires today.' } })).indexOf('data-till-warning="1"') !== -1);

      // Inside Apps Script: the same data draws what the frozen screen draws.
      const old = world(false);
      vm.runInContext(FROZEN, old); // the two functions as they were, over the same helpers
      const same = world(false);
      for (const d of [data(), data({ warnings: [] }), data({ settings: [] })]) {
        t.eq('Apps Script: the screen is what it was, whatever the server sends (no warning, the raw value)', same.render(d), old.render(d));
      }
      t.ok('Apps Script: no warning line and the id as stored', same.render(data()).indexOf('data-setting-warning') === -1 && same.render(data()).indexOf('S_002') !== -1 && same.render(data()).indexOf('Bram Hale') === -1);
    }

    // ── A message that was not sent ──
    {
      const NEEDED = ['esc', 'money', 'moneyInput', 'wireMoneyInputs', 'isOpsApp_', 'openShiftForm', 'closeShiftForm', 'tillCloseHTML_', 'notSentToast_', 'sendFailedWords_', 'sendFailedCause_', 'sendFailedDetail_', 'handleRpcError'];
      const lifted = 'const SEND_FAILED_ = ' + /const SEND_FAILED_ = (\{[\s\S]*?\n  \});/.exec(js)[1] + ';\n' + NEEDED.map(n => (n === 'notSentToast_' ? 'async ' : '') + H.fnSource(js, n)).join('\n\n');
      const FIGS = d => { d.type('closeCash', '150'); d.type('closeCredit', '60'); d.type('closeDebit', '40'); d.type('closeMiscCash', '5'); d.type('closeCount', '210'); };
      const world = (ops, role, answers) => {
        let dom = DOM.fromHTML('');
        const w = {
          console: { log() {}, error() {}, warn() {} }, Intl, Date, Math, Number, String, JSON, isNaN, Promise, parseFloat, Object, Array, Map, Error, RegExp,
          window: ops ? { STOREOPS_APP: 'ops' } : {},
          state: { token: 'tok', me: { role, staffId: 'S_003' }, lotto: null, cardSplit: { vape: true, cstore: true }, runningTimers: [] },
          rpcCache: new Map(), TTL_LIVE: 60000, calls: [], toasts: [], $: id => dom.$(id), dom: () => dom,
          haptic() {}, setTimeout: fn => fn(), setInterval() { return 1; }, clearInterval() {}, switchTab() {}, loadShiftTab() {}, openShiftForm() {},
          openSheet: spec => { dom = DOM.fromHTML(String(spec.bodyHTML) + String(spec.actionsHTML || '')); },
          closeSheet() {},
          toast: (...a) => w.toasts.push(a),
          call: (method, ...args) => { w.calls.push([method, ...args]); const a = answers[method]; return Promise.resolve(typeof a === 'function' ? a(...args) : a === undefined ? {} : a); },
          cachedCall: () => Promise.resolve({ cards: [] }),
        };
        vm.createContext(w);
        vm.runInContext(lifted, w);
        return w;
      };
      const BAD_DAY = { ready: true, empty: false, whatsapp: { sent: false, perGroup: [{ companies: 'cstore', template: 'shift_close_cstore', params: 11, sent: false, sentCount: 0, total: 1, results: [{ to: '14165550100', sent: false, reason: 'http_400', detail: '(#132000) Number of parameters does not match' }] }] }, whatsappSummary: 'cstore → shift_close_cstore(11) FAILED http_400 — (#132000) Number of parameters does not match' };
      const NOT_CONFIGURED = { ready: true, empty: false, whatsapp: { sent: false, perGroup: [{ companies: 'cstore', template: 'shift_close_cstore', params: 11, sent: false, reason: 'not_configured' }] }, whatsappSummary: 'cstore → shift_close_cstore(11) FAILED not_configured' };
      const CHECK_NO_TOKEN = { ok: false, checks: [{ name: 'enabled', ok: true }, { name: 'url', ok: true }, { name: 'token', ok: false, detail: 'whatsapp_api_token is blank' }, { name: 'recipients', ok: true }, { name: 'templates', ok: false, detail: 'none set' }] };
      const closeIt = async (ops, role, day, check) => {
        const w = world(ops, role, { rpcCloseShift: { variance: 0 }, rpcReconcileDay: day, rpcCheckWhatsApp: check });
        vm.runInContext('closeShiftForm', w)('VAP-1', 'vape', 100);
        const d = w.dom();
        FIGS(d);
        await d.get('closeSubmit').onclick();
        await settle();
        return w;
      };
      const FIRST = 'The close message could not be sent. The close itself is saved. Tell a manager.';

      for (const role of ['employee', 'manager']) {
        const w = await closeIt(true, role, NOT_CONFIGURED, CHECK_NO_TOKEN);
        const said = w.toasts.map(x => x[0]).filter(m => /could not be sent/.test(m));
        t.eq('Operations, ' + role + ': the close toast is the plain sentence, as a warning that stays a little longer', [said, w.toasts.filter(x => /could not be sent/.test(x[0])).map(x => [x[1], typeof x[2]])], [[FIRST], [['warning', 'object']]]);
        t.ok('Operations, ' + role + ': nothing technical in anything they were shown, and no setup check was asked for', !w.toasts.some(x => /shift_close|not_configured|FAILED|NOT sent|\(11\)|template/i.test(x[0])) && !w.calls.some(c => c[0] === 'rpcCheckWhatsApp'));
      }
      {
        const w = await closeIt(true, 'admin', NOT_CONFIGURED, CHECK_NO_TOKEN);
        t.eq('Operations, admin: the same sentences, then the cause in plain words from the setup check', w.toasts.map(x => x[0]).filter(m => /could not be sent/.test(m)), [FIRST + ' WhatsApp is switched on but its access token is not set.']);
        t.eq('Operations, admin: one setup check, with the token only', w.calls.filter(c => c[0] === 'rpcCheckWhatsApp'), [['rpcCheckWhatsApp', 'tok']]);
      }
      {
        const w = await closeIt(true, 'admin', BAD_DAY, { ok: true, checks: [{ name: 'enabled', ok: true }, { name: 'url', ok: true }, { name: 'token', ok: true }, { name: 'recipients', ok: true }, { name: 'meta', ok: true }] });
        t.eq('Operations, admin: when the setup is fine, Meta\'s own words for the refusal', w.toasts.map(x => x[0]).filter(m => /could not be sent/.test(m)), [FIRST + ' WhatsApp is set up, but Meta turned the message down: (#132000) Number of parameters does not match']);
        const c = await closeIt(true, 'employee', BAD_DAY, null);
        t.ok('Operations, employee: Meta\'s words and the number never reach them', c.toasts.filter(x => /could not be sent/.test(x[0])).every(x => x[0] === FIRST));
      }
      {
        const x = world(true, 'admin', {});
        x.call = () => Promise.reject(new Error('offline'));
        await vm.runInContext('notSentToast_', x)('close', 'old', {});
        t.eq('an admin whose setup check cannot be had is still told the plain sentence', x.toasts.map(m => m[0]), [FIRST]);
      }
      {
        const w = await closeIt(true, 'employee', { ready: true, empty: false, whatsapp: { sent: true }, whatsappSummary: 'ok' }, null);
        t.ok('a message that WAS sent: only the success toast, nothing about a failure', w.toasts.some(x => /Day reconciled — WhatsApp sent/.test(x[0])) && !w.toasts.some(x => /could not be sent/.test(x[0])));
      }
      for (const role of ['employee', 'admin']) {
        const w = await closeIt(false, role, NOT_CONFIGURED, CHECK_NO_TOKEN);
        t.eq('Apps Script, ' + role + ': the toast is the old line, exactly, with its two arguments, and no setup check', [w.toasts.filter(x => /NOT sent/.test(x[0])), w.calls.some(c => c[0] === 'rpcCheckWhatsApp')], [[['✓ Day reconciled · WhatsApp NOT sent — cstore → shift_close_cstore(11) FAILED not_configured', 'warning']], false]);
      }
      {
        const w = await closeIt(false, 'employee', { ready: true, empty: false, whatsapp: { sent: false }, whatsappSummary: '' }, null);
        t.eq('Apps Script: with no summary, "no reason reported" as before', w.toasts.filter(x => /NOT sent/.test(x[0])), [['✓ Day reconciled · WhatsApp NOT sent — no reason reported', 'warning']]);
      }

      // The open message.
      const openIt = async (ops, role, answer, check) => {
        const w = world(ops, role, { rpcOpenShift: {}, rpcNotifyShiftOpen: answer, rpcCheckWhatsApp: check });
        vm.runInContext('openShiftForm', w)('cstore', 250);
        const d = w.dom();
        d.type('openCount', '250');
        await d.get('openSubmit').onclick();
        await settle();
        return w;
      };
      const OPEN_NC = { sent: false, reason: 'not_configured' };
      const OPEN_HTTP = { sent: false, sentCount: 0, total: 1, results: [{ to: '14165550100', sent: false, reason: 'http_401', detail: 'Invalid OAuth access token' }] };
      const FIRST_OPEN = 'The open message could not be sent. The shift is open. Tell a manager.';
      for (const role of ['employee', 'manager']) {
        const w = await openIt(true, role, OPEN_HTTP, CHECK_NO_TOKEN);
        t.eq('Operations, ' + role + ': the open message, plain', w.toasts.map(x => x[0]).filter(m => /could not be sent/.test(m)), [FIRST_OPEN]);
        t.ok('Operations, ' + role + ': the shift\'s own toast is still there, and nothing technical', w.toasts.some(x => /CSTORE shift opened/.test(x[0])) && !w.toasts.some(x => /http_401|OAuth|14165550100|NOT sent/.test(x[0])));
      }
      {
        const w = await openIt(true, 'admin', OPEN_NC, CHECK_NO_TOKEN);
        t.eq('Operations, admin: and the cause', w.toasts.map(x => x[0]).filter(m => /could not be sent/.test(m)), [FIRST_OPEN + ' WhatsApp is switched on but its access token is not set.']);
        const off = await openIt(true, 'employee', { sent: false, reason: 'disabled' }, null);
        t.ok('switched off on purpose: the open says nothing, as before', !off.toasts.some(x => /could not be sent|NOT sent/.test(x[0])));
        const sent = await openIt(true, 'employee', { sent: true }, null);
        t.ok('sent: nothing about a failure', !sent.toasts.some(x => /could not be sent|NOT sent/.test(x[0])));
      }
      {
        const w = await openIt(false, 'employee', OPEN_HTTP, null);
        t.eq('Apps Script: the open toast is the old line', w.toasts.filter(x => /NOT sent/.test(x[0])), [['Shift opened · WhatsApp NOT sent — Invalid OAuth access token', 'warning']]);
        const nc = await openIt(false, 'employee', OPEN_NC, null);
        t.eq('Apps Script: and with no result rows, the reason', nc.toasts.filter(x => /NOT sent/.test(x[0])), [['Shift opened · WhatsApp NOT sent — not_configured', 'warning']]);
      }

      // The Reconcile today button's words (its own sentence: the day is saved, not "the close").
      {
        const w = world(true, 'manager', {});
        await vm.runInContext('notSentToast_', w)('day', 'old', BAD_DAY);
        t.eq('the Reconcile today button: the day is reconciled and saved', w.toasts.map(x => x[0]), ['The close message could not be sent. The day is reconciled and saved. Tell a manager.']);
        t.ok('and the page\'s button hands the result to the same function', /notSentToast_\('day', '✓ Reconciled · WhatsApp NOT sent — '/.test(js));
      }
      t.ok('every old line is still in the page for Apps Script', ["'Shift opened · WhatsApp NOT sent — '", "'✓ Day reconciled · WhatsApp NOT sent — '", "'✓ Reconciled · WhatsApp NOT sent — '"].every(s => js.indexOf(s) !== -1));
    }
  }
  // ── Docs that say what the code does (card S5, review B11): the statements the review found false, and the counts ──
  t.section('Docs: the false statements stay out, the counts are the code\'s');
  {
    const doc = f => fs.readFileSync(path.join(H.REPO, f), 'utf8');
    t.ok('the close message links to ?v=sales, never "View report" to ?v=recon', !/View report\*\* button links to `\?v=recon`/.test(doc('docs/components/public-reports.md')) && /close message links to the \*\*sales\*\* page/.test(doc('docs/components/public-reports.md')));
    for (const f of ['docs/components/shifts-and-close.md', 'docs/context.md', 'docs/architecture/data-model.md']) {
      t.ok(f + ': the reserve fed has no top-up term', !/last count \+ (last )?top-?up|\(last count \+ last top-up\)|lotto_reserve_counted \+ previous\.lotto_topup_from_till|previous\.lotto_reserve_counted \+ previous\.lotto_topup/.test(doc(f)));
    }
    t.ok('ADR-0008 carries the dated correction', /## Correction \(Dec 6, card S5\)/.test(doc('docs/adr/0008-lotto-reserve-is-derived-from-two-counts.md')));
    t.ok('no page says an admin edits clock times from a screen (no screen calls rpcEditAttendanceTimes)', !/\(admin only\) \*\*correct the clock times\*\*/.test(doc('docs/components/schedule-and-attendance.md')) && H.read('Index.html').indexOf("'rpcEditAttendanceTimes'") === -1);
    t.ok('the sign-in page doc says 4 to 8 digits in the Operations app', /4\s+to 8 digits in the Operations app/.test(doc('docs/components/app-shell-and-auth.md')));
    const count = (re, s) => (s.match(re) || []).length;
    const rpcCount = count(/^function rpc/gm, H.read('WebApp.gs'));
    const modules = fs.readdirSync(H.SRC).filter(f => f.endsWith('.gs')).length;
    const pages = fs.readdirSync(path.join(H.REPO, 'docs', 'components')).filter(f => f.endsWith('.md') && f !== 'README.md' && f !== '_template.md').length;
    const adrs = fs.readdirSync(path.join(H.REPO, 'docs', 'adr')).filter(f => /^\d{4}-/.test(f)).length;
    t.eq('README: the RPC count, the module count and the component pages are the code\'s', [/(\d+) RPC endpoints/.exec(doc('README.md'))[1], /(\d+) Apps Script modules/.exec(doc('README.md'))[1], /(\d+) component pages/.exec(doc('README.md'))[1]], [String(rpcCount), String(modules), String(pages)]);
    t.eq('showcase: the same three', [/(\d+) RPC endpoints/.exec(doc('docs/showcase.md'))[1], /(\d+) modules/.exec(doc('docs/showcase.md'))[1], /(\d+) component pages/.exec(doc('docs/showcase.md'))[1]], [String(rpcCount), String(modules), String(pages)]);
    t.eq('README and showcase: the ADR count', [/(\d+) ADRs/.exec(doc('README.md'))[1], /(\d+) ADRs/.exec(doc('docs/showcase.md'))[1]], [String(adrs), String(adrs)]);
    t.eq('the contract says the same number of RPCs as WebApp.gs', JSON.parse(doc('ops/contracts/rpc.json')).count, rpcCount);
  }
  t.done();
})();
