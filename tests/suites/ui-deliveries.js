// ============================================================
//  ui-deliveries — the Deliveries screen: read and mark (ADR-0056, Dec 15)
// ============================================================
//  Deliveries (whoever holds the Deliveries tick, Operations app only): the till's orders of a day, each with its
//  address (Open in Maps), note, what to collect and how many items, and the marks: arrival time, Out for
//  delivery, Delivered (after out, asking what was collected), Could not deliver (a reason). No customer name or
//  phone, no route plan, no ID tick, no My deliveries. Every field from the till is escaped. Inside Apps Script
//  the screen is not listed.
// ============================================================
const vm = require('vm');
const H = require('./_lib/harness');
const t = H.suite('Deliveries: the till\'s orders of a day, with the arrival time, out, delivered and could not deliver');

const HOSTILE = '<img src=x onerror="alert(1)">';
const NEEDED = ['esc', 'money', 'plainRpcMessage_', 'rpcCodeOf_', 'deliveryTime_', 'deliveryCollect_', 'deliveryStatus_', 'deliveryAddress_', 'deliveryMapsUrl_', 'deliveryEtaAt_',
  'deliveryErr_', 'deliveryCardHTML_', 'deliveryDayNavHTML_', 'deliveryShiftDay_', 'loadDeliveriesTab', 'wireDeliveries_', 'openDeliveryReason_', 'openDeliveryEta_', 'openDeliveryCollected_'];
