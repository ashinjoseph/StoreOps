// ============================================================
//  ui-exports — the three download buttons (card S2; ADR-0043)
// ============================================================
//  The Operations app offers three CSV files, each on the screen that already shows the same rows: the books
//  (Receipts, On the books), pay (History) and sales by day (Sales). Who is offered which: the books and sales
//  to admin, manager and payroll admin; pay to admin and payroll admin only (never a manager, never an
//  employee: the server refuses them too, ops/test/exports.test.ts). A button opens a sheet pre-filled with the
//  screen's own range (and business, till, kind); Download asks rpcStartExport for a single-use ticket and
//  POSTs it in a hidden form, with the session token in the body, never in a URL.
//  Inside Apps Script nothing of this is drawn or asked: the four functions this card touched are, with its
//  Operations-only lines taken out, byte for byte what they were at a84dc85, and every new function draws
//  nothing and calls nothing there. Run against src/Index.html and the Worker's built page.
// ============================================================
const crypto = require('crypto');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('The download buttons: who is offered which, what they send; Apps Script unchanged (card S2)');

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
// The functions as they were at a84dc85, by hash, and the exact Operations-only text this card added to each.
const OLD = {
  loadHistoryTab: ['08a301628e36510cf4c75b3df6ff78cd370de7a0174382569c62ecfa855cbbdc', ['      if (isOpsApp_()) historyExportBar_();\n']],
  // Dec 12: a manager's Sales screen also reads the roles (not offered "Correct this till" on an admin's till), Operations app only.
  loadSalesTab: ['7c97891ffc3a1ea0ffd52e055cfa02c4e0a743d51673d75c8e234a5027490f3b', ['      if (isOpsApp_()) salesExportRow_();\n', "      if (isOpsApp_() && state.me && state.me.role === 'manager' && !state.salesRoles) state.salesRoles = await scheduleRoles_();\n"]],
  // Card UI-L (L-R, Dec 11) changed the two books functions on purpose (date pickers, This month / Last month, "not recorded"
  // in place of $0.00): re-pinned to that text. The Receipts screen is opsOnly, never drawn inside Apps Script.
  receiptBooksHTML_: ['d6600383c0ad657b70b0469dacc210f6b8bce49934d36f83c44907d36d9f48f6', ["' + exportButtonHTML_('books', 'Download (CSV)') + '"]],
  wireReceiptBooks_: ['024eef577c3938fdc047059f52e279f88531f442bf87927e7c4c31652a2301eb', [
    "    const ex = view.querySelector('[data-export=\"books\"]');\n",
    "    if (ex) ex.onclick = () => { haptic(); const f = receiptState_.booksFilter || {}; openExportSheet_('books', { business: b, businessName: r.businessName, from: f.from, to: f.to, kind: f.kind }); };\n",
  ]],
};
const NEW = ['exportOffered_', 'exportButtonHTML_', 'exportDefaultRange_', 'openExportSheet_', 'fetchExport_', 'deliverExport_', 'historyExportBar_', 'salesExportRow_'];
const ROLES = ['admin', 'manager', 'payroll_admin', 'employee'];
const OFFERED = { books: ['admin', 'manager', 'payroll_admin'], pay: ['admin', 'payroll_admin'], sales: ['admin', 'manager', 'payroll_admin'] };
const TOKEN = 'tok_' + 'x'.repeat(40);
const TICKET = 'T'.repeat(43);
const HOSTILE = '<img src=x onerror="alert(1)">';
const pending = [];

