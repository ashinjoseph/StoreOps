// ============================================================
//  ui-resend-day — send a day's close message again (the owner, Dec 14)
// ============================================================
//  In the Operations app, whoever may run a past day again also sees "Send a day's message again" on the
//  Reconcile screen and "Send message again" beside each past day. The sheet asks for the day and a reason and
//  sends rpcResendDayMessage; the answer is said: sent, or the not-sent words. Inside Apps Script there is no
//  such button. Invented figures.
// ============================================================
const vm = require('vm');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('Send a day\'s close message again: the button, the sheet, the answer');

const NEEDED = ['esc', 'torontoWall_', 'torontoToday_', 'reconYesterday_', 'resendFormHTML_', 'openResendDay_'];
const pending = [];
const tick = () => new Promise(r => setImmediate(r));

H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lifted = NEEDED.map(n => (n === 'openResendDay_' ? 'async ' : '') + H.fnSource(js, n)).join('\n\n');
  function world(answer) {
    let dom = DOM.fromHTML('');
    const w = {
      console: { log() {}, error() {}, warn() {} }, Intl, Date, Math, Number, String, JSON, isNaN, Promise, Object,
      window: { STOREOPS_APP: 'ops' }, state: { token: 'tok', me: { role: 'manager' } },
      sheets: [], calls: [], toasts: [], notSent: [], closed: 0, errors: [],
      $: id => dom.$(id),
      openSheet: spec => { w.sheets.push(spec); dom = DOM.fromHTML(String(spec.bodyHTML) + String(spec.actionsHTML || '')); },
      closeSheet: () => { w.closed++; },
      haptic() {},
      toast: (m, k) => w.toasts.push([m, k]),
      notSentToast_: (what, text, r) => w.notSent.push([what, text]),
      handleRpcError: e => w.errors.push(e.message),
      call: (method, ...args) => { w.calls.push([method].concat(args)); const a = answer(method, args); return a instanceof Error ? Promise.reject(a) : Promise.resolve(a); },
    };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    return w;
  }
  pending.push((async () => {
    {
      const w = world(() => ({ sent: true, whatsappSummary: 'cstore → shift_close_cstore(11) sent' }));
      vm.runInContext('openResendDay_', w)('2026-12-13');
      const s = w.sheets[0];
      t.ok(label + ': the sheet says what happens: built again from the figures as they stand, sent again, nothing else changes',
        /built again from its figures as they stand now/.test(s.bodyHTML) && /sent to WhatsApp again/.test(s.bodyHTML) && /Nothing else changes/.test(s.bodyHTML));
      t.eq(label + ': the day asked about is filled in', w.$('rsDate').value, '2026-12-13');
      w.$('rsGo').onclick();
      await tick();
      t.ok(label + ': no reason: refused before any call', w.calls.length === 0 && w.toasts.some(x => x[1] === 'error' && /Give a reason/.test(x[0])));
      w.$('rsReason').value = 'The message did not arrive';
      await w.$('rsGo').onclick();
      await tick();
      t.eq(label + ': sent with the day and the reason', w.calls, [['rpcResendDayMessage', 'tok', { date: '2026-12-13', reason: 'The message did not arrive' }]]);
      t.ok(label + ': sent: the sheet closes and says so', w.closed === 1 && w.toasts.some(x => x[0] === '✓ Close message for 2026-12-13 sent again' && x[1] === 'success'));
    }
    {
      const w = world(() => ({ sent: false, whatsappSummary: 'cstore → shift_close_cstore(11) FAILED not sent — (#132001) Template name does not exist' }));
      vm.runInContext('openResendDay_', w)('2026-12-13');
      w.$('rsReason').value = 'Again';
      await w.$('rsGo').onclick();
      await tick();
      t.eq(label + ': not sent: said in the resend\'s own words', w.notSent.map(x => x[0]), ['resend']);
    }
    {
      const w = world(() => new Error('No closed till on 2026-12-12.'));
      vm.runInContext('openResendDay_', w)('2026-12-12');
      w.$('rsReason').value = 'Again';
      await w.$('rsGo').onclick();
      await tick();
      t.ok(label + ': refused: the server\'s words, the sheet stays open to try again', w.errors[0] === 'No closed till on 2026-12-12.' && w.closed === 0 && !w.$('rsGo').disabled);
    }
  })());
  // The buttons: on the Reconcile screen of the Operations app, for whoever is offered the re-run.
  const render = H.fnSource(js, 'renderReconPanel');
  t.ok(label + ': the panel offers "Send a day\'s message again" with the re-run, and "Send message again" beside each past day',
    /\(offered \? '<button class="recon-btn recon-btn-quiet" id="reconResendBtn"[^']*>Send a day\\'s message again<\/button>' : ''\)/.test(render) && /data-resend="' \+ esc\(r\.businessDate\) \+ '">Send message again</.test(render));
  t.ok(label + ': the words for a resend that was not sent', /resend: 'The close message could not be sent again\. Nothing else was changed\.'/.test(js));
});

