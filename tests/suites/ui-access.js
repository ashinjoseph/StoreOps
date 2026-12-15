// ============================================================
//  ui-access — the Access screen (per-person access, card C1)
// ============================================================
//  Admin (whoever holds Access), Operations app only: each person with a label drop-down and their ticks by
//  group. A tick the viewer does not hold is shown but cannot be changed; a person who holds what the viewer
//  lacks cannot be changed at all (the server refuses both too). Save sends exactly the ticked list with a
//  reason; changing the label offers the label's ticks (unticked: never applied silently); labels are added
//  and changed in a sheet. Names are escaped. Inside Apps Script the screen is not listed.
// ============================================================
const vm = require('vm');
const H = require('./_lib/harness');
const t = H.suite('Access: labels and ticks per person, with a reason every time');

const HOSTILE = '<img src=x onerror="alert(1)">';
const NEEDED = ['esc', 'plainRpcMessage_', 'rpcCodeOf_', 'accessGroups_', 'accessPersonHTML_', 'accessHTML_', 'loadAccessTab', 'openAccessReason_', 'accessChange_', 'wireAccess_'];
const ABILITIES = [
  { id: 'sales.view', group: 'Sales and reconcile', label: 'See sales and download the files' },
  { id: 'pay', group: 'Pay', label: "See and pay everyone's wages and bonuses, undo a payment" },
  { id: 'deliveries', group: 'Deliveries', label: 'See the day\'s deliveries and mark them' },
  { id: 'access', group: 'People', label: 'Access: tick what each person may do' },
];
const DATA = {
  abilities: ABILITIES,
  labels: [{ labelId: 'admin', name: 'Admin', builtIn: true, abilities: ['access', 'deliveries', 'pay', 'sales.view'] }, { labelId: 'manager', name: 'Manager', builtIn: true, abilities: ['deliveries', 'sales.view'] }, { labelId: 'driver', name: 'Driver', builtIn: false, abilities: ['deliveries'] }],
  people: [
    { staffId: 'S_001', name: 'Ada Quill', active: true, label: 'admin', abilities: ['access', 'deliveries', 'pay', 'sales.view'], ticked: false, mayChange: false },
    { staffId: 'S_002', name: 'Bram ' + HOSTILE, active: true, label: 'manager', abilities: ['deliveries', 'sales.view'], ticked: true, mayChange: true },
    { staffId: 'S_007', name: 'Gus Old', active: false, label: 'employee', abilities: [], ticked: false, mayChange: true },
  ],
  mine: ['access', 'deliveries', 'sales.view'],
};

