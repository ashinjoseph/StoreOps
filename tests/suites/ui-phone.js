// ============================================================
//  ui-phone — the Operations app on a phone (card S3)
// ============================================================
//  The mobile review (Dec 5, measured at 320 and 390 wide) found: the Schedule's name column not staying in view; the
//  sign-in PIN shown in clear digits; every sheet closing on a stray tap with the figures typed in it lost; Save at the
//  end of a long scroll; a sheet title under the X; a viewport that forbids pinch zoom and fields under 16 px (iOS
//  zooms the page on focus); text under 12 px; buttons under 44 px. In the Operations app only: inside Apps Script the
//  page renders and behaves exactly as it did.
//  What runs here:
//   - the CSS of the card: every selector starts with html.ops-app; the sticky name column's cause is fixed (the grid
//     is as wide as its columns, because sticky is held inside the element it sits in); the PIN is masked; a sheet is
//     a column whose body scrolls and whose buttons stay put above the home bar on the dynamic viewport; no field
//     under 16 px; every class the page gives under 12 px of text is on the floor list;
//   - the page's own openSheet / closeSheet / requestCloseSheet_ over a small sheet, and the REAL missed-shift and
//     till-correction sheets: typed then a tap on the backdrop, the X, Cancel, Escape or Back asks "Discard what you
//     typed?" over the sheet; Keep editing keeps every value; Discard closes; an untouched sheet closes at once; a save
//     closes without asking; a body drawn again (a shape change, a preview) does not reset what the sheet opened with;
//     the in-place sign-in of card R3 returns to the same values;
//   - the PIN fields (sign-in page, in-place sign-in) and the viewport are changed at run time, in the Operations app
//     only; Apps Script's openSheet / closeSheet are the old code byte for byte.
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('The Operations app on a phone: names beside the schedule, the PIN hidden, a form not lost by a stray tap, Save in reach (card S3)');

const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'sheet-before-s3.txt'), 'utf8');
const FROZEN_SHEET = FROZEN.slice(FROZEN.indexOf('  function openSheet(opts) {'));
const slice = (js, a, b) => { const i = js.indexOf(a); const j = js.indexOf(b, i); return i === -1 || j === -1 ? null : js.slice(i, j); };
const tick = () => new Promise(r => setImmediate(r));

