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
  'deliveryErr_', 'deliveryTel_', 'deliveryCardHTML_', 'deliveryDayNavHTML_', 'deliveryShiftDay_', 'loadDeliveriesTab', 'wireDeliveries_', 'openDeliveryFailed_', 'openDeliveryEta_', 'openDeliveryCollected_'];
const ID = '33333333-cccc-4ccc-8ccc-000000000001';
const dl = (o) => Object.assign({
  id: ID, orderCode: 'R261127-7K2M', day: '2026-11-27', placedAt: '2026-11-27T14:10:00.000Z', arrivalAt: '2026-11-27T23:30:00.000Z', websiteState: 'accepted',
  itemCount: 3, paid: false, collect: { amount: 44.07, method: 'cash' }, postalCode: 'M1B 0A1',
  customer: { name: 'Rowan Example', phone: '416-555-0141' },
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
    vm.runInContext(lifted + '\nconst deliveryState_ = { day: null, data: null };\n' + /const DELIVERY_FAILED_WORDS_ = \{[^\n]*\};/.exec(js)[0], w);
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
    t.ok(label + ': out: Out is gone; the status says out and the arrival time; "not sent to the till yet"', /data-dl-done=/.test(out) && !/data-dl-out=/.test(out) && /Out for delivery, arriving about 6:20/.test(out) && /not sent to the till yet/.test(out));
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
    t.ok(label + ': Delivered says it records the photo-ID check (the till\'s meaning), with no extra tick', /This records that you checked their government photo ID and the name matches\./.test(sheet.bodyHTML) && !/type="checkbox"/.test(sheet.bodyHTML));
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
      ['rpcMarkDelivered', { deliveryId: ID, collectedMethod: 'card' }],
      ['rpcMarkDeliveryFailed', { deliveryId: '33333333-cccc-4ccc-8ccc-000000000002', reason: 'nobody_home' }],
    ]);
    await fn(w, 'loadDeliveriesTab')();
    await w.fields.dlRefresh.onclick();
    t.ok(label + ': "Read the till\'s deliveries now" says what the till answered', w.calls.some(c => c[0] === 'rpcRefreshDeliveries') && w.toasts.some(x => /does not offer its deliveries yet/.test(x[0]) && x[1] === 'warning'));
  };
  t.pending = (t.pending || []).concat([flow()]);
});

Promise.all(t.pending || []).then(() => t.done(), (e) => { t.ok('the suite ran without throwing: ' + (e && e.stack), false); t.done(); });
