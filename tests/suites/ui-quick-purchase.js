// ============================================================
//  ui-quick-purchase — add a purchase in a few taps (card UI-B2; ADR-0048)
// ============================================================
//  Filing one slip took a design reviewer 22 taps over six sheets. In the Operations app, admin and manager now
//  get "Add a purchase" on the Receipts screen: the photo, the store (two buttons, kept for the next slip), the
//  supplier (typed, or one of the store's suppliers this month), the total and the day, then one button. Held down,
//  with the real functions lifted from both copies of the page:
//   - who is offered it: admin and manager in the Operations app; a payroll admin, an employee and Apps Script keep
//     today's add (and inside Apps Script the screen is the frozen copy: ui-purchases);
//   - nothing is sent until there is a photo, a store, a supplier and a total; the button says what it will do;
//   - what is sent: the photo once, then rpcQuickPurchase with the store, the total, the day, the supplier as a
//     chip's id or the typed name, and HST only when typed (never 0);
//   - a failed check comes back in words (escaped) with a reason box; "Add it anyway" sends the same original again
//     with the reason, without a second upload; a copy can be set aside instead;
//   - after it is added: Undo is a void with its reason; the store is kept for the next slip;
//   - an upload that fails calls nothing else; a refusal of the call says the photo is kept.
// ============================================================
const H = require('./_lib/harness');
const t = H.suite('Add a purchase in a few taps (card UI-B2)');

const NEEDED = ['esc', 'money', 'rpcCodeOf_', 'plainRpcMessage_', 'purchaseErr_', 'quickAddOffered_', 'quickAddHTML_', 'quickCents_', 'quickAddCheck_', 'quickChipsFor_',
  'wireQuickAdd_', 'submitQuickPurchase_', 'showQuickCheck_', 'undoQuickPurchase_'];
const SUMMARY = { month: '2026-12', stores: [
  { business: 'cstore', suppliers: [{ key: 's:sp0000000000000000000a', name: 'Fictional <Maple> Foods', cents: 100, count: 2, fromOldList: 0 }, { key: 'k:old', name: 'Old Spelling', cents: 50, count: 1, fromOldList: 1 }] },
  { business: 'vape', suppliers: [{ key: 's:sp0000000000000000000b', name: 'Fictional Cloudline', cents: 100, count: 1, fromOldList: 0 }] },
] };
const ORIGINAL = 'ro0123456789abcdef01234567';
const tick = () => new Promise(r => setTimeout(r, 0));

