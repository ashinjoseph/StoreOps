// ============================================================
//  ui-buy — Check a price: the Shopping Helper's screen (cards SH-2 to SH-5)
// ============================================================
//  Is a shelf price a good buy against the last price the store paid? In the Operations app, admin and manager
//  get More → Check a price. Held down, with the real functions lifted from both copies of the page:
//   - who is offered it: admin and manager in the Operations app; nobody inside Apps Script;
//   - Check: Find sends the store and the words; one hit opens the product; the product shows what was paid per
//     unit (last, median, best, freshness, a caution), every text escaped;
//   - the check: no call until the price is money; then rpcCheckPrice with the product, the price and the units;
//     the verdict in large words with its working; the packs helper multiplies in cents; Bought/Skipped is sent;
//   - Link items: the lines with no product, an assistant's suggestion with Approve and Reject; Approve sends it.
// ============================================================
const H = require('./_lib/harness');
const t = H.suite('Check a price: the Shopping Helper (SH-2 to SH-5)');

const FNS = ['esc', 'money', 'rpcCodeOf_', 'plainRpcMessage_', 'moreBack', 'buyAmt_', 'buyErr_', 'buyCents_', 'buyBenchmarkHTML_', 'buyVerdictHTML_', 'buyProductHTML_', 'buyResultsHTML_', 'buyItemsHTML_',
  'loadBuyTab', 'buyFind_', 'buyOpen_', 'buyCheck_', 'wireBuyOutcome_', 'wireBuyTab_', 'buyDecide_', 'openBuyProductSheet_', 'openBuyLinkSheet_', 'openBuyUnlinkSheet_'];
const tick = () => new Promise(r => setTimeout(r, 0));
const PRODUCT = {
  id: 'pd' + 'a'.repeat(20), business: 'cstore', name: 'Fictional <Fizz> 250ml', unit: 'can', barcode: '0612345000001', aliases: [{ id: 'pa' + '1'.repeat(20), alias: 'fizzy' }], items: 2,
  last: { perUnit: '1.15', date: '2026-12-08', supplier: 'Fictional Murray' },
  benchmark: { purchases: 3, last: { perUnit: '1.15', date: '2026-12-08', supplier: 'Fictional <Murray>', packPrice: '27.60', unitsPerPack: '24', receiptId: 'pr1' }, median: { perUnit: '1.10', of: 3 }, best: { perUnit: '1.10', date: '2026-12-05', supplier: 'Fictional Club' }, ageDays: 65, freshness: 'getting_stale', caution: 'the last purchase is <65> days old' },
  history: [{ date: '2026-12-08', supplier: 'Fictional Murray', line: 'FICT FIZZ <24PK>', packPrice: '27.60', unitsPerPack: '24', perUnit: '1.15', receiptId: 'pr1' }],
  links: [{ linkId: 'pl1', itemId: 'it' + '1'.repeat(20), supplier: 'Fictional Murray', line: 'FICT FIZZ 24PK', code: 'FZ24', unitsPerPack: '24', source: 'assistant' }],
};
const CHECK = {
  lookupId: 'lk' + 'b'.repeat(20), product: { id: PRODUCT.id, name: PRODUCT.name, unit: 'can', business: 'cstore' }, shelf: { price: '30.00', units: '30', perUnit: '1.00' }, verdict: 'good_buy',
  difference: { perUnit: '0.15', percent: '13.0', direction: 'below' }, perPack: '4.50', benchmark: PRODUCT.benchmark, thresholdPercent: '5', words: 'GOOD BUY: 15¢ a can (13%) below the last price paid, 2026-12-08 from Fictional <Murray>.',
};