H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);

  // ── Apps Script: what must not change ──
  for (const [name, [hash, added]] of Object.entries(OLD)) {
    const src = H.fnSource(js, name);
    for (const a of added) t.ok(label + ': ' + name + ' holds the Operations-only text once: ' + a.trim().slice(0, 60), src.split(a).length === 2);
    t.eq(label + ': with it taken out, ' + name + ' is what it was pinned at (a84dc85; the two books functions at card UI-L), byte for byte', sha(added.reduce((s, a) => s.replace(a, ''), src)), hash);
  }
  t.ok(label + ': the two screens that are shared with Apps Script call the new code only behind isOpsApp_()',
    /if \(isOpsApp_\(\)\) historyExportBar_\(\);/.test(H.fnSource(js, 'loadHistoryTab')) && /if \(isOpsApp_\(\)\) salesExportRow_\(\);/.test(H.fnSource(js, 'loadSalesTab')));
  t.ok(label + ': the Receipts screen, where the books button is, is the Operations app\'s only (opsOnly)', /\{ tab: 'receipts'[^\n]*opsOnly: true/.test(js));
  t.ok(label + ': no URL carries the token or the ticket: the page posts them in the body', !/\?ticket|[?&]token=|ticket=/.test(NEW.map(n => H.fnSource(js, n)).join('\n')));
  // Dec 12: the page now fetches the file and hands the server's own bytes to the phone or the browser; it still builds no file itself.
  t.ok(label + ': no new storage, and no file built in the page (no new Blob, no data: URL): the server makes the file', !/localStorage|sessionStorage|new Blob|data:text/.test(NEW.map(n => H.fnSource(js, n)).join('\n')));

  // ── A world for the lifted code ──
  const consts = ['EXPORT_ROLES_', 'EXPORT_TITLES_', 'RECEIPT_KINDS'].map(n => new RegExp('  const ' + n + ' [^\\n]*').exec(js)[0]).join('\n') + '\n' +
    /  const EXPORT_WHAT_ = \{[\s\S]*?\n  \};/.exec(js)[0];
  function world(opts) {
    const w = { calls: [], sheets: [], toasts: [], closed: 0, forms: [], errors: [], dom: null, appended: [], fetches: [], clicked: [], shared: [], revoked: [] };
    const doc = {
      body: { appendChild: n => w.appended.push(n), removeChild: n => { n.removed = true; } },
      createElement: tag => {
        const n = { tag, children: [], style: {}, attrs: {}, innerHTML: '', className: '', appendChild(c) { this.children.push(c); }, submit() { w.forms.push(this); }, click() { w.clicked.push(this); },
          querySelector(sel) { const m = /^\[data-export(?:="([^"]*)")?\]$/.exec(sel); if (!m || !/data-export=/.test(this.innerHTML)) return null; return (this._btn = this._btn || { onclick: null }); } };
        return n;
      },
    };
    const view = opts.view || null;
    const card = opts.card || null;
    const deps = {
      $: id => (id === 'view-history' ? view : id === 'salesFilterCard' ? card : w.dom ? w.dom.$(id) : null),
      isOpsApp_: () => opts.ops,
      state: { token: TOKEN, me: opts.role === null ? null : { role: opts.role }, salesFilters: opts.salesFilters || {} },
      esc: null,
      haptic: () => {},
      toast: (m, k) => w.toasts.push(m + '|' + k),
      openSheet: o => { w.sheets.push(o); w.dom = DOM.fromHTML(o.bodyHTML + o.actionsHTML); },
      closeSheet: () => { w.closed++; },
      handleRpcError: e => w.errors.push(e.message),
      call: async (m, ...a) => { w.calls.push([m, a]); if (opts.fail) throw new Error(opts.fail); return { action: '/files/export/' + a[1].file, ticket: TICKET, fileName: a[1].file + '-x.csv', rows: 3, expiresAt: '2026-12-06T15:02:00.000Z' }; },
      todayMidnight: () => new Date(2026, 11, 6),
      isoDate: d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'),
      addDays: (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; },
      document: doc,
      // The download (Dec 12): the page fetches the file; a server refusal is its plain words.
      fetch: async (url, init) => {
        w.fetches.push({ url, method: init.method, credentials: init.credentials, body: String(init.body) });
        const f = opts.fileAnswer || { ok: true, status: 200, text: 'Date,Store\r\n' };
        return { ok: f.ok, status: f.status, text: async () => f.text, blob: async () => ({ size: f.text.length, csv: f.text }) };
      },
      File: function (parts, name, o) { this.parts = parts; this.name = name; this.type = o.type; },
      URL: { createObjectURL: () => 'blob:https://ops.test/1', revokeObjectURL: u => w.revoked.push(u) },
      matchMedia: q => ({ matches: !!opts.phone && q === '(pointer: coarse)' }),
      navigator: opts.phone ? { canShare: d => !!(d && d.files && d.files.length), share: async d => { w.shared.push(d); if (opts.shareFails) throw Object.assign(new Error('x'), { name: opts.shareFails }); } } : {},
      setTimeout: (f) => { w.later = f; },
    };
    const names = Object.keys(deps).filter(n => n !== 'esc');
    w.fns = new Function(...names, consts + '\n' + H.fnSource(js, 'esc') + '\n' + NEW.map(n => (js.indexOf('async function ' + n + '(') !== -1 ? 'async ' : '') + H.fnSource(js, n)).join('\n') + '; return { ' + NEW.join(', ') + ' };')(...names.map(n => deps[n]));
    return w;
  }
  const tick = () => new Promise(r => setTimeout(r, 0));

  // ── Who is offered which ──
  for (const ops of [true, false]) {
    for (const role of ROLES.concat([null])) {
      const w = world({ ops, role });
      for (const file of ['books', 'pay', 'sales']) {
        const want = ops && role !== null && OFFERED[file].indexOf(role) !== -1;
        const html = w.fns.exportButtonHTML_(file, 'Download');
        t.eq(label + ': ' + (ops ? 'Operations app' : 'Apps Script') + ', ' + (role || 'signed out') + ': the ' + file + ' button is ' + (want ? '' : 'not ') + 'offered', [w.fns.exportOffered_(file), html !== ''], [want, want]);
        if (!want) {
          w.fns.openExportSheet_(file, {});
          t.eq(label + ': ' + (ops ? 'Operations app' : 'Apps Script') + ', ' + (role || 'signed out') + ': the ' + file + ' sheet does not open and nothing is asked', [w.sheets.length, w.calls.length], [0, 0]);
        }
      }
    }
  }
  t.eq(label + ': the button is a 44 px button of the screens\' own kind, with its file', world({ ops: true, role: 'admin' }).fns.exportButtonHTML_('pay', 'Download pay (CSV)'), '<button class="payroll-btn payroll-btn-secondary" data-export="pay">⬇ Download pay (CSV)</button>');

  // ── Where each button is ──
  {
    const history = role => {
      const kids = [];
      const back = { className: 'more-back', nextSibling: { marker: 'first item' } };
      const view = { querySelector: s => (s === '.more-back' ? back : s === '[data-export="pay"]' ? (kids.length ? {} : null) : null), insertBefore: (n, before) => kids.push([n, before]), firstChild: back };
      const w = world({ ops: true, role, view });
      w.fns.historyExportBar_();
      return { w, kids };
    };
    for (const role of ROLES) {
      const { w, kids } = history(role);
      const want = OFFERED.pay.indexOf(role) !== -1;
      t.eq(label + ': History, ' + role + ': the pay button ' + (want ? 'is put under "← More"' : 'is not there'), kids.length === 1 && kids[0][1].marker === 'first item' && /data-export="pay"/.test(kids[0][0].innerHTML), want);
      if (want) {
        kids[0][0]._btn.onclick();
        t.eq(label + ': History, ' + role + ': it opens the pay sheet', w.sheets.map(s => s.title), ['Download pay']);
      }
    }
    const appsScript = (() => { let put = 0; const view = { querySelector: () => null, insertBefore: () => { put++; } }; world({ ops: false, role: 'admin', view }).fns.historyExportBar_(); return put; })();
    t.eq(label + ': History inside Apps Script: nothing is put on the screen, even for an admin', appsScript, 0);

    for (const role of ROLES) {
      const rows = [];
      const card = { querySelector: () => null, appendChild: n => rows.push(n) };
      const w = world({ ops: true, role, card, salesFilters: { startDate: '2026-10-08', endDate: '2026-12-06', company: 'vape' } });
      w.fns.salesExportRow_();
      const want = OFFERED.sales.indexOf(role) !== -1;
      t.eq(label + ': Sales, ' + role + ': the button ' + (want ? 'is at the foot of the filter card' : 'is not there'), rows.length === 1 && rows[0].className === 'filter-row' && /data-export="sales"/.test(rows[0].innerHTML), want);
      if (want) {
        rows[0]._btn.onclick();
        const d = w.dom;
        t.eq(label + ': Sales, ' + role + ': the sheet has the screen\'s range and till', [d.get('exFrom').value, d.get('exTo').value, /<option value="vape" selected>/.test(w.sheets[0].bodyHTML)], ['2026-10-08', '2026-12-06', true]);
      }
    }
    const books = H.fnSource(js, 'receiptBooksHTML_');
    t.ok(label + ': On the books: the button is beside Show, in the filter row', /id="rbApply">Show<\/button>' \+ exportButtonHTML_\('books', 'Download \(CSV\)'\) \+ '<\/div>'/.test(books));
  }

  // ── What a sheet sends ──
  pending.push((async () => {
    {
      const w = world({ ops: true, role: 'manager' });
      w.fns.openExportSheet_('books', { business: 'cstore', businessName: HOSTILE, from: '2026-11-01', to: '2026-11-30', kind: 'stock' });
      const s = w.sheets[0];
      t.eq(label + ': books: the sheet\'s title, and Cancel the shared kind', [s.title, /<button class="sheet-cancel" onclick="closeSheet\(\)">Cancel<\/button>/.test(s.actionsHTML)], ['Download the books', true]);
      t.ok(label + ': books: the business name is escaped', s.bodyHTML.indexOf(HOSTILE) === -1 && s.bodyHTML.indexOf('&lt;img') !== -1);
      t.eq(label + ': books: pre-filled with the list\'s range, the kind said', [w.dom.get('exFrom').value, w.dom.get('exTo').value, /stock for resale only/.test(s.bodyHTML)], ['2026-11-01', '2026-11-30', true]);
      w.dom.get('exVoided').checked = true;
      w.dom.get('exGo').onclick();
      await tick();
      t.eq(label + ': books: Download sends exactly the file, the range, the business, the kind and the voided choice', w.calls, [['rpcStartExport', [TOKEN, { file: 'books', from: '2026-11-01', to: '2026-11-30', business: 'cstore', kind: 'stock', withVoided: true }]]]);
      t.eq(label + ': books: then the page POSTs the ticket and the token in the body to the file\'s address, never a form', [w.fetches.map(f => [f.url, f.method, f.credentials, f.body]), w.forms.length],
        [[['/files/export/books', 'POST', 'same-origin', 'ticket=' + encodeURIComponent(TICKET) + '&token=' + encodeURIComponent(TOKEN)]], 0]);
      const a = w.clicked[0];
      t.eq(label + ': books: on a computer it is saved as a download named for the file, the link removed, the sheet closed', [w.clicked.length, a && a.tag, a && a.download, a && a.href, a && a.removed, w.closed], [1, 'a', 'books-x.csv', 'blob:https://ops.test/1', true, 1]);
      t.eq(label + ': books: a toast names the file and its rows', w.toasts, ['⬇ books-x.csv · 3 rows|success']);
      w.later();
      t.eq(label + ': books: the download\'s link is let go afterwards', w.revoked, ['blob:https://ops.test/1']);
    }
    {
      const w = world({ ops: true, role: 'payroll_admin' });
      w.fns.openExportSheet_('pay', {});
      t.eq(label + ': pay: no range on the History screen: the last 30 days, Toronto\'s today included', [w.dom.get('exFrom').value, w.dom.get('exTo').value], ['2026-11-07', '2026-12-06']);
      t.eq(label + ': pay: no business, no voided choice, no till', [w.dom.has('exVoided'), w.dom.has('exTill')], [false, false]);
      w.dom.get('exGo').onclick();
      await tick();
      t.eq(label + ': pay: Download sends the file and the range only', w.calls, [['rpcStartExport', [TOKEN, { file: 'pay', from: '2026-11-07', to: '2026-12-06' }]]]);
    }
    {
      const w = world({ ops: true, role: 'admin' });
      w.fns.openExportSheet_('sales', { from: '2026-10-08', to: '2026-12-06', business: '' });
      w.dom.get('exTill').value = '';
      w.dom.get('exGo').onclick();
      await tick();
      t.eq(label + ': sales: both tills sends no business', w.calls[0][1][1], { file: 'sales', from: '2026-10-08', to: '2026-12-06' });
    }
    {
      const w = world({ ops: true, role: 'admin', fail: 'A file covers at most 370 days. Choose a shorter range, or make two files.' });
      w.fns.openExportSheet_('sales', {});
      w.dom.get('exTill').value = 'cstore';
      w.dom.get('exGo').onclick();
      await tick();
      t.eq(label + ': a refusal is shown in the sheet in the server\'s words, nothing is submitted, Download can be tapped again', [w.dom.get('exErr').textContent, w.forms.length, w.dom.get('exGo').disabled, w.closed, w.calls[0][1][1].business], ['A file covers at most 370 days. Choose a shorter range, or make two files.', 0, false, 0, 'cstore']);
    }
    {
      const w = world({ ops: true, role: 'admin', fail: 'NOT_LOGGED_IN' });
      w.fns.openExportSheet_('pay', {});
      w.dom.get('exGo').onclick();
      await tick();
      t.eq(label + ': an ended session goes to sign-in as everywhere else', [w.errors, w.forms.length], [['NOT_LOGGED_IN'], 0]);
    }
    // Dec 12 (the owner's iPhone): the file never takes the app's place.
    {
      const w = world({ ops: true, role: 'admin', phone: true });
      w.fns.openExportSheet_('purchases', { business: 'cstore', businessName: 'Fictional Corner Mart', from: '2026-12-01', to: '2026-12-31' });
      w.dom.get('exGo').onclick();
      await tick(); await tick();
      const s2 = w.sheets[w.sheets.length - 1];
      t.eq(label + ': on a phone: a sheet says the file is ready, with Close and "Save or share the file"; nothing is saved or shared yet',
        [s2.title, s2.subtitle, /<button class="sheet-cancel" onclick="closeSheet\(\)">Close<\/button>/.test(s2.actionsHTML), /id="exShare"[^>]*>Save or share the file/.test(s2.actionsHTML), w.clicked.length, w.shared.length],
        ['Your file is ready', 'purchases-x.csv', true, true, 0, 0]);
      const closedBefore = w.closed;
      await w.dom.get('exShare').onclick();
      t.eq(label + ': on a phone: the button shares the one file under its name, then the sheet closes', [w.shared.length, w.shared[0].files.length, w.shared[0].files[0].name, w.shared[0].files[0].type, w.closed - closedBefore], [1, 1, 'purchases-x.csv', 'text/csv', 1]);
    }
    {
      const w = world({ ops: true, role: 'admin', phone: true, shareFails: 'AbortError' });
      w.fns.openExportSheet_('pay', {});
      w.dom.get('exGo').onclick();
      await tick(); await tick();
      const closedBefore = w.closed;
      await w.dom.get('exShare').onclick();
      t.eq(label + ': on a phone: closing the share sheet leaves the file\'s sheet open, no error', [w.closed - closedBefore, w.dom.get('exShareErr').textContent], [0, '']);
    }
    {
      const w = world({ ops: true, role: 'admin', fileAnswer: { ok: false, status: 404, text: 'This download has been used or has expired. Go back to the app and tap Download again.' } });
      w.fns.openExportSheet_('pay', {});
      w.dom.get('exGo').onclick();
      await tick(); await tick();
      t.eq(label + ': a refusal of the file itself is the server\'s words in the sheet; nothing saved; Download can be tapped again',
        [w.dom.get('exErr').textContent, w.clicked.length, w.dom.get('exGo').disabled, w.closed],
        ['This download has been used or has expired. Go back to the app and tap Download again.', 0, false, 0]);
    }
    {
      const w = world({ ops: true, role: 'admin', fileAnswer: { ok: false, status: 401, text: 'NOT_LOGGED_IN' } });
      w.fns.openExportSheet_('pay', {});
      w.dom.get('exGo').onclick();
      await tick(); await tick();
      t.eq(label + ': a session that ended before the file is fetched goes to sign-in', [w.errors, w.clicked.length], [['NOT_LOGGED_IN'], 0]);
    }
  })());
});

Promise.all(pending).then(() => t.done()).catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exit(1); });
