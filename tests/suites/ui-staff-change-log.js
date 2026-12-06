// ============================================================
//  ui-staff-change-log — the Audit log screen tells an admin about changes to people made outside the app (card R9)
// ============================================================
//  The database now records every change to a person's role, pay rate, PIN,
//  on/off switch and tills (ops.staff_change_log). In the Operations app the
//  Audit log screen asks for it beside the log (rpcGetStaffChangeLog), shows a
//  warning line when the server counts changes made outside the app, and a
//  folded list of the record in words. These assertions run the page's own
//  functions, from both copies of the page:
//   - the warning's words, singular and plural, only when the count is above
//     zero; "See them" asks again for the outside ones only and opens the list;
//   - each row's words: who was changed, what (role, switched on/off, pay rate,
//     tills, PIN), and "by the app as <name>", "by the tool <name>" or
//     "outside the app (database login <role>)";
//   - hostile text is escaped; a hidden rate reads "pay rate changed";
//   - a failed record does not take the log with it;
//   - inside Apps Script the screen renders, and asks, byte for byte as it did
//     before this card (a frozen copy, commit c67cbcd), even with a planted record.
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('Audit log screen: changes to people made outside the app (card R9); Apps Script renders as before');

const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'audit-screen-before-r9.txt'), 'utf8');
const AUDIT_OWN = ['auditWords_', 'auditWhen_', 'auditWho_', 'auditTarget_', 'auditInput_', 'auditFlat_', 'auditDiff_', 'auditValueHTML_', 'auditKeyLabel_',
  'auditRowHTML_', 'auditSheetHTML_', 'openAuditSheet_', 'auditFiltersHTML_', 'renderAuditTab', 'loadAuditLogTab', 'loadOlderAudit_'];
const NEW = ['staffChangeRate_', 'staffChangeTills_', 'staffChangeWords_', 'staffChangeBy_', 'staffChangeRowHTML_', 'staffChangesHTML_', 'loadStaffChanges_', 'wireStaffChanges_'];
const ASYNC = { loadAuditLogTab: true, loadOlderAudit_: true, loadStaffChanges_: true };
const consts = js => /  const AUDIT_PAGE = [^\n]*\n  const AUDIT_WORDS = \{[\s\S]*?\n  \};\n  const auditState = [^\n]*\n/.exec(js)[0] + /  const STAFF_CHANGES_LIMIT = [^\n]*\n/.exec(js)[0];
const HOSTILE = '<script>alert(1)</script> "q" <img src=x onerror=1>';

const auditRow = o => Object.assign({ seq: 10, at: '2026-11-20T19:05:00.000Z', actorId: 'S_001', actorName: 'Priya Nair', action: 'staff.update', targetType: 'staff', targetId: 'S_005', before: { role: 'employee' }, after: { role: 'manager' }, details: 'Promoted' }, o || {});
const AUDIT_PAGE_ANSWER = { rows: [auditRow(), auditRow({ seq: 9, action: 'staff.pin_set', before: null, after: null, details: '' })], nextBefore: null, total: null, actions: ['staff.update'], actors: [{ id: 'S_001', name: 'Priya Nair' }] };
const byApp = { kind: 'app', actor: 'S_001', name: 'Priya Nair', dbUser: 'ops_app', dbRole: 'ops_app' };
const byOutside = { kind: 'outside', actor: null, name: null, dbUser: 'ops_app', dbRole: 'ops_app' };
const CHANGES = {
  outsideCount: 1, outsideDays: 90, nextBefore: null,
  rows: [
    { changeId: 4, at: '2026-12-06T15:00:00.000Z', staffId: 'S_004', staffName: 'Jordan Reyes', operation: 'update', changes: [{ field: 'role', before: 'employee', after: 'admin' }], by: byOutside },
    { changeId: 3, at: '2026-12-06T14:59:00.000Z', staffId: 'S_003', staffName: 'Maya Chen', operation: 'update', changes: [{ field: 'pin' }], by: byApp },
    { changeId: 2, at: '2026-12-06T14:58:00.000Z', staffId: 'S_005', staffName: 'Sam Patel', operation: 'update', changes: [{ field: 'role', before: 'employee', after: 'manager' }, { field: 'hourlyRate', before: 17.2, after: 18 }], by: byApp },
    { changeId: 1, at: '2026-12-06T14:57:00.000Z', staffId: 'S_006', staffName: 'Rowan Vale', operation: 'insert', changes: [{ field: 'role', before: null, after: 'employee' }, { field: 'active', before: null, after: true }, { field: 'tills', before: null, after: ['vape'] }, { field: 'pin' }], by: { kind: 'tool', actor: 'tool:import:sheet', name: 'import:sheet', dbUser: 'ops_app', dbRole: 'ops_app' } },
  ],
};
const OUTSIDE_ONLY = Object.assign({}, CHANGES, { rows: [CHANGES.rows[0]] });