const pending = [];
H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lift = n => { const src = H.fnSource(js, n); return js.indexOf('async function ' + n + '(') !== -1 ? 'async ' + src : src; };

  function world(opts) {
    const els = {};
    const unq = v => v.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    const mk = id => ({
      id, innerHTML: '', textContent: '', value: '', disabled: false, style: {}, dataset: {}, onclick: null, oninput: null, onchange: null,
      classList: { toggle() {} }, setAttribute() {},
      querySelectorAll(sel) {
        const m = /^\[data-([a-z-]+)\]$/.exec(sel);
        if (!m) return [];
        const key = m[1].replace(/-([a-z])/g, (_x, c) => c.toUpperCase());
        const re = new RegExp('<[^>]*data-' + m[1] + '="([^"]*)"[^>]*>', 'g');
        const out = [];
        let x;
        while ((x = re.exec(String(this.innerHTML))) !== null) out.push({ dataset: { [key]: unq(x[1]) }, onclick: null, classList: { toggle() {} }, setAttribute() {} });
        (this.wired = this.wired || {})[sel] = out;
        return out;
      },
    });
    // Elements drawn in a container get their markup's value and disabled state the first time they are asked for.
    const $ = id => {
      if (els[id]) return els[id];
      const e = (els[id] = mk(id));
      const all = Object.keys(els).map(k => els[k].innerHTML).join('');
      const tag = new RegExp('<[^>]*\\bid="' + id + '"[^>]*>').exec(all);
      if (tag) {
        const v = /\bvalue="([^"]*)"/.exec(tag[0]);
        if (v) e.value = unq(v[1]);
        e.disabled = / disabled[ >]/.test(tag[0]);
        e.tag = tag[0];
      }
      return e;
    };
    const w = { els, calls: [], uploads: [], toasts: [], reloads: 0 };
    const deps = {
      $, haptic: () => {}, state: { token: 'tok', me: { role: opts.role || 'manager' } },
      window: opts.ops === false ? {} : { STOREOPS_APP: 'ops' },
      receiptState_: { file: null, blobs: [], held: [], maxMb: 10, summary: SUMMARY },
      RECEIPT_ACCEPT: 'image/jpeg,application/pdf', torontoToday_: () => '2026-12-10',
      // Today's picking of a file is ui-receipts': here a pick puts the file in the state, as it does.
      wireReceiptAdd_: () => { $('rcptCamera').onchange = () => { deps.receiptState_.file = { name: 'slip.jpg', type: 'image/jpeg', size: 1000 }; deps.receiptState_.source = 'photo'; }; },
      sendReceiptOriginal_: async (file, o) => { w.uploads.push(o); return opts.upload || { ok: true, result: { duplicate: false, record: { id: ORIGINAL } } }; },
      call: async (m, ...a) => { w.calls.push([m, a]); const x = (opts.answers || {})[m]; const v = typeof x === 'function' ? x(...a) : x; if (v instanceof Error) throw v; return v; },
      rpcCache: { clear() {} },
      toast: (m, k) => w.toasts.push([m, k]),
      handleRpcError: () => {},
      loadReceiptsTab: async () => { w.reloads++; els.rcptMsg = mk('rcptMsg'); },
    };
    const names = Object.keys(deps);
    const isOps = 'function isOpsApp_() { return typeof window !== "undefined" && window.STOREOPS_APP === "ops"; }';
    w.fns = new Function(...names, isOps + '\n' + NEEDED.map(lift).join('\n') + '\nreturn { quickAddOffered_, quickAddHTML_, quickAddCheck_, wireQuickAdd_, quickCents_ };')(...names.map(n => deps[n]));
    w.state = deps.receiptState_;
    w.$ = $;
    w.draw = () => { $('rcptAdd').innerHTML = w.fns.quickAddHTML_(10); w.fns.wireQuickAdd_(); return w; };
    w.pick = () => { $('rcptCamera').onchange(); };
    w.store = v => { $('rcptAdd').wired['[data-quick-store]'].find(b => b.dataset.quickStore === v).onclick(); };
    w.type = (id, v) => { $(id).value = v; if ($(id).oninput) $(id).oninput(); };
    w.add = async () => { await $('qpAdd').onclick(); await tick(); };
    return w;
  }
  const html = w => w.els.rcptAdd.innerHTML;

  pending.push((async () => {
    // ── Who is offered it ──
    const offered = (role, ops) => world({ role, ops }).fns.quickAddOffered_({ scope: 'all' });
    t.eq(label + ': offered to admin and manager in the Operations app, to nobody else', [offered('admin'), offered('manager'), offered('payroll_admin'), offered('employee'), offered('admin', false)], [true, true, false, false, false]);
    t.eq(label + ': never on an employee\'s own list', world({ role: 'admin' }).fns.quickAddOffered_({ scope: 'own' }), false);

    // ── The form ──
    const w = world({}).draw();
    const h = html(w);
    t.ok(label + ': the photo first: camera (back camera) and file', /id="rcptCamera" accept="image\/\*" capture="environment"/.test(h) && /id="rcptFile"/.test(h));
    t.ok(label + ': two store buttons, none chosen yet', /data-quick-store="cstore"/.test(h) && /data-quick-store="vape"/.test(h) && !/quick-store on/.test(h));
    t.ok(label + ': supplier, total (a decimal keyboard) and the day (today, not after today)', /id="qpSupplier"/.test(h) && /id="qpTotal" inputmode="decimal"/.test(h) && /id="qpDate" value="2026-12-10" max="2026-12-10"/.test(h));
    t.ok(label + ': HST and a note are folded behind two links', /id="qpHstBox" style="display:none"/.test(h) && /id="qpNoteBox" style="display:none"/.test(h) && /\+ HST on the slip/.test(h) && /\+ Note/.test(h));
    t.ok(label + ': today\'s Send stays, as "Only keep the photo"', /id="rcptSend" disabled[^>]*>Only keep the photo/.test(h));
    t.eq(label + ': nothing to add yet: the button is off', [w.els.qpAdd.disabled, w.els.qpAdd.textContent], [true, 'Add to the books']);

    // ── Filling it in ──
    w.pick();
    t.eq(label + ': a photo alone is not enough', w.fns.quickAddCheck_().error, 'Choose the store.');
    w.store('cstore');
    t.ok(label + ': a store shows its suppliers of the month with receipts (escaped), not an old spelling', /data-quick-chip="Fictional &lt;Maple&gt; Foods"/.test(w.els.qpChips.innerHTML) && !/Old Spelling/.test(w.els.qpChips.innerHTML));
    t.eq(label + ': still no supplier', w.fns.quickAddCheck_().error, 'Type the supplier, or tap one.');
    w.els.qpChips.wired['[data-quick-chip]'][0].onclick();
    t.eq(label + ': a chip fills the supplier', w.els.qpSupplier.value, 'Fictional <Maple> Foods');
    t.eq(label + ': still no total', w.fns.quickAddCheck_().error, 'Type the total paid, for example 82.14.');
    w.type('qpTotal', '82.14');
    t.eq(label + ': the button says what it will do', [w.els.qpAdd.disabled, w.els.qpAdd.textContent], [false, 'Add $82.14 to cstore']);
    t.eq(label + ': money as people type it', ['82', '82.1', '$1,234.50', '0.005', '82.', 'abc', '-3'].map(w.fns.quickCents_), [8200, 8210, 123450, null, null, null, null]);
    w.type('qpHst', 'x');
    t.eq(label + ': an HST that is not money is refused', w.fns.quickAddCheck_().error, 'Type the HST like 9.45, or leave it blank.');
    w.type('qpHst', '');

    // ── Sending ──
    const ok = world({ answers: { rpcQuickPurchase: { done: true, receipt: { id: 'pr1', business: 'cstore', supplier: 'Fictional <Maple> Foods', total: '82.14', date: '2026-12-10' }, undo: { receiptId: 'pr1' } }, rpcVoidReceipt: {} } }).draw();
    ok.pick(); ok.store('cstore'); ok.els.qpChips.wired['[data-quick-chip]'][0].onclick(); ok.type('qpTotal', '82.14');
    await ok.add();
    t.eq(label + ': the photo is sent once, with the store chosen', ok.uploads, [{ source: 'photo', business: 'cstore', note: '' }]);
    t.eq(label + ': then one call: the chip\'s supplier id, no HST (never 0)', ok.calls, [['rpcQuickPurchase', ['tok', { originalId: ORIGINAL, business: 'cstore', total: '82.14', date: '2026-12-10', supplierId: 'sp0000000000000000000a' }]]]);
    t.ok(label + ': a toast says what was added, and the screen is drawn again', ok.toasts.some(x => x[0] === '✓ Added: Fictional <Maple> Foods, $82.14, cstore' && x[1] === 'success') && ok.reloads === 1);
    t.ok(label + ': the line under the form says it, escaped, with Undo', /Added: Fictional &lt;Maple&gt; Foods, \$82\.14, cstore/.test(ok.els.rcptMsg.innerHTML) && /id="qpUndo"/.test(ok.els.rcptMsg.innerHTML));
    t.eq(label + ': the store is kept for the next slip', ok.state.quickStore, 'cstore');
    await ok.$('qpUndo').onclick();
    await tick();
    t.eq(label + ': Undo is a void with its reason', ok.calls[1], ['rpcVoidReceipt', ['tok', { receiptId: 'pr1', reason: 'Undone right after adding' }]]);

    const typed = world({ answers: { rpcQuickPurchase: { done: true, receipt: { id: 'pr2', business: 'vape', supplier: 'New Shop', total: '5.00', date: '2026-12-09' }, undo: { receiptId: 'pr2' } } } }).draw();
    typed.pick(); typed.store('vape'); typed.type('qpSupplier', 'New Shop'); typed.type('qpTotal', '5'); typed.type('qpHst', '0.58'); typed.type('qpDate', '2026-12-09');
    await typed.add();
    t.eq(label + ': a typed supplier goes by name; a typed HST is sent', typed.calls[0][1][1], { originalId: ORIGINAL, business: 'vape', total: '5.00', date: '2026-12-09', supplierName: 'New Shop', hst: '0.58' });

    // ── A failed check ──
    let n = 0;
    const dup = world({ answers: {
      rpcQuickPurchase: () => (++n === 1 ? { done: false, reasonNeeded: true, adminOnly: false, failed: [{ check: 'duplicate', words: 'Looks like <one> already on the books.' }], why: [] } : { done: true, receipt: { id: 'pr3', business: 'cstore', supplier: 'X', total: '9.00', date: '2026-12-10' }, undo: { receiptId: 'pr3' } }),
      rpcSetReceiptAside: {},
    } }).draw();
    dup.pick(); dup.store('cstore'); dup.type('qpSupplier', 'X'); dup.type('qpTotal', '9');
    await dup.add();
    t.ok(label + ': a failed check is said in words, escaped, with a reason box and two ways on', /Looks like &lt;one&gt; already on the books\./.test(dup.els.qpCheck.innerHTML) && /id="qpReason"/.test(dup.els.qpCheck.innerHTML) && /id="qpAnyway"/.test(dup.els.qpCheck.innerHTML) && /id="qpDrop"/.test(dup.els.qpCheck.innerHTML));
    t.ok(label + ': nothing was toasted, the screen not drawn again', dup.toasts.length === 0 && dup.reloads === 0);
    dup.$('qpReason').value = '';
    dup.$('qpAnyway').onclick();
    await tick();
    t.eq(label + ': "Add it anyway" needs a reason in words', dup.els.rcptMsg.textContent, 'Say why in a few words.');
    dup.$('qpReason').value = 'Two deliveries that day';
    dup.$('qpAnyway').onclick();
    await tick(); await tick();
    t.eq(label + ': with a reason, the same original again: no second upload', [dup.uploads.length, dup.calls[1][1][1].originalId, dup.calls[1][1][1].reason], [1, ORIGINAL, 'Two deliveries that day']);

    const copy = world({ answers: { rpcQuickPurchase: { done: false, reasonNeeded: true, adminOnly: false, failed: [{ check: 'duplicate', words: 'A copy.' }], why: [] }, rpcSetReceiptAside: {} } }).draw();
    copy.pick(); copy.store('vape'); copy.type('qpSupplier', 'X'); copy.type('qpTotal', '9');
    await copy.add();
    await copy.$('qpDrop').onclick();
    await tick();
    t.eq(label + ': "It is a copy" sets the photo aside, with its reason', copy.calls[1], ['rpcSetReceiptAside', ['tok', { id: ORIGINAL, aside: true, reason: 'A copy of a slip already on the books' }]]);

    // ── Failures ──
    const up = world({ upload: { ok: false, message: 'The file is larger than 10 MB.' } }).draw();
    up.pick(); up.store('cstore'); up.type('qpSupplier', 'X'); up.type('qpTotal', '1');
    await up.add();
    t.ok(label + ': an upload that fails says so and calls nothing', up.els.rcptMsg.textContent === 'The file is larger than 10 MB.' && up.calls.length === 0);
    const no = world({ answers: { rpcQuickPurchase: new Error('That slip has already been read: open it on the Receipts screen to review it.') } }).draw();
    no.pick(); no.store('cstore'); no.type('qpSupplier', 'X'); no.type('qpTotal', '1');
    await no.add();
    t.ok(label + ': a refused call says why in the server\'s sentence (no "Error:"), and that the photo is kept', /^That slip has already been read: open it on the Receipts screen to review it\. The photo is kept/.test(no.els.rcptMsg.textContent));
    const same = world({ upload: { ok: true, result: { duplicate: true, message: 'The same file was added on Dec 10.', record: { id: ORIGINAL } } } }).draw();
    same.pick(); same.store('cstore'); same.type('qpSupplier', 'X'); same.type('qpTotal', '1');
    await same.add();
    t.ok(label + ': the very same file again: said, and nothing more is called', /^This photo is already on file: The same file was added on Dec 10\. Nothing new was added\./.test(same.els.rcptMsg.textContent) && same.calls.length === 0 && !same.state.quickOriginal);
  })());

  const own = NEEDED.filter(n => /^quick|Quick/.test(n)).map(lift).join('\n');
  t.ok(label + ': no var in the new functions', !/\bvar\b/.test(own));
  t.ok(label + ': no "<?" in the new functions', own.indexOf('<?') === -1);
  t.ok(label + ': no storage, history or address bar in the new functions', !/localStorage|sessionStorage|history\.|location\./.test(own));
});

// The two new style rules are the Operations app's only.
const src = require('fs').readFileSync(require('path').join(H.SRC, 'Index.html'), 'utf8');
const block = (/\/\* Card UI-B2:[\s\S]*?\/\* end of card UI-B2 \*\//.exec(src) || [''])[0];
t.ok('every style rule of the card is under html.ops-app', block.split('\n').filter(l => /\{/.test(l)).length === 2 && block.split('\n').filter(l => /\{/.test(l)).every(l => /^\s*html\.ops-app /.test(l)));

Promise.all(pending).then(() => t.done()).catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exit(1); });
