// ============================================================
//  ui-deliveries — the Deliveries and My deliveries screens (card P5-07)
// ============================================================
//  Deliveries (admin, manager, Operations app only): the day's website orders, the plans an assistant
//  proposed with Approve and Reject (a reason), and Read the website's deliveries now. My deliveries (every
//  role, Operations app only): the runs where the person is the driver; a stop shows its items, the address
//  (Open in Maps), the phone (Call), what to collect and the ID check; Delivered stays off until the ID is
//  ticked; ETA, Could not deliver (a reason). "Open the route" lists the stops still to do, in order.
//  Every customer field is escaped. Inside Apps Script neither screen is listed.
// ============================================================
const vm = require('vm');
const H = require('./_lib/harness');
const t = H.suite('Deliveries: plans to approve, and the driver\'s run with ETA, ID check and outcome');

const HOSTILE = '<img src=x onerror="alert(1)">';
const NEEDED = ['esc', 'money', 'plainRpcMessage_', 'rpcCodeOf_', 'deliveryTime_', 'deliveryCollect_', 'deliveryStatus_', 'deliveryAddress_', 'deliveryPlace_', 'deliveryMapsUrl_', 'deliveryRouteUrl_', 'deliveryEtaAt_',
  'deliveryErr_', 'deliveryRunHTML_', 'deliveryStopHTML_', 'deliveryDayNavHTML_', 'deliveryShiftDay_', 'loadDeliveriesTab', 'loadMyRunTab', 'wireDeliveries_', 'openDeliveryReason_', 'openDeliveryEta_'];
const stop = (o) => Object.assign({
  id: '33333333-cccc-4ccc-8ccc-000000000001', orderNumber: 'W-1041', day: '2026-11-27', window: null, websiteState: 'waiting',
  items: [{ name: 'Mango Ice 10ml', quantity: 2, barcode: null }], orderTotal: 44.07, collect: { amount: 44.07, method: 'cash' }, idRequired: true, postalCode: 'M1B 0A1',
  location: { lat: 43.8061, lng: -79.2142 }, customer: { name: 'Rowan Example (fictional)', phone: '+1 416 555 0142', address: '12 Example Street', unit: null, city: 'Toronto', note: 'Side door, please' },
  eta: null, idChecked: null, outcome: null, runId: 'dr' + 'a'.repeat(20),
}, o || {});
const run = (o) => Object.assign({ id: 'dr' + 'a'.repeat(20), day: '2026-11-27', status: 'approved', driver: { staffId: 'S_003', name: 'Maya Chen' }, proposedBy: { staffId: 'S_001', byAssistant: true },
  proposedAt: '2026-11-27T20:00:00.000Z', note: null, decided: null, stops: [{ position: 1, plannedEta: null, delivery: stop() }] }, o || {});