const pending = [];
H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);

  // ── Who is offered it ──
  {
    const lifted = /const ALL_ROLES = [^\n]*\n  const MORE_ITEMS = \[[\s\S]*?\n  \];/.exec(js)[0];
    const items = new Function(lifted + '; return MORE_ITEMS;')();
    const pick = new Function(H.fnSource(js, 'moreItemsFor_') + '; return moreItemsFor_;')();
    const roles = ['admin', 'manager', 'payroll_admin', 'employee'];
    t.ok(label + ': one drawer entry, on one line, Operations app only', items.filter(i => i.tab === 'buy').length === 1 && /^\s*\{ tab: 'buy'.*opsOnly: true \},\s*$/m.test(js));
    t.eq(label + ': in the Operations app, admin and manager only', roles.map(r => pick(items, r, true).some(i => i.tab === 'buy')), [true, true, false, false]);
    t.eq(label + ': inside Apps Script, nobody', roles.map(r => pick(items, r, false).some(i => i.tab === 'buy')), [false, false, false, false]);
    t.ok(label + ': a drawer tab with a loader, a title and a view', /const DRAWER_TABS = \[[^\]]*'buy'/.test(js) && /buy:\s*loadBuyTab\b/.test(H.fnSource(js, 'tabLoaders_')) && /buy: 'Check a price'/.test(H.fnSource(js, 'switchTab')));
  }

  const consts = /  const buyState_ = [\s\S]*?\n  const BUY_FRESH_ = [^\n]*\n/.exec(js)[0];
  const lift = n => { const src = H.fnSource(js, n); return js.indexOf('async function ' + n + '(') !== -1 ? 'async ' + src : src; };

  function world(opts) {
    const els = {};
    const unq = v => v.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    const mk = id => ({
      id, innerHTML: '', textContent: '', value: '', disabled: false, checked: false, style: {}, dataset: {}, onclick: null, onkeydown: null,
      querySelectorAll(sel) {
        const m = /^\[data-([a-z-]+)\]$/.exec(sel);
        if (!m) return [];
        const key = m[1].replace(/-([a-z])/g, (_x, c) => c.toUpperCase());
        const re = new RegExp('<[^>]*data-' + m[1] + '="([^"]*)"[^>]*>', 'g');
        const out = [];
        let x;
        // As a real page: what was later put inside a child (an element whose id is in this markup) is inside this too.
        const self = this;
        const text = String(self.innerHTML) + Object.keys(els).filter(k => els[k] !== self && new RegExp('\\bid="' + k + '"').test(String(self.innerHTML))).map(k => els[k].innerHTML).join('');
        while ((x = re.exec(text)) !== null) out.push({ dataset: { [key]: unq(x[1]) }, onclick: null });
        (this.wired = this.wired || {})[sel] = out;
        return out;
      },
    });
    const FIXED = ['view-buy', 'sheetBody', 'sheetActions', 'sheetClose', 'backdrop'];
    const $ = id => {
      const all = Object.keys(els).map(k => els[k].innerHTML).join('');
      const tag = new RegExp('<[^>]*\\bid="' + id + '"[^>]*>').exec(all);
      if (els[id] && (tag || FIXED.indexOf(id) !== -1)) return els[id];
      if (!tag && FIXED.indexOf(id) === -1) return null;
      const e = (els[id] = mk(id));
      if (tag) { const v = /\bvalue="([^"]*)"/.exec(tag[0]); if (v) e.value = unq(v[1]); e.disabled = / disabled[ >]/.test(tag[0]); }
      return e;
    };
    const w = { els, calls: [], toasts: [], sheets: [] };
    const deps = {
      $, haptic: () => {}, state: { token: 'tok', me: { role: 'manager' } }, window: { STOREOPS_APP: 'ops' },
      isOpsApp_: () => true,
      call: async (m, ...a) => { w.calls.push([m, a]); const x = (opts.answers || {})[m]; const v = typeof x === 'function' ? x(...a) : x; if (v instanceof Error) throw v; return v; },
      toast: (m, k) => w.toasts.push([m, k]),
      handleRpcError: () => {},
      openSheet: o => { $('sheetBody').innerHTML = o.bodyHTML; $('sheetActions').innerHTML = o.actionsHTML; w.sheets.push(o); },
      closeSheet: () => { w.closed = (w.closed || 0) + 1; },
    };
    const names = Object.keys(deps);
    w.fns = new Function(...names, consts + FNS.map(lift).join('\n') + '\nreturn { buyState_, buyCents_, loadBuyTab, buyOpen_ };')(...names.map(n => deps[n]));
    w.view = () => els['view-buy'].innerHTML;
    w.$ = $;
    return w;
  }

  pending.push((async () => {
    // ── Money as typed ──
    const z = world({});
    t.eq(label + ': money as people type it, in cents', ['30', '30.5', '$30.00', '1.234', '-3', 'abc', ''].map(z.fns.buyCents_), [3000, 3050, 3000, null, null, null, null]);

    // ── Find ──
    const w = world({ answers: { rpcSearchBuyProducts: { products: [PRODUCT, Object.assign({}, PRODUCT, { id: 'pd' + 'c'.repeat(20), name: 'Other <one>', last: null })] }, rpcGetBuyProduct: PRODUCT, rpcCheckPrice: CHECK, rpcSetPriceCheckOutcome: { lookupId: CHECK.lookupId, outcome: 'bought' } } });
    await w.fns.loadBuyTab();
    t.ok(label + ': the store buttons (cstore on), Check and Link items, a search box', /class="payroll-btn payroll-btn-primary" data-buy-business="cstore"/.test(w.view()) && /data-buy-mode="link"/.test(w.view()) && /id="buyQ"/.test(w.view()));
    w.$('buyQ').value = 'fizz';
    await w.$('buyFind').onclick();
    await tick();
    t.eq(label + ': Find sends the store and the words', w.calls[0], ['rpcSearchBuyProducts', ['tok', { business: 'cstore', q: 'fizz', limit: 30 }]]);
    t.ok(label + ': the results, escaped, with the last price per unit or "no price yet"', /Fictional &lt;Fizz&gt; 250ml/.test(w.view()) && /\$1\.15/.test(w.view()) && /Other &lt;one&gt;/.test(w.view()) && /no price yet/.test(w.view()));
    w.els['view-buy'].wired['[data-buy-product]'][0].onclick();
    await tick();
    t.eq(label + ': a result opens the product', w.calls[1], ['rpcGetBuyProduct', ['tok', { productId: PRODUCT.id }]]);
    const v = w.view();
    t.ok(label + ': what was paid per unit: last, the pack it came from, median, best, freshness, the caution (escaped)',
      /\$1\.15 <span[^>]*>a can/.test(v) && /2026-12-08 from Fictional &lt;Murray&gt; · \$27\.60 for 24 · 65 days ago · <b[^>]*>getting stale/.test(v) && /Median of the last 3: \$1\.10 · best in 6 months: \$1\.10 \(2026-12-05, Fictional Club\) · 3 purchases/.test(v) && /the last purchase is &lt;65&gt; days old\./.test(v));
    t.ok(label + ': the history and the linked lines, escaped', /FICT FIZZ &lt;24PK&gt; · \$27\.60 for 24/.test(v) && /FZ24\) · 24 per pack · suggested by an assistant/.test(v) && /data-buy-unlink=/.test(v));

    // ── The check ──
    w.$('buyPrice').value = 'thirty';
    await w.$('buyCheck').onclick();
    t.eq(label + ': a price that is not money: nothing sent, said why', [w.calls.length, w.$('buyErr').textContent], [2, 'Type the shelf price of the pack, such as 30.00.']);
    w.$('buyPrice').value = '$30.00';
    w.$('buyUnits').value = '30';
    w.$('buyPacks').value = '3';
    await w.$('buyCheck').onclick();
    await tick();
    t.eq(label + ': the check: the product, the price, the units', w.calls[2], ['rpcCheckPrice', ['tok', { productId: PRODUCT.id, price: '30.00', units: '30' }]]);
    const r = w.$('buyResult').innerHTML;
    t.ok(label + ': the verdict in large words, its sentence escaped and not saying it twice', />GOOD BUY</.test(r) && />15¢ a can \(13%\) below the last price paid, 2026-12-08 from Fictional &lt;Murray&gt;\.</.test(r) && (r.match(/GOOD BUY/g) || []).length === 1);
    t.ok(label + ': the working: shelf per unit against the last, the difference, the pack', /Shelf \$1\.00 a can \(\$30\.00 for 30\) against \$1\.15 · \$0\.15 a can below, \$4\.50 on this pack/.test(r));
    t.ok(label + ': the packs helper: 3 packs at $4.50 is $13.50, in cents', /3 packs: \$13\.50 less than at the last price paid \(an estimate\)/.test(r));
    w.$('buyResult').wired['[data-buy-outcome]'][0].onclick();
    await tick();
    t.eq(label + ': Bought is sent with the check', w.calls[3], ['rpcSetPriceCheckOutcome', ['tok', { lookupId: CHECK.lookupId, outcome: 'bought' }]]);
    t.eq(label + ': and said', w.toasts[0][1], 'success');

    // ── Link items ──
    const items = [
      { itemId: 'it' + '2'.repeat(20), supplier: 'Fictional Club', line: 'FICT CHIPS <CASE>', code: null, lastCost: '18.00', lastDate: '2026-12-05', costs: 1, link: null, proposal: { id: 'pp' + '3'.repeat(20), product: 'Fictional <Chips> 40g', isNew: true, unitsPerPack: '12', note: 'case of 12' } },
      { itemId: 'it' + '4'.repeat(20), supplier: 'Fictional Club', line: 'FICT GUM', code: 'G1', lastCost: '10.00', lastDate: '2026-12-05', costs: 1, link: null, proposal: null },
    ];
    let n = 0;
    const l = world({ answers: { rpcGetBuyProductItems: () => ({ business: 'cstore', items: ++n === 1 ? items : [items[1]] }), rpcDecideProductLink: { status: 'approved', item: { link: { product: 'Fictional Chips 40g' } } } } });
    l.fns.buyState_.mode = 'link';
    await l.fns.loadBuyTab(true);
    await tick();
    t.eq(label + ': Link items asks for the store\'s lines', l.calls[0], ['rpcGetBuyProductItems', ['tok', { business: 'cstore', limit: 50 }]]);
    const h = l.els.buyItems.innerHTML;
    t.ok(label + ': an assistant\'s suggestion, escaped, with Reject and Approve', /An assistant suggests: <b>Fictional &lt;Chips&gt; 40g<\/b> \(a new product\), 12 per pack · "case of 12"/.test(h) && /data-buy-approve="pp3{20}"/.test(h) && /data-buy-reject="pp3{20}"/.test(h));
    t.ok(label + ': a line with no suggestion has Link…', /FICT GUM <span[^>]*>\(G1\)/.test(h) && /data-buy-link="it4{20}"/.test(h));
    l.els['view-buy'].wired['[data-buy-approve]'][0].onclick();
    await tick(); await tick();
    t.eq(label + ': Approve sends the proposal', l.calls[1], ['rpcDecideProductLink', ['tok', { proposalId: 'pp' + '3'.repeat(20), approve: true }]]);
    t.ok(label + ': then the lines are asked for afresh', l.calls[2] && l.calls[2][0] === 'rpcGetBuyProductItems' && /FICT GUM/.test(l.els.buyItems.innerHTML) && !/Chips/.test(l.els.buyItems.innerHTML));
  })());
});

Promise.all(pending).then(() => t.done()).catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exit(1); });
