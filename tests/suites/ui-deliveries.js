// ============================================================
//  ui-deliveries — the Deliveries screen: read and mark (ADR-0056, Dec 15)
// ============================================================
//  Deliveries (whoever holds the Deliveries tick, Operations app only): the till's orders of a day (contract 1.2.0),
//  each with the customer's name (whom to hand it to) and phone (Call), the address (Open in Maps), note, what to
//  collect and how many items, and the marks under the till's rules: only for an order accepted or out; arrival
//  time, Out for delivery, Delivered (cash or card at the order's total, or nothing when paid), Could not deliver
//  (one of the till's four reasons). No route plan, no My deliveries. Every field from the till is escaped. Inside
//  Apps Script the screen is not listed.
// ============================================================
const vm = require('vm');
const H = require('./_lib/harness');
const t = H.suite('Deliveries: the till\'s orders of a day, with the arrival time, out, delivered and could not deliver');

const HOSTILE = '<img src=x onerror="alert(1)">';
const NEEDED = ['esc', 'money', 'plainRpcMessage_', 'rpcCodeOf_', 'deliveryTime_', 'deliveryCollect_', 'deliveryStatus_', 'deliveryAddress_', 'deliveryMapsUrl_', 'deliveryEtaAt_',
  'deliveryErr_', 'deliveryTel_', 'deliveryBagHTML_', 'deliveryPlanHTML_', 'deliveryPlanResultWords_', 'deliveryTapKey_', 'deliveryCanChange_', 'openDeliveryChange_', 'deliveryCardHTML_', 'deliveryDayNavHTML_', 'deliveryShiftDay_', 'loadDeliveriesTab', 'wireDeliveries_', 'openDeliveryFailed_', 'openDeliveryEta_', 'openDeliveryCollected_'];
const ID = '33333333-cccc-4ccc-8ccc-000000000001';
const dl = (o) => Object.assign({
  id: ID, orderCode: 'R261127-7K2M', day: '2026-11-27', placedAt: '2026-11-27T14:10:00.000Z', arrivalAt: '2026-11-27T23:30:00.000Z', websiteState: 'accepted',
  itemCount: 3, paid: false, collect: { amount: 44.07, method: 'cash' }, postalCode: 'M1B 0A1',
  customer: { name: 'Rowan Example', phone: '416-555-0141' },
  contents: [{ line: 0, name: 'Fictional Juice 10ml', flavour: 'Mango Ice', qty: 2, unitPrice: 9.99, lineTotal: 19.98 }, { line: 1, name: 'Fictional Pod', flavour: null, qty: 1, unitPrice: 19, lineTotal: 19 }],
  bill: { subtotal: 38.98, discount: 3.98, delivery_fee: 4, hst: 5.07, total: 44.07, payment: 'cash_door', paid: false },
  address: { street: '12 Example Street', unit: null, city: 'Toronto', note: 'Side door, please' },
  eta: null, out: null, outcome: null, sentToTill: false,
}, o || {});