H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lifted = NEEDED.map(n => (js.indexOf('async function ' + n + '(') !== -1 ? 'async ' : '') + H.fnSource(js, n)).join('\n\n');

  // A view whose querySelectorAll reads data-* attributes out of its HTML, so the wiring can be tapped.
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
    const views = { 'view-deliveries': viewEl('view-deliveries'), 'view-myrun': viewEl('view-myrun') };
    const fields = {};
    const w = {
      console, JSON, Date, Math, Number, String, Object, Array, Promise, RegExp, encodeURIComponent, Intl, parseFloat,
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

  // ── Inside Apps Script neither screen is listed; in the Operations app, by role ──
  {
    const items = /const MORE_ITEMS = \[[\s\S]*?\n  \];/.exec(js)[0];
    t.ok(label + ': Deliveries is for an admin or a manager, Operations app only', /\{ tab: 'deliveries',[^\n]*roles: \['admin', 'manager'\], ability: 'deliveries', opsOnly: true \}/.test(items));
    t.ok(label + ': My deliveries is for every role, Operations app only', /\{ tab: 'myrun',[^\n]*roles: ALL_ROLES, opsOnly: true \}/.test(items));
  }

  // ── A stop: everything the driver needs, escaped; Delivered off until the ID is checked ──
  {
    const w = world({});
    const h = fn(w, 'deliveryStopHTML_')({ position: 1, plannedEta: null, delivery: stop() });
    t.ok(label + ': a stop shows the customer, the address, the note, the items and what to collect', /Rowan Example \(fictional\)/.test(h) && /12 Example Street, Toronto/.test(h) && /Note: Side door, please/.test(h) && /2 × Mango Ice 10ml/.test(h) && /Collect \$44\.07 in cash/.test(h) && /ID required/.test(h));
    t.ok(label + ': Open in Maps goes to where it is, and Call to the number, digits only', /href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=43\.8061%2C-79\.2142"/.test(h) && /href="tel:\+14165550142"/.test(h));
    t.ok(label + ': Delivered is off, with "ID checked" offered, until the ID is ticked', /data-dl-done="[^"]+"[^>]*disabled/.test(h) && /data-dl-id=/.test(h) && /Delivered unlocks once the ID is checked/.test(h));
    const checked = fn(w, 'deliveryStopHTML_')({ position: 1, plannedEta: null, delivery: stop({ idChecked: { at: '2026-11-27T21:00:00.000Z', by: 'S_003' } }) });
    t.ok(label + ': once ticked, Delivered is on and "ID checked" is gone', !/data-dl-done="[^"]+"[^>]*disabled/.test(checked) && !/data-dl-id=/.test(checked));
    const done = fn(w, 'deliveryStopHTML_')({ position: 1, plannedEta: null, delivery: stop({ outcome: { kind: 'delivered', at: '2026-11-27T21:30:00.000Z', by: 'S_003', reason: null } }) });
    t.ok(label + ': a stop already done has no buttons, only its outcome', !/data-dl-(done|fail|eta|id)=/.test(done) && /✓ Delivered/.test(done));
    const evil = fn(w, 'deliveryStopHTML_')({ position: 1, plannedEta: null, delivery: stop({ orderNumber: HOSTILE, items: [{ name: HOSTILE, quantity: 1 }], customer: { name: HOSTILE, phone: '416"><script>', address: HOSTILE, unit: null, city: HOSTILE, note: HOSTILE } }) });
    t.ok(label + ': every field from the website is escaped (name, address, note, items, order number, phone)', evil.indexOf('<img src=x') === -1 && evil.indexOf('<script>') === -1 && /&lt;img/.test(evil));
    const wiped = fn(w, 'deliveryStopHTML_')({ position: 1, plannedEta: null, delivery: stop({ customer: null, location: null }) });
    t.ok(label + ': a wiped customer reads "Customer details wiped", the map goes to the postal code, and there is no Call', /Customer details wiped/.test(wiped) && /query=M1B%200A1/.test(wiped) && !/tel:/.test(wiped));
  }

  // ── An order the website cancelled or delivered: only what the driver can still do ──
  {
    const w = world({});
    const cancelled = fn(w, 'deliveryStopHTML_')({ position: 1, plannedEta: null, delivery: stop({ websiteState: 'cancelled' }) });
    t.ok(label + ': a cancelled order offers no ETA, no ID check and no Delivered; Could not deliver stays, with words to check with the shop', !/data-dl-(eta|id|done)=/.test(cancelled) && /data-dl-fail=/.test(cancelled) && /Cancelled on the website: check with the shop before going\./.test(cancelled));
    const siteDone = fn(w, 'deliveryStopHTML_')({ position: 1, plannedEta: null, delivery: stop({ websiteState: 'delivered' }) });
    t.ok(label + ': an order the website says is delivered offers no ETA, but still the ID check and the outcome', !/data-dl-eta=/.test(siteDone) && /data-dl-id=/.test(siteDone) && /data-dl-done=/.test(siteDone));
    const planned = fn(w, 'deliveryStopHTML_')({ position: 1, plannedEta: '2026-11-27T22:30:00.000Z', delivery: stop() });
    t.ok(label + ': the planned time stays on the stop after approval', /Planned for about 5:30 p\.m\.<\/div>/.test(planned));
    const set = fn(w, 'deliveryStopHTML_')({ position: 1, plannedEta: '2026-11-27T22:30:00.000Z', delivery: stop({ eta: { at: '2026-11-27T23:10:00.000Z', by: 'S_003', message: 'Customer messaged: arriving about 6:10 p.m.' } }) });
    t.ok(label + ': once an ETA is set, the planned time gives way to it', !/Planned for about/.test(set) && /ETA 6:10 p\.m\./.test(set));
  }

  // ── A time typed for the ETA is the store's time (Toronto), whatever the phone's clock ──
  {
    const w = world({});
    const at = fn(w, 'deliveryEtaAt_');
    t.eq(label + ': 18:20 typed at noon (Toronto) is 6:20 p.m. Toronto today', at('18:20', Date.parse('2026-12-12T17:00:00Z')).toISOString(), '2026-12-12T23:20:00.000Z');
    t.eq(label + ': in summer time too', at('18:00', Date.parse('2026-07-10T16:00:00Z')).toISOString(), '2026-07-10T22:00:00.000Z');
    t.eq(label + ': a time already past (more than 5 minutes) is tomorrow', at('00:15', Date.parse('2026-12-13T04:30:00Z')).toISOString(), '2026-12-13T05:15:00.000Z');
    t.eq(label + ': not a time: null', at('6pm', Date.parse('2026-12-12T17:00:00Z')), null);
  }

  // ── The route: the stops still to do, in order ──
  {
    const w = world({});
    const url = fn(w, 'deliveryRouteUrl_')([
      { position: 1, delivery: stop({ id: 'a', location: { lat: 1, lng: 2 }, outcome: { kind: 'delivered', at: 'x', by: 'y', reason: null } }) },
      { position: 2, delivery: stop({ id: 'b', location: { lat: 3, lng: 4 } }) },
      { position: 3, delivery: stop({ id: 'c', location: null, customer: { name: 'x', phone: '', address: '7 Demo Crescent', unit: null, city: 'Toronto', note: null }, postalCode: 'M1C 0C3' }) },
    ]);
    t.eq(label + ': Open the route: the stops not yet done, in order, the last as the destination', url, 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + encodeURIComponent('7 Demo Crescent, Toronto, M1C 0C3') + '&waypoints=' + encodeURIComponent('3,4'));
    t.eq(label + ': a cancelled stop is left out of the route', fn(w, 'deliveryRouteUrl_')([
      { position: 1, delivery: stop({ id: 'a', location: { lat: 1, lng: 2 }, websiteState: 'cancelled' }) },
      { position: 2, delivery: stop({ id: 'b', location: { lat: 3, lng: 4 } }) },
    ]), 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + encodeURIComponent('3,4'));
    t.eq(label + ': with every stop done there is no route', fn(w, 'deliveryRouteUrl_')([{ position: 1, delivery: stop({ outcome: { kind: 'failed', at: 'x', by: 'y', reason: 'n/a' } }) }]), null);
  }

  // ── My deliveries: the taps send exactly these calls ──
  const flow = async () => {
    const answers = { rpcGetMyDeliveryRuns: { day: '2026-11-27', runs: [run(), run({ id: 'dr' + 'b'.repeat(20), status: 'proposed' })] } };
    const w = world(answers);
    await fn(w, 'loadMyRunTab')();
    const v = w.views['view-myrun'];
    t.ok(label + ': my run: a plan naming me shows Approve and Reject; the approved run shows "Open the route" and its stop', /A plan for you to approve/.test(v.innerHTML) && /data-dl-approve="drb{20}"/.test(v.innerHTML) && /Open the route \(1 stop\)/.test(v.innerHTML) && /data-dl-stop=/.test(v.innerHTML));
    t.ok(label + ': one stop to go reads "1 stop", not "1 stops"', /Open the route \(1 stop\)/.test(v.innerHTML));
    v.wired['[data-dl-id]'][0].onclick();
    await tick();
    v.wired['[data-dl-approve]'][0].onclick();
    await tick();
    t.ok(label + ': the driver approving their own run is told it is theirs, not that "the driver" will see it', w.toasts.some(x => x[0] === 'Run approved: it is your run.') && !w.toasts.some(x => /the driver sees it/.test(x[0])));
    v.wired['[data-dl-fail]'][0].onclick();
    t.ok(label + ': Could not deliver asks why first, and sends nothing until a reason is given', w.sheets.some(s => s.title === 'Could not deliver') && !w.calls.some(c => c[0] === 'rpcMarkDeliveryFailed'));
    w.fields.dlReason = { value: 'no' };
    w.fields.dlReasonErr = { textContent: '' };
    w.fields.dlReasonGo.onclick();
    t.ok(label + ': a reason under 3 characters is refused on the page', /3 to 300 characters/.test(w.fields.dlReasonErr.textContent) && !w.calls.some(c => c[0] === 'rpcMarkDeliveryFailed'));
    w.fields.dlReason.value = 'Nobody home, buzzer broken';
    w.fields.dlReasonGo.onclick();
    await tick();
    const sent = w.calls.filter(c => c[0] !== 'rpcGetMyDeliveryRuns').map(c => [c[0], c[2]]);
    t.eq(label + ': ID checked, Approve and Could not deliver send the delivery or run and, for the last, the reason', sent, [
      ['rpcCheckDeliveryId', { deliveryId: '33333333-cccc-4ccc-8ccc-000000000001' }],
      ['rpcDecideDeliveryRun', { runId: 'drb' + 'b'.repeat(19), approve: true }],
      ['rpcMarkDeliveryFailed', { deliveryId: '33333333-cccc-4ccc-8ccc-000000000001', reason: 'Nobody home, buzzer broken' }],
    ]);
  };

  // ── Deliveries: plans to approve, a reject with a reason, the refresh ──
  const manage = async () => {
    const answers = {
      rpcGetDeliveries: { day: '2026-11-27', deliveries: [stop({ customer: { name: HOSTILE, phone: '', address: '', unit: null, city: '', note: null } })], runs: [run({ status: 'proposed', note: HOSTILE })], drivers: [] },
      rpcRefreshDeliveries: { state: 'ok', message: 'The website gave 4 deliveries for 2026-11-26 to 2026-12-04.' },
    };
    const w = world(answers);
    await fn(w, 'loadDeliveriesTab')();
    const v = w.views['view-deliveries'];
    t.ok(label + ': Deliveries lists the plans to approve, by an assistant, with the stops in order, escaped', /Plans to approve \(1\)/.test(v.innerHTML) && /Proposed by an assistant/.test(v.innerHTML) && v.innerHTML.indexOf('<img src=x') === -1 && /Deliveries \(1\)/.test(v.innerHTML));
    v.wired['[data-dl-reject]'][0].onclick();
    w.fields.dlReason = { value: 'Maya is off tonight' };
    w.fields.dlReasonErr = { textContent: '' };
    w.fields.dlReasonGo.onclick();
    await tick();
    t.eq(label + ': Reject sends the run and the reason', w.calls.filter(c => c[0] === 'rpcDecideDeliveryRun').map(c => c[2]), [{ runId: 'dr' + 'a'.repeat(20), approve: false, reason: 'Maya is off tonight' }]);
    await fn(w, 'loadDeliveriesTab')();
    await w.fields.dlRefresh.onclick();
    t.ok(label + ': "Read the website\'s deliveries now" refreshes and says what the website gave', w.calls.some(c => c[0] === 'rpcRefreshDeliveries') && w.toasts.some(x => /The website gave 4 deliveries/.test(x[0]) && x[1] === 'success'));
  };
  t.pending = (t.pending || []).concat([flow(), manage()]);
});

Promise.all(t.pending || []).then(() => t.done(), (e) => { t.ok('the suite ran without throwing: ' + (e && e.stack), false); t.done(); });
