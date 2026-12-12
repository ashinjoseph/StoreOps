// ============================================================
//  ui-correction-notices — tell the admin when someone else corrects a till or a day (Dec 12)
// ============================================================
//  The owner (Dec 12): "just flag it to admin/manager when he did the correction". In the Operations app,
//  whoever holds the Audit log tick sees a strip under the header: how many tills and days someone else
//  corrected since they last pressed Seen; tapped open, who corrected whose till or day, when, the figures
//  before and after (a blank reads "not recorded", never $0.00) and the reason; Seen clears it. Without the
//  tick there is no strip and no call. Inside Apps Script nothing is shown. Invented people and figures.
// ============================================================
const vm = require('vm');
const H = require('./_lib/harness');
const t = H.suite('Corrections notice: the admin sees what someone else corrected; Seen clears it');

const TILL = { logId: 'L1', at: '2026-12-11T22:00:00.000Z', kind: 'till', byId: 'S_002', byName: 'Bram Hale', forId: 'S_003', forName: 'Cleo Marsh', date: '2026-12-10', company: 'vape', reason: 'Own till: miscounted the drawer', totalBefore: 190, totalAfter: 210, hoursBefore: null, hoursAfter: null };
const DAY = { logId: 'L2', at: '2026-12-12T01:00:00.000Z', kind: 'day', byId: 'S_002', byName: 'Bram Hale', forId: 'S_003', forName: 'Cleo Marsh', date: '2026-12-09', company: null, reason: 'Stayed late', totalBefore: null, totalAfter: null, hoursBefore: 6, hoursAfter: 7.5 };
const HOSTILE = '<img src=x onerror="alert(1)">';