H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lifted = NEEDED.map(n => (js.indexOf('async function ' + n + '(') !== -1 ? 'async ' : '') + H.fnSource(js, n)).join('\n\n');
  function viewEl(id) {
    const v = { id, innerHTML: '', wired: {} };
    v.querySelectorAll = (sel) => {
      const m = /^\[data-([a-z-]+)(?:="([^"]*)")?\]$/.exec(sel);
      if (!m) return [];
      const key = m[1].replace(/-([a-z])/g, (_x, c) => c.toUpperCase());
      const re = new RegExp('<[^>]*data-' + m[1] + '="' + (m[2] ? m[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '([^"]*)') + '"[^>]*>', 'g');
      const out = [];
      let x;
      while ((x = re.exec(v.innerHTML)) !== null) {
        const tag = x[0];
        const val = /value="([^"]*)"/.exec(tag);
        out.push({ dataset: { [key]: m[2] || x[1] }, value: val ? val[1] : '', checked: / checked/.test(tag), disabled: / disabled/.test(tag), html: tag, onclick: null, onchange: null });
      }
      v.wired[sel] = out;
      return out;
    };
    return v;
  }
  function world(answers) {
    const views = { 'view-access': viewEl('view-access') };
    const fields = {};
    const w = {
      console, JSON, Date, Math, Number, String, Object, Array, Promise, RegExp,
      state: { token: 'tok' }, calls: [], toasts: [], sheets: [], closed: 0,
      $: id => views[id] || fields[id] || (fields[id] = { id, value: '', textContent: '', disabled: false, checked: false, onclick: null }),
      moreBack: () => '<!--back-->', haptic() {}, handleRpcError() {},
      toast: (m, k) => w.toasts.push([m, k]),
      openSheet: s => { w.sheets.push(s); },
      closeSheet: () => { w.closed++; },
      document: { querySelectorAll: () => [] },
      call: (m, ...a) => { w.calls.push([m, ...a]); const r = answers[m]; return r instanceof Error ? Promise.reject(r) : Promise.resolve(typeof r === 'function' ? r(a) : r === undefined ? {} : r); },
      views, fields,
    };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    return w;
  }
  const tick = () => new Promise(r => setImmediate(r));

  // ── The menu ──
  {
    const items = /const MORE_ITEMS = \[[\s\S]*?\n  \];/.exec(js)[0];
    t.ok(label + ': Access is in the More menu, Operations app only, for whoever holds the Access tick', /\{ tab: 'access',[^\n]*roles: \['admin'\], ability: 'access', opsOnly: true \}/.test(items));
  }

  // ── The screen ──
  const run = async () => {
    const w = world({ rpcGetAccess: DATA, rpcSetAccess: { added: ['pay'], removed: [] }, rpcSetAccessLabel: { added: [], removed: [] }, rpcSaveAccessLabel: { labelId: 'lead' } });
    await vm.runInContext('loadAccessTab', w)();
    const v = w.views['view-access'];
    const html = v.innerHTML;
    t.ok(label + ': each active person, then the switched-off ones, then the labels', html.indexOf('Ada Quill') < html.indexOf('Bram') && html.indexOf('Switched off') < html.indexOf('Gus Old') && html.indexOf('Gus Old') < html.indexOf('>Labels<'));
    t.ok(label + ': names are escaped', html.indexOf('<img src=x') === -1 && /Bram &lt;img/.test(html));
    t.ok(label + ': a person who holds what the viewer lacks: no Save, ticks and label locked, and says why', !/data-acc-save="S_001"/.test(html) && /data-acc-label="S_001" disabled/.test(html) && /Holds what you do not: only someone who holds it can change Ada Quill\./.test(html));
    const bram = v.querySelectorAll('[data-acc-tick="S_002"]');
    t.eq(label + ': Bram\'s ticks by group, ticked as they stand', bram.map(b => [b.value, b.checked]), [['sales.view', true], ['pay', false], ['deliveries', true], ['access', false]]);
    t.eq(label + ': a tick the viewer does not hold (Pay) is shown but cannot be changed', bram.filter(b => b.disabled).map(b => b.value), ['pay']);
    t.ok(label + ': "Never changed: the ticks of their role" for a person never ticked', /Never changed: the ticks of their role/.test(html));

    // Save Bram: exactly the ticked list, with the reason.
    vm.runInContext('wireAccess_', w)(v, DATA);
    const save = v.wired['[data-acc-save]'].find(b => b.dataset.accSave === 'S_002');
    save.onclick();
    t.ok(label + ': Save asks why first, sends nothing yet', w.sheets.length === 1 && /Save Bram/.test(w.sheets[0].title) && !w.calls.some(c => c[0] === 'rpcSetAccess'));
    w.$("accReason").value = 'no';
    await w.fields.accGo.onclick();
    t.ok(label + ': a reason under 3 characters is refused on the page', /3 to 300 characters/.test(w.fields.accErr.textContent) && !w.calls.some(c => c[0] === 'rpcSetAccess'));
    w.$("accReason").value = 'Covers deliveries';
    await w.fields.accGo.onclick();
    await tick();
    t.eq(label + ': Save sends the person, the ticked list and the reason', w.calls.filter(c => c[0] === 'rpcSetAccess').map(c => c[2]), [{ staffId: 'S_002', abilities: ['sales.view', 'deliveries'], reason: 'Covers deliveries' }]);
    t.ok(label + ': and says what changed', w.toasts.some(x => x[0] === 'Saved: 1 given, 0 taken away.'));

    // Label: the label's ticks are offered, unticked.
    const sel = v.wired['[data-acc-label]'].find(b => b.dataset.accLabel === 'S_002');
    sel.value = 'driver';
    sel.onchange();
    const sheet = w.sheets[w.sheets.length - 1];
    t.ok(label + ': changing the label offers its ticks, unticked (never applied silently)', /Label Bram .* Driver/.test(sheet.title) && /id="accApply"/.test(sheet.bodyHTML) && !/id="accApply" checked/.test(sheet.bodyHTML));
    w.$("accReason").value = 'Drives on Fridays';
    w.$("accApply").checked = false;
    await w.fields.accGo.onclick();
    await tick();
    t.eq(label + ': the label alone is sent when the box is left unticked', w.calls.filter(c => c[0] === 'rpcSetAccessLabel').map(c => c[2]), [{ staffId: 'S_002', labelId: 'driver', applyTicks: false, reason: 'Drives on Fridays' }]);

    // A refusal: the server's words in the sheet.
    const w2 = world({ rpcGetAccess: DATA, rpcSetAccess: new Error('rpcSetAccess: You can give or take away only what you hold: Pay.') });
    await vm.runInContext('loadAccessTab', w2)();
    const v2 = w2.views['view-access'];
    vm.runInContext('wireAccess_', w2)(v2, DATA);
    v2.wired['[data-acc-save]'].find(b => b.dataset.accSave === 'S_002').onclick();
    w2.$("accReason").value = 'Try it';
    await w2.fields.accGo.onclick();
    await tick();
    t.ok(label + ': a refusal stays in the sheet, in the server\'s words', /only what you hold: Pay/.test(w2.fields.accErr.textContent) && w2.closed === 0);
  };
  t.pending = (t.pending || []).concat([run()]);
});

Promise.all(t.pending || []).then(() => t.done(), (e) => { t.ok('the suite ran without throwing: ' + (e && e.stack), false); t.done(); });
