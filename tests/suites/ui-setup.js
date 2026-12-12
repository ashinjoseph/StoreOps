// ============================================================
//  ui-setup — More keeps the everyday screens; Setup holds the rest (Dec 12)
// ============================================================
//  The owner (Dec 12): "put certain things into a setup tab and add one time things into that as we don't need
//  those tabs everyday and can reduce clutter". In the Operations app the More drawer lists the daily and weekly
//  screens and, last, one Setup row (only for someone who would see something in it); Setup lists Settings,
//  Staff, Access, Businesses, Commission Rules, Assistants and the Audit log. Report link is a row of its own
//  (it opens Settings at the report link); History moves into My Pay; Commissions links to its rules;
//  Businesses follows the "edit the businesses" tick; Deliveries and My deliveries stay (the owner). Back from a
//  Setup screen returns to Setup, from History to My Pay. Inside Apps Script the drawer is exactly as before.
// ============================================================
const vm = require('vm');
const H = require('./_lib/harness');
const t = H.suite('More: everyday screens; Setup: the rest; Apps Script unchanged');

// Day-one ticks (ops/src/auth/abilities.ts DAY_ONE), as the page receives them from rpcGetMyAccess.
const TICKS = {
  admin: ['sales.view', 'reconcile', 'tills.others', 'schedule.manage', 'hours.edit_times', 'cash.everyone', 'pay', 'bonus.create', 'commissions', 'receipts.view', 'receipts.change', 'businesses', 'prices', 'deliveries', 'staff.manage', 'staff.admin', 'access', 'settings', 'assistants', 'audit'],
  manager: ['sales.view', 'reconcile', 'tills.others', 'schedule.manage', 'receipts.view', 'receipts.change', 'prices', 'deliveries', 'staff.manage'],
  payroll_admin: ['sales.view', 'reconcile', 'pay', 'commissions', 'receipts.view'],
  employee: [],
};

