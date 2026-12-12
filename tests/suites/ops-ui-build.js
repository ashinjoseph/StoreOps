// ============================================================
//  ops-ui-build — the Worker's copy of the page
// ============================================================
//  ops/tools/build-ui.mjs makes ops/public/index.html from src/Index.html:
//  the transport script goes in, the three screens that are not moving leave
//  the More drawer, and nothing else changes. It also makes
//  ops/src/public/templates.generated.ts from src/Public.html and
//  src/PublicSales.html: each split at its one payload tag, nothing else
//  changed. These assertions build in memory and compare the result with the
//  source.
// ============================================================
const fs = require('fs');
const path = require('path');
const H = require('./_lib/harness');
const t = H.suite('Operations UI build — same page, new transport');

const BUILD = path.join(H.REPO, 'ops', 'tools', 'build-ui.mjs');
const SRC_HTML = fs.readFileSync(path.join(H.SRC, 'Index.html'), 'utf8');
const GONE = ['shopping', 'suppliers', 'products'];

const scriptOf = html => /<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/.exec(html)[1];
const tabsOf = js => {
  const m = /const MORE_ITEMS = \[([\s\S]*?)\n  \];/.exec(js);
  return (m[1].match(/\{ tab: '([a-z]+)'/g) || []).map(s => /'([a-z]+)'/.exec(s)[1]);
};
const tabOfLine = l => { const m = /\{ tab: '([a-z]+)'/.exec(l); return m && m[1]; };
// A line of the warm-up list after sign-in: ['rpcName', [state.token, ...], TTL_X],  or jobs.push([...]).
const warmOfLine = l => { const m = /^\s*(?:jobs\.push\()?\['(rpc[A-Za-z]+)',\s*\[state\.token/.exec(l); return m && m[1]; };
const warmOf = js => js.split('\n').map(warmOfLine).filter(Boolean);

(async () => {
  const { buildUi } = await import(BUILD);
  const out = buildUi({ write: false });

  t.section('Output');
  t.ok('no template tag remains', out.indexOf('<?') === -1);
  const tAt = out.indexOf('<script src="/transport.js"></script>');
  const pageAt = out.search(/<script(?![^>]*src=)[^>]*>/);
  t.ok('loads /transport.js', tAt !== -1);
  t.ok('transport loads before the page script', tAt !== -1 && tAt < pageAt);

  // Dec 11: the owner's icon for the app (browser tab, iPhone and Android home screen). The build adds the
  // links to the Worker's copy only; inside Apps Script the page is not changed.
  t.section('The app icon');
  const ICONS = ['favicon.ico', 'favicon-16x16.png', 'favicon-32x32.png', 'favicon-48x48.png', 'apple-touch-icon.png', 'android-chrome-192x192.png', 'android-chrome-512x512.png'];
  const headOf = html => html.slice(0, html.indexOf('</head>'));
  const hrefs = (headOf(out).match(/<link rel="(?:icon|apple-touch-icon)"[^>]*>/g) || []).map(l => /href="\/([^"]+)"/.exec(l)[1]);
  t.eq('the head links every icon, each once', hrefs.slice().sort(), ICONS.slice().sort());
  t.ok('the iPhone icon is linked as apple-touch-icon', /<link rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon.png">/.test(out));
  t.ok('every linked icon is a file the Worker serves (ops/public)', ICONS.every(f => fs.existsSync(path.join(H.REPO, 'ops', 'public', f))));
  t.ok('the source page (Apps Script) has no icon link', !/<link rel="(?:icon|apple-touch-icon)"/.test(SRC_HTML));

  t.section('The More drawer');
  const before = tabsOf(scriptOf(SRC_HTML));
  const after = tabsOf(scriptOf(out));
  t.ok('source has the three entries', GONE.every(g => before.indexOf(g) !== -1));
  t.ok('built page has none of them', GONE.every(g => after.indexOf(g) === -1));
  t.eq('every other entry survives, in order', after, before.filter(x => GONE.indexOf(x) === -1));

  t.section('Nothing else in the script changes');
  const a = scriptOf(SRC_HTML).split('\n');
  const b = scriptOf(out).split('\n');
  t.eq('five lines are gone', a.length - b.length, 5);
  const removed = [];
  let j = 0;
  a.forEach(line => { if (b[j] === line) j++; else removed.push(line); });
  t.eq('the scripts match once those lines are removed', j, b.length);
  t.eq('the removed lines are the two warm-up calls and the three entries',
    removed.map(l => tabOfLine(l) || warmOfLine(l)), ['rpcGetShoppingList', 'rpcGetSuppliers'].concat(GONE));

  // Found by loading the built page in a browser (Nov 26): after sign-in the page warms its cache
  // with a list of reads, and two of them belong to screens that are not moving. Each answered
  // 404 NOT_MIGRATED on every load.
  t.section('The warm-up after sign-in asks only for what the new app has');
  const contract = JSON.parse(fs.readFileSync(path.join(H.REPO, 'ops', 'contracts', 'rpc.json'), 'utf8'));
  const migrated = {};
  contract.rpcs.forEach(r => { migrated[r.name] = r.migrate === true; });
  const warmBefore = warmOf(scriptOf(SRC_HTML));
  const warmAfter = warmOf(scriptOf(out));
  t.ok('the source warms the two deprecated reads', ['rpcGetShoppingList', 'rpcGetSuppliers'].every(n => warmBefore.indexOf(n) !== -1));
  t.ok('the warm-up list was found (at least ten reads)', warmAfter.length >= 10);
  t.eq('every read the built page warms is one the new app migrates', warmAfter.filter(n => migrated[n] !== true), []);
  t.eq('every other warm-up read survives, in order', warmAfter, warmBefore.filter(n => migrated[n] === true));

  t.section('The build fails loudly');
  for (const tab of GONE) {
    const mutated = SRC_HTML.split('\n').filter(l => tabOfLine(l) !== tab).join('\n');
    t.throws('without the ' + tab + ' entry', () => buildUi({ write: false, source: mutated }), tab);
  }
  for (const name of ['rpcGetShoppingList', 'rpcGetSuppliers']) {
    const mutated = SRC_HTML.split('\n').filter(l => warmOfLine(l) !== name).join('\n');
    t.throws('without the ' + name + ' warm-up line', () => buildUi({ write: false, source: mutated }), name);
  }
  t.throws('with a duplicated entry',
    () => buildUi({ write: false, source: SRC_HTML.replace(/(\n    \{ tab: 'products'[^\n]*)/, '$1$1') }), 'products');
  t.throws('when a template tag would remain (in a comment)',
    () => buildUi({ write: false, source: SRC_HTML.replace('<script>', '<script>\n// <?= x ?>') }), '<?');
  t.throws('when a template tag would remain (in markup)',
    () => buildUi({ write: false, source: SRC_HTML.replace('</body>', '<?!= x ?></body>') }), '<?');

  // Found on the owner's first dry run (Nov 27): Git on Windows checks files out with CRLF line ends.
  t.section('A checkout with Windows line endings builds the same pages');
  const crlf = s => s.replace(/\r?\n/g, '\r\n');
  t.ok('the source here has LF only', SRC_HTML.indexOf('\r') === -1);
  t.ok('the app page is the same bytes', buildUi({ write: false, source: crlf(SRC_HTML) }) === out);
  {
    const { buildPublicTemplates } = await import(BUILD);
    const pub = name => fs.readFileSync(path.join(H.SRC, name), 'utf8');
    const fromLf = buildPublicTemplates({ write: false });
    const fromCrlf = buildPublicTemplates({ write: false, sources: { recon: crlf(pub('Public.html')), sales: crlf(pub('PublicSales.html')) } });
    t.eq('the two public templates are the same', JSON.stringify(fromCrlf), JSON.stringify(fromLf));
  }

  // ADR-0023: a screen only the Operations app has is listed with `opsOnly: true` and is hidden
  // inside Apps Script, where the calls behind it do not exist.
  t.section('Screens only the Operations app has');
  {
    const js = scriptOf(SRC_HTML);
    const pick = new Function(H.fnSource(js, 'moreItemsFor_') + '; return moreItemsFor_;')();
    const items = [
      { tab: 'cash', roles: ['admin', 'employee'] },
      { tab: 'settings', roles: ['admin'], opsOnly: true },
    ];
    const tabs = (role, ops) => pick(items, role, ops).map(i => i.tab);
    t.eq('hidden inside Apps Script, even from an admin', tabs('admin', false), ['cash']);
    t.eq('shown to the roles it lists in the Operations app', tabs('admin', true), ['cash', 'settings']);
    t.eq('still by role in the Operations app', tabs('employee', true), ['cash']);
    t.ok('the drawer uses it, with the person\'s own ticks (through the More and Setup sections)', /moreSections_\(MORE_ITEMS, role, isOpsApp_\(\), state\.me\.abilities\)/.test(js) && /const all = moreItemsFor_\(items, role, opsApp, abilities\);/.test(js));
    // Card C1: in the Operations app an item that names its tick follows the person's ticks, not their role.
    const ticked = [{ tab: 'cash', roles: ['admin', 'employee'] }, { tab: 'payroll', roles: ['admin'], ability: 'pay' }, { tab: 'access', roles: ['admin'], opsOnly: true, ability: 'access' }];
    t.eq('Operations app: a manager given Pay sees Payroll; Access stays hidden', pick(ticked, 'manager', true, ['pay']).map(i => i.tab), ['payroll']);
    t.eq('Operations app: an admin whose Access was taken away does not see Access', pick(ticked, 'admin', true, ['pay']).map(i => i.tab), ['cash', 'payroll']);
    t.eq('Operations app, ticks not known yet: by role as before', pick(ticked, 'admin', true).map(i => i.tab), ['cash', 'payroll', 'access']);
    t.eq('Apps Script: by role, ticks or not', pick(ticked, 'manager', false, ['pay']).map(i => i.tab), []);
    const isOps = new Function('window', H.fnSource(js, 'isOpsApp_') + '; return isOpsApp_();');
    t.eq('the page asks the transport\'s marker', [isOps({}), isOps({ STOREOPS_APP: 'ops' }), isOps({ STOREOPS_APP: 'x' })], [false, true, false]);
    t.ok('the built page keeps both functions', out.indexOf('function moreItemsFor_(') !== -1 && out.indexOf('function isOpsApp_(') !== -1);
  }

  // Card P4-09: the Settings screen is the first such screen. It is the page's own code, listed
  // opsOnly and for admins only, and the only code that names its two calls.
  t.section('The Settings screen');
  {
    const js = scriptOf(SRC_HTML);
    const lifted = /const ALL_ROLES = [^\n]*\n  const MORE_ITEMS = \[[\s\S]*?\n  \];/.exec(js)[0];
    const items = new Function(lifted + '; return MORE_ITEMS;')();
    const entry = items.filter(i => i.tab === 'settings');
    t.eq('one entry in the real MORE_ITEMS', entry.length, 1);
    t.ok('it is opsOnly', entry[0].opsOnly === true);
    t.eq('and admin only', entry[0].roles, ['admin']);
    t.ok('written on one line, as the build reads the list', /^\s*\{ tab: 'settings'.*\},\s*$/m.test(js));
    const pick = new Function(H.fnSource(js, 'moreItemsFor_') + '; return moreItemsFor_;')();
    const has = (role, ops) => pick(items, role, ops).some(i => i.tab === 'settings');
    t.eq('absent from the drawer for an admin inside Apps Script', has('admin', false), false);
    t.eq('present for an admin in the Operations app', has('admin', true), true);
    t.eq('absent for the other three roles even there', ['manager', 'payroll_admin', 'employee'].map(r => has(r, true)), [false, false, false]);
    t.ok('tabLoaders_ has a settings loader', /settings:\s*loadSettingsTab\b/.test(H.fnSource(js, 'tabLoaders_')));
    t.ok('the loader exists', js.indexOf('async function loadSettingsTab(') !== -1);
    t.ok('it is a drawer tab with a title and a view', /const DRAWER_TABS = \[[^\]]*'settings'/.test(js) && /settings: 'Settings'/.test(H.fnSource(js, 'switchTab')) && SRC_HTML.indexOf('<div class="view" id="view-settings"></div>') !== -1);
    const own = H.fnSource(js, 'loadSettingsTab') + H.fnSource(js, 'openSettingSheet');
    const count = (s, n) => s.split(n).length - 1;
    t.eq('the two calls are named only inside the screen\'s own functions',
      ['rpcGetSettings', 'rpcUpdateSetting'].map(n => count(js, n) === count(own, n) && count(js, n) > 0), [true, true]);
    t.ok('no var in the screen (it would hoist over a module helper)', !/\bvar\b/.test(own + H.fnSource(js, 'renderSettingsTab') + H.fnSource(js, 'settingShown_')));
    t.ok('the built page keeps the screen', out.indexOf('id="view-settings"') !== -1 && out.indexOf('async function loadSettingsTab(') !== -1 && /\{ tab: 'settings'[^\n]*opsOnly: true/.test(out));

    // Render it with what the server sends, hostile text included: nothing reaches the page unescaped,
    // a secret is listed by name and "set" only, and a default is shown as a default.
    const view = { innerHTML: '', querySelectorAll: () => [] };
    // renderSettingsTab also draws the nightly copy's line (card P4-06a: backupLineHTML_, its note variable and the signed-in person).
    const render = new Function('$', 'haptic', 'openSettingSheet', 'state',
      'let backupNote_ = null;\n' + [H.fnSource(js, 'esc'), H.fnSource(js, 'moreBack'), H.fnSource(js, 'settingShown_'), H.fnSource(js, 'settingsWarnHTML_'), H.fnSource(js, 'backupLineHTML_'), H.fnSource(js, 'renderSettingsTab')].join('\n') + '; return renderSettingsTab;')(() => view, () => {}, () => {}, { me: { role: 'admin' } });
    render({
      settings: [
        { key: 'vape_default_opening_float', value: null, default: '100', blankReads: '100', read: 'number', description: 'Vape <img src=x onerror=1> float', isDefault: true, group: 'Tills and cash' },
        { key: 'notifier_enabled', value: 'true', default: 'false', blankReads: 'false', read: 'boolean', description: 'Messages', isDefault: false, group: 'WhatsApp' },
      ],
      other: [{ key: 'x"><b>', value: '<i>', description: '' }],
      secrets: [{ key: 'clover_vape_token', binding: 'CLOVER_VAPE_TOKEN', isSet: true }, { key: 'whatsapp_api_token', binding: 'WHATSAPP_API_TOKEN', isSet: false }],
    });
    const h = view.innerHTML;
    t.ok('hostile text is escaped', h.indexOf('<img') === -1 && h.indexOf('<b>') === -1 && h.indexOf('<i>') === -1 && h.indexOf('&lt;img') !== -1);
    t.ok('a setting on its default says default: and its value', /default: 100/.test(h));
    t.ok('a boolean reads Yes', />Yes</.test(h));
    t.ok('groups are headed', h.indexOf('Tills and cash') !== -1 && h.indexOf('>WhatsApp<') !== -1);
    t.ok('a secret is "Kept by Cloudflare · set" or "· not set"', h.indexOf('Kept by Cloudflare · set') !== -1 && h.indexOf('Kept by Cloudflare · not set') !== -1);
  }

  // Card R5: commissions are hidden from a manager in the Operations app. The drawer does not offer the
  // screen to one there, the warm-up after sign-in does not ask for its runs, and nothing else a manager can
  // reach names the three calls the server now refuses them. Inside Apps Script the drawer is as before.
  t.section('Card R5: commissions hidden from a manager (Operations app only)');
  for (const [label, js] of H.uiScripts()) {
    const lifted = /const ALL_ROLES = [^\n]*\n  const MORE_ITEMS = \[[\s\S]*?\n  \];/.exec(js)[0];
    const items = new Function(lifted + '; return MORE_ITEMS;')();
    const pick = new Function(H.fnSource(js, 'moreItemsFor_') + '; return moreItemsFor_;')();
    // The function as it was before card R5, frozen here.
    const frozen = function (list, role, opsApp) { return list.filter(function (it) { return it.roles.indexOf(role) >= 0 && (!it.opsOnly || opsApp); }); };
    const ROLES = ['admin', 'manager', 'payroll_admin', 'employee'];
    const tabs = (f, role, ops) => f(items, role, ops).map(i => i.tab).join(',');
    t.eq(label + ': in the Operations app, Commissions for an admin and a payroll admin, not a manager or an employee',
      ROLES.map(r => pick(items, r, true).some(i => i.tab === 'commissions')), [true, false, true, false]);
    t.ok(label + ': inside Apps Script the drawer is the frozen one for every role (a manager keeps Commissions)',
      ROLES.every(r => tabs(pick, r, false) === tabs(frozen, r, false)) && pick(items, 'manager', false).some(i => i.tab === 'commissions'));
    t.ok(label + ': in the Operations app every other entry is offered as before', ROLES.every(r => tabs(pick, r, true) === tabs(frozen, r, true).split(',').filter(x => !(x === 'commissions' && r === 'manager')).join(',')));
    t.eq(label + ': only the Commissions entry says otherwise for the Operations app', items.filter(i => i.opsRoles).map(i => [i.tab, i.opsRoles]), [['commissions', ['admin', 'payroll_admin']]]);

    // The warm-up after sign-in, run with each role in both apps: which reads it asks for.
    const warm = async (role, ops) => {
      const asked = [];
      const run = new Function('state', 'window', 'cachedCall', 'seedSalesFilters_', 'mondayOf', 'todayMidnight', 'isoDate', 'TTL_SEMI', 'TTL_REF', 'TTL_LIVE',
        H.fnSource(js, 'isOpsApp_') + '\n' + 'return (async ' + H.fnSource(js, 'prefetchTabs') + ')();');
      await run({ me: { role }, token: 'tok', weekStart: new Date(2026, 8, 7) }, ops ? { STOREOPS_APP: 'ops' } : {}, (m) => { asked.push(m); return Promise.resolve(null); },
        () => ({}), d => d, () => new Date(2026, 8, 7), () => '2026-09-07', 1, 2, 3);
      return asked;
    };
    const COMMISSION_CALLS = ['rpcGetCommissionRuns', 'rpcGetCommissionRules', 'rpcGetCommissionRunPaused'];
    const mgrOps = await warm('manager', true);
    const mgrScript = await warm('manager', false);
    t.ok(label + ': the warm-up asks a manager in the Operations app for no commission read, and for everything else as before',
      mgrOps.length > 3 && COMMISSION_CALLS.every(c => mgrOps.indexOf(c) === -1) && mgrOps.join() === mgrScript.filter(m => m !== 'rpcGetCommissionRuns').join());
    t.ok(label + ': inside Apps Script it still warms a manager\'s commission runs', mgrScript.indexOf('rpcGetCommissionRuns') !== -1);
    t.ok(label + ': an admin and a payroll admin are warmed as before, in both apps', ['admin', 'payroll_admin'].every(r => true) &&
      (await warm('admin', true)).join() === (await warm('admin', false)).join() && (await warm('payroll_admin', true)).join() === (await warm('payroll_admin', false)).join());
    // Nothing else a manager reaches names the three calls.
    const code = s => s.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n'); // comment lines are not calls
    const owners = code(['prefetchTabs', 'loadCommissionsTab', 'commissionRunPaused_', 'loadRulesTab'].map(n => H.fnSource(js, n)).join('\n'));
    t.ok(label + ': the three commission reads are named only by the warm-up, the Commissions screen and the Rules screen',
      COMMISSION_CALLS.every(c => code(js).split(c).length - 1 === owners.split(c).length - 1 && owners.indexOf(c) !== -1));
  }

  // Card R5: the wrong-PIN lockout on the Settings screen. Phones that have signed in before are never locked
  // out, so a day is recommended; the real Sheet's 60 arrives with the import, so the screen says so.
  t.section('Card R5: the Settings screen warns while the wrong-PIN lockout is under a day');
  for (const [label, js] of H.uiScripts()) {
    const view = { innerHTML: '', querySelectorAll: () => [] };
    const render = new Function('$', 'haptic', 'openSettingSheet', 'state',
      'let backupNote_ = null;\n' + ['esc', 'moreBack', 'settingShown_', 'settingsWarnHTML_', 'backupLineHTML_', 'lockoutWarnHTML_', 'renderSettingsTab'].map(n => H.fnSource(js, n)).join('\n') + '; return renderSettingsTab;')(() => view, () => {}, () => {}, { me: { role: 'admin' } });
    const signIn = (value) => ({
      settings: [
        { key: 'session_hours', value: null, default: '24', blankReads: '24', read: 'number', description: 'Login session lifetime (hours)', isDefault: true, group: 'Sign-in' },
        { key: 'login_max_fails', value: null, default: '5', blankReads: '5', read: 'number', description: 'Failed login attempts before lockout', isDefault: true, group: 'Sign-in' },
        { key: 'login_lockout_mins', value, default: '1440', blankReads: '1440', read: 'number', description: 'Minutes locked out after too many fails', isDefault: value === null, group: 'Sign-in' },
      ],
      other: [], secrets: [],
    });
    const WARN = 'Wrong-PIN lockout is 60 minutes. Phones that have signed in before are never locked out, so a day (1440) is recommended.';
    render(signIn('60'));
    const h60 = view.innerHTML;
    t.ok(label + ': a stored 60 shows the warning, in those words, under the Sign-in heading', h60.indexOf('⚠️ ' + WARN) !== -1 && h60.indexOf('Sign-in') < h60.indexOf(WARN) && h60.indexOf('id="lockoutWarn"') !== -1);
    render(signIn('1439'));
    t.ok(label + ': 1439 still warns, with its own number', view.innerHTML.indexOf('Wrong-PIN lockout is 1439 minutes.') !== -1);
    render(signIn('1440'));
    t.ok(label + ': saving 1440 clears it', view.innerHTML.indexOf('lockoutWarn') === -1);
    render(signIn('2880'));
    t.ok(label + ': more than a day: no warning', view.innerHTML.indexOf('lockoutWarn') === -1);
    render(signIn(null));
    t.ok(label + ': blank (the default, 1440): no warning, and "default: 1440" shown', view.innerHTML.indexOf('lockoutWarn') === -1 && view.innerHTML.indexOf('default: 1440') !== -1);
    t.ok(label + ': no var in it, no scriptlet opener', !/\bvar\b/.test(H.fnSource(js, 'lockoutWarnHTML_')) && H.fnSource(js, 'lockoutWarnHTML_').indexOf('<' + '?') === -1);
  }

  t.section('Deterministic');
  t.ok('building twice gives the same bytes', buildUi({ write: false }) === buildUi({ write: false }));

  // ── The two public templates (?v=recon, ?v=sales) ──────────
  // Built into ops/src/public/templates.generated.ts, a module the Worker imports (never a static
  // asset: that would be served raw, with the tag in it and no payload), each split at its one
  // payload tag. The Apps Script rule holds for the build too: one force-print tag, no other "<?".
  const { buildPublicTemplates, splitPublicTemplate, PAYLOAD_TAG } = await import(BUILD);
  const SOURCES = {
    recon: fs.readFileSync(path.join(H.SRC, 'Public.html'), 'utf8'),
    sales: fs.readFileSync(path.join(H.SRC, 'PublicSales.html'), 'utf8'),
  };
  const built = buildPublicTemplates({ write: false });
  ['recon', 'sales'].forEach(view => {
    const src = SOURCES[view];
    const tpl = built[view];
    t.section('Public template: ' + view);
    t.eq('the tag is the force-print form', PAYLOAD_TAG, '<?!= payload ?>');
    t.ok('the source has it exactly once', src.split(PAYLOAD_TAG).length === 2);
    t.ok('before + tag + after is the source, byte for byte', tpl.before + PAYLOAD_TAG + tpl.after === src);
    t.ok('no "<?" or "?>" is left in either half', [tpl.before, tpl.after].every(s => s.indexOf('<?') === -1 && s.indexOf('?>') === -1));
    t.ok('the payload is the value of var DATA', /var DATA = $/.test(tpl.before) && tpl.after.charAt(0) === ';');
    t.ok('inside the one inline script', /<script>[^<]*$/.test(tpl.before.slice(tpl.before.lastIndexOf('<script>'))) && /^[\s\S]*?<\/script>/.test(tpl.after));
    t.eq('one <script> in the page', (src.match(/<script\b/gi) || []).length, 1);
    t.ok('the module carries both halves as they are',
      built.module.indexOf(JSON.stringify(tpl.before).slice(1, -1)) !== -1 && built.module.indexOf(JSON.stringify(tpl.after).slice(1, -1)) !== -1);
    t.eq('and names its source', tpl.source, view === 'recon' ? 'src/Public.html' : 'src/PublicSales.html');

    t.section('Public template ' + view + ': the build fails loudly');
    const withSrc = s => () => buildPublicTemplates({ write: false, sources: { [view]: s } });
    t.throws('with another "<?" in a comment', withSrc(src.replace('<script>', '<script>\n// a scriptlet opens on <? even here')), '<?');
    t.throws('with the escaping form instead', withSrc(src.replace(PAYLOAD_TAG, '<?= payload ?>')), 'payload');
    t.throws('with the tag twice', withSrc(src.replace(PAYLOAD_TAG, PAYLOAD_TAG + '; var B = ' + PAYLOAD_TAG)), 'exactly one');
    t.throws('with no tag at all', withSrc(src.replace(PAYLOAD_TAG, '{}')), 'exactly one');
    t.throws('with a stray "?>"', withSrc(src.replace('</body>', '?></body>')), '?>');
    t.throws('with a script from elsewhere', withSrc(src.replace('</head>', '<script src="https://cdn.example.test/x.js"></script></head>')), 'script');
    t.throws('with a second inline script', withSrc(src.replace('</body>', '<script>var x = 1;</script></body>')), 'script');
    t.throws('with the tag outside the script', withSrc(src.replace('var DATA = ' + PAYLOAD_TAG + ';', 'var DATA = null;').replace('</body>', PAYLOAD_TAG + '</body>')), 'script');
    t.throws('with the tag not as the value of var DATA', withSrc(src.replace('var DATA = ' + PAYLOAD_TAG + ';', 'var DATA = (' + PAYLOAD_TAG + ');')), 'var DATA');
    t.throws('splitting directly works the same way', () => splitPublicTemplate('x.html', '<p><?= x ?></p>'), 'exactly one');
  });
  t.section('Public templates: deterministic');
  t.ok('building twice gives the same module', buildPublicTemplates({ write: false }).module === buildPublicTemplates({ write: false }).module);

  t.done();
})().catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exit(1); });
