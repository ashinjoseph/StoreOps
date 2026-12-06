// ============================================================
//  ui-review-r2 — the four page changes of card R2 (the review of
//  Dec 5): the handover sheet, History, the report link on Settings,
//  and a copy of an invoice on the books in the confirm sheet
// ============================================================
//  These run the page's own functions, lifted from both copies of the
//  page (src/Index.html and the Worker's built ops/public/index.html):
//   - Hand over cash: "Handed to" lists every active person but the
//     giver; the cash manager is chosen unless they are the giver, then
//     nobody is and Record stays off; the call names the receiver;
//   - History: a manager in the Operations app is told the list is their
//     own payments; an admin and a payroll admin are not; inside Apps
//     Script (whose server still sends a manager everyone's) only an
//     employee is told;
//   - Settings, Public report: the warning while messages carry no link,
//     the key's set / not set (never a value), "Make a new report link"
//     for an admin only, a confirm step saying the old link stops at once,
//     the two links shown once with a Copy button each, escaped;
//   - the receipt confirm sheet: a copy of an invoice on the books shows
//     the server's words, no reason box, no Confirm, and Set aside, which
//     sets the original aside with the fixed reason.
// ============================================================
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const H = require('./_lib/harness');
const t = H.suite('Card R2 — handover receiver, own payments, the report link, a copy on the books');

const tick = () => new Promise(r => setImmediate(r)).then(() => new Promise(r => setImmediate(r)));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
const count = (s, n) => s.split(n).length - 1;

/** A fake element per id: what the lifted code reads and writes. */
function elements() {
  const els = {};
  const $ = id => els[id] || (els[id] = { id, value: '', checked: false, disabled: false, textContent: '', innerHTML: '', style: {}, listeners: {}, addEventListener(ev, f) { this.listeners[ev] = f; }, select() {} });
  return { els, $ };
}

