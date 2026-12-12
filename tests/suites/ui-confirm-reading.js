// ============================================================
//  ui-confirm-reading — a reading to the books in one step (Dec 11)
// ============================================================
//  The owner: the review was too many steps; "the person who opens a new proposal should be able to confirm in
//  the same go". In the Operations app, an admin or a manager who opens a reading (an assistant's or a person's)
//  gets one sheet: what was read, the store as two buttons, and one button, "Add to <store>'s books". Held down,
//  with the real functions lifted from both copies of the page:
//   - what is shown: the supplier (a new one said so), invoice, date, HST, total, every text escaped; the store the
//     reading or the review chose already on; no store known, the button asks for one and is off;
//   - what is sent: rpcConfirmReading with the original and the store; a tap on the other store sends that one;
//   - a check that stops it comes back in words (escaped) with a reason box; Add without a reason sends nothing;
//   - added: a toast, and the next reading opens at once (else the list is drawn afresh);
//   - "Check every field" is the full review; a waiting original with no reading opens the original's sheet;
//   - routing: a read original, and an assistant's upload still listed as waiting, open this sheet in the
//     Operations app only.
// ============================================================
const H = require('./_lib/harness');
const t = H.suite('A reading to the books in one step (Dec 11)');

const NEEDED = ['esc', 'money', 'receiptPdfHTML_', 'drawPdfPages_', 'receiptForeign_', 'receiptAmount_', 'rpcCodeOf_', 'plainRpcMessage_', 'purchaseErr_',
  'readingStoreOf_', 'readingStoreName_', 'readingConfirmHTML_', 'readingAddLabel_', 'openReadingConfirm_', 'submitReading_'];
const ORIGINAL = 'ro0123456789abcdef01234567';
const NEXT = 'ro76543210fedcba9876543210';
const tick = () => new Promise(r => setTimeout(r, 0));
const RV = over => Object.assign({
  original: { id: ORIGINAL, contentType: 'application/pdf', archived: false },
  draft: {
    id: 'pr' + 'a'.repeat(24), readBy: { kind: 'assistant', name: 'Priya Nair', keyLabel: 'Priya\'s <Muse>' },
    supplier: { id: null, name: 'Fictional <Cartel> Supply', listedName: null },
    invoiceNumber: '20580', date: '2026-12-04', amounts: { hst: '141.00', total: '1225.62' }, document: { currency: null },
    business: { key: 'vape' },
  },
  preChosen: { supplier: null, business: null },
  confirm: { failed: [], reasonNeeded: false },
  onBooks: null,
  businessNames: { cstore: 'Fictional Corner Mart', vape: 'Fictional <i>Vape</i> Co' },
}, over || {});

