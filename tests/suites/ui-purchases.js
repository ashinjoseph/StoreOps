// ============================================================
//  ui-purchases — what each store bought in a month, on the Receipts screen (cards UI-A1, UI-A2; ADR-0047)
// ============================================================
//  The owner asked to see purchases separately for the two stores, "in the dashboard". The Operations app's
//  Receipts screen opens, for admin, manager and payroll admin, on a summary from one read
//  (rpcGetPurchaseSummary): a Both stores / Cstore / Vape switch, the month with arrows, one card per store
//  (its total, last month and the change, how many purchases and where they came from, suppliers ranked),
//  what was left out in words, what is not counted yet, "+ Add a purchase" and the bookkeeper's file.
//  These assertions lift the real functions from both copies of the page and hold down:
//   - a store with nothing recorded says so, never $0.00; every name and note escaped;
//   - this month compares with last month to the same day, a past month with the whole month before;
//   - the switch filters without a call; the arrows ask for the month before or after, and there is no
//     month after this one;
//   - a supplier with receipts opens that store's books for the month's days from the cut-over day; the
//     bookkeeper's file is offered for the same days;
//   - the summary loads on its own after the screen is drawn: a refusal is one line, the rest stays;
//   - an employee is not asked for it and never shown it;
//   - inside Apps Script the screen renders exactly as the frozen copy (_lib/receipts-tab-before-ua2.txt,
//     commit c2aedbb), and the read is never asked for.
// ============================================================
const fs = require('fs');
const path = require('path');
const H = require('./_lib/harness');
const t = H.suite('Purchases per store on the Receipts screen (cards UI-A1, UI-A2)');
const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'receipts-tab-before-ua2.txt'), 'utf8');

const NEEDED = ['esc', 'money', 'rpcCodeOf_', 'plainRpcMessage_', 'purchaseMonthShift_', 'purchaseMonthName_', 'purchaseMonthEnd_', 'purchaseChangeHTML_',
  'purchaseStoreHTML_', 'purchaseSummaryHTML_', 'purchaseDayLabel_', 'purchaseBooksRange_', 'purchaseErr_', 'loadPurchaseSummary_', 'wirePurchaseSummary_',
  // Card UI-B2: the screen chooses which add to draw (the quick add for admin and manager in the Operations app).
  'quickAddOffered_', 'quickAddHTML_', 'quickCents_', 'quickAddCheck_', 'quickChipsFor_', 'wireQuickAdd_', 'renderReceiptsTab'];

const store = (business, extra) => Object.assign({
  business, businessName: business === 'cstore' ? 'Fictional <Corner> Mart' : 'Fictional Vape Co',
  totalCents: 0, count: 0, receiptsCents: 0, oldListCents: 0, fromReceipts: 0, fromOldList: 0,
  previous: { month: '2026-11', totalCents: 0, count: 0 }, sameDaysLastMonth: null, suppliers: [],
  earlyReceipts: 0, lateOldRows: 0, statements: 0, waiting: 0, creditNotes: 0, notes: [],
}, extra);
const SUP = (k, name, cents, count, old) => ({ key: k, name, cents, count, fromOldList: old || 0 });
const PAST = {
  month: '2026-11', label: 'November 2026', previousMonth: '2026-10', current: false, cutover: '2026-12-10', toFile: 3, canAdd: true,
  unsorted: { rows: 2, cents: 1999 },
  stores: [
    store('cstore', {
      totalCents: 763579, count: 14, receiptsCents: 0, oldListCents: 763579, fromOldList: 14, previous: { month: '2026-10', totalCents: 1072899, count: 20 },
      suppliers: [SUP('s:sp1', 'Harbour <b>Tobacco</b>', 531791, 2, 1), SUP('k:oakridge', 'Oakridge Grocer', 46410, 4, 4), SUP('s:sp2', 'Pinebrook', 93822, 2, 0),
        SUP('k:a', 'A', 100, 1, 1), SUP('k:b', 'B', 100, 1, 1), SUP('k:c', 'C', 100, 1, 1), SUP('k:d', 'D', 100, 1, 1)],
      notes: [{ about: 'early_receipt', count: 1, words: '1 receipt dated before Dec 10 not added: <the old list>' }],
    }),
    store('vape', { previous: { month: '2026-10', totalCents: 0, count: 0 } }),
  ],
};
const NOW = {
  month: '2026-12', label: 'December 2026', previousMonth: '2026-11', current: true, cutover: '2026-12-10', toFile: 0, canAdd: true, unsorted: { rows: 0, cents: 0 },
  stores: [
    store('cstore', { totalCents: 16410, count: 6, receiptsCents: 14285, oldListCents: 2125, fromReceipts: 3, fromOldList: 3, previous: { month: '2026-11', totalCents: 33550, count: 3 },
      sameDaysLastMonth: { toDay: 9, totalCents: 10000 }, suppliers: [SUP('s:sp1', 'Harbour', 10695, 3, 1)] }),
    store('vape', { totalCents: 5650, count: 1, receiptsCents: 5650, fromReceipts: 1, previous: { month: '2026-11', totalCents: 3000, count: 1 }, sameDaysLastMonth: { toDay: 9, totalCents: 3000 } }),
  ],
};
const INBOX_ALL = { scope: 'all', items: [], counts: { waiting: 0, drafted: 0, set_aside: 0, confirmed: 0 }, canSetAside: true, maxMb: 10 };
const INBOX_OWN = { scope: 'own', days: 7, items: [], maxMb: 10 };
const tick = () => new Promise(r => setTimeout(r, 0));