H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lifted = NEEDED.map(n => (js.indexOf('async function ' + n + '(') !== -1 ? 'async ' : '') + H.fnSource(js, n)).join('\n\n');

  function viewEl(id) {
    const v = { id, innerHTML: '', wired: {} };
    v.querySelectorAll = (sel) => {
      const m = /^\[data-([a-z-]+)\]$/.exec(sel);
      if (!m) return [];
      const key = m[1].replace(/-([a-z])/g, (_x, c) => c.toUpperCase());
      const re = new RegExp('<[^>]*data-' + m[1] + '="([^"]*)"[^>]*>', 'g');
      const out = [];
      let x;
      while ((x = re.exec(v.innerHTML)) !== null) out.push({ dataset: { [key]: x[1].replace(/&amp;/g, '&') }, onclick: null, html: x[0] });
      v.wired[sel] = out;
      return out;
    };
    return v;
  }
  function world(answers) {
    const views = { 'view-deliveries': viewEl('view-deliveries') };
    const fields = {};
    const w = {
      console, JSON, Date, Math, Number, String, Object, Array, Promise, RegExp, encodeURIComponent, Intl, parseFloat, isNaN,
      moneyInput: (id, v) => '<input id="' + id + '" value="' + v + '">', wireMoneyInputs() {},
      state: { token: 'tok' }, calls: [], toasts: [], sheets: [], closed: 0,
      $: id => views[id] || fields[id] || (fields[id] = { id, value: '', textContent: '', disabled: false, onclick: null }),
      moreBack: () => '<!--back-->', haptic() {}, handleRpcError() {},
      toast: (m, k) => w.toasts.push([m, k]),
      openSheet: s => { w.sheets.push(s); },
      closeSheet: () => { w.closed++; },
      sheetEls: {},
      document: {
        querySelectorAll: (sel) => {
          const m = /^\[data-([a-z-]+)\]$/.exec(sel);
          const last = w.sheets[w.sheets.length - 1];
          if (!m || !last) return [];
          const key = m[1].replace(/-([a-z])/g, (_x, c) => c.toUpperCase());
          const re = new RegExp('<[^>]*data-' + m[1] + '="([^"]*)"[^>]*>', 'g');
          const out = [];
          let x;
          while ((x = re.exec(last.bodyHTML)) !== null) out.push({ dataset: { [key]: x[1] }, onclick: null, className: '' });
          if (!w.sheetEls[sel] || w.sheetEls[sel].sheet !== last) { w.sheetEls[sel] = out; out.sheet = last; return out; }
          return w.sheetEls[sel];
        },
      },
      call: (m, ...a) => { w.calls.push([m, ...a]); const r = answers[m]; return r instanceof Error ? Promise.reject(r) : Promise.resolve(typeof r === 'function' ? r(a) : r === undefined ? {} : r); },
      views, fields,
    };
    vm.createContext(w);
    const consts = ['DELIVERY_FAILED_WORDS_', 'DELIVERY_PAYMENT_WORDS_', 'DELIVERY_PLAN_STATE_WORDS_'].map(n => new RegExp('const ' + n + ' = \\{[^\\n]*\\};').exec(js)[0]).join('\n');
    vm.runInContext(lifted + '\nconst deliveryState_ = { day: null, data: null };\n' + consts, w);
    return w;
  }
  const fn = (w, n) => vm.runInContext(n, w);
  const tick = () => new Promise(r => setImmediate(r));

  // ── The menu: one Deliveries screen, by the tick; My deliveries is gone ──
  {
    const items = /const MORE_ITEMS = \[[\s\S]*?\n  \];/.exec(js)[0];
    t.ok(label + ': Deliveries is listed by the Deliveries tick, Operations app only', /\{ tab: 'deliveries',[^\n]*roles: \['admin', 'manager'\], ability: 'deliveries', opsOnly: true \}/.test(items));
    t.ok(label + ': My deliveries is gone, and so are the run screens', !/tab: 'myrun'/.test(items) && js.indexOf('loadMyRunTab') === -1 && js.indexOf('deliveryRunHTML_') === -1 && js.indexOf('rpcDecideDeliveryRun') === -1 && js.indexOf('rpcCheckDeliveryId') === -1);
  }

  // ── A delivery card: the customer, the address, the note, what to collect, items; escaped ──
  {
    const w = world({});
    const h = fn(w, 'deliveryCardHTML_')(dl());
    t.ok(label + ': a card shows whom to hand it to, the order, the phone, the address, the note, what to collect and how many items',
      /<strong[^>]*>Rowan Example<\/strong>/.test(h) && /R261127-7K2M · 416-555-0141/.test(h) && /12 Example Street, Toronto/.test(h) && /Note: Side door, please/.test(h) && /Collect \$44\.07 in cash · 3 items/.test(h) && /Expected 6:30 p\.m\./.test(h));
    t.ok(label + ': Call dials the customer; Open in Maps searches the address', /href="tel:4165550141">Call</.test(h) && /google\.com\/maps\/search\/\?api=1&amp;query=12%20Example%20Street%2C%20Toronto%2C%20M1B%200A1/.test(h));
    t.eq(label + ': a phone keeps only digits and a leading +; too few digits, no Call', [fn(w, 'deliveryTel_')('+1 (416) 555-0141'), fn(w, 'deliveryTel_')('call me'), fn(w, 'deliveryTel_')('javascript:alert(1)')], ['tel:+14165550141', null, null]);
    t.ok(label + ': accepted: arrival time, Out, Could not deliver and Delivered (the till allows Delivered from accepted); no route', /data-dl-eta=/.test(h) && /data-dl-out=/.test(h) && /data-dl-fail=/.test(h) && /data-dl-done=/.test(h) && !/route/i.test(h));
    const out = fn(w, 'deliveryCardHTML_')(dl({ out: { at: '2026-11-27T23:00:00.000Z', by: 'S_002' }, eta: { at: '2026-11-27T23:20:00.000Z', by: 'S_002' } }));
    t.ok(label + ': out: Out is gone; the status says out and the arrival time; no "mark it in the Office too" any more', /data-dl-done=/.test(out) && !/data-dl-out=/.test(out) && /Out for delivery, arriving about 6:20/.test(out) && !/not sent to the till yet|in the Office too/.test(out));
    const tillOut = fn(w, 'deliveryCardHTML_')(dl({ websiteState: 'out' }));
    t.ok(label + ': out on the till (marked in the Office): no Out button either', !/data-dl-out=/.test(tillOut) && /data-dl-done=/.test(tillOut));
    const paid = fn(w, 'deliveryCardHTML_')(dl({ paid: true, collect: { amount: 0, method: 'none' }, itemCount: null }));
    t.ok(label + ': paid online, and an item count not given, are said in words, never $0.00 or 0', /Paid online · items not given/.test(paid) && !/\$0\.00/.test(paid));
    const hostile = fn(w, 'deliveryCardHTML_')(dl({ orderCode: HOSTILE, customer: { name: HOSTILE, phone: HOSTILE }, address: { street: HOSTILE, unit: HOSTILE, city: HOSTILE, note: HOSTILE } }));
    t.ok(label + ': everything from the till is escaped, the name and phone too', hostile.indexOf('<img') === -1 && /&lt;img/.test(hostile) && !/tel:/.test(hostile));
    for (const [state, words] of [['waiting', /Waiting to be accepted in the Office/], ['cancelled', /Cancelled on the till: do not deliver it\./], ['gone', /No longer a delivery \(changed to a pickup\)/], ['delivered', /Delivered \(the Office says\)/], ['failed', /Could not deliver \(the Office says\)/]]) {
      const x = fn(w, 'deliveryCardHTML_')(dl({ websiteState: state }));
      t.ok(label + ': ' + state + ' on the till: no mark at all, in words', !/data-dl-(eta|out|done|fail)=/.test(x) && words.test(x));
    }
    const done = fn(w, 'deliveryCardHTML_')(dl({ out: { at: 'x', by: 'S_002' }, outcome: { kind: 'delivered', at: '2026-11-27T23:40:00.000Z', by: 'S_002', reason: null, note: null, collected: { amount: 44.07, method: 'cash' } } }));
    t.ok(label + ': delivered: no buttons, no Call; what was collected is shown', !/data-dl-/.test(done.replace(/data-dl-stop="[^"]*"/, '')) && !/tel:/.test(done) && /Collected \$44\.07 in cash/.test(done) && /✓ Delivered 6:40 p\.m\./.test(done));
    const failed = fn(w, 'deliveryCardHTML_')(dl({ outcome: { kind: 'failed', at: '2026-11-27T23:40:00.000Z', by: 'S_002', reason: 'name_mismatch', note: 'Different name on the ID', collected: null } }));
    t.ok(label + ': could not deliver: the reason in words and the note', /✗ Could not deliver: the name did not match/.test(failed) && /Different name on the ID/.test(failed));
    const wiped = fn(w, 'deliveryCardHTML_')(dl({ customer: null, address: null }));
    t.ok(label + ': wiped details say so; no Call, no Maps', /Customer details wiped/.test(wiped) && /Address wiped/.test(wiped) && !/tel:|google\.com\/maps/.test(wiped));
  }

  // ── What is in the bag, and a plan waiting for the driver (1.3.0) ──
  {
    const w = world({});
    const bag = fn(w, 'deliveryBagHTML_')(dl());
    t.ok(label + ': the bag: each line with its quantity, flavour and the till\'s line total; the bill as the till gave it',
      /2 × Fictional Juice 10ml \(Mango Ice\)<\/span><span[^>]*>\$19\.98/.test(bag) && /1 × Fictional Pod<\/span><span[^>]*>\$19\.00/.test(bag) &&
      /Discount<\/span><span[^>]*>−\$3\.98/.test(bag) && /Delivery<\/span><span[^>]*>\$4\.00/.test(bag) && /HST<\/span><span[^>]*>\$5\.07/.test(bag) && /Total · cash at the door<\/span><span[^>]*>\$44\.07/.test(bag));
    t.eq(label + ': no contents and no bill (a 1.2.0 till, or wiped): nothing drawn', fn(w, 'deliveryBagHTML_')(dl({ contents: null, bill: null })), '');
    const hostile = fn(w, 'deliveryBagHTML_')(dl({ contents: [{ line: 0, name: HOSTILE, flavour: HOSTILE, qty: 1, unitPrice: 1, lineTotal: 1 }] }));
    t.ok(label + ': a line\'s name and flavour are escaped', hostile.indexOf('<img') === -1);
    const plan = { id: 'pl-1', state: 'waiting', madeBy: { kind: 'assistant', label: 'Route planner', staffId: 'S_002' }, why: 'Closest first', stops: [{ order: 'R261127-7K2M', had: '2026-11-27T23:30:00.000Z', eta: '2026-11-27T23:45:00.000Z', postalPrefix: 'M1B' }], decided: null, result: null };
    const card = fn(w, 'deliveryPlanHTML_')([plan, { id: 'pl-0', state: 'approved', madeBy: plan.madeBy, why: null, stops: [], decided: { by: 'S_002', at: '2026-11-27T21:05:00.000Z', note: null }, result: { set: 2, unchanged: 1, skipped: [{ order: 'R261127-5B1X', why: 'no longer to deliver (delivered)' }] } }], [dl()]);
    t.ok(label + ': a waiting plan: each stop with whom, its time now and its new time; Use this plan and Dismiss; it says the till emails',
      /A plan for today's run · Route planner/.test(card) && /Closest first/.test(card) && /Rowan Example · R261127-7K2M: 6:30 p\.m\. → <strong>6:45 p\.m\.<\/strong>/.test(card) &&
      /data-dl-plan-use="pl-1"/.test(card) && /data-dl-plan-dismiss="pl-1"/.test(card) && /emails each customer whose time changes/.test(card));
    t.ok(label + ': the last plan in words: used, how many set, already right and skipped', /Last plan: used at 4:05 p\.m\. · 2 times set, 1 already right, 1 skipped \(R261127-5B1X: no longer to deliver \(delivered\)\)/.test(card));
    t.eq(label + ': no plans: nothing drawn', fn(w, 'deliveryPlanHTML_')([], [dl()]), '');
    t.ok(label + ': a tap key is long enough for the till (8 to 100) and differs each time', /^tap-[0-9a-f]{20}$/.test(fn(w, 'deliveryTapKey_')()) && fn(w, 'deliveryTapKey_')() !== fn(w, 'deliveryTapKey_')());
  }

  const planFlow = async () => {
    const plan = { id: 'pl-1', state: 'waiting', madeBy: { kind: 'assistant', label: 'Route planner', staffId: 'S_002' }, why: null, stops: [{ order: 'R261127-7K2M', had: null, eta: '2026-11-27T23:45:00.000Z', postalPrefix: 'M1B' }], decided: null, result: null };
    const answers = {
      rpcGetDeliveries: { day: '2026-11-27', deliveries: [dl()], plans: [plan] },
      rpcDecideDeliveryPlan: (a) => (a[1].use ? { plan: Object.assign({}, plan, { state: 'approved' }), result: { set: 1, unchanged: 0, skipped: [] }, refused: null } : { plan: Object.assign({}, plan, { state: 'declined' }), result: null, refused: null }),
    };
    const w = world(answers);
    await fn(w, 'loadDeliveriesTab')();
    const v = w.views['view-deliveries'];
    v.wired['[data-dl-plan-use]'][0].onclick();
    await tick();
    t.eq(label + ': Use this plan sends the decision, and says what the till did', [w.calls.filter(c => c[0] === 'rpcDecideDeliveryPlan').map(c => c[2]), w.toasts.slice(-1)[0]], [[{ planId: 'pl-1', use: true }], ['Plan used: 1 time set.', 'success']]);
    await fn(w, 'loadDeliveriesTab')();
    w.views['view-deliveries'].wired['[data-dl-plan-dismiss]'][0].onclick();
    await tick();
    t.eq(label + ': Dismiss sends use false and says nothing was sent', [w.calls.filter(c => c[0] === 'rpcDecideDeliveryPlan').map(c => c[2]).slice(-1)[0], w.toasts.slice(-1)[0]], [{ planId: 'pl-1', use: false }, ['Plan dismissed: nothing was sent.', 'success']]);
    // The arrival time carries one key per sheet.
    await fn(w, 'loadDeliveriesTab')();
    w.views['view-deliveries'].wired['[data-dl-eta]'][0].onclick();
    w.fields.dlEtaTime = { value: '23:30' };
    w.fields.dlEtaErr = { textContent: '' };
    w.fields.dlEtaGo.onclick();
    await tick();
    const eta = w.calls.filter(c => c[0] === 'rpcSetDeliveryEta').map(c => c[2])[0];
    t.ok(label + ': Set the arrival time sends the time and a tap key', eta && eta.deliveryId === ID && typeof eta.eta === 'string' && /^tap-[0-9a-f]{20}$/.test(eta.tapKey));
  };
  // ── A change at the door (contract 1.4.0) ──
  {
    const w = world({});
    const has = o => /data-dl-change=/.test(fn(w, 'deliveryCardHTML_')(dl(o)));
    t.eq(label + ': Change the order is offered only for a door order that is out, with its lines: not accepted, paid, done, or without contents',
      [has({ websiteState: 'out' }), has({}), has({ websiteState: 'out', paid: true, collect: { amount: 0, method: 'none' } }), has({ websiteState: 'out', outcome: { kind: 'delivered', at: 'x', by: 'S_002', reason: null, note: null, collected: null } }), has({ websiteState: 'out', contents: null })],
      [true, false, false, false, false]);
  }
  const changeFlow = async () => {
    const bill = { subtotal: 28.99, discount: 0, delivery_fee: 4, hst: 4.29, total: 37.28, payment: 'cash_door', paid: false };
    const contents = [{ line: 1, name: 'Fictional Juice 10ml', flavour: 'Mango Ice', qty: 1, unitPrice: 9.99, lineTotal: 9.99 }, { line: 2, name: 'Fictional Pod', flavour: null, qty: 1, unitPrice: 19, lineTotal: 19 }];
    const order = dl({ websiteState: 'out', contents: [{ line: 1, name: HOSTILE, flavour: 'Mango Ice', qty: 2, unitPrice: 9.99, lineTotal: 19.98 }, { line: 2, name: 'Fictional Pod', flavour: null, qty: 1, unitPrice: 19, lineTotal: 19 }] });
    const answers = { rpcGetDeliveries: { day: '2026-11-27', deliveries: [order], plans: [] }, rpcChangeDelivery: (a) => ({ order: 'R261127-7K2M', preview: !!a[1].preview, changed: true, contents, bill, collect: { amount: 37.28, method: 'cash' }, delivery: null }) };
    const w = world(answers);
    const sent = () => w.calls.filter(c => c[0] === 'rpcChangeDelivery').map(c => c[2]);
    const top = () => w.sheets[w.sheets.length - 1];
    const press = (what, line) => w.sheetEls['[data-dl-' + what + ']'].find(x => x.dataset[what === 'less' ? 'dlLess' : 'dlMore'] === String(line)).onclick();
    await fn(w, 'loadDeliveriesTab')();
    w.views['view-deliveries'].wired['[data-dl-change]'][0].onclick();
    t.ok(label + ': the sheet lists each line with its quantity, escaped, and says nothing can be added', /Mango Ice/.test(top().bodyHTML) && top().bodyHTML.indexOf('<img') === -1 && /nothing can be added/i.test(top().bodyHTML));
    await w.fields.dlChangeGo.onclick();
    t.eq(label + ': nothing lowered: said, nothing sent', [w.fields.dlChangeErr.textContent, sent()], ['Lower a quantity first, with the − button.', []]);
    press('more', 1);
    press('less', 1); press('less', 1); press('less', 1);
    t.eq(label + ': a quantity stops at 0', w.fields['dlKeep1'].textContent, '0');
    press('less', 2);
    await w.fields.dlChangeGo.onclick();
    t.eq(label + ': everything refused is not a change: Could not deliver is named, nothing sent', [/use Could not deliver/.test(w.fields.dlChangeErr.textContent), sent()], [true, []]);
    press('more', 2); press('more', 2); press('more', 1); press('more', 1); press('more', 1); press('less', 1);
    t.eq(label + ': a quantity never goes above what was ordered', [w.fields['dlKeep1'].textContent, w.fields['dlKeep2'].textContent], ['1', '1']);
    await w.fields.dlChangeGo.onclick();
    t.eq(label + ': the new bill is asked for first, naming only the line that changes', sent(), [{ deliveryId: ID, lines: [{ line: 1, qty: 1 }], preview: true }]);
    t.ok(label + ': the till\'s new bill is shown, and what to collect now instead of before; not made yet', /\$37\.28/.test(top().bodyHTML) && /instead of \$44\.07/.test(top().bodyHTML) && /Nothing has changed yet/.test(top().bodyHTML));
    const closedBefore = w.closed;
    answers.rpcChangeDelivery = new Error('The till did not answer, so the change may or may not have been made. Tap Make the change again: it is never made twice.');
    await w.fields.dlChangeMake.onclick();
    t.eq(label + ': an unanswered change keeps the sheet open, says so, and the button works again', [w.closed, /may or may not have been made/.test(w.fields.dlChangeErr.textContent), w.fields.dlChangeMake.disabled], [closedBefore, true, false]);
    answers.rpcChangeDelivery = () => ({ order: 'R261127-7K2M', preview: false, changed: false, contents, bill, collect: { amount: 37.28, method: 'cash' }, delivery: null });
    await w.fields.dlChangeMake.onclick();
    t.eq(label + ': making the change sends the same lines without preview, and the toast says what to collect now', [sent().slice(-1)[0], w.toasts.slice(-1)[0]], [{ deliveryId: ID, lines: [{ line: 1, qty: 1 }], preview: false }, ['Order changed. Collect $37.28 now.', 'success']]);
    t.ok(label + ': the list is drawn again after a change', w.calls[w.calls.length - 1][0] === 'rpcGetDeliveries');
  };
  t.pending = (t.pending || []).concat([planFlow(), changeFlow()]);

  // ── The screen and the marks ──
  const flow = async () => {
    const answers = {
      rpcGetDeliveries: { day: '2026-11-27', deliveries: [dl({ out: { at: '2026-11-27T23:00:00.000Z', by: 'S_002' } }), dl({ id: '33333333-cccc-4ccc-8ccc-000000000002', orderCode: 'R261127-8P3Q', customer: { name: 'Ilse Sample', phone: '647-555-0142' }, paid: true, collect: { amount: 0, method: 'none' } })] },
      rpcRefreshDeliveries: { state: 'refused', message: 'The till does not offer its deliveries yet. Deliveries start once it does.' },
    };
    const w = world(answers);
    await fn(w, 'loadDeliveriesTab')();
    const v = w.views['view-deliveries'];
    t.ok(label + ': the screen: the day, the read button, the deliveries; no plans', /2026-11-27/.test(v.innerHTML) && /Read the till's deliveries now/.test(v.innerHTML) && /Deliveries \(2\)/.test(v.innerHTML) && !/Plans to approve/.test(v.innerHTML));
    // Out for delivery on the second.
    v.wired['[data-dl-out]'][0].onclick();
    await tick();
    // Delivered on the first: the sheet asks what was collected, with the amount to collect filled in.
    v.wired['[data-dl-done]'][0].onclick();
    const sheet = w.sheets[w.sheets.length - 1];
    t.ok(label + ': Delivered says it records the photo-ID check (the till\'s meaning), with no extra tick', /This records that you checked their government photo ID \(19 or older\) and the name matches\./.test(sheet.bodyHTML) && !/type="checkbox"/.test(sheet.bodyHTML));
    t.ok(label + ': Delivered names whom to hand it to, the amount to collect, and asks only cash or card', /Hand it only to <strong>Rowan Example<\/strong>/.test(sheet.bodyHTML) && /Collect \$44\.07/.test(sheet.bodyHTML) && /data-dl-how="cash"/.test(sheet.bodyHTML) && /data-dl-how="card"/.test(sheet.bodyHTML) && !/data-dl-how="none"/.test(sheet.bodyHTML) && !/dlAmount/.test(sheet.bodyHTML));
    w.fields.dlCollectErr = { textContent: '' };
    w.sheetEls['[data-dl-how]'].find(x => x.dataset.dlHow === 'card').onclick();
    w.fields.dlCollectGo.onclick();
    await tick();
    // Delivered on the paid one: nothing to collect, no choice.
    v.wired['[data-dl-done]'][1].onclick();
    t.ok(label + ': Delivered on a paid order: nothing to collect, no cash or card to choose', /Paid already: nothing to collect\./.test(w.sheets[w.sheets.length - 1].bodyHTML) && !/data-dl-how/.test(w.sheets[w.sheets.length - 1].bodyHTML));
    // Could not deliver on the second: a reason must be chosen; Other needs a note.
    v.wired['[data-dl-fail]'][1].onclick();
    const fsheet = w.sheets[w.sheets.length - 1];
    t.ok(label + ': Could not deliver offers the till\'s four reasons', ['nobody_home', 'no_id', 'name_mismatch', 'other'].every(r => fsheet.bodyHTML.indexOf('data-dl-why="' + r + '"') !== -1));
    w.fields.dlReason = { value: '' };
    w.fields.dlReasonErr = { textContent: '' };
    w.fields.dlReasonGo.onclick();
    t.eq(label + ': no reason chosen: said, nothing sent', w.fields.dlReasonErr.textContent, 'Choose why it could not be delivered.');
    w.sheetEls['[data-dl-why]'].find(x => x.dataset.dlWhy === 'other').onclick();
    w.fields.dlReasonGo.onclick();
    t.eq(label + ': Other without a note: said, nothing sent', w.fields.dlReasonErr.textContent, 'Say in a few words what happened.');
    w.sheetEls['[data-dl-why]'].find(x => x.dataset.dlWhy === 'nobody_home').onclick();
    w.fields.dlReasonGo.onclick();
    await tick();
    const sent = w.calls.filter(c => !['rpcGetDeliveries'].includes(c[0])).map(c => [c[0], c[2]]);
    t.eq(label + ': each tap sends its mark, nothing else', sent, [
      ['rpcMarkDeliveryOut', { deliveryId: '33333333-cccc-4ccc-8ccc-000000000002' }],
      ['rpcMarkDelivered', { deliveryId: ID, paidMethod: 'card' }],
      ['rpcMarkDeliveryFailed', { deliveryId: '33333333-cccc-4ccc-8ccc-000000000002', reason: 'nobody_home' }],
    ]);
    await fn(w, 'loadDeliveriesTab')();
    await w.fields.dlRefresh.onclick();
    t.ok(label + ': "Read the till\'s deliveries now" says what the till answered', w.calls.some(c => c[0] === 'rpcRefreshDeliveries') && w.toasts.some(x => /does not offer its deliveries yet/.test(x[0]) && x[1] === 'warning'));
  };
  t.pending = (t.pending || []).concat([flow()]);
});

Promise.all(t.pending || []).then(() => t.done(), (e) => { t.ok('the suite ran without throwing: ' + (e && e.stack), false); t.done(); });
