// ============================================================
//  ui-receipts-fixes — the Receipts screen's small fixes (card UI-L, group L-R)
// ============================================================
//  From the design review of Dec 11, in the Operations app's Receipts screen (opsOnly: never drawn inside Apps
//  Script). Held down, with the real functions lifted from both copies of the page:
//   - the books' totals: a sum none of the receipts recorded says "not recorded", one recorded on some says on how
//     many it was not, and no receipts shows no sums: never $0.00 for nothing recorded (ADR-0004);
//   - the books' days are date pickers, with This month and Last month in one tap (Toronto's month);
//   - Void… is a red secondary button, not the dark main one;
//   - "Emails checked (0)" is not drawn when no email was ever checked;
//   - the three-line explanation at the top is gone in the Operations app;
//   - today's add keeps the store chosen for the next slip;
//   - after a photo is kept: it does not count until its figures are in, and admin and manager get "Enter the
//     figures now" (an employee does not);
//   - "Show these rows" on the old list says it is loading and takes the person down to the rows (the owner, Dec 11:
//     it did not seem to respond, because the rows are drawn below every spelling card).
// ============================================================
const H = require('./_lib/harness');
const t = H.suite('The Receipts screen\'s small fixes (card UI-L, L-R)');

const NEEDED = ['esc', 'money', 'receiptBooksHTML_', 'wireReceiptBooks_', 'receiptBooksMark_', 'receiptAmount_', 'receiptEmailsHTML_', 'receiptAddHTML_', 'submitReceipt_',
  'purchaseMonthShift_', 'purchaseMonthEnd_'];
const BOOKS = (t) => ({ businessName: 'Fictional Corner Mart', items: [], next: null, totals: Object.assign({ count: 0, subtotal: '0.00', hst: '0.00', total: '0.00', noSubtotal: 0, noHst: 0, notes: [] }, t) });
const tick = () => new Promise(r => setTimeout(r, 0));