(async () => {
  for (const [label, js] of H.uiScripts()) {
    t.section('Against ' + label);

    // ── Hand over cash: who takes it ──
    {
      const own = H.fnSource(js, 'openHandoverSheet');
      t.ok(label + ': no var, no storage and no template tag in the handover sheet', !/\bvar\b/.test(own) && !/localStorage|sessionStorage/.test(own) && own.indexOf('<?') === -1);
      const PEOPLE = [
        { staffId: 'S_002', name: 'Bram Hale', active: true },
        { staffId: 'S_003', name: 'Cleo <b>Marsh</b>', active: true },
        { staffId: 'S_005', name: 'Eli Stone', active: true },
        { staffId: 'S_007', name: 'Gus Inactive', active: false },
      ];
      const sheet = async (me, from, mgr) => {
        const { els, $ } = elements();
        const w = { sent: [], toasts: [], opened: null, $, state: { token: 'tok', me }, TTL_REF: 1, rpcCache: { delete() {} } };
        w.cachedCall = async () => PEOPLE;
        w.call = async (method, ...args) => { w.sent.push([method, args]); return { amount: 50, outstandingAfter: 0 }; };
        w.openSheet = opts => {
          w.opened = opts;
          els.sheetSubtitle = { textContent: opts.subtitle };
          const sel = /<option value="([^"]*)" selected>/.exec(opts.bodyHTML) || /<select id="hoTo"><option value="([^"]*)"/.exec(opts.bodyHTML);
          $('hoTo').value = sel ? sel[1] : '';
          $('hoAmount').value = '50.00';
          $('hoDate').value = '2026-11-20';
          if (opts.onShown) opts.onShown();
        };
        Object.assign(w, { esc: s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'), money: n => '$' + Number(n).toFixed(2), moneyInput: id => '<input id="' + id + '">', wireMoneyInputs: () => {}, todayISO: () => '2026-11-20', toast: (m, k) => w.toasts.push([m, k]), closeSheet: () => {}, loadCashTab: () => {}, _ckey: () => 'k', haptic: () => {} });
        Object.assign(w, { Number, String, Math, JSON, Promise, Error, parseFloat });
        vm.createContext(w);
        vm.runInContext('async ' + own, w);
        await vm.runInContext('openHandoverSheet', w)(from, { totalOutstanding: 50, unsettledSessions: [] }, mgr, null);
        await settle();
        return { w, els, body: w.opened.bodyHTML };
      };

      const cashier = await sheet({ staffId: 'S_003', name: 'Cleo', role: 'employee' }, 'S_003', { staffId: 'S_002', name: 'Bram Hale' });
      const opts = [...cashier.body.matchAll(/<option value="([^"]*)"/g)].map(m => m[1]);
      t.eq(label + ': a cashier is offered every active person but themselves (the inactive one is not offered)', opts, ['S_002', 'S_005']);
      t.ok(label + ': the cash manager is chosen and marked', /<option value="S_002" selected>Bram Hale \(cash manager\)<\/option>/.test(cashier.body));
      t.eq(label + ': Record is on with a receiver chosen', cashier.els.hoSubmit.disabled, false);
      await cashier.els.hoSubmit.onclick(); await settle();
      t.eq(label + ': the call names the receiver', cashier.w.sent.map(([m, a]) => [m, a[1].toStaffId, a[1].fromStaffId]), [['rpcRecordCashHandover', 'S_002', 'S_003']]);

      const manager = await sheet({ staffId: 'S_002', name: 'Bram', role: 'manager' }, 'S_002', { staffId: 'S_002', name: 'Bram Hale' });
      const mopts = [...manager.body.matchAll(/<option value="([^"]*)"/g)].map(m => m[1]);
      t.eq(label + ': the cash manager handing over their own: themselves not offered, nobody chosen', mopts, ['', 'S_003', 'S_005']);
      t.ok(label + ': it asks them to choose, and says so in the title', manager.body.indexOf('Choose who is taking it') !== -1 && manager.w.opened.subtitle === 'You → choose who');
      t.eq(label + ': Record stays off until someone is chosen', manager.els.hoSubmit.disabled, true);
      await manager.els.hoSubmit.onclick(); await settle();
      t.eq(label + ': pressed anyway, nothing is sent and it says why', [manager.w.sent.length, manager.w.toasts], [0, [['Choose who is taking it', 'error']]]);
      manager.els.hoTo.value = 'S_005';
      manager.els.hoTo.listeners.change();
      t.eq(label + ': choosing someone turns Record on and names them in the title', [manager.els.hoSubmit.disabled, manager.els.sheetSubtitle.textContent], [false, 'You → Eli Stone']);
      t.ok(label + ': names are escaped in the list', cashier.body.indexOf('<b>Marsh') === -1);
    }

    // ── History: whose payments ──
    {
      const own = H.fnSource(js, 'renderHistoryTab');
      const draw = (role, opsApp, items) => {
        const w = { html: '', state: { me: { role } } };
        w.$ = () => ({ set innerHTML(h) { w.html = h; }, get innerHTML() { return w.html; }, querySelectorAll: () => [] });
        Object.assign(w, { moreBack: () => '', isOpsApp_: () => opsApp, esc: s => String(s), money: n => '$' + n, fmtDate: s => String(s) });
        vm.createContext(w);
        vm.runInContext(own, w);
        vm.runInContext('renderHistoryTab', w)(items);
        return w.html;
      };
      const ITEMS = [{ paymentId: 'P_B', staffId: 'S_002', staffName: 'Bram Hale', paidOn: '2026-11-13', totalAmount: 655.5, method: 'bank', items: [] }];
      const LINE = 'Your own payments. An admin or payroll admin sees everyone\'s.';
      t.ok(label + ': a manager in the Operations app is told these are their own payments', draw('manager', true, ITEMS).indexOf(LINE) !== -1);
      t.ok(label + ': and so with none yet', draw('manager', true, []).indexOf(LINE) !== -1 && draw('manager', true, []).indexOf('No payments yet') !== -1);
      t.ok(label + ': an employee is told too', draw('employee', true, ITEMS).indexOf(LINE) !== -1 && draw('employee', false, ITEMS).indexOf(LINE) !== -1);
      t.ok(label + ': an admin and a payroll admin are not', draw('admin', true, ITEMS).indexOf(LINE) === -1 && draw('payroll_admin', true, ITEMS).indexOf(LINE) === -1);
      t.ok(label + ': inside Apps Script a manager is not (that server still sends everyone\'s)', draw('manager', false, ITEMS).indexOf(LINE) === -1);
    }

    // ── Settings: the report link ──
    {
      const names = ['reportLinkHTML_', 'confirmReportLink_', 'renderSettingsTab'];
      const own = names.map(n => H.fnSource(js, n)).join('\n');
      t.ok(label + ': no var, no storage and no template tag in the report-link section', !/\bvar\b/.test(own) && !/localStorage|sessionStorage/.test(own) && own.indexOf('<?') === -1);
      t.eq(label + ': rpcMakeReportLink is named only by the confirm step', [count(js, 'rpcMakeReportLink') > 0, count(js, 'rpcMakeReportLink') === count(H.fnSource(js, 'confirmReportLink_'), 'rpcMakeReportLink')], [true, true]);
      const decl = /^  let reportLinkMade_ = null;$/m.exec(js);
      t.ok(label + ': the shown-once links live in a let', !!decl);
      const lifted = [decl[0], 'let backupNote_ = null;', ...['esc', 'settingShown_', 'settingsWarnHTML_', 'tillWarnHTML_', 'backupLineHTML_', 'reportLinkHTML_', 'confirmReportLink_', 'renderSettingsTab'].map(n => H.fnSource(js, n))].join('\n');
      const world = role => {
        const { els, $ } = elements();
        const w = { html: '', sent: [], toasts: [], reloads: 0, sheet: null, buttons: {}, $, state: { token: 'tok', me: { role } } };
        els['view-settings'] = { set innerHTML(h) { w.html = h; w.buttons = {}; }, get innerHTML() { return w.html; }, querySelectorAll: sel => {
          const key = sel.slice(1, -1).split('=')[0];
          const found = [...w.html.matchAll(new RegExp(key + '="([^"]*)"', 'g'))].map(m => (w.buttons[key + m[1]] = w.buttons[key + m[1]] || { dataset: { copyLink: m[1] }, textContent: '' }));
          return found;
        } };
        w.call = async (m, ...a) => { w.sent.push([m, a]); return { recon: 'https://ops.example.test/?v=recon&k=K1"<x>', sales: 'https://ops.example.test/?v=sales&k=K1', message: 'A new report link was made. The links are shown once: copy them now.' }; };
        w.openSheet = o => { w.sheet = o; if (o.onShown) o.onShown(); };
        w.loadSettingsTab = () => { w.reloads++; };
        Object.assign(w, { moreBack: () => '', haptic: () => {}, toast: (m, k) => w.toasts.push([m, k]), closeSheet: () => {}, handleRpcError: () => {}, openSettingSheet: () => {}, navigator: { clipboard: { writeText: async s => { w.copied = s; } } }, document: { execCommand() {} } });
        Object.assign(w, { Number, String, JSON, Promise, Error, RegExp });
        vm.createContext(w);
        vm.runInContext(lifted, w);
        w.render = data => { vm.runInContext('renderSettingsTab', w)(data); return w.html; };
        return w;
      };
      const SETTINGS = [{ key: 'public_report_url', value: 'https://ops.example.test/?v=sales&k=•••', default: '', blankReads: '', read: 'text', description: 'Report link', isDefault: false, group: 'Public report' }];
      const WARN = 'The report link in messages is not set for this app: press Make a new report link.';
      const data = rl => ({ settings: SETTINGS, other: [], secrets: [], reportLink: rl });
      const off = world('admin').render(data({ secretSet: false, inMessages: false, warning: WARN }));
      t.ok(label + ': the warning is shown, as a warning, under Public report', /data-report-link-warning="1" role="alert"/.test(off) && off.indexOf(WARN) !== -1 && off.indexOf(WARN) > off.indexOf('>Public report<'));
      t.ok(label + ': the key is said to be set or not, never shown', off.indexOf('Key: <b>not set</b>') !== -1 && off.indexOf('in messages: <b>no</b>') !== -1);
      const on = world('admin').render(data({ secretSet: true, inMessages: true, warning: null }));
      t.ok(label + ': no warning once messages carry the link', on.indexOf('data-report-link-warning') === -1 && on.indexOf('Key: <b>set</b>') !== -1);
      t.eq(label + ': an admin gets one "Make a new report link" button', count(on, '>Make a new report link</button>'), 1);
      for (const role of ['manager', 'payroll_admin', 'employee']) t.ok(label + ': a ' + role + ' gets no button', world(role).render(data({ secretSet: true, inMessages: true, warning: null })).indexOf('data-report-link-make') === -1);

      const w = world('admin');
      w.render(data({ secretSet: true, inMessages: true, warning: null }));
      w.buttons['data-report-link-make1'].onclick();
      t.ok(label + ': pressing it asks first, saying the old link stops working at once', w.sheet && /The old link stops working at once/.test(w.sheet.bodyHTML) && w.sent.length === 0);
      await w.$('reportLinkGo').onclick(); await settle();
      t.eq(label + ': confirming calls rpcMakeReportLink with the token only, then reloads', [w.sent, w.reloads, w.toasts], [[['rpcMakeReportLink', ['tok']]], 1, [['✓ New report link made', 'success']]]);
      const shown = w.render(data({ secretSet: true, inMessages: true, warning: null }));
      t.ok(label + ': the two links are shown, with a Copy button each, and it says they are shown once', count(shown, 'data-copy-link="') === 2 && shown.indexOf('https://ops.example.test/?v=sales&amp;k=K1') !== -1 && /shown once/.test(shown));
      t.ok(label + ': a link is escaped where it is shown', shown.indexOf('"<x>') === -1 && shown.indexOf('&quot;&lt;x&gt;') !== -1);
      w.$('reportLink1').value = 'https://ops.example.test/?v=sales&k=K1';
      await w.buttons['data-copy-linkreportLink1'].onclick(); await settle();
      t.eq(label + ': Copy copies the link and says so', [w.copied, w.buttons['data-copy-linkreportLink1'].textContent], ['https://ops.example.test/?v=sales&k=K1', 'Copied']);
      t.ok(label + ': and the links are gone the next time the screen is drawn', w.render(data({ secretSet: true, inMessages: true, warning: null })).indexOf('data-copy-link') === -1);
    }

    // ── The receipt confirm sheet: a copy of an invoice on the books ──
    {
      const own = H.fnSource(js, 'openReceiptCopySheet_');
      t.ok(label + ': no var, no storage and no template tag in the copy sheet', !/\bvar\b/.test(own) && own.indexOf('<?') === -1);
      t.ok(label + ': the confirm sheet hands a copy to it before drawing anything else', /if \(c\.copyOnBooks\) \{ openReceiptCopySheet_\(st, c\.copyOnBooks\); return; \}/.test(H.fnSource(js, 'openReceiptConfirmSheet_')));
      const { els, $ } = elements();
      const w = { sent: [], toasts: [], sheet: null, $, state: { token: 'tok' }, reloads: 0 };
      w.openSheet = o => { w.sheet = o; };
      w.call = async (m, ...a) => { w.sent.push([m, a]); return {}; };
      Object.assign(w, { esc: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'), haptic: () => {}, toast: (m, k) => w.toasts.push([m, k]), closeSheet: () => {}, revokeReceiptUrl_: () => {}, drawReceiptReview_: () => {}, handleRpcError: () => {}, loadReceiptsTab: () => { w.reloads++; } });
      vm.createContext(w);
      vm.runInContext(own, w);
      const WORDS = 'This is a copy of invoice FW-<2001> already on the books (same supplier, number and figures): it cannot be confirmed. Set it aside.';
      vm.runInContext('openReceiptCopySheet_', w)({ it: { id: 'ro_1', fileName: 'scan.pdf' }, url: null }, WORDS);
      t.ok(label + ': it shows the server\'s words, escaped', w.sheet.bodyHTML.indexOf('FW-&lt;2001&gt; already on the books') !== -1);
      t.ok(label + ': no reason box and no Confirm; Set aside is the action', w.sheet.bodyHTML.indexOf('rvReason') === -1 && w.sheet.actionsHTML.indexOf('Confirm') === -1 && />Set aside<\/button>/.test(w.sheet.actionsHTML));
      await els.rvCopyAside.onclick(); await settle();
      t.eq(label + ': Set aside sets the original aside with the fixed reason, through the existing call', w.sent, [['rpcSetReceiptAside', ['tok', { id: 'ro_1', aside: true, reason: 'A copy of an invoice already on the books' }]]]);
      t.eq(label + ': then says so and reloads the list', [w.toasts, w.reloads], [[['✓ Set aside', 'success']], 1]);
    }
  }

  const src = fs.readFileSync(path.join(H.SRC, 'Index.html'), 'utf8');
  t.ok('no template tag in the page', src.indexOf('<?') === -1);
  t.done();
})().catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exit(1); });