// ── CSS helpers ──
function rulesOf(css) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  (function walk(s) {
    let i = 0;
    while (i < s.length) {
      const open = s.indexOf('{', i);
      if (open < 0) break;
      const head = s.slice(i, open).trim();
      let d = 1, j = open + 1;
      while (j < s.length && d) { if (s[j] === '{') d++; else if (s[j] === '}') d--; j++; }
      const body = s.slice(open + 1, j - 1);
      if (head.startsWith('@')) { if (/^@(media|supports)/.test(head)) walk(body); } else out.push([head, body]);
      i = j;
    }
  })(css);
  return out;
}
// A selector list split at its top-level commas (a comma inside :is( ) or [ ] stays).
const splitSel = list => {
  const out = []; let d = 0, cur = '';
  for (const ch of list) {
    if (ch === '(' || ch === '[') d++; else if (ch === ')' || ch === ']') d--;
    if (ch === ',' && d === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};
const decl = (rules, selector, prop) => {
  const hit = rules.filter(r => splitSel(r[0]).indexOf(selector) !== -1);
  const vals = [];
  hit.forEach(r => { const re = new RegExp('(?:^|[;\\s])' + prop + '\\s*:\\s*([^;]+)', 'g'); let m; while ((m = re.exec(r[1]))) vals.push(m[1].trim()); });
  return vals;
};

const jobs = [];
const srcHtml = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'Index.html'), 'utf8');
const builtHtml = () => require('child_process').execFileSync(process.execPath, [path.join(__dirname, '..', '..', 'ops', 'tools', 'build-ui.mjs'), '--stdout'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

H.uiScripts().forEach(([label, js]) => {
  const html = /^src\//.test(label) ? srcHtml : builtHtml();
  jobs.push([label, async () => {
    t.section('Against ' + label);

    // ── 1. The CSS ──
    const block = slice(html, '  /* ── Operations app only (card S3)', '  /* end of card S3 */') || '';
    const rules = rulesOf(block);
    t.ok(label + ': the card\'s CSS is in the page', block.length > 2000 && rules.length > 30);
    const selectors = [];
    rules.forEach(r => splitSel(r[0]).forEach(s => selectors.push(s)));
    t.eq(label + ': every selector of the card starts with html.ops-app (Apps Script gets none of it)', selectors.filter(s => !/^html\.ops-app\b/.test(s)), []);

    // The sticky name column. position: sticky is held inside the box of the element it sits in; the grid was only as
    // wide as the screen while its columns ran on past it, so the names could not stay.
    {
      const stickyBase = /\.schedule-staff-cell \{[^}]*position: sticky; left: 0;/.test(html);
      t.ok(label + ': the name cell is position: sticky; left: 0 (as it was)', stickyBase);
      t.eq(label + ': the grid is at least as wide as its columns (so the sticky cell has room to stay): width max(100%, 740px)', decl(rules, 'html.ops-app .schedule-grid', 'width'), ['max(100%, 740px)']);
      const cols = decl(rules, 'html.ops-app .schedule-grid', 'grid-template-columns')[0] || '';
      t.ok(label + ': 96 px for the names and seven day columns of at least their share (96 + 7 x 92 = 740)', /^96px repeat\(7, minmax\(0, 1fr\)\)/.test(cols));
      t.ok(label + ': the scrolling side has a fading edge that moves with the content (gone at the end), and the name column an edge of its own',
        /local/.test((decl(rules, 'html.ops-app .schedule-scroll', 'background') || [''])[0]) && /box-shadow/.test((decl(rules, 'html.ops-app .schedule-staff-cell', 'box-shadow') || [''])[0] ? 'box-shadow' : ''));
      t.ok(label + ': names wrap and are not cut (no min-width of 110 px, anywhere-wrap)', decl(rules, 'html.ops-app .schedule-staff-cell', 'min-width')[0] === '0' && decl(rules, 'html.ops-app .schedule-staff-cell', 'overflow-wrap')[0] === 'anywhere');
    }

    // The PIN is masked.
    t.eq(label + ': the PIN field shows discs, not digits (-webkit-text-security)', decl(rules, 'html.ops-app .pin-hidden', '-webkit-text-security'), ['disc']);

    // A sheet is a column; the buttons stay.
    {
      t.eq(label + ': the sheet is a column that does not scroll as a whole', [decl(rules, 'html.ops-app .sheet', 'display')[0], decl(rules, 'html.ops-app .sheet', 'flex-direction')[0], decl(rules, 'html.ops-app .sheet', 'overflow')[0]], ['flex', 'column', 'hidden']);
      t.eq(label + ': its height follows the visible screen (dvh), with a vh fallback declared first', decl(rules, 'html.ops-app .sheet', 'max-height'), ['92vh', '92dvh']);
      t.ok(label + ': the body is the part that scrolls (and may shrink)', decl(rules, 'html.ops-app .sheet-body', 'overflow-y')[0] === 'auto' && decl(rules, 'html.ops-app .sheet-body', 'min-height')[0] === '0' && /^1 1 auto$/.test(decl(rules, 'html.ops-app .sheet-body', 'flex')[0] || ''));
      t.ok(label + ': the header and the action row do not shrink or scroll away', decl(rules, 'html.ops-app .sheet-actions', 'flex')[0] === '0 0 auto' && decl(rules, 'html.ops-app .sheet-header', 'flex')[0] === '0 0 auto');
      t.ok(label + ': the action row sits above the home bar (safe-area inset) and has an edge', /env\(safe-area-inset-bottom/.test(decl(rules, 'html.ops-app .sheet-actions', 'padding')[0] || '') && /rgba/.test(decl(rules, 'html.ops-app .sheet-actions', 'box-shadow')[0] || ''));
      t.ok(label + ': the title wraps and keeps clear of the X (room reserved on the right)', /^6[0-9]px$/.test(decl(rules, 'html.ops-app .sheet-header', 'padding-right')[0] || '') && decl(rules, 'html.ops-app .sheet-title', 'overflow-wrap')[0] === 'anywhere');
      t.eq(label + ': the X, the header buttons and the week arrows are 44 x 44', [
        decl(rules, 'html.ops-app .sheet-close', 'width')[0], decl(rules, 'html.ops-app .sheet-close', 'height')[0],
        decl(rules, 'html.ops-app .logout-btn', 'width')[0], decl(rules, 'html.ops-app .logout-btn', 'height')[0],
        decl(rules, 'html.ops-app .week-nav-btn', 'width')[0], decl(rules, 'html.ops-app .week-nav-btn', 'height')[0]], ['44px', '44px', '44px', '44px', '44px', '44px']);
      const minBtn = rules.filter(r => /^html\.ops-app :is\(button,/.test(r[0]) && /min-height: 44px/.test(r[1]));
      t.ok(label + ': every button has at least 44 x 44 of touch area', minBtn.length === 1 && /min-width: 44px/.test(minBtn[0][1]));
      t.eq(label + ': buttons beside each other are at least 8 px apart (the week bar, the segmented control, the approve / cancel pair, the reconcile tools; the two header buttons have the name between them)', [
        decl(rules, 'html.ops-app .week-nav', 'gap')[0], decl(rules, 'html.ops-app .seg', 'gap')[0], decl(rules, 'html.ops-app .proposed-actions', 'gap')[0], decl(rules, 'html.ops-app .recon-tools', 'gap')[0]], ['8px', '8px', '8px', '8px']);
    }

    // No zoom on focus: a field is at least 16 px; text is at least 12 px.
    {
      t.eq(label + ': inputs, selects and textareas are 16 px (iOS zooms the page when a smaller one is focused)', decl(rules, 'html.ops-app :is(input, select, textarea):not([type="checkbox"]):not([type="radio"])', 'font-size'), ['16px !important']);
      // Every selector the page gives less than 12 px of text is on the floor list, and the list says 12 px.
      const base = rulesOf(slice(html, '<style>', '</style>') || '').filter(r => !/html\.ops-app/.test(r[0]));
      const small = new Set();
      base.forEach(r => { const m = /font-size:\s*([0-9.]+)px/.exec(r[1]); if (m && parseFloat(m[1]) < 12) splitSel(r[0]).forEach(s => small.add(s)); });
      const floorRule = rules.filter(r => r[0].indexOf('html.ops-app .tab') !== -1);
      const floorSel = new Set(floorRule.length ? splitSel(floorRule[0][0]) : []);
      t.ok(label + ': there are classes with small text for the check to look at', small.size > 40);
      t.eq(label + ': every selector the page gives under 12 px of text is on the floor list', [...small].filter(s => !floorSel.has('html.ops-app ' + s)), []);
      t.ok(label + ': the floor list says 12px', floorRule.length === 1 && /font-size: 12px/.test(floorRule[0][1]));
      t.ok(label + ': text set small inline (font-size 9 to 11.5px in a style attribute) is raised too', rules.some(r => /\[style\*="font-size:11px"\]/.test(r[0]) && /font-size: 12px !important/.test(r[1])));
    }

    // ── 2. Apps Script: the sheet code is the old code ──
    const SHEET_OPS_LINES = ['    if (isOpsApp_()) opsSheetOpened_();\n', '    if (isOpsApp_()) opsSheetClosed_();\n'];
    {
      const cur = slice(js, '  function openSheet(opts) {', "  $('backdrop').onclick = closeSheet;\n") || '';
      const whole = cur + "  $('backdrop').onclick = closeSheet;\n";
      t.ok(label + ': openSheet and closeSheet each hold one Operations-only line', SHEET_OPS_LINES.every(l => whole.split(l).length === 2));
      t.eq(label + ': with those lines taken out, openSheet, closeSheet and the two wiring lines are the old code byte for byte', SHEET_OPS_LINES.reduce((s, l) => s.replace(l, ''), whole), FROZEN_SHEET);
    }

    // ── 3. The viewport and the PIN fields, at run time, in the Operations app only ──
    {
      const meta = '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">';
      t.ok(label + ': the page\'s own viewport tag is untouched (Apps Script keeps forbidding zoom)', (label.indexOf('src/') === 0 ? srcHtml : html).indexOf(meta) !== -1);
      const boot = slice(js, "  if (isOpsApp_()) { opsViewport_();", '\n') || '';
      t.ok(label + ': the viewport and the sign-in PIN are changed in one Operations-only line', /^  if \(isOpsApp_\(\)\) \{ opsViewport_\(\); opsHidePin_\(document\.getElementById\('loginPin'\)\); \}/.test(boot));
      const mk = (ops, css) => {
        const metaEl = { content: meta.replace(/.*content="([^"]*)".*/, '$1'), setAttribute(k, v) { if (k === 'content') metaEl.content = v; } };
        const attrs = {}; const classes = [];
        const pin = { setAttribute(k, v) { attrs[k] = v; }, classList: { add(c) { classes.push(c); } } };
        const w = { window: ops ? { STOREOPS_APP: 'ops' } : {}, document: { querySelector: s => (s === 'meta[name="viewport"]' ? metaEl : null) }, CSS: css };
        vm.createContext(w);
        vm.runInContext([H.fnSource(js, 'isOpsApp_'), H.fnSource(js, 'opsHidePin_'), H.fnSource(js, 'opsViewport_')].join('\n'), w);
        return { w, metaEl, pin, attrs, classes, run: () => { vm.runInContext("if (isOpsApp_()) { opsViewport_(); opsHidePin_(PIN); }", Object.assign(w, { PIN: pin })); } };
      };
      const ops = mk(true, { supports: () => true }); ops.run();
      t.eq(label + ': Operations app: the viewport lets the person zoom (no maximum-scale, no user-scalable=no)', ops.metaEl.content, 'width=device-width, initial-scale=1, viewport-fit=cover');
      t.eq(label + ': Operations app: the PIN field is text with discs (not tel: that showed the digits), the number pad, no autofill, no password manager', [ops.attrs.type, ops.attrs.inputmode, ops.attrs.autocomplete, ops.attrs['data-lpignore'], ops.attrs['data-1p-ignore'], ops.attrs['data-bwignore'], ops.attrs.autocorrect, ops.attrs.autocapitalize, ops.attrs.spellcheck, ops.classes], ['text', 'numeric', 'off', 'true', 'true', 'true', 'off', 'off', 'false', ['pin-hidden']]);
      const old = mk(false, { supports: () => true }); old.run();
      t.ok(label + ': Apps Script: the viewport and the PIN field are not touched', old.metaEl.content.indexOf('maximum-scale=1, user-scalable=no') !== -1 && Object.keys(old.attrs).length === 0 && old.classes.length === 0);
      const nocss = mk(true, { supports: () => false }); nocss.run();
      t.eq(label + ': Operations app, a browser that cannot mask text: the field is type=password (it hides, whatever else it does)', [nocss.attrs.type, nocss.attrs.inputmode], ['password', 'numeric']);
      const nocssObj = mk(true, undefined); nocssObj.run();
      t.eq(label + ': (and with no CSS object at all)', nocssObj.attrs.type, 'password');
      t.ok(label + ': the sign-in page\'s PIN box is as it was in the markup (Apps Script keeps type=tel); the in-place sign-in hides its own', /<input type="tel" inputmode="numeric" pattern="\[0-9\]\*" maxlength="8"\s+id="loginPin"/.test(html) && /opsHidePin_\(box\.querySelector\('#reauthPin'\)\)/.test(H.fnSource(js, 'signInAgainInPlace_')));
      const staff = H.fnSource(js, 'staffPinFieldsHTML_');
      t.ok(label + ': the Staff screen\'s set / reset PIN fields are type=password with the number pad, as they were', (staff.match(/type="password" inputmode="numeric" autocomplete="new-password"/g) || []).length === 2);
    }

    // ── 4. The sheet: a stray tap does not lose what was typed ──
    const NEEDED = ['esc', 'money', 'signedMoney_', 'moneyInput', 'compactMoney', 'dayParts', 'isOpsApp_', 'tillRowOffers_', 'tillRowControl_',
      'tillFigure_', 'tillCorrectionPreview_', 'tillCorrectionHTML_', 'tillCorrectionValues_', 'tillCorrectionInput_', 'tillCorrectionResultHTML_', 'commissionStaleNotes_', 'commissionFlagNotes_',
      'torontoWall_', 'torontoToday_', 'torontoInstant_', 'instantFromLocal_', 'missedShiftOffers_', 'missedShiftControl_', 'missedShiftShape_', 'missedShiftShapeFrom_', 'missedShiftFiguresHTML_', 'missedShiftHTML_',
      'missedShiftValues_', 'missedShiftInput_', 'missedClock_', 'missedShiftHoursText_', 'missedShiftSummaryHTML_', 'missedShiftResultHTML_', 'missedShiftDayBefore_', 'missedShiftPeopleFor_', 'managerMayFix_',
      'sheetIsOpen_', 'openSheet', 'closeSheet', 'sheetFields_', 'fieldValue_', 'fieldDrawn_', 'sheetSnapshot_', 'sheetChanged_', 'opsSheetOpened_', 'opsSheetClosed_', 'requestCloseSheet_', 'askDiscard_', 'sheetPushHistory_', 'sheetDropHistory_',
      'opsHidePin_', 'deviceTokensKept_', 'deviceTokenFor_', 'keepDeviceToken_'];
    const ASYNC = ['openTillCorrection_', 'openMissedShift_', 'scheduleRoles_', 'signInAgainInPlace_'];
    const wiring = slice(js, "  if (isOpsApp_()) {\n    $('sheetClose').onclick = requestCloseSheet_;", '\n  }\n') + '\n  }\n';
    t.ok(label + ': the Operations-only wiring of the X, the backdrop, the Cancel buttons, Escape and Back is found', /requestCloseSheet_/.test(wiring) && /popstate/.test(wiring) && /Escape/.test(wiring));
    const lifted = ['let sheetOpen_ = false;', 'let sheetBase_ = null;', 'let sheetHist_ = false;', 'let sheetHistSkip_ = 0;', 'let reauthPending_ = null;']
      .concat(NEEDED.map(n => H.fnSource(js, n)), ASYNC.map(n => { try { return 'async ' + H.fnSource(js, n); } catch (e) { return ''; } })).join('\n\n');

    // Fields of the sheet: what the page's fields are, from the markup, enough to compare: tagName, type, value and
    // what it was drawn with (the attribute), checked.
    const enrich = (htmlText, nodes) => {
      const tagRe = /<(input|select|textarea)\b([^>]*)>/g;
      let m;
      while ((m = tagRe.exec(htmlText))) {
        const idm = /\bid="([^"]+)"/.exec(m[2]);
        if (!idm || !nodes[idm[1]]) continue;
        const n = nodes[idm[1]];
        const tag = m[1].toUpperCase();
        n.tagName = tag;
        n.type = tag === 'SELECT' ? 'select-one' : tag === 'TEXTAREA' ? 'textarea' : ((/\btype="([^"]+)"/.exec(m[2]) || [])[1] || 'text');
        if (tag === 'SELECT') {
          const sel = /<select\b[^>]*\bid="[^"]+"[^>]*>([\s\S]*?)<\/select>/.exec(htmlText.slice(m.index)) || [];
          n.options = []; const optRe = /<option\b([^>]*)>/g; let o;
          while ((o = optRe.exec(sel[1] || ''))) n.options.push({ value: (/\bvalue="([^"]*)"/.exec(o[1]) || [])[1] || '', defaultSelected: /\bselected\b/.test(o[1]) });
          const pick = n.options.filter(x => x.defaultSelected)[0] || n.options[0];
          n.value = pick ? pick.value : '';
          n.defaultValue = n.value;
        } else {
          n.defaultValue = n.value;
        }
        n.checked = /\bchecked\b/.test(m[2]);
        n.defaultChecked = n.checked;
      }
    };

    function world(opts) {
      opts = opts || {};
      const nodes = {};
      let bodyIds = [], actionIds = [];
      let shown = false;
      const timers = [];
      const addAll = (h, track) => { const p = DOM.fromHTML(h); enrich(h, p.nodes); Object.keys(p.nodes).forEach(id => { nodes[id] = p.nodes[id]; track.push(id); }); return p; };
      const makeSheetBody = () => {
        const bodyEl = { scrollTop: 0, _h: '' };
        Object.defineProperty(bodyEl, 'innerHTML', { get: () => bodyEl._h, set: h => {
          bodyIds.forEach(id => { delete nodes[id]; }); bodyIds = []; bodyEl._h = h; addAll(h, bodyIds);
          // The missed-shift sheet draws its figures into #msFigures: a redraw takes the old ones out and puts new ones in, as the page's code does.
          const fig = nodes.msFigures;
          if (fig) {
            let figHtml = ''; let figIds = [];
            Object.defineProperty(fig, 'innerHTML', { get: () => figHtml, set: v => { figIds.forEach(id => { delete nodes[id]; }); figIds = []; figHtml = v; addAll(v, figIds); } });
          }
        } });
        return bodyEl;
      };
      const sheetBody = makeSheetBody();
      const sheetActions = { _h: '' };
      Object.defineProperty(sheetActions, 'innerHTML', { get: () => sheetActions._h, set: h => { actionIds.forEach(id => { delete nodes[id]; }); actionIds = []; sheetActions._h = h; addAll(h, actionIds); } });
      const classList = on => ({ add(c) { if (c === 'show') on(true); }, remove(c) { if (c === 'show') on(false); }, contains: c => c === 'show' && shown });
      const listeners = {};
      const sheetEl = { classList: classList(v => { shown = v; }), addEventListener(type, fn, cap) { (listeners['sheet:' + type] = listeners['sheet:' + type] || []).push([fn, cap]); },
        querySelectorAll: () => Object.keys(nodes).map(id => nodes[id]).filter(n => n.tagName === 'INPUT' || n.tagName === 'SELECT' || n.tagName === 'TEXTAREA') };
      const backdrop = { classList: classList(() => {}) };
      const sheetClose = {};
      const els = { sheet: sheetEl, sheetBody, sheetActions, sheetTitle: {}, sheetSubtitle: {}, backdrop, sheetClose };
      const body = { children: [], appendChild(n) { body.children.push(n); n._attached = true; } };
      const makeEl = () => {
        const n = { id: '', style: {}, _h: '', _dom: DOM.fromHTML(''), setAttribute() {}, addEventListener(type, fn) { (n._l = n._l || {})[type] = fn; },
          remove() { body.children = body.children.filter(x => x !== n); n._attached = false; }, querySelector(sel) { return n._dom.get(sel.replace(/^#/, '')); } };
        Object.defineProperty(n, 'innerHTML', { get: () => n._h, set: h => { n._h = h; n._dom = DOM.fromHTML(h); Object.keys(n._dom.nodes).forEach(id => { const f = n._dom.nodes[id]; f._attrs = {}; f.setAttribute = (k, v) => { f._attrs[k] = v; }; f.focus = () => { f._focused = true; }; }); } });
        return n;
      };
      const w = {
        console: { log() {}, error() {}, warn() {} }, Intl, Date, Math, Number, String, JSON, isNaN, Promise, parseFloat, Object, Array, Map, Error,
        window: opts.apps ? {} : { STOREOPS_APP: 'ops' },
        state: { token: 'tok', me: { staffId: 'S_001', name: 'Priya Nair', role: 'admin' }, salesData: null, cardSplit: { cstore: false, vape: true }, lotto: { enabled: true, expected: 500 } },
        TTL_REF: 1, calls: [], toasts: [], reloads: 0, timers, hist: { pushed: 0, backed: 0 }, docKeys: [], popHandlers: [], stored: {}, entered: 0,
        $: id => els[id] || nodes[id] || null,
        document: { body, createElement: makeEl, activeElement: null, getElementById: id => body.children.filter(c => c.id === id)[0] || null, querySelector: () => null, addEventListener(type, fn) { if (type === 'keydown') w.docKeys.push(fn); } },
        history: { pushState() { w.hist.pushed++; }, back() { w.hist.backed++; } },
        setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
        localStorage: { getItem: k => (k in w.stored ? w.stored[k] : null), setItem: (k, v) => { w.stored[k] = v; }, removeItem: k => { delete w.stored[k]; } },
        haptic() {}, toast: (m, k) => w.toasts.push([m, k]), handleRpcError: e => w.toasts.push([e.message, 'error']), loadSalesTab: () => { w.reloads++; }, enterApp: () => { w.entered++; },
        CSS: { supports: () => true },
        call: (method, ...args) => { w.calls.push([method].concat(args)); try { return Promise.resolve(opts.answer ? opts.answer(method, args) : {}); } catch (e) { return Promise.reject(e); } },
        cachedCall: (method, args) => w.call(method, ...args),
      };
      w.window.history = w.history;
      w.window.addEventListener = (type, fn) => { if (type === 'popstate') w.popHandlers.push(fn); };
      vm.createContext(w);
      vm.runInContext(lifted, w);
      // The page's own wiring: the base lines (as Apps Script has them), then the Operations-only block.
      vm.runInContext("$('sheetClose').onclick = closeSheet;\n$('backdrop').onclick = closeSheet;\n" + wiring, w);
      Object.assign(w, {
        els, nodes, shown: () => shown, sheetBody, listeners,
        flushTimers: () => { timers.splice(0).sort((a, b) => a.ms - b.ms).forEach(x => x.fn()); },   // by their delay: the 50 ms onShown, then the 60 ms look at the sheet
        overlay: id => body.children.filter(c => c.id === (id || 'discardAsk'))[0] || null,
        // (a keystroke reaches the sheet's capture listener before the field's own, as in a browser)
        type: (id, v) => { nodes[id].value = v; (listeners['sheet:input'] || []).forEach(([fn]) => fn({ target: nodes[id] })); DOM.fire(nodes[id], 'input'); },
        pick: (id, v) => { nodes[id].value = v; (listeners['sheet:change'] || []).forEach(([fn]) => fn({ target: nodes[id] })); DOM.fire(nodes[id], 'change'); },
        tap: which => {   // a tap on the backdrop, the X or a Cancel / Close button, as the page wires them
          if (which === 'backdrop') { els.backdrop.onclick(); return; }
          if (which === 'x') { els.sheetClose.onclick(); return; }
          // Cancel: the capture listener on the sheet first; if it does not stop the click the button's own onclick="closeSheet()" runs.
          let stopped = false;
          const btn = { closest: s => (s === 'button.sheet-cancel' ? btn : null), getAttribute: a => (a === 'onclick' ? 'closeSheet()' : null) };
          (listeners['sheet:click'] || []).forEach(([fn]) => fn({ target: btn, stopPropagation() { stopped = true; } }));
          if (!stopped) vm.runInContext('closeSheet()', w);
        },
        key: k => { w.docKeys.forEach(fn => fn({ key: k })); },
        back: () => { w.popHandlers.forEach(fn => fn()); },
        fn: name => vm.runInContext(name, w),
      });
      return w;
    }
    const asked = w => !!w.overlay();

    // ── 4a. A small sheet, every way of dismissing it ──
    {
      const FORM = '<div class="sheet-field"><label>Amount</label><input type="text" id="amt" value=""></div>' +
        '<div class="sheet-field"><label>Who</label><select id="who"><option value="a">Ann</option><option value="b" selected>Bea</option></select></div>' +
        '<div class="sheet-field"><label>Note</label><textarea id="note"></textarea></div>' +
        '<label><input type="checkbox" id="chk"> Tick</label>';
      const open = w => { w.fn('openSheet')({ title: 'A form', subtitle: '', bodyHTML: FORM, actionsHTML: '<button class="sheet-cancel" onclick="closeSheet()">Cancel</button><button class="sheet-submit" id="go">Save</button>' }); w.flushTimers(); };

      for (const how of ['backdrop', 'x', 'cancel']) {
        const w = world(); open(w);
        w.tap(how === 'cancel' ? 'cancel' : how);
        t.ok(label + ': ' + how + ' on a sheet nobody typed in: closes at once, no question', !w.shown() && !asked(w));
      }
      for (const how of ['backdrop', 'x', 'cancel']) {
        const w = world(); open(w);
        w.type('amt', '125.50');
        w.tap(how);
        t.ok(label + ': typed, then ' + how + ': the question is asked over the sheet, and the sheet is still there', w.shown() && asked(w));
        const o = w.overlay();
        t.ok(label + ': it says "Discard what you typed?" with Keep editing and Discard, and Keep editing has the focus', /Discard what you typed\?/.test(o.innerHTML) && />Keep editing</.test(o.innerHTML) && />Discard</.test(o.innerHTML) && o._dom.get('discardKeep')._focused === true || (w.flushTimers(), o._dom.get('discardKeep')._focused === true));
        o._dom.get('discardKeep').onclick();
        t.ok(label + ': Keep editing: the question goes, the sheet stays, the value is as typed', !asked(w) && w.shown() && w.nodes.amt.value === '125.50');
        w.tap(how);
        w.overlay()._dom.get('discardGo').onclick();
        t.ok(label + ': Discard: the question goes and the sheet closes', !asked(w) && !w.shown());
      }
      // Each kind of field counts.
      for (const [id, v, what] of [['who', 'a', 'a select'], ['note', 'hello', 'a textarea'], ['chk', true, 'a checkbox']]) {
        const w = world(); open(w);
        if (id === 'chk') w.nodes.chk.checked = true; else w.nodes[id].value = v;
        w.tap('backdrop');
        t.ok(label + ': a changed ' + what + ' is something typed', asked(w));
      }
      // What the sheet's own code sets right after it opens (onShown, at 50 ms) is what it opened with; what a person types is not.
      {
        const w = world();
        w.fn('openSheet')({ title: 'F', subtitle: '', bodyHTML: '<input type="text" id="amt" value="">', actionsHTML: '', onShown: () => { w.nodes.amt.value = '100'; } });
        w.flushTimers();   // onShown sets 100 (50 ms); then the 60 ms look at the sheet
        w.tap('backdrop');
        t.ok(label + ': a value the sheet\'s own code sets as it opens (onShown) is what it opened with: no question', !w.shown() && !asked(w));
        const q = world(); open(q);
        q.type('amt', '7');   // typed before the 60 ms look at the sheet
        q.flushTimers();
        q.tap('backdrop');
        t.ok(label + ': a figure typed in the first 60 ms is a figure typed: the look at the sheet does not take it as what the sheet opened with', q.shown() && asked(q));
      }
      // Typed and then put back is nothing typed.
      {
        const w = world(); open(w);
        w.type('amt', '5'); w.type('amt', '');
        w.tap('backdrop');
        t.ok(label + ': a field typed in and emptied again is as it opened: no question', !asked(w) && !w.shown());
      }
      // Escape and Back.
      {
        const w = world(); open(w);
        t.eq(label + ': opening a sheet adds one history entry (so Back closes the sheet and does not leave the page)', w.hist.pushed, 1);
        w.key('Escape');
        t.ok(label + ': Escape on an untouched sheet closes it, and takes its history entry back', !w.shown() && w.hist.backed === 1);
        const x = world(); open(x);
        x.type('amt', '9'); x.key('Escape');
        t.ok(label + ': Escape on a typed sheet asks', x.shown() && asked(x));
        x.key('Escape');
        t.ok(label + ': Escape on the question is Keep editing', x.shown() && !asked(x) && x.nodes.amt.value === '9');
        const b = world(); open(b);
        b.back();
        t.ok(label + ': Back on an untouched sheet closes it (no second history step: the entry is already used)', !b.shown() && b.hist.backed === 0);
        const c = world(); open(c);
        c.type('amt', '9'); c.back();
        t.ok(label + ': Back on a typed sheet asks, keeps the sheet, and puts its history entry back so the next Back asks again', c.shown() && asked(c) && c.hist.pushed === 2);
        c.overlay()._dom.get('discardGo').onclick();
        t.ok(label + ': then Discard closes it and takes that entry back', !c.shown() && c.hist.backed === 1);
      }
      // A save closes without asking: the sheet's own code calls closeSheet().
      {
        const w = world(); open(w);
        w.type('amt', '125.50');
        w.fn('closeSheet')();
        t.ok(label + ': a successful save (closeSheet() called by the sheet\'s own code) closes a typed sheet without asking', !w.shown() && !asked(w));
        w.fn('openSheet')({ title: 'Done', subtitle: '', bodyHTML: '<div>Saved.</div>', actionsHTML: '<button class="sheet-submit" onclick="closeSheet()">Done</button>' });
        w.tap('backdrop');
        t.ok(label + ': and the next sheet starts fresh: its first tap on the backdrop closes it', !w.shown() && !asked(w));
      }
      // A question left open does not outlive the sheet.
      {
        const w = world(); open(w);
        w.type('amt', '1'); w.tap('backdrop');
        w.fn('closeSheet')();
        t.ok(label + ': if the sheet is closed by its own code while the question is up (a save lands), the question goes with it', !asked(w) && !w.shown());
      }
      // A money field tapped (cleared on focus) and not typed in is not a change once it loses focus.
      {
        const w = world(); open(w);
        const a = w.nodes.amt; a.value = '0'; a.defaultValue = '0';
        w.fn('openSheet')({ title: 'Money', subtitle: '', bodyHTML: '<input type="text" id="mon" value="0">', actionsHTML: '' }); w.flushTimers();
        const mon = w.nodes.mon;
        mon.value = '';   // the page's focus handler clears a 0 so typing replaces it
        w.document.activeElement = { blur() { mon.value = '0'; } };   // ... and its blur handler puts it back
        w.tap('backdrop');
        t.ok(label + ': a money field that was only tapped (cleared on focus) is put back by the blur before the check: no question', !w.shown() && !asked(w));
      }
      // Apps Script: no question, nothing added.
      {
        const w = world({ apps: true }); open(w);
        w.type('amt', '125.50');
        w.tap('backdrop');
        t.ok(label + ': Apps Script: a tap on the backdrop closes a typed sheet at once, as it always did', !w.shown() && !asked(w) && w.hist.pushed === 0);
        w.fn('openSheet')({ title: 'x', subtitle: '', bodyHTML: FORM, actionsHTML: '' });
        w.type('amt', '9'); w.tap('x');
        t.ok(label + ': Apps Script: and the X', !w.shown() && !asked(w));
        t.ok(label + ': Apps Script: the page adds no keyboard, history or Cancel handler', w.docKeys.length === 0 && w.popHandlers.length === 0 && !(w.listeners['sheet:click'] || []).length);
      }
    }

    // ── 4b. The real sheets: a body drawn again does not reset what the sheet opened with ──
    {
      const PEOPLE = [{ staffId: 'S_004', name: 'Dara Vance', active: true }];
      const answerOf = (o) => Object.assign({ variance: 0, varianceStatus: 'OK', cashRemoved: 1150, total: 1650, session: { company: 'vape', staffName: 'Dara Vance', date: '2026-09-12', startTime: '2026-09-12T13:00:00.000Z', endTime: '2026-09-12T21:00:00.000Z' }, changed: [] }, o || {});
      // The missed-shift sheet: figures redraw when the till or the day's shape changes; the preview redraws its summary.
      {
        const w = world({ answer: (m, args) => {
          if (m === 'rpcGetStaffDirectory') return PEOPLE;
          if (m === 'rpcPreviewMissedShift') {
            if ('cardTotalSales' in args[1]) throw new Error('On 2026-08-20 the cstore till reports credit and debit: send credit and debit.');
            return answerOf();
          }
          return answerOf();
        } });
        w.state.me.role = 'admin';
        await w.fn('openMissedShift_')('2026-08-20');
        w.flushTimers();
        t.ok(label + ': the real missed-shift sheet opens (loading, then the form)', !!w.nodes.msSave && w.nodes.msDate.value === '2026-08-20');
        w.tap('backdrop');
        t.ok(label + ': missed-shift sheet, nothing typed: closes at once (the figures it draws itself are not "typed")', !w.shown() && !asked(w));
        await w.fn('openMissedShift_')('2026-08-20'); w.flushTimers();
        w.type('msCash', '1150');
        // (only the figure is typed before the redraw: it is the one field the redraw replaces, so it alone holds the question open)
        // The preview runs; the server names credit and debit, so the sheet draws its figures again in that shape and puts the typed ones back.
        w.timers.splice(0).forEach(x => x.fn()); await tick(); await tick();
        t.ok(label + ': the figures were drawn again (cstore had one card total; the server named credit and debit)', !!w.nodes.msCredit && !w.nodes.msCard && w.nodes.msCash.value === '1150');
        w.tap('backdrop');
        t.ok(label + ': missed-shift sheet, figures typed and the body drawn again since: the question is still asked (the redraw did not reset what the sheet opened with)', w.shown() && asked(w));
        w.overlay()._dom.get('discardKeep').onclick();
        w.type('msReason', 'Worked it');
        t.ok(label + ': Keep editing: the typed figure is still there, and the reason can be typed after it', w.nodes.msCash.value === '1150' && w.nodes.msReason.value === 'Worked it' && w.shown());
        // A figure typed into a field that exists only after the redraw (credit) is typed too.
        const w2 = world({ answer: (m, args) => (m === 'rpcGetStaffDirectory' ? PEOPLE : answerOf()) });
        w2.state.me.role = 'admin';
        await w2.fn('openMissedShift_')('2026-09-12'); w2.flushTimers();
        w2.pick('msCompany', 'vape');
        w2.timers.splice(0);
        w2.nodes.msCompany.value = 'cstore';   // back to what the sheet opened with
        w2.tap('backdrop');
        t.ok(label + ': a till chosen and chosen back is as it opened: no question (the redraw in between is not a change)', !w2.shown() && !asked(w2));
        await w2.fn('openMissedShift_')('2026-09-12'); w2.flushTimers();
        w2.pick('msCompany', 'vape');
        w2.type('msCredit', '300');
        w2.tap('x');
        t.ok(label + ': a figure typed into a field that was drawn after the sheet opened counts too', asked(w2));
        // A save closes it without asking.
        w2.overlay()._dom.get('discardKeep').onclick();
        w2.nodes.msStaff.value = 'S_004'; w2.type('msReason', 'Worked it');
        DOM.fire(w2.nodes.msSave, 'click');
        await tick(); await tick();
        const dones = w2.calls.filter(c => c[0] === 'rpcEnterMissedShift');
        t.ok(label + ': Save sends the shift and shows the result sheet, which has nothing to lose: the X closes it at once', dones.length === 1 && w2.shown());
        w2.tap('x');
        t.ok(label + ': after the save the result sheet closes without a question', !w2.shown() && !asked(w2));
      }
      // The till-correction sheet.
      {
        const D = { session: { sessionId: 'VAP-20260912-S_004', company: 'vape', staffId: 'S_004', staffName: 'Dara Vance', date: '2026-09-12', status: 'closed', openingFloat: 100, closingCashCounted: 1520, expectedCash: 1250, closingVariance: 270, varianceStatus: 'investigate', cashRemovedAtClose: 1420, cashLeftInTill: 100, notes: null },
          sales: { salesId: 'VAP-20260912-S_004', cashSales: 1150, creditCardSales: 300, debitCardSales: 200, cardTotalSales: null, cashbackPaid: 0, hstCollected: 0, bottleDeposit: 0, roundOff: 0, miscCashSales: 0, miscCreditSales: 0, miscDebitSales: 0, miscCardSales: null, miscNotes: null, total: 1650 },
          cardShape: 'split', dateShape: 'split', handedOver: 0, reconciled: false, commissionRunsTouched: [], lotto: null, canCorrect: true, blockedBy: null };
        const w = world({ answer: (m) => (m === 'rpcGetTillCorrection' ? D : { changed: [{ field: 'cashSales' }], varianceBefore: 270, varianceAfter: 0, cashRemovedBefore: 1420, cashRemovedAfter: 1150, totalBefore: 1650, totalAfter: 1650 }) });
        await w.fn('openTillCorrection_')('VAP-20260912-S_004'); w.flushTimers();
        t.ok(label + ': the real till-correction sheet opens with the close\'s figures', !!w.nodes.tcSave && w.nodes.tcCount.value === '1520');
        w.tap('backdrop');
        t.ok(label + ': till-correction sheet, nothing typed: closes at once (the summary it draws as it opens is not "typed")', !w.shown() && !asked(w));
        await w.fn('openTillCorrection_')('VAP-20260912-S_004'); w.flushTimers();
        w.type('tcCount', '1250');   // its own input handler redraws the summary on every keystroke
        w.type('tcReason', 'Count typed as 1,520.00; it was 1,250.00');
        w.tap('backdrop');
        t.ok(label + ': till-correction sheet, typed (the summary has been redrawn since): the question is asked', w.shown() && asked(w));
        w.overlay()._dom.get('discardKeep').onclick();
        t.ok(label + ': Keep editing: both values are still there', w.nodes.tcCount.value === '1250' && w.nodes.tcReason.value.indexOf('1,250.00') !== -1);
        DOM.fire(w.nodes.tcSave, 'click');
        await tick(); await tick();
        t.ok(label + ': Save sends the correction, and the result sheet closes without a question', w.calls.filter(c => c[0] === 'rpcCorrectTillSession').length === 1 && (w.tap('backdrop'), !w.shown() && !asked(w)));
      }
    }

    // ── 4c. Card R3: the in-place sign-in returns to the same values ──
    {
      const SAME = { success: true, token: 'tok2', staffId: 'S_001', name: 'Priya Nair', role: 'admin' };
      const STAFF = { success: true, staff: [{ name: 'Priya Nair' }, { name: 'Sam Patel' }] };
      const mkw = login => world({ answer: (m) => (m === 'rpcGetActiveStaffForLogin' ? STAFF : m === 'rpcLogin' ? login : {}) });
      const w = mkw(SAME);
      w.fn('openSheet')({ title: 'A form', subtitle: '', bodyHTML: '<input type="text" id="amt" value=""><input type="text" id="reason" value="">', actionsHTML: '<button class="sheet-cancel" onclick="closeSheet()">Cancel</button>' }); w.flushTimers();
      w.type('amt', '125.50'); w.type('reason', 'because');
      const p = w.fn('signInAgainInPlace_')({ staffId: 'S_001', name: 'Priya Nair' });
      await tick();
      const o = w.overlay('reauth');
      t.ok(label + ': the in-place sign-in is over the sheet (a different element from the question)', !!o && w.shown() && !!o._dom.get('reauthPin') && o.id === 'reauth');
      const pa = o._dom.get('reauthPin')._attrs;
      t.eq(label + ': and its PIN box is hidden, with the number pad and no autofill', [pa.type, pa.inputmode, pa.autocomplete, pa['data-1p-ignore']], ['text', 'numeric', 'off', 'true']);
      o._dom.get('reauthPin').value = '1111';
      await o._dom.get('reauthGo').onclick();
      const token = await p;
      t.eq(label + ': the same person signs in again: the sheet is still open, the values are as typed, the new token is returned', [token, w.shown(), w.nodes.amt.value, w.nodes.reason.value], ['tok2', true, '125.50', 'because']);
      w.tap('backdrop');
      t.ok(label + ': and the sheet is still known to hold something typed: a tap on the backdrop asks', asked(w));
      w.key('Escape');
      t.ok(label + ': (Escape on the question keeps it)', !asked(w) && w.shown());
      // A different person: the sheet is closed without a question and its values are not kept.
      const w3 = mkw({ success: true, token: 'tokS', staffId: 'S_005', name: 'Sam Patel', role: 'employee' });
      w3.fn('openSheet')({ title: 'A form', subtitle: '', bodyHTML: '<input type="text" id="amt" value="">', actionsHTML: '' }); w3.flushTimers();
      w3.type('amt', '9');
      const p3 = w3.fn('signInAgainInPlace_')({ staffId: 'S_001', name: 'Priya Nair' }).catch(e => e);
      await tick();
      const o3 = w3.overlay('reauth');
      o3._dom.get('reauthPin').value = '5555'; o3._dom.get('reauthName').value = 'Sam Patel';
      await o3._dom.get('reauthGo').onclick();
      await p3;
      t.ok(label + ': a different person signs in: the sheet closes with no question (it is not theirs to keep)', !w3.shown() && !asked(w3) && w3.entered === 1);
      // The sign-in form's own PIN field is hidden by the page's helper.
      t.ok(label + ': the in-place sign-in form is the one the helper hides: its PIN box is #reauthPin', /id="reauthPin"/.test(H.fnSource(js, 'signInAgainInPlace_')));
    }
  }]);
});

(async () => {
  for (const [label, job] of jobs) {
    try { await job(); } catch (e) { t.ok(label + ': ran without throwing — ' + (e && e.stack || e), false); }
  }
  t.done();
})();