H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const names = ['refreshCorrectionNotices_', 'corrNoticeDay_', 'corrNoticeLine_', 'renderCorrectionNotices_', 'markCorrectionsSeen_', 'esc', 'money'];
  const ASYNC = ['refreshCorrectionNotices_', 'markCorrectionsSeen_'];
  const lifted = names.map(n => (ASYNC.includes(n) ? 'async ' : '') + H.fnSource(js, n)).join('\n\n');
  function world(o) {
    const els = {};
    const calls = [];
    const toasts = [];
    const w = {
      console, JSON, Object, Array, String, Number, Math, Date, isNaN, Promise,
      state: { token: 'tok', me: { role: o.role || 'admin', abilities: o.abilities } },
      $: id => els[id] || (els[id] = { id, innerHTML: '', style: {}, onclick: null, disabled: false, textContent: '' }),
      isOpsApp_: () => o.ops !== false,
      loadMyAccess_: async () => { w.state.me.abilities = o.later || []; return {}; },
      sinceText_: iso => 'at ' + iso,
      toast: (m, k) => toasts.push([m, k]),
      call: async (m) => { calls.push(m); if (o.fail && o.fail[m]) throw new Error(o.fail[m]); return m === 'rpcGetCorrectionNotices' ? o.answer : { seenAt: 'x' }; },
      els, calls, toasts,
    };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    return w;
  }
  const run = async (w, fn) => { await vm.runInContext(fn, w)(); };
  const box = w => w.els.corrNotice;

  const cases = async () => {
    // An admin with two corrections: the strip shows the count, closed.
    let w = world({ abilities: ['audit'], answer: { since: 'x', firstLook: false, items: [DAY, TILL], more: false } });
    await run(w, 'refreshCorrectionNotices_');
    t.eq(label + ': an admin is asked for the notices once', w.calls, ['rpcGetCorrectionNotices']);
    t.eq(label + ': the strip is shown', box(w).style.display, '');
    t.ok(label + ': it says how many, since they last looked', /2 corrections by someone else since you last looked/.test(box(w).innerHTML));
    t.ok(label + ': closed, it lists nobody yet', !/Cleo Marsh/.test(box(w).innerHTML));
    // Tapped open: both lines, the figures and the reasons, and a Seen button.
    box(w).innerHTML; w.els.corrNoticeHead.onclick();
    const h = box(w).innerHTML;
    t.ok(label + ': opened: who corrected whose vape till, and of which day', /<b>Bram Hale<\/b> corrected Cleo Marsh's vape till of Thu, Dec 10|<b>Bram Hale<\/b> corrected Cleo Marsh's vape till of Thu Dec 10/.test(h));
    t.ok(label + ': the till line gives the sales before and after', /sales \$190\.00 → \$210\.00/.test(h));
    t.ok(label + ': the day line gives the hours before and after', /Cleo Marsh's day of Wed,? Dec 9[\s\S]*hours 6 → 7\.5/.test(h));
    t.ok(label + ': the reason, with the own-till mark', /“Own till: miscounted the drawer”/.test(h));
    t.ok(label + ': a Seen button', /id="corrNoticeSeen"/.test(h));
    // Seen: one call, the strip goes, a toast.
    await run(w, 'markCorrectionsSeen_');
    t.eq(label + ': Seen calls the server once', w.calls, ['rpcGetCorrectionNotices', 'rpcMarkCorrectionsSeen']);
    t.eq(label + ': and the strip is hidden', box(w).style.display, 'none');
    t.eq(label + ': with a toast', w.toasts, [['✓ Marked as seen', 'success']]);

    // A failed Seen keeps the strip and says why, without "Error:".
    w = world({ abilities: ['audit'], answer: { firstLook: false, items: [TILL], more: false }, fail: { rpcMarkCorrectionsSeen: 'Error: FORBIDDEN: no' } });
    await run(w, 'refreshCorrectionNotices_'); w.els.corrNoticeHead.onclick();
    await run(w, 'markCorrectionsSeen_');
    t.eq(label + ': a failed Seen keeps the strip', box(w).style.display, '');
    t.eq(label + ': and says why, without "Error:"', w.toasts, [['FORBIDDEN: no', 'error']]);
    t.ok(label + ': one correction reads in the singular', /1 correction by someone else/.test(box(w).innerHTML));

    // A blank till reads "not recorded", never $0.00; hostile text is escaped; "more" points at the Audit log.
    const blank = Object.assign({}, TILL, { totalBefore: null, totalAfter: 0, byName: HOSTILE, reason: HOSTILE, forName: HOSTILE });
    w = world({ abilities: ['audit'], answer: { firstLook: true, items: [blank], more: true } });
    await run(w, 'refreshCorrectionNotices_'); w.els.corrNoticeHead.onclick();
    const b = box(w).innerHTML;
    t.ok(label + ': a blank total reads "not recorded", a real zero $0.00', /sales not recorded → \$0\.00/.test(b));
    t.ok(label + ': names and reasons are escaped', !/<img/.test(b) && /&lt;img/.test(b));
    t.ok(label + ': a first look says "in the last 14 days"', /in the last 14 days/.test(b));
    t.ok(label + ': more than shown points at the Audit log', /1\+ corrections[\s\S]*And more: the Audit log in Setup has them all\./.test(b));

    // Nothing to show: no strip.
    w = world({ abilities: ['audit'], answer: { firstLook: false, items: [], more: false } });
    await run(w, 'refreshCorrectionNotices_');
    t.eq(label + ': nothing corrected: no strip', box(w).style.display, 'none');

    // Without the Audit log tick: no call, no strip (a manager; an admin whose tick was taken away).
    for (const [who, ab] of [['manager', ['sales.view', 'tills.others']], ['admin', ['settings']]]) {
      w = world({ role: who, abilities: ab, answer: { items: [TILL] } });
      await run(w, 'refreshCorrectionNotices_');
      t.eq(label + ': ' + who + ' without the Audit log tick: no call', w.calls, []);
      t.eq(label + ': ' + who + ' without the Audit log tick: no strip', box(w).style.display, 'none');
    }
    // Ticks not loaded yet: they are read first.
    w = world({ abilities: undefined, later: ['audit'], answer: { firstLook: false, items: [TILL], more: false } });
    await run(w, 'refreshCorrectionNotices_');
    t.eq(label + ': ticks not loaded yet are read first, then the notices', w.calls, ['rpcGetCorrectionNotices']);
    // A failed read hides the strip and never throws.
    w = world({ abilities: ['audit'], fail: { rpcGetCorrectionNotices: 'down' } });
    await run(w, 'refreshCorrectionNotices_');
    t.eq(label + ': a failed read leaves no strip', box(w).style.display, 'none');
    // Signed out while the read was on its way: nothing is drawn for the next person.
    w = world({ abilities: ['audit'], answer: { firstLook: false, items: [TILL], more: false } });
    vm.runInContext("call = async (m) => { calls.push(m); state.token = 'someone-else'; return { firstLook: false, items: [" + JSON.stringify(TILL) + "], more: false }; }", w);
    await run(w, 'refreshCorrectionNotices_');
    t.eq(label + ': an answer that arrives after a sign-out is dropped', box(w).style.display === '' ? 'shown' : 'not shown', 'not shown');
    // Apps Script: nothing.
    w = world({ ops: false, abilities: ['audit'], answer: { items: [TILL] } });
    await run(w, 'refreshCorrectionNotices_');
    t.eq(label + ': inside Apps Script: no call, no strip', [w.calls, box(w).style.display], [[], 'none']);
  };
  t.pending = (t.pending || []).concat([cases()]);
});

// The page holds the strip once, under the header; sign-in clears it and asks again; ↻ asks again.
const html = H.read('Index.html');
t.ok('the strip sits between the header and the views', /<\/header>\s*<!-- The corrections notice[^\n]*-->\s*<div id="corrNotice" style="display:none"><\/div>\s*<!-- Each tab is a view -->/.test(html));
t.ok('entering the app clears the strip, then asks again (Operations app)', /if \(isOpsApp_\(\)\) \{ const cn = \$\('corrNotice'\); if \(cn\) \{ cn\.style\.display = 'none'; cn\.innerHTML = ''; \}[^\n]*setTimeout\(refreshCorrectionNotices_, 900\); \}/.test(html));
t.ok('↻ asks again too', /\$\('refreshBtn'\)\.onclick = \(\) => \{ haptic\(\); reloadCurrentTab\(\); if \(isOpsApp_\(\)\) refreshCorrectionNotices_\(\); \};/.test(html));

Promise.all(t.pending || []).then(() => t.done(), (e) => { t.ok('the suite ran without throwing: ' + (e && e.stack), false); t.done(); });