const pending = [];
H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lift = n => { const src = H.fnSource(js, n); return js.indexOf('async function ' + n + '(') !== -1 ? 'async ' + src : src; };
  const consts = ['RECEIPT_KINDS', 'RECEIPT_ACCEPT'].map(n => (new RegExp('^\\s*const ' + n + ' = [^\\n]*$', 'm').exec(js) || [''])[0]).join('\n');

  function world(opts) {
    const els = {};
    const mk = id => ({
      id, innerHTML: '', textContent: '', value: '', disabled: false, style: {}, dataset: {}, onclick: null,
      querySelector: () => null,
      querySelectorAll(sel) {
        const m = /^\[data-([a-z-]+)\]$/.exec(sel);
        if (!m) return [];
        const key = m[1].replace(/-([a-z])/g, (_x, c) => c.toUpperCase());
        const re = new RegExp('<[^>]*data-' + m[1] + '="([^"]*)"[^>]*>', 'g');
        const out = [];
        let x;
        while ((x = re.exec(Object.keys(els).map(k => els[k].innerHTML).join(''))) !== null) out.push({ dataset: { [key]: x[1] }, onclick: null });
        (this.wired = this.wired || {})[sel] = out;
        return out;
      },
    });
    const $ = id => (els[id] = els[id] || mk(id));
    const w = { els, books: [], opened: [], role: opts.role || 'manager' };
    const deps = {
      $, haptic: () => {}, window: { STOREOPS_APP: 'ops' }, state: { token: 'tok', me: { role: w.role } },
      receiptState_: { file: { name: 'slip.jpg', size: 10 }, source: 'photo', maxMb: 10, booksBusiness: 'cstore', booksFilter: { kind: 'stock' }, lastBusiness: opts.lastBusiness },
      exportButtonHTML_: () => '', openExportSheet_: () => {}, openReceiptOnBooks_: () => {},
      loadReceiptBooks_: (b, o) => w.books.push([b, Object.assign({}, deps.receiptState_.booksFilter), o]),
      torontoToday_: () => '2027-01-15',
      receiptTooLarge_: () => '', receiptSizeText_: () => '10 bytes', rpcCache: { clear() {} }, toast: () => {},
      sendReceiptOriginal_: async () => ({ ok: true, result: { duplicate: false, message: 'Kept.', record: { id: 'ro1', fileName: 'slip.jpg' } } }),
      loadReceiptsTab: async () => { els.rcptMsg = mk('rcptMsg'); },
      openReceiptDraftEntry_: it => w.opened.push(it),
      receiptEmailRowHTML_: () => '<div>row</div>',
    };
    const names = Object.keys(deps);
    const isOps = 'function isOpsApp_() { return typeof window !== "undefined" && window.STOREOPS_APP === "ops"; }';
    w.fns = new Function(...names, isOps + '\n' + consts + '\n' + NEEDED.map(lift).join('\n') + '\nreturn { receiptBooksHTML_, wireReceiptBooks_, receiptEmailsHTML_, receiptAddHTML_, submitReceipt_ };')(...names.map(n => deps[n]));
    w.$ = $;
    w.state = deps.receiptState_;
    return w;
  }
  const text = h => String(h).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  pending.push((async () => {
    // ── The books' totals ──
    const w = world({});
    const none = w.fns.receiptBooksHTML_(BOOKS({ count: 3, subtotal: '0.00', hst: '0.00', total: '41.15', noSubtotal: 3, noHst: 3 }), [], {});
    t.ok(label + ': no receipt recorded a subtotal or HST: "not recorded", never $0.00', /3 receipts · subtotal not recorded · HST not recorded · total \$41\.15/.test(text(none)) && !/\$0\.00/.test(none));
    const some = w.fns.receiptBooksHTML_(BOOKS({ count: 3, subtotal: '100.00', hst: '13.00', total: '154.15', noSubtotal: 1, noHst: 2 }), [], {});
    t.ok(label + ': recorded on some: the sum, and on how many it was not', /subtotal \$100\.00 \(not recorded on 1\) · HST \$13\.00 \(not recorded on 2\)/.test(text(some)));
    const zero = w.fns.receiptBooksHTML_(BOOKS({}), [], {});
    t.ok(label + ': no receipts: no sums at all', /0 receipts/.test(text(zero)) && !/\$0\.00|subtotal|total/.test(text(zero).replace('Nothing on the books for this choice.', '')));

    // ── The days ──
    const f = w.fns.receiptBooksHTML_(BOOKS({}), [], { from: '2026-12-01', to: '2026-12-31' });
    t.ok(label + ': the days are date pickers', /id="rbFrom" value="2026-12-01"/.test(f) && /<input type="date" id="rbFrom"/.test(f) && /<input type="date" id="rbTo"/.test(f));
    t.ok(label + ': This month and Last month', /data-books-range="this"[^>]*>This month/.test(f) && /data-books-range="last"[^>]*>Last month/.test(f));
    w.$('view-receipts').innerHTML = f;
    w.fns.wireReceiptBooks_({ businessName: 'Fictional Corner Mart' });
    const ranges = w.els['view-receipts'].wired['[data-books-range]'];
    ranges.find(b => b.dataset.booksRange === 'this').onclick();
    ranges.find(b => b.dataset.booksRange === 'last').onclick();
    t.eq(label + ': This month is the 1st to today; Last month the whole month before (across a new year); the kind kept',
      w.books.map(b => b[1]), [{ from: '2027-01-01', to: '2027-01-15', kind: 'stock' }, { from: '2026-12-01', to: '2026-12-31', kind: 'stock' }]);

    // ── Emails checked ──
    t.eq(label + ': no email ever checked: the heading is not drawn', w.fns.receiptEmailsHTML_({ counts: {}, items: [] }, true), '');
    t.ok(label + ': with one, it is', /Emails checked \(1\)/.test(w.fns.receiptEmailsHTML_({ counts: { filed: 1 }, items: [] }, true)));

    // ── Today's add keeps the store ──
    t.ok(label + ': the store chosen last is chosen again', /<option value="vape" selected>vape/.test(world({ lastBusiness: 'vape' }).fns.receiptAddHTML_(10)) && !/selected/.test(world({}).fns.receiptAddHTML_(10)));
    const keep = world({});
    keep.$('rcptBusiness').value = 'cstore';
    await keep.fns.submitReceipt_();
    t.eq(label + ': sending remembers the store', keep.state.lastBusiness, 'cstore');

    // ── After a photo is kept ──
    t.ok(label + ': kept: it does not count until its figures are in, and a manager may type them now', /Kept\. It does not count until its figures are in\./.test(keep.els.rcptMsg.innerHTML) && /id="rcptEnterNow"/.test(keep.els.rcptMsg.innerHTML));
    keep.$('rcptEnterNow').onclick();
    t.eq(label + ': "Enter the figures now" opens the by-hand sheet for that original', keep.opened, [{ id: 'ro1', fileName: 'slip.jpg' }]);
    const emp = world({ role: 'employee' });
    emp.$('rcptBusiness').value = '';
    await emp.fns.submitReceipt_();
    t.ok(label + ': an employee is told, without the button', /does not count until its figures are in/.test(emp.els.rcptMsg.innerHTML) && !/rcptEnterNow/.test(emp.els.rcptMsg.innerHTML));
  })());

  // ── "Show these rows" on the old list: the rows are below every spelling card, so the tap takes the person there ──
  pending.push((async () => {
    const els = {};
    const mk = id => ({ id, innerHTML: '', textContent: '', disabled: false, dataset: {}, scrolled: [], scrollIntoView(o) { this.scrolled.push(o); },
      querySelectorAll(sel) {
        const m = /^\[data-([a-z-]+)\]$/.exec(sel);
        if (!m) return [];
        const key = m[1].replace(/-([a-z])/g, (_x, c) => c.toUpperCase());
        const out = [];
        const re = new RegExp('data-' + m[1] + '="([^"]*)"', 'g');
        let x;
        while ((x = re.exec(this.innerHTML)) !== null) out.push({ dataset: { [key]: x[1] }, disabled: false, textContent: '' });
        (this.wired = this.wired || {})[sel] = out;
        return out;
      } });
    const $ = id => (els[id] = els[id] || mk(id));
    const loads = [];
    const legacyState_ = { sp: { spellings: [{ key: 'costco', text: 'Costco', cstore: 88, vape: 0, unsorted: 0 }] }, key: null, view: 'cstore' };
    const wire = new Function('$', 'haptic', 'legacyState_', 'legacyLoad_', 'state', 'call', 'toast', 'handleRpcError', 'openLegacySpellingSheet_',
      lift('legacyWire_') + '; return legacyWire_;')($, () => {}, legacyState_, o => { loads.push(o); return new Promise(r => setTimeout(r, 0)); }, {}, () => {}, () => {}, () => {}, () => {});
    $('rcptOld').innerHTML = '<button data-legacy-show="0">Show these rows</button>';
    wire({});
    const btn = els.rcptOld.wired['[data-legacy-show]'][0];
    btn.onclick();
    t.ok(label + ': Show these rows: the list is asked for that spelling, and the button says it is loading', loads.length === 1 && legacyState_.key === 'costco' && btn.disabled === true && btn.textContent === 'Loading…');
    await tick(); await tick();
    t.eq(label + ': when the rows are drawn, the person is taken to them', $('lgRows').scrolled, [{ behavior: 'smooth', block: 'start' }]);
  })());
  t.ok(label + ': the rows heading can be found', /<div id="lgRows" style="font-size:13px;font-weight:700;margin:12px 0 4px">Rows<\/div>/.test(H.fnSource(js, 'legacyHTML_')));

  // ── Markup checks on the page itself ──
  const onBooks = H.fnSource(js, 'openReceiptOnBooks_');
  t.ok(label + ': Void… is a red secondary button, not the dark main one', /<button class="sheet-cancel" id="rbVoid" style="color:#b91c1c;font-weight:700">Void…<\/button>/.test(onBooks) && !/sheet-submit" id="rbVoid"/.test(onBooks));
  const render = H.fnSource(js, 'renderReceiptsTab');
  t.ok(label + ': the three-line explanation is drawn only outside the Operations app', /if \(!\(typeof isOpsApp_ === 'function' && isOpsApp_\(\)\)\) html \+= '<div style="font-size:13px;font-weight:700;margin-bottom:4px">Receipts<\/div>'/.test(render));
});

Promise.all(pending).then(() => t.done()).catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exit(1); });