const pending = [];
H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lift = n => { const src = H.fnSource(js, n); return js.indexOf('async function ' + n + '(') !== -1 ? 'async ' + src : src; };
  const consts = (js.match(/^\s*const PURCHASE_MONTHS_ = [^\n]*$/m) || [''])[0];
  t.ok(label + ': the month names are one constant of the page', /PURCHASE_MONTHS_ = \['January'/.test(consts));

  function world(opts) {
    const els = {};
    const mk = id => ({
      id, innerHTML: '', disabled: false, dataset: {}, scrolled: 0,
      scrollIntoView() { this.scrolled++; },
      querySelectorAll(sel) {
        const m = /^\[data-([a-z-]+)\]$/.exec(sel);
        if (!m) return [];
        const key = m[1].replace(/-([a-z])/g, (_x, c) => c.toUpperCase());
        const re = new RegExp('<[^>]*data-' + m[1] + '="([^"]*)"[^>]*>', 'g');
        const out = [];
        let x;
        while ((x = re.exec(String(this.innerHTML))) !== null) {
          const v = x[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
          out.push({ dataset: { [key]: v }, disabled: / disabled[ >]/.test(x[0]), onclick: null });
        }
        (this.wired = this.wired || {})[sel] = out;
        return out;
      },
    });
    const $ = id => (els[id] = els[id] || mk(id));
    const w = { els, calls: [], books: [], exports: [], answers: opts.answers || {} };
    const deps = {
      $, haptic: () => {}, state: { token: 'tok', me: { role: opts.role || 'admin' } },
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {},
      cachedCall: async (m, a) => { w.calls.push([m, a]); const x = w.answers[m]; const v = typeof x === 'function' ? x(...a) : x; if (v instanceof Error) throw v; return v; },
      TTL_LIVE: 60000,
      receiptState_: { file: null, blobs: [], held: [], maxMb: 10 },
      loadReceiptBooks_: (b, o) => { w.books.push([b, Object.assign({}, deps.receiptState_.booksFilter), o]); },
      openExportSheet_: (f, p) => { w.exports.push([f, p]); },
      // The screen's other parts are their own suites' (ui-receipts): here they draw a marker and do nothing.
      moreBack: () => '<button>← More</button>', revokeReceiptBlobs_: () => {}, receiptAddHTML_: mb => '<div id="rcptAdd">add ' + mb + '</div>',
      receiptRowHTML_: it => '<div>' + it.id + '</div>', receiptEmailsHTML_: () => '<div>emails</div>', receiptEmailCanSettle_: () => true,
      wireReceiptAdd_: () => {}, wireReceiptEmails_: () => {}, loadReceiptThumbs_: () => {}, receiptArchiveWire_: () => {},
      openReceiptReview_: () => {}, openReceiptSheet_: () => {}, legacyToggle_: () => {},
      torontoToday_: () => '2026-12-10', RECEIPT_ACCEPT: 'image/*', submitQuickPurchase_: () => {}, sendReceiptOriginal_: () => {}, call: () => {}, rpcCache: { clear() {} }, toast: () => {}, loadReceiptsTab: () => {},
    };
    const names = Object.keys(deps);
    const isOps = 'function isOpsApp_() { return typeof window !== "undefined" && window.STOREOPS_APP === "ops"; }';
    const body = isOps + '\n' + consts + '\n' + NEEDED.filter(n => n !== 'renderReceiptsTab').map(lift).join('\n') + '\n' + (opts.frozen ? FROZEN : lift('renderReceiptsTab')) +
      '\nreturn { purchaseSummaryHTML_, loadPurchaseSummary_, renderReceiptsTab, purchaseMonthShift_, purchaseMonthEnd_, purchaseBooksRange_ };';
    w.fns = new Function(...names, body)(...names.map(n => deps[n]));
    w.state = deps.receiptState_;
    return w;
  }
  const ops = (answers, role) => world({ ops: true, answers, role });
  const text = html => String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  pending.push((async () => {
    // ── What a past month shows ──
    const a = ops({ rpcGetPurchaseSummary: PAST });
    a.els.rcptSummary = undefined;
    await a.fns.loadPurchaseSummary_('2026-11');
    const h = a.els.rcptSummary.innerHTML;
    t.eq(label + ': the read is asked for the month named', a.calls, [['rpcGetPurchaseSummary', ['tok', { month: '2026-11' }]]]);
    t.ok(label + ': a switch of three: Both stores, Cstore, Vape (Both chosen)', /data-purchase-pick=""[^>]*>Both stores/.test(h) && /class="seg-btn on" data-purchase-pick=""/.test(h) && /data-purchase-pick="cstore"/.test(h) && /data-purchase-pick="vape"/.test(h));
    t.ok(label + ': the month by name between two arrows', /November 2026/.test(h) && /data-purchase-month="-1"/.test(h) && /data-purchase-month="1"/.test(h));
    t.ok(label + ': a past month has a month after it', !/data-purchase-month="1"[^>]*disabled/.test(h));
    t.ok(label + ': cstore: its total with thousands, last month and the change in the colour of less spent', /\$7,635\.79/.test(h) && /29% less than October 2026 \(\$10,728\.99\)/.test(text(h)) && /#15803d;font-weight:700">29% less<\/span> than /.test(h));
    t.ok(label + ': cstore: where its purchases came from', /14 purchases from the old list \(no slip\)/.test(text(h)));
    t.ok(label + ': every name and note escaped', h.indexOf('Fictional &lt;Corner&gt; Mart') !== -1 && h.indexOf('Harbour &lt;b&gt;Tobacco&lt;/b&gt;') !== -1 && h.indexOf('&lt;the old list&gt;') !== -1 && h.indexOf('<Corner>') === -1 && h.indexOf('<b>Tobacco') === -1);
    t.ok(label + ': suppliers in the order the server ranked them, six at first, then "Show all 7 suppliers"', h.indexOf('Harbour') < h.indexOf('Oakridge') && h.indexOf('Oakridge') < h.indexOf('Pinebrook') && (h.match(/class="purchase-sup"/g) || []).length === 6 && /Show all 7 suppliers/.test(h));
    t.ok(label + ': only a supplier with receipts is tapped through to the books (not an old-list spelling, not a supplier only in the old list)',
      /data-purchase-sup="cstore\|s:sp1"/.test(h) && /data-purchase-sup="cstore\|s:sp2"/.test(h) && !/data-purchase-sup="cstore\|k:/.test(h));
    t.ok(label + ': vape with nothing recorded says so, and shows no $0.00 for it', /Nothing recorded for November 2026/.test(h) && !/\$0\.00/.test(h) && /October 2026: nothing recorded/.test(text(h)));
    t.ok(label + ': the old rows with no store are said, with their amount, and not counted', /2 rows of the old list for November 2026 have no store yet \(\$19\.99\): not counted above/.test(text(h)));
    t.ok(label + ': what is not counted yet: 3 to file', /Not counted yet/.test(h) && /3 to file/.test(h));
    t.ok(label + ': + Add a purchase, the bookkeeper\'s file per store, and the pilot line with the cut-over day',
      /data-purchase-add="1"[^>]*>\+ Add a purchase/.test(h) && /data-purchase-books="cstore"/.test(h) && /data-purchase-books="vape"/.test(h) && /a pilot until the new year\. Before Dec 10 they come from the old list/.test(text(h)));

    // ── The switch: no call, one store ──
    const box = a.els.rcptSummary;
    box.wired['[data-purchase-pick]'].find(b => b.dataset.purchasePick === 'vape').onclick();
    t.ok(label + ': Vape: only the vape card, no new call', !/data-purchase-store="cstore"/.test(box.innerHTML) && /data-purchase-store="vape"/.test(box.innerHTML) && a.calls.length === 1);
    t.eq(label + ': the choice is kept for the next month', a.state.purchaseStore, 'vape');
    box.wired['[data-purchase-pick]'].find(b => b.dataset.purchasePick === '').onclick();

    // ── Show all ──
    box.wired['[data-purchase-more]'].find(b => b.dataset.purchaseMore === 'cstore').onclick();
    t.ok(label + ': Show all: the seven, then "Show fewer"', (box.innerHTML.match(/class="purchase-sup"/g) || []).length === 7 && /Show fewer/.test(box.innerHTML));

    // ── A supplier: the books of that store, the month's days from the cut-over (none in November: from the 1st) ──
    box.wired['[data-purchase-sup]'].find(b => b.dataset.purchaseSup === 'cstore|s:sp1').onclick();
    t.eq(label + ': a supplier opens that store\'s books for the month', a.books, [['cstore', { from: '2026-11-01', to: '2026-11-30' }, {}]]);
    box.wired['[data-purchase-books]'].find(b => b.dataset.purchaseBooks === 'cstore').onclick();
    // Dec 11: the owner pressed it for September and got the bookkeeper's file, with no rows: the card counts the
    // old list and that file never holds it. The card's button now makes the card's own file, the whole month.
    t.eq(label + ': the card\'s download is the purchases file of that store for the whole month', a.exports, [['purchases', { business: 'cstore', businessName: 'Fictional <Corner> Mart', from: '2026-11-01', to: '2026-11-30' }]]);
    t.ok(label + ': the card\'s download says what it is', /data-purchase-books="cstore"[^>]*>⬇ Download this month \(CSV\)</.test(box.innerHTML) && !/For the bookkeeper/.test(box.innerHTML));
    box.wired['[data-purchase-add]'][0].onclick();
    t.eq(label + ': + Add a purchase brings the add into view', a.els.rcptAdd.scrolled, 1);

    // ── The arrows ──
    box.wired['[data-purchase-month]'].find(b => b.dataset.purchaseMonth === '-1').onclick();
    await tick();
    t.eq(label + ': ‹ asks for the month before', a.calls[a.calls.length - 1], ['rpcGetPurchaseSummary', ['tok', { month: '2026-10' }]]);

    // ── This month ──
    const n = ops({ rpcGetPurchaseSummary: NOW });
    await n.fns.loadPurchaseSummary_(null);
    const nh = n.els.rcptSummary.innerHTML;
    t.eq(label + ': no month: the read is asked for this month (the server\'s Toronto month)', n.calls[0], ['rpcGetPurchaseSummary', ['tok', {}]]);
    t.ok(label + ': this month has no month after it', /data-purchase-month="1"[^>]*disabled/.test(nh));
    t.ok(label + ': this month against last month to the same day, then all of last month', /64% more than the same days last month \(Nov 1–9: \$100\.00\)/.test(text(nh)) && /#b91c1c;font-weight:700">64% more/.test(nh) && /All of November 2026: \$335\.50/.test(text(nh)));
    t.ok(label + ': a mix of slips and old rows is said', /6 purchases: 3 with a slip, 3 from the old list \(no slip\)/.test(text(nh)) && /1 purchase, all with a slip/.test(text(nh)));
    t.ok(label + ': no "Not counted yet" when nothing waits, no unsorted line when none', !/Not counted yet/.test(nh) && !/no store yet/.test(nh));
    const z = ops({ rpcGetPurchaseSummary: Object.assign({}, NOW, { stores: [store('vape', { totalCents: 5650, count: 1, fromReceipts: 1, previous: { month: '2026-11', totalCents: 0, count: 0 }, sameDaysLastMonth: { toDay: 9, totalCents: 0 } })] }) });
    await z.fns.loadPurchaseSummary_(null);
    t.ok(label + ': nothing last month, to the day or in all: "nothing recorded", never $0.00', /The same days last month \(Nov 1–9\): nothing recorded/.test(text(z.els.rcptSummary.innerHTML)) && /All of November 2026: nothing recorded/.test(text(z.els.rcptSummary.innerHTML)) && !/\$0\.00/.test(z.els.rcptSummary.innerHTML));
    const nbox = n.els.rcptSummary;
    nbox.wired['[data-purchase-sup]'][0].onclick();
    t.eq(label + ': in December a supplier\'s books start at the cut-over day', n.books[0][1], { from: '2026-12-10', to: '2026-12-31' });

    // ── A refusal ──
    const f = ops({ rpcGetPurchaseSummary: new Error('FORBIDDEN: requires admin <x>') });
    await f.fns.loadPurchaseSummary_(null);
    t.ok(label + ': a refusal is one line in the box, in the page\'s words', /could not be loaded: You are not allowed to do that\./.test(f.els.rcptSummary.innerHTML) && !/Error:|FORBIDDEN/.test(f.els.rcptSummary.innerHTML));

    // ── The screen: who is asked, and inside Apps Script nothing at all ──
    const adm = ops({ rpcGetPurchaseSummary: NOW });
    adm.fns.renderReceiptsTab(INBOX_ALL, { items: [] }, null, null);
    await tick();
    const vh = adm.els['view-receipts'].innerHTML;
    t.ok(label + ': admin: the summary sits above the add', vh.indexOf('id="rcptSummary"') !== -1 && vh.indexOf('id="rcptSummary"') < vh.indexOf('id="rcptAdd"'));
    t.eq(label + ': admin: the read is asked once, after the screen is drawn', adm.calls.map(c => c[0]), ['rpcGetPurchaseSummary']);
    t.ok(label + ': admin: the summary is drawn into its box', /December 2026/.test(adm.els.rcptSummary.innerHTML));
    adm.state.month = '2026-11';
    adm.fns.renderReceiptsTab(INBOX_ALL, { items: [] }, null, null);
    t.eq(label + ': drawn again (after a save), it keeps the month being looked at', adm.calls[1], ['rpcGetPurchaseSummary', ['tok', { month: '2026-11' }]]);
    const emp = ops({ rpcGetPurchaseSummary: NOW }, 'employee');
    emp.fns.renderReceiptsTab(INBOX_OWN, null, null, null);
    await tick();
    t.ok(label + ': an employee (their own list): no summary and the read never asked for', emp.els['view-receipts'].innerHTML.indexOf('rcptSummary') === -1 && emp.calls.length === 0);

    for (const [name, inbox] of [['every original', INBOX_ALL], ['their own', INBOX_OWN]]) {
      const now = world({ ops: false, answers: { rpcGetPurchaseSummary: NOW } });
      const was = world({ ops: false, frozen: true, answers: {} });
      now.fns.renderReceiptsTab(inbox, { items: [] }, null, null);
      was.fns.renderReceiptsTab(inbox, { items: [] }, null, null);
      await tick();
      t.eq(label + ': inside Apps Script (' + name + '): the screen is byte for byte the frozen copy', now.els['view-receipts'].innerHTML, was.els['view-receipts'].innerHTML);
      t.eq(label + ': inside Apps Script (' + name + '): the read is never asked for', now.calls, []);
    }

    // ── The month helpers ──
    t.eq(label + ': the month before January is December of the year before', a.fns.purchaseMonthShift_('2027-01', -1), '2026-12');
    t.eq(label + ': a month\'s last day (February of a leap year)', a.fns.purchaseMonthEnd_('2028-02'), '2028-02-29');
    t.eq(label + ': the books\' days: a month after the cut-over is the whole month', a.fns.purchaseBooksRange_({ month: '2027-01', cutover: '2026-12-10' }), { from: '2027-01-01', to: '2027-01-31' });
    t.eq(label + ': the books\' days: the cut-over month starts at the cut-over day', a.fns.purchaseBooksRange_({ month: '2026-12', cutover: '2026-12-10' }), { from: '2026-12-10', to: '2026-12-31' });
  })());

  // The new functions keep the page's rules.
  const own = NEEDED.filter(n => /^purchase|PurchaseSummary/.test(n)).map(lift).join('\n');
  t.ok(label + ': no var in the new functions', !/\bvar\b/.test(own));
  t.ok(label + ': no "<?" in the new functions', own.indexOf('<?') === -1);
  t.ok(label + ': no storage, history or address bar in the new functions', !/localStorage|sessionStorage|history\.|location\./.test(own));
});

Promise.all(pending).then(() => t.done()).catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exit(1); });