H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const block = /const ALL_ROLES = [^\n]*\n  const MORE_ITEMS = \[[\s\S]*?\n  \];/.exec(js)[0];
  const lifted = block + '\n' + ['moreItemsFor_', 'moreSections_', 'moreRowHTML_', 'wireMoreRows_', 'renderMoreTab', 'renderSetupTab', 'moreBack', 'esc'].map(n => H.fnSource(js, n)).join('\n\n');
  function world(role, ops, abilities, currentTab) {
    const els = {};
    const w = {
      console, JSON, Object, Array, String,
      window: ops ? { STOREOPS_APP: 'ops' } : {},
      state: { token: 'tok', me: { role, abilities }, currentTab: currentTab || 'more' },
      $: id => els[id] || (els[id] = { id, innerHTML: '', querySelectorAll: () => [] }),
      haptic() {}, switchTab() {},
      isOpsApp_: () => ops,
      els,
    };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    return w;
  }
  const titles = html => [...html.matchAll(/<div class="more-item-title">([^<]*)<\/div>/g)].map(m => m[1]);
  // The three screens the Operations app never moved are stripped from its built page (ops/tools/build-ui.mjs), not here.
  const DEAD = ['Shopping List', 'Suppliers', 'Product Master'];
  const more = (role, ops = true) => { const w = world(role, ops, ops ? TICKS[role] : undefined); vm.runInContext('renderMoreTab', w)(); return titles(w.els['view-more'].innerHTML).filter(x => DEAD.indexOf(x) === -1); };
  const setup = (role, abilities) => { const w = world(role, true, abilities || TICKS[role]); vm.runInContext('renderSetupTab', w)(); return titles(w.els['view-setup'].innerHTML); };

  t.eq(label + ': admin, More: the everyday screens, then Report link and Setup last',
    more('admin'), ['Cash Handling', 'Sales', 'Reconcile', 'Payroll', 'Commissions', 'Receipts', 'Costs', 'Check a price', 'Deliveries', 'My deliveries', 'Report link', 'Setup']);
  t.eq(label + ': admin, Setup: the seven', setup('admin'), ['Commission Rules', 'Settings', 'Staff', 'Assistants', 'Audit log', 'Businesses', 'Access']);
  t.eq(label + ': manager, More', more('manager'), ['Cash Handling', 'Sales', 'Reconcile', 'Receipts', 'Costs', 'Check a price', 'Deliveries', 'My deliveries', 'Setup']);
  t.eq(label + ': manager, Setup: Staff only (Businesses follows its own tick now)', setup('manager'), ['Staff']);
  t.eq(label + ': payroll admin, More', more('payroll_admin'), ['Cash Handling', 'Sales', 'Reconcile', 'Payroll', 'Commissions', 'Receipts', 'Costs', 'My deliveries', 'Setup']);
  t.eq(label + ': payroll admin, Setup', setup('payroll_admin'), ['Commission Rules']);
  t.eq(label + ': employee: no Setup row, and History has moved into My Pay', more('employee'), ['Cash Handling', 'Receipts', 'My deliveries']);
  t.eq(label + ': a manager whose Staff tick was taken away has nothing in Setup, so no Setup row', (() => { const w = world('manager', true, TICKS.manager.filter(a => a !== 'staff.manage')); vm.runInContext('renderMoreTab', w)(); return titles(w.els['view-more'].innerHTML).indexOf('Setup'); })(), -1);
  t.ok(label + ': the Setup row opens Setup; Report link opens Settings at the report link', (() => {
    const w = world('admin', true, TICKS.admin); vm.runInContext('renderMoreTab', w)();
    const h = w.els['view-more'].innerHTML;
    return /data-go="setup"/.test(h) && /data-go="settings" data-anchor="report"/.test(h);
  })());

  // Apps Script: the drawer exactly as before (every item by role, no Setup row, History and Commission Rules in place).
  t.eq(label + ': Apps Script, admin: as before', more('admin', false), ['Cash Handling', 'History', 'Sales', 'Reconcile', 'Payroll', 'Commissions', 'Commission Rules']);
  t.eq(label + ': Apps Script, employee: as before', more('employee', false), ['Cash Handling', 'History']);

  // Back.
  const back = (tab, ops = true) => vm.runInContext('moreBack', world('admin', ops, TICKS.admin, tab))();
  t.ok(label + ': Back from a Setup screen goes to Setup; from History to My Pay; from an everyday screen to More', /switchTab\('setup'\)">← Setup/.test(back('staff')) && /switchTab\('mypay'\)">← My Pay/.test(back('history')) && /switchTab\('more'\)">← More/.test(back('sales')));
  t.ok(label + ': Apps Script: Back always goes to More', /switchTab\('more'\)">← More/.test(back('staff', false)) && /switchTab\('more'\)">← More/.test(back('history', false)));
  t.ok(label + ': Setup has its own Back to More', /switchTab\('more'\)">← More/.test((() => { const w = world('admin', true, TICKS.admin, 'setup'); vm.runInContext('renderSetupTab', w)(); return w.els['view-setup'].innerHTML; })()));

  // The wiring around it.
  t.ok(label + ': My Pay links to the payment records (Operations app)', /Payment records/.test(H.fnSource(js, 'renderMyPayTab')) && /switchTab\(\\?'history\\?'\)/.test(H.fnSource(js, 'renderMyPayTab')));
  t.ok(label + ': Commissions links to its rules for whoever sees them', /html \+= commissionRulesLinkHTML_\(\)/.test(H.fnSource(js, 'renderCommissionsTab')) && /moreItemShown_\('rules'\)/.test(H.fnSource(js, 'commissionRulesLinkHTML_')) && /Commission rules ›/.test(H.fnSource(js, 'commissionRulesLinkHTML_')));
  t.ok(label + ': Settings scrolls to the report link when asked', /settingsAnchor/.test(H.fnSource(js, 'renderSettingsTab')) && /id="settingsReport"/.test(H.fnSource(js, 'renderSettingsTab')));
  t.ok(label + ': the setup screen is a drawer view with its loader and title', /'setup'/.test(/const DRAWER_TABS = [^\n]*/.exec(js)[0]) && /setup: loadSetupTab/.test(js) && /setup: 'Setup'/.test(js));
});

t.done();