const ID = '33333333-cccc-4ccc-8ccc-000000000001';
const dl = (o) => Object.assign({
  id: ID, orderCode: 'W-1041', day: '2026-11-27', placedAt: '2026-11-27T14:10:00.000Z', arrivalAt: '2026-11-27T23:30:00.000Z', websiteState: 'waiting',
  itemCount: 3, paid: false, collect: { amount: 44.07, method: 'cash' }, postalCode: 'M1B 0A1',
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
      document: { querySelectorAll: () => [] },
      call: (m, ...a) => { w.calls.push([m, ...a]); const r = answers[m]; return r instanceof Error ? Promise.reject(r) : Promise.resolve(typeof r === 'function' ? r(a) : r === undefined ? {} : r); },
      views, fields,
    };
    vm.createContext(w);
    vm.runInContext(lifted + '\nconst deliveryState_ = { day: null, data: null };', w);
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

  // ── A delivery card: the address, the note, what to collect, items; escaped; no name or phone ──
  {
    const w = world({});
    const h = fn(w, 'deliveryCardHTML_')(dl());
    t.ok(label + ': a card shows the address, the note, what to collect and how many items', /12 Example Street, Toronto/.test(h) && /Note: Side door, please/.test(h) && /Collect \$44\.07 in cash · 3 items/.test(h) && /Expected 6:30 p\.m\./.test(h));
    t.ok(label + ': Open in Maps searches the address', /google\.com\/maps\/search\/\?api=1&amp;query=12%20Example%20Street%2C%20Toronto%2C%20M1B%200A1/.test(h));
    t.ok(label + ': no Call, no ID tick, no route', !/tel:/.test(h) && !/ID/.test(h) && !/route/i.test(h));
    t.ok(label + ': waiting: Set arrival time, Out for delivery and Could not deliver; Delivered only once out', /data-dl-eta=/.test(h) && /data-dl-out=/.test(h) && /data-dl-fail=/.test(h) && !/data-dl-done=/.test(h));
    const out = fn(w, 'deliveryCardHTML_')(dl({ out: { at: '2026-11-27T23:00:00.000Z', by: 'S_002' }, eta: { at: '2026-11-27T23:20:00.000Z', by: 'S_002' } }));
    t.ok(label + ': out: Delivered appears, Out does not; the status says out and the arrival time; "not sent to the till yet"', /data-dl-done=/.test(out) && !/data-dl-out=/.test(out) && /Out for delivery, arriving about 6:20/.test(out) && /not sent to the till yet/.test(out));
    const paid = fn(w, 'deliveryCardHTML_')(dl({ paid: true, collect: { amount: 0, method: 'none' }, itemCount: null }));
    t.ok(label + ': paid online, and an item count not given, are said in words, never $0.00 or 0', /Paid online · items not given/.test(paid) && !/\$0\.00/.test(paid));
    const hostile = fn(w, 'deliveryCardHTML_')(dl({ orderCode: HOSTILE, address: { street: HOSTILE, unit: HOSTILE, city: HOSTILE, note: HOSTILE } }));
    t.ok(label + ': everything from the till is escaped', hostile.indexOf('<img') === -1 && /&lt;img/.test(hostile));
    const cancelled = fn(w, 'deliveryCardHTML_')(dl({ websiteState: 'cancelled' }));
    t.ok(label + ': cancelled on the till: only Could not deliver, and a warning', /data-dl-fail=/.test(cancelled) && !/data-dl-(eta|out|done)=/.test(cancelled) && /Cancelled on the till: check with the shop/.test(cancelled));
    const done = fn(w, 'deliveryCardHTML_')(dl({ out: { at: 'x', by: 'S_002' }, outcome: { kind: 'delivered', at: '2026-11-27T23:40:00.000Z', by: 'S_002', reason: null, collected: { amount: 44.07, method: 'cash' } } }));
    t.ok(label + ': delivered: no buttons; what was collected is shown', !/data-dl-/.test(done.replace(/data-dl-stop="[^"]*"/, '')) && /Collected \$44\.07 in cash/.test(done) && /✓ Delivered 6:40 p\.m\./.test(done));
    t.eq(label + ': a wiped address says so', fn(w, 'deliveryAddress_')(null), 'Address wiped');
  }

  // ── The screen and the marks ──
  const flow = async () => {
    const answers = {
      rpcGetDeliveries: { day: '2026-11-27', deliveries: [dl({ out: { at: '2026-11-27T23:00:00.000Z', by: 'S_002' } }), dl({ id: '33333333-cccc-4ccc-8ccc-000000000002', orderCode: 'W-1042', paid: true, collect: { amount: 0, method: 'none' } })] },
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
    t.ok(label + ': Delivered asks what was collected: cash, card or nothing, the amount filled in', /What was collected at the door\?/.test(sheet.bodyHTML) && /data-dl-how="cash"/.test(sheet.bodyHTML) && /value="44\.07"/.test(sheet.bodyHTML));
    w.fields.dlAmount = { value: '44.07' };
    w.fields.dlAmountField = { style: {} };
    w.fields.dlCollectErr = { textContent: '' };
    w.fields.dlCollectGo.onclick();
    await tick();
    // Could not deliver on the second, with a reason.
    v.wired['[data-dl-fail]'][1].onclick();
    w.fields.dlReason = { value: 'Nobody home' };
    w.fields.dlReasonErr = { textContent: '' };
    w.fields.dlReasonGo.onclick();
    await tick();
    const sent = w.calls.filter(c => !['rpcGetDeliveries'].includes(c[0])).map(c => [c[0], c[2]]);
    t.eq(label + ': each tap sends its mark, nothing else', sent, [
      ['rpcMarkDeliveryOut', { deliveryId: '33333333-cccc-4ccc-8ccc-000000000002' }],
      ['rpcMarkDelivered', { deliveryId: ID, collectedMethod: 'cash', collectedAmount: 44.07 }],
      ['rpcMarkDeliveryFailed', { deliveryId: '33333333-cccc-4ccc-8ccc-000000000002', reason: 'Nobody home' }],
    ]);
    await fn(w, 'loadDeliveriesTab')();
    await w.fields.dlRefresh.onclick();
    t.ok(label + ': "Read the till\'s deliveries now" says what the till answered', w.calls.some(c => c[0] === 'rpcRefreshDeliveries') && w.toasts.some(x => /does not offer its deliveries yet/.test(x[0]) && x[1] === 'warning'));
  };
  t.pending = (t.pending || []).concat([flow()]);
});

Promise.all(t.pending || []).then(() => t.done(), (e) => { t.ok('the suite ran without throwing: ' + (e && e.stack), false); t.done(); });