const pending = [];
H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lift = n => { const src = H.fnSource(js, n); return js.indexOf('async function ' + n + '(') !== -1 ? 'async ' + src : src; };

  function world(opts) {
    const els = {};
    const unq = v => v.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    const mk = id => ({
      id, innerHTML: '', textContent: '', value: '', disabled: false, style: {}, dataset: {}, onclick: null,
      querySelectorAll(sel) {
        const m = /^\[data-([a-z-]+)\]$/.exec(sel);
        if (!m) return [];
        const key = m[1].replace(/-([a-z])/g, (_x, c) => c.toUpperCase());
        const re = new RegExp('<[^>]*data-' + m[1] + '="([^"]*)"[^>]*>', 'g');
        const out = [];
        let x;
        while ((x = re.exec(String(this.innerHTML))) !== null) {
          const attrs = { ['data-' + m[1]]: unq(x[1]) };
          const hd = /data-pdf-height="([^"]*)"/.exec(x[0]);
          if (hd) attrs['data-pdf-height'] = unq(hd[1]);
          out.push({ dataset: { [key]: unq(x[1]) }, onclick: null, isConnected: true, outerHTML: x[0], getAttribute: n => (n in attrs ? attrs[n] : null), setAttribute: (n, v) => { attrs[n] = String(v); } });
        }
        (this.wired = this.wired || {})[sel] = out;
        return out;
      },
    });
    // As document.getElementById: the page's fixed parts, or an element of the sheet drawn now; else null.
    const FIXED = ['sheetBody', 'sheetActions', 'sheetClose', 'backdrop'];
    const $ = id => {
      if (els[id]) return els[id];
      const all = [els.sheetBody && els.sheetBody.innerHTML, els.sheetActions && els.sheetActions.innerHTML].join('');
      const tag = new RegExp('<[^>]*\\bid="' + id + '"[^>]*>').exec(all);
      if (!tag && FIXED.indexOf(id) === -1) return null;
      const e = (els[id] = mk(id));
      if (tag) e.disabled = / disabled[ >]/.test(tag[0]);
      return e;
    };
    const w = { els, calls: [], toasts: [], opened: [], reloads: 0, sheets: [] };
    const deps = {
      $, haptic: () => {}, state: { token: 'tok', me: { role: opts.role || 'manager' } }, TTL_LIVE: 60000,
      window: { STOREOPS_APP: 'ops', open: () => {} },
      openSheet: o => {
        // A fresh sheet: every element of the last one is forgotten.
        Object.keys(els).forEach(k => { if (k !== 'sheetClose' && k !== 'backdrop') delete els[k]; });
        $('sheetBody').innerHTML = o.bodyHTML;
        $('sheetActions').innerHTML = o.actionsHTML;
        w.sheets.push(o);
      },
      closeSheet: () => { w.closed = (w.closed || 0) + 1; },
      cachedCall: async (m, a) => { w.calls.push([m, a]); const x = (opts.reviews || {})[a[1].id]; if (x instanceof Error) throw x; return x; },
      call: async (m, ...a) => { w.calls.push([m, a]); const x = (opts.answers || {})[m]; const v = typeof x === 'function' ? x(...a) : x; if (v instanceof Error) throw v; return v; },
      toast: (m, k) => w.toasts.push([m, k]),
      handleRpcError: () => {},
      fetchReceiptOriginal_: async () => ({ url: 'blob:fictional', type: 'application/pdf' }),
      holdReceiptUrl_: () => {}, revokeReceiptUrl_: () => {},
      openReceiptReview_: it => w.opened.push(['review', it.id]),
      openReceiptAsideSheet_: it => w.opened.push(['aside', it.id]),
      openReceiptSheet_: (it, canEdit) => w.opened.push(['original', it.id, canEdit]),
      loadReceiptsTab: async () => { w.reloads++; },
    };
    const names = Object.keys(deps);
    const isOps = 'function isOpsApp_() { return true; }';
    w.fns = new Function(...names, isOps + '\n' + NEEDED.map(lift).join('\n') + '\nreturn { readingConfirmHTML_, openReadingConfirm_ };')(...names.map(n => deps[n]));
    w.body = () => els.sheetBody.innerHTML;
    w.actions = () => els.sheetActions.innerHTML;
    w.add = async () => { await $('rdAdd').onclick(); await tick(); await tick(); };
    return w;
  }

  pending.push((async () => {
    // ── What is shown ──
    const w = world({ reviews: { [ORIGINAL]: RV() }, answers: { rpcConfirmReading: { done: true, receipt: { id: 'pr1', business: 'vape', businessName: 'Fictional Vape Co', supplier: 'Fictional Cartel Supply', total: '1225.62', date: '2026-12-04' }, next: { originalId: NEXT } } } });
    await w.fns.openReadingConfirm_({ id: ORIGINAL, fileName: 'Invoice_20580.pdf', contentType: 'application/pdf' });
    await tick();
    const b = w.body();
    t.eq(label + ': the reading is asked for afresh', w.calls[0], ['rpcGetReceiptReview', ['tok', { id: ORIGINAL }]]);
    t.ok(label + ': the supplier escaped, and said to be new', /Fictional &lt;Cartel&gt; Supply <span[^>]*>\(new: added to the list\)/.test(b));
    t.ok(label + ': invoice, date, HST and total (money)', />20580</.test(b) && />2026-12-04</.test(b) && /\$141\.00/.test(b) && /\$1,225\.62/.test(b));
    t.ok(label + ': who read it, the key escaped', /Read by Priya Nair \(Priya&#39;s &lt;Muse&gt;\)/.test(b));
    t.ok(label + ': the store the reading says is on; the names escaped', /class="payroll-btn" data-reading-store="vape"/.test(b) && /class="payroll-btn payroll-btn-secondary" data-reading-store="cstore"/.test(b) && /Fictional &lt;i&gt;Vape&lt;\/i&gt; Co/.test(b));
    t.ok(label + ': one button that says what it does; the full review beside it', /id="rdAdd">Add to Fictional &lt;i&gt;Vape&lt;\/i&gt; Co&#39;s books</.test(w.actions()) && /id="rdFull">Check every field</.test(w.actions()));
    t.ok(label + ': no reason box when nothing failed', !/id="rdReason"/.test(b));
    t.ok(label + ': no lines read is said: it adds nothing to the price history', /Lines<\/span><span[^>]*><span style="color:#b45309">none read: adds nothing to the price history/.test(b));
    // Dec 11 (an iPhone draws no PDF in a frame): the Operations app draws the pages itself, "Open the PDF" under them.
    t.ok(label + ': the PDF\'s pages are drawn in the sheet (Operations app), with "Open the PDF" below them', /<div class="pdf-pages" data-pdf-src="blob:fictional"[^>]*>Loading the PDF…<\/div><button class="btn-primary" id="rcptOpenPdf"/.test(w.els.rcptBig.innerHTML) && w.els.rcptBig.innerHTML.indexOf('<iframe') === -1);

    // ── Added: one call, a toast, the next one opens ──
    await w.add();
    t.eq(label + ': one call: the original and the store', w.calls.filter(c => c[0] === 'rpcConfirmReading').map(c => c[1]), [['tok', { originalId: ORIGINAL, business: 'vape' }]]);
    t.eq(label + ': a toast says where it went', w.toasts[0], ['✓ On the books of Fictional Vape Co: Fictional Cartel Supply, $1,225.62', 'success']);
    t.eq(label + ': the next reading is opened at once', w.calls[w.calls.length - 1], ['rpcGetReceiptReview', ['tok', { id: NEXT }]]);

    // ── No store known: asked for; a tap chooses it ──
    const n = world({ reviews: { [ORIGINAL]: RV({ draft: Object.assign({}, RV().draft, { business: { key: null } }) }) }, answers: { rpcConfirmReading: { done: true, receipt: { businessName: 'Fictional Corner Mart', supplier: 'X', total: '1.00' }, next: null } } });
    await n.fns.openReadingConfirm_({ id: ORIGINAL });
    t.ok(label + ': no store: the button asks for one and is off', /id="rdAdd" disabled>Choose the store</.test(n.actions()) && !/class="payroll-btn" data-reading-store/.test(n.body()));
    // The reader is not part of this test (loadPdfReader_ is not lifted): a reader that fails puts the browser's frame back.
    await new Promise(r => setTimeout(r, 0));
    const held = ((w.els.rcptBig.wired || {})['[data-pdf-src]'] || [])[0];
    t.ok(label + ': a PDF the reader cannot draw falls back to the browser\'s frame, same blob, same height', !!held && /^<iframe src="blob:fictional" title="The PDF original" style="width:100%;height:50vh;/.test(held.outerHTML));
    n.els.sheetBody.wired['[data-reading-store]'].find(x => x.dataset.readingStore === 'cstore').onclick();
    t.ok(label + ': a tap on a store: on, and the button says it', /class="payroll-btn" data-reading-store="cstore"/.test(n.body()) && /id="rdAdd">Add to Fictional Corner Mart&#39;s books</.test(n.actions()));
    await n.add();
    t.eq(label + ': the store tapped is sent', n.calls.filter(c => c[0] === 'rpcConfirmReading').map(c => c[1][1].business), ['cstore']);
    t.eq(label + ': nothing more waiting: the list is drawn afresh', n.reloads, 1);

    // ── A check stops it: words and a reason box; no reason, nothing sent ──
    let k = 0;
    const r = world({ reviews: { [ORIGINAL]: RV() }, answers: { rpcConfirmReading: () => (++k === 1 ? { done: false, needBusiness: false, reasonNeeded: true, adminOnly: false, failed: [{ check: 'arithmetic', words: 'The <total> does not add up.' }], why: [] } : { done: true, receipt: { businessName: 'V', supplier: 'S', total: '1.00' }, next: null }) } });
    await r.fns.openReadingConfirm_({ id: ORIGINAL });
    await r.add();
    t.ok(label + ': the failed check in words, escaped, with a reason box', /The &lt;total&gt; does not add up\./.test(r.body()) && /id="rdReason"/.test(r.body()));
    await r.add();
    t.eq(label + ': Add with no reason sends nothing and says why', [r.calls.filter(c => c[0] === 'rpcConfirmReading').length, r.els.rdErr.textContent], [1, 'Say why it is right to add it anyway (3 characters or more).']);
    r.els.rdReason.value = 'Deposit printed apart';
    await r.add();
    t.eq(label + ': with a reason, sent with it', r.calls.filter(c => c[0] === 'rpcConfirmReading').map(c => c[1][1].reason), [undefined, 'Deposit printed apart']);

    // ── A supplier on the list under another name: both shown ──
    const m = world({ reviews: { [ORIGINAL]: RV({ draft: Object.assign({}, RV().draft, { supplier: { id: 'sp' + '1'.repeat(20), name: 'Pinnacle <Commerce> Inc.', listedName: 'Fictional Cartel' } }) }) } });
    await m.fns.openReadingConfirm_({ id: ORIGINAL });
    t.ok(label + ': a match under another name: the listed name, and the printed one beside it (escaped), not called new', />Fictional Cartel</.test(m.body()) && /Printed as<\/span><span[^>]*>Pinnacle &lt;Commerce&gt; Inc\.</.test(m.body()) && !/new: added to the list/.test(m.body()));
    t.ok(label + ': the same name printed: no second line', !/Printed as/.test(w.body()));
    const withLines = world({ reviews: { [ORIGINAL]: RV({ draft: Object.assign({}, RV().draft, { lines: [{ line: 1 }, { line: 2 }] }) }) } });
    await withLines.fns.openReadingConfirm_({ id: ORIGINAL });
    t.ok(label + ': lines read are counted', /Lines<\/span><span[^>]*>2 read</.test(withLines.body()));

    // ── The other ways out ──
    const f = world({ reviews: { [ORIGINAL]: RV() } });
    await f.fns.openReadingConfirm_({ id: ORIGINAL });
    f.els.rdFull.onclick();
    t.eq(label + ': "Check every field" is the full review', f.opened, [['review', ORIGINAL]]);
    const g = world({ reviews: { [ORIGINAL]: RV({ draft: null }) } });
    await g.fns.openReadingConfirm_({ id: ORIGINAL }, { fallback: true });
    t.eq(label + ': not read: the original\'s own sheet, as before', g.opened, [['original', ORIGINAL, true]]);

    // ── Routing ──
    const render = H.fnSource(js, 'renderReceiptsTab');
    t.ok(label + ': a read original opens this sheet in the Operations app (the review inside Apps Script)', /if \(it && canEdit && it\.status === 'drafted'\) \(isOpsApp_\(\) \? openReadingConfirm_\(it\) : openReceiptReview_\(it\)\);/.test(render));
    t.ok(label + ': an assistant\'s upload still listed as waiting is asked afresh, Operations app only', /else if \(it && canEdit && it\.assistant && it\.status === 'waiting' && isOpsApp_\(\)\) openReadingConfirm_\(it, \{ fallback: true \}\);/.test(render));
  })());
});

Promise.all(pending).then(() => t.done()).catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exit(1); });