const pending = [];
H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);

  const lifted = [consts(js), ...['esc', 'money', 'isOpsApp_'].map(n => H.fnSource(js, n)), ...AUDIT_OWN.concat(NEW).map(n => (ASYNC[n] ? 'async ' : '') + H.fnSource(js, n))].join('\n\n');
  function world(opts) {
    opts = opts || {};
    let dom = DOM.fromHTML('');
    let viewHTML = '';
    const view = { get innerHTML() { return viewHTML; }, set innerHTML(h) { viewHTML = h; dom = DOM.fromHTML(h); }, querySelectorAll: () => [] };
    const w = {
      sent: [], toasts: [], sheets: [],
      console: { log() {}, error() {}, warn() {} },
      Intl, Date, Math, Number, String, JSON, isNaN, Promise, Map, Error, Object, Array, setTimeout,
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {},
      document: { documentElement: { classList: { add() {} } } },
      state: { token: 'tok', me: { role: 'admin' } },
      TTL_LIVE: 60000,
      $: id => (id === 'view-audit' ? view : dom.$(id)),
      view, dom: () => dom,
      openSheet: spec => w.sheets.push(spec), closeSheet: () => {}, haptic: () => {}, moreBack: () => '',
      toast: (m, k) => w.toasts.push([m, k]), handleRpcError: e => w.toasts.push([e.message, 'error']),
      cacheFresh: () => false,
      cachedCall: async (m, args) => {
        w.sent.push([m].concat(JSON.parse(JSON.stringify(args))));
        if (opts.fail && opts.fail === m) throw new Error('The record could not be read');
        if (m === 'rpcGetStaffChangeLog') return args[1] && args[1].outsideOnly ? OUTSIDE_ONLY : (opts.changes || CHANGES);
        return opts.audit || AUDIT_PAGE_ANSWER;
      },
    };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    if (opts.frozen) vm.runInContext(FROZEN, w); // the frozen functions replace the current ones, by name
    return w;
  }
  const fn = (w, name) => vm.runInContext(name, w);
  const tick = () => new Promise(r => setImmediate(r)).then(() => new Promise(r => setImmediate(r)));

  // ── Inside Apps Script: as before, byte for byte ─────────
  t.ok('the frozen copy names the two functions it replaces', ['renderAuditTab', 'loadAuditLogTab'].every(n => FROZEN.indexOf('function ' + n + '(') !== -1));
  pending.push((async () => {
    const answers = { 'two rows': AUDIT_PAGE_ANSWER, 'nothing': { rows: [], nextBefore: null, total: null, actions: [], actors: [] }, 'hostile, with Older': { rows: [auditRow({ actorName: HOSTILE, details: HOSTILE })], nextBefore: 9, total: null, actions: [HOSTILE], actors: [{ id: HOSTILE, name: HOSTILE }] } };
    let n = 0, same = 0;
    for (const k of Object.keys(answers)) {
      for (const planted of [false, true]) {
        const a = world({ audit: answers[k] });
        const f = world({ audit: answers[k], frozen: true });
        // Even a record somehow present in the state is never shown inside Apps Script.
        if (planted) for (const x of [a, f]) fn(x, 'auditState').staffChanges = { open: true, outsideOnly: false, outsideCount: 3, outsideDays: 90, rows: CHANGES.rows, more: false, error: null };
        await fn(a, 'loadAuditLogTab')();
        await fn(f, 'loadAuditLogTab')();
        n++;
        if (a.view.innerHTML === f.view.innerHTML && a.view.innerHTML.length > 100 && JSON.stringify(a.sent) === JSON.stringify(f.sent)) same++;
        else t.ok('Apps Script: ' + k + (planted ? ' (planted record)' : '') + ' renders and asks as before', false);
      }
    }
    t.ok('Apps Script: the Audit screen renders byte for byte as before, and asks only rpcGetAuditLog (' + same + ' of ' + n + ')', n === 6 && same === n);
    const a = world();
    await fn(a, 'loadAuditLogTab')();
    t.eq('Apps Script: the one call is the log', a.sent.map(c => c[0]), ['rpcGetAuditLog']);
    t.ok('Apps Script: no warning, no record', a.view.innerHTML.indexOf('outside the app') === -1 && a.view.innerHTML.indexOf('Changes to people') === -1);
  })());

  // ── In the Operations app ─────────────────────────────────
  pending.push((async () => {
    const w = world({ ops: true });
    await fn(w, 'loadAuditLogTab')();
    t.eq('both are asked for, the record with no filter and a page of 100', w.sent.map(c => [c[0], c[2]]), [['rpcGetStaffChangeLog', { outsideOnly: false, limit: 100 }], ['rpcGetAuditLog', { limit: 50 }]]);
    const html = w.view.innerHTML;
    t.ok('the warning line, in words, above the log\'s filters', html.indexOf('1 change to people&#39;s role, pay, PIN or on/off switch was made outside the app in the last 90 days.') !== -1 &&
      html.indexOf('id="staffChangesWarn"') < html.indexOf('id="auditActor"'));
    t.ok('with a "See them" button', /<button[^>]*id="staffChangesSee"[^>]*>See them<\/button>/.test(html));
    t.ok('the record is folded until asked for (a Show button, no rows yet)', /id="staffChangesToggle"[^>]*>Show</.test(html) && html.indexOf('data-staff-change=') === -1);
    t.ok('the log itself is still there', html.indexOf('changed a person') !== -1 && html.indexOf('Promoted') !== -1);

    // See them: asked again for the outside ones only, and shown.
    w.dom().get('staffChangesSee').onclick();
    await tick();
    t.eq('"See them" asks for the changes made outside the app only', w.sent.slice(2).map(c => [c[0], c[2]]), [['rpcGetStaffChangeLog', { outsideOnly: true, limit: 100 }]]);
    const open = w.view.innerHTML;
    t.ok('and opens the list on them, marked', /data-staff-change="4" data-outside="1"/.test(open) && open.indexOf('Jordan Reyes: role employee → admin') !== -1 && open.indexOf('outside the app (database login ops_app)') !== -1);
    t.ok('saying it is only those, with a way to all of them', open.indexOf('Only those made outside the app.') !== -1 && /id="staffChangesAll"/.test(open));
    w.dom().get('staffChangesAll').onclick();
    await tick();
    const all = w.view.innerHTML;
    t.ok('"Show all": every change, newest first', /Jordan Reyes[\s\S]*Maya Chen[\s\S]*Sam Patel[\s\S]*Rowan Vale/.test(all));
    t.ok('an app change reads "by the app as" the person', all.indexOf('Maya Chen: PIN changed') !== -1 && all.indexOf('by the app as Priya Nair') !== -1);
    t.ok('a rate and a role in one change', all.indexOf('Sam Patel: role employee → manager; pay rate $17.20/hr → $18.00/hr') !== -1);
    t.ok('a person added, by a tool', all.indexOf('Rowan Vale: added: role employee; switched on; tills vape; PIN set') !== -1 && all.indexOf('by the tool import:sheet') !== -1);
    t.ok('only the outside row is marked', (all.match(/data-outside="1"/g) || []).length === 1);
    w.dom().get('staffChangesToggle').onclick();
    await tick();
    t.ok('Hide folds it again', w.view.innerHTML.indexOf('data-staff-change=') === -1 && /id="staffChangesToggle"[^>]*>Show</.test(w.view.innerHTML));

    // No warning when the server counts none; plural words when more than one.
    const none = world({ ops: true, changes: Object.assign({}, CHANGES, { outsideCount: 0 }) });
    await fn(none, 'loadAuditLogTab')();
    t.ok('a count of 0: no warning line, the record still offered', none.view.innerHTML.indexOf('staffChangesWarn') === -1 && none.view.innerHTML.indexOf('made outside the app') === -1 && /id="staffChangesToggle"/.test(none.view.innerHTML));
    const many = world({ ops: true, changes: Object.assign({}, CHANGES, { outsideCount: 3 }) });
    await fn(many, 'loadAuditLogTab')();
    t.ok('a count of 3: "3 changes ... were made"', many.view.innerHTML.indexOf('3 changes to people&#39;s role, pay, PIN or on/off switch were made outside the app in the last 90 days.') !== -1);

    // The record failing does not take the log with it.
    const failed = world({ ops: true, fail: 'rpcGetStaffChangeLog' });
    await fn(failed, 'loadAuditLogTab')();
    t.ok('a failed record: the log is shown, with one sentence saying the record could not be loaded', failed.view.innerHTML.indexOf('changed a person') !== -1 && failed.view.innerHTML.indexOf('The record of changes to people could not be loaded: The record could not be read') !== -1);
  })());

  // ── The words ─────────────────────────────────────────────
  {
    const w = world({ ops: true });
    const words = fn(w, 'staffChangeWords_');
    const by = fn(w, 'staffChangeBy_');
    const upd = changes => ({ operation: 'update', changes });
    t.eq('each field in words', [
      words(upd([{ field: 'active', before: true, after: false }])),
      words(upd([{ field: 'active', before: false, after: true }])),
      words(upd([{ field: 'hourlyRate', before: null, after: 18 }])),
      words(upd([{ field: 'hourlyRate', before: 18, after: null }])),
      words(upd([{ field: 'hourlyRate', hidden: true }])),
      words(upd([{ field: 'tills', before: ['cstore', 'vape'], after: [] }])),
      words(upd([{ field: 'tills', before: null, after: ['cstore'] }])),
    ], ['switched off', 'switched on', 'pay rate no rate set → $18.00/hr', 'pay rate $18.00/hr → no rate set', 'pay rate changed', 'tills cstore, vape → none', 'tills none → cstore']);
    t.eq('who, in words', [by(byApp), by({ kind: 'app', actor: 'S_009', name: null }), by({ kind: 'tool', name: 'pin:set' }), by(byOutside), by({ kind: 'outside', dbUser: 'postgres', dbRole: 'ops_owner' })],
      ['by the app as Priya Nair', 'by the app as S_009', 'by the tool pin:set', 'outside the app (database login ops_app)', 'outside the app (database login postgres as ops_owner)']);
    const row = fn(w, 'staffChangeRowHTML_')({ changeId: HOSTILE, at: '2026-12-06T15:00:00.000Z', staffId: 'S_X', staffName: HOSTILE, operation: 'update', changes: [{ field: 'role', before: HOSTILE, after: 'admin' }], by: { kind: 'outside', dbUser: HOSTILE, dbRole: HOSTILE } });
    t.ok('hostile text is escaped everywhere in a row (name, values, the database login, the id)', !/<script|<img/i.test(row) && row.indexOf('&lt;script&gt;') !== -1 && row.indexOf('onerror=1>') === -1);
  }

  // ── House rules in the new code ───────────────────────────
  {
    const own = NEW.map(n => H.fnSource(js, n)).join('\n');
    t.ok('no var, no localStorage or sessionStorage', !/\bvar\b/.test(own) && !/localStorage|sessionStorage/.test(own));
    t.ok('the record is read with cachedCall (a read), never call', /cachedCall\('rpcGetStaffChangeLog'/.test(own) && !/\bcall\('rpcGetStaffChangeLog'/.test(own) && new Function(H.fnSource(js, 'isReadMethod_') + '; return isReadMethod_;')()('rpcGetStaffChangeLog') === true);
    t.ok('the call is named only inside the screen\'s functions', js.split('rpcGetStaffChangeLog').length === own.split('rpcGetStaffChangeLog').length);
    t.ok('the screen asks for it only in the Operations app', /typeof isOpsApp_ === 'function' && isOpsApp_\(\) \? loadStaffChanges_\(force\) : null/.test(H.fnSource(js, 'loadAuditLogTab')) &&
      /const staffChanges = typeof isOpsApp_ === 'function' && isOpsApp_\(\);/.test(H.fnSource(js, 'renderAuditTab')));
    t.ok('no template tag in the page', js.indexOf('<?') === -1);
  }
});

Promise.all(pending).then(() => new Promise(r => setTimeout(r, 50))).then(() => t.done()).catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exit(1); });