// ── Meta's delivery reports on the page (Dec 14) ──
H.uiScripts().forEach(([label, js]) => {
  const lifted = ['esc'].map(n => H.fnSource(js, n)).join('\n') + '\n' + /const WA_STATUS_ = \{[^\n]*\};/.exec(js)[0] + '\n' + H.fnSource(js, 'whatsAppMessagesHTML_') + '\nasync ' + H.fnSource(js, 'reconWaWarn_');
  const HOSTILE = '<img src=x onerror="alert(1)">';
  function w(answer) {
    const box = { innerHTML: '' };
    const c = { Intl, Date, JSON, String, Object, Promise, box, $: id => (id === 'reconWaWarn' ? box : null), state: { token: 'tok' }, call: async () => { if (answer instanceof Error) throw answer; return answer; } };
    vm.createContext(c); vm.runInContext(lifted, c); return c;
  }
  const MSGS = [
    { sentAt: '2026-12-14T04:06:10.000Z', kind: 'shift_close_vape', to: '…0177', status: 'failed', statusAt: '2026-12-14T04:06:12.000Z', errorCode: '131042', errorText: 'Business eligibility payment issue ' + HOSTILE },
    { sentAt: '2026-12-14T04:06:08.000Z', kind: 'shift_close_cstore', to: '…0100', status: 'delivered', statusAt: null, errorCode: null, errorText: null },
  ];
  const c = w(null);
  const html = vm.runInContext('whatsAppMessagesHTML_', c)({ reportsOn: true, messages: MSGS });
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  t.ok(label + ': each message: when (Toronto), which template, which number (last 4), and what became of it', /Sun, Dec 13, 11:06 PM · shift_close_vape → …0177/.test(text) && /Failed: 131042 Business eligibility payment issue/.test(text) && /shift_close_cstore → …0100 Delivered/.test(text));
  t.ok(label + ': Meta\'s words are escaped', html.indexOf(HOSTILE) === -1 && /&lt;img/.test(html));
  t.ok(label + ': reports not set up: said so', /delivery reports are not set up/.test(vm.runInContext('whatsAppMessagesHTML_', c)({ reportsOn: false, messages: [] })));
  pending.push((async () => {
    const f = w({ reportsOn: true, messages: MSGS });
    await vm.runInContext('reconWaWarn_', f)();
    t.ok(label + ': a failed message of the week: a warning line on Reconcile', /1 WhatsApp message of the last week did not arrive/.test(f.box.innerHTML));
    const ok = w({ reportsOn: true, messages: [MSGS[1]] });
    await vm.runInContext('reconWaWarn_', ok)();
    t.eq(label + ': none failed: no line', ok.box.innerHTML, '');
    const down = w(new Error('down'));
    await vm.runInContext('reconWaWarn_', down)();
    t.eq(label + ': the read failing: no line, no error', down.box.innerHTML, '');
  })());
});

Promise.all(pending).then(() => t.done(), (e) => { t.ok('the suite ran without throwing: ' + (e && e.stack), false); t.done(); });
