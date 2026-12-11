// ============================================================
//  ui-schedule-phone — the Schedule screen on a phone, in the Operations app (card K6)
// ============================================================
//  The day after the Operations app went live the owner said the schedule screen was difficult to operate. Measured
//  on an iPhone at 390 CSS px: a flag ran out of its day into the next, a time was cut by the screen's edge, today
//  was off to the right, three days and a sliver of a fourth showed, and the names took a quarter of the width.
//  What runs here (no browser: the measured browser check is a script kept outside the repository, see the card):
//   - the CSS of the card: every selector under html.ops-app; whole days only (the number of days to the screen is
//     worked out from the rules, for every width from 320 to 1400, and must keep a day at least 88 px wide and be the
//     most that does); scrolling snaps to days, and a stop lands beside the names; a cell is 44 px or more high; no
//     text under 12 px; text wraps inside its cell;
//   - the page: Apps Script's grid is byte for byte the frozen copy (_lib/schedule-grid-before-k6.txt, commit
//     8892085) for every role and for weeks in the past and this one, and runs no extra statement; in the Operations
//     app the grid is the frozen one but for the differ flag's words and a line saying the days scroll; the same
//     cells are tappable, for the same roles, doing the same thing; a week opens with today's column beside the
//     names (the last whole run when today is near the end), another week at its Monday, and the code is behind
//     isOpsApp_().
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('The Schedule on a phone: whole days, nothing out of its cell, today in view (card K6)');

const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'schedule-grid-before-k6.txt'), 'utf8');
const slice = (js, a, b) => { const i = js.indexOf(a); const j = js.indexOf(b, i); return i === -1 || j === -1 ? null : js.slice(i, j); };

// ── CSS helpers (the same as ui-phone.js, which also walks @container here) ──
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
      if (head.startsWith('@')) { if (/^@(media|supports|container)/.test(head)) walk(body); } else out.push([head, body]);
      i = j;
    }
  })(css);
  return out;
}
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

const NEEDED = ['esc', 'isOpsApp_', 'scheduleStillOpen_', 'torontoToday_', 'torontoWall_', 'mondayOf', 'isoDate', 'addDays', 'todayMidnight', 'dayDate_', 'scheduleShowToday_', 'renderScheduleTab'];
const ROLES = ['admin', 'manager', 'employee', 'payroll_admin'];
const HOSTILE = '<img src=x onerror="alert(1)">';

H.uiScripts().forEach(([label, js]) => {
  const html = /^src\//.test(label) ? srcHtml : builtHtml();
  jobs.push([label, async () => {
    t.section('Against ' + label);

    // ── 1. The CSS ──
    const block = slice(html, '  /* ── Operations app only (card K6)', '  /* end of card K6 */') || '';
    const rules = rulesOf(block);
    t.ok(label + ': the card\'s CSS is in the page', block.length > 1500 && rules.length > 12);
    const selectors = [];
    rules.forEach(r => splitSel(r[0]).forEach(s => selectors.push(s)));
    t.eq(label + ': every selector of the card starts with html.ops-app (Apps Script gets none of it)', selectors.filter(s => !/^html\.ops-app\b/.test(s)), []);
    t.ok(label + ': the card\'s @container, @supports and @media rules are walked too (their selectors are in the list above)', selectors.indexOf('html.ops-app .sched-swipe') !== -1 && selectors.filter(s => s === 'html.ops-app .schedule-grid').length >= 7);

    // Whole days. The scroll box is a size container, the name column a fixed width and the days share the rest in N
    // equal columns, N from the container's width. Work N out from the rules for every phone and some wider screens.
    {
      const nw = Number((/--sched-nw:\s*(\d+)px/.exec(block) || [])[1]);
      const baseN = Number((/--sched-n:\s*(\d+)\s*;/.exec(block) || [])[1]);
      const ladder = []; const re = /@container \(min-width: (\d+)px\) \{[^{}]*\{\s*--sched-n:\s*(\d+)\s*;/g; let m;
      while ((m = re.exec(block))) ladder.push([Number(m[1]), Number(m[2])]);
      ladder.sort((a, b) => a[0] - b[0]);
      t.eq(label + ': the name column is 64 px (as narrow as the longest fixture name allows on two lines), and the stop after a swipe leaves room for it', [nw, decl(rules, 'html.ops-app .schedule-scroll', 'scroll-padding-left')[0]], [64, '64px']);
      t.eq(label + ': the ladder: 2 days to the screen by default, then 3 from 328 px, 4 from 416, 5 from 504, 6 from 592 and all 7 from 680', [baseN, ladder], [2, [[328, 3], [416, 4], [504, 5], [592, 6], [680, 7]]]);
      const daysAt = w => { const cw = w - 32; let n = baseN; ladder.forEach(([min, v]) => { if (cw >= min) n = v; }); return { cw, n, dw: (cw - nw) / n }; };
      const bad = []; const notMost = [];
      for (let w = 320; w <= 1400; w++) {
        const d = daysAt(w);
        if (!(d.n >= 2 && d.n <= 7) || d.dw < 88) bad.push([w, d.n, d.dw]);
        if (d.n < 7 && (d.cw - nw) / (d.n + 1) >= 88) notMost.push([w, d.n]);
      }
      t.eq(label + ': at every width from 320 to 1400 a day is at least 88 px wide (what SCHEDULED and 09:00–23:00 need at 12 px)', bad, []);
      t.eq(label + ': ...and N is the most that keeps it so (no wasted width)', notMost, []);
      t.eq(label + ': 320 wide shows 2 whole days; 360, 375, 390 and 430 show 3; a wide screen shows all 7', [320, 360, 375, 390, 430, 1024].map(w => daysAt(w).n), [2, 3, 3, 3, 3, 7]);
      t.ok(label + ': the days share what the names leave of the box: (100cqw - name column) / N, so the names and N days fill the box exactly (no cut column)',
        /@supports \(width: 1cqw\) \{\s*html\.ops-app \.schedule-grid \{ --sched-dw: calc\(\(100cqw - var\(--sched-nw\)\) \/ var\(--sched-n\)\); \}/.test(block));
      t.eq(label + ': the grid is as wide as its columns (so the sticky name column has room to stay) and its columns are those', [decl(rules, 'html.ops-app .schedule-grid', 'width')[0], decl(rules, 'html.ops-app .schedule-grid', 'grid-template-columns')[0]],
        ['calc(var(--sched-nw) + 7 * var(--sched-dw))', 'var(--sched-nw) repeat(7, var(--sched-dw)) !important']);
      t.eq(label + ': the scroll box is a size container that snaps sideways, and holds a stop (the fading edge stays)', [decl(rules, 'html.ops-app .schedule-scroll', 'container-type')[0], decl(rules, 'html.ops-app .schedule-scroll', 'scroll-snap-type')[0], /local/.test((decl(rules, 'html.ops-app .schedule-scroll', 'background') || [''])[0])], ['inline-size', 'x mandatory', true]);
      t.eq(label + ': every day\'s head and cell is a stop (start); the names are not', [decl(rules, 'html.ops-app .schedule-grid > .schedule-head', 'scroll-snap-align')[0], decl(rules, 'html.ops-app .schedule-grid > .schedule-cell', 'scroll-snap-align')[0], decl(rules, 'html.ops-app .schedule-grid > .schedule-staff-cell', 'scroll-snap-align')[0]], ['start', 'start', 'none']);
    }

    // Inside the cell.
    {
      t.eq(label + ': a cell is at least 44 px high (the whole cell is the tap target)', decl(rules, 'html.ops-app .schedule-grid > .schedule-cell', 'min-height'), ['44px']);
      t.eq(label + ': the names are not cut and stay beside the days (sticky as before; wraps anywhere; an edge of its own)', [decl(rules, 'html.ops-app .schedule-grid > .schedule-staff-cell', 'overflow-wrap')[0], /box-shadow|rgba/.test((decl(rules, 'html.ops-app .schedule-grid > .schedule-staff-cell', 'box-shadow') || [''])[0])], ['anywhere', true]);
      t.eq(label + ': text in a cell wraps inside it (anywhere) and never past its width', [decl(rules, 'html.ops-app .schedule-cell > div', 'overflow-wrap')[0], decl(rules, 'html.ops-app .schedule-cell > div', 'max-width')[0]], ['anywhere', '100%']);
      t.eq(label + ': a status pill may wrap (IN / PROGRESS) rather than run on, and has no letter spacing to make it wider', [decl(rules, 'html.ops-app .sched-status', 'white-space')[0], decl(rules, 'html.ops-app .sched-status', 'letter-spacing')[0]], ['normal', '0']);
      const sizes = []; rules.forEach(r => { const re = /font-size:\s*([0-9.]+)px/g; let m; while ((m = re.exec(r[1]))) sizes.push([r[0], Number(m[1])]); });
      t.ok(label + ': the card sets text sizes and none is under 12 px', sizes.length >= 3 && sizes.every(([, n]) => n >= 12));
      t.ok(label + ': no height or min-height in the card is under 44 px (the head, with no tap, is not one)', rules.every(r => { const re = /(?:^|[;\s])(?:min-)?height:\s*([0-9.]+)px/g; let m; while ((m = re.exec(r[1]))) { if (Number(m[1]) < 44) return false; } return true; }));
      t.ok(label + ': the "swipe" line is not shown unless the days do not fit (below 712 px of screen), and is 12 px', decl(rules, 'html.ops-app .sched-swipe', 'display').join() === 'none,block' && /@media \(max-width: 711px\) \{ html\.ops-app \.sched-swipe \{ display: block; \}/.test(block) && decl(rules, 'html.ops-app .sched-swipe', 'font-size')[0] === '12px');
    }

    // ── 2. The page ──
    const clock = new Date();
    function world(o) {
      const calls = []; const edits = []; const clicks = [];
      let viewHTML = ''; let dom = DOM.fromHTML('');
      const layout = o.layout || null; // { nameW, dayW, boxLeft, scrollWidth, clientWidth }
      const box = { scrollLeft: 0, get scrollWidth() { return layout ? layout.scrollWidth : 0; }, get clientWidth() { return layout ? layout.clientWidth : 0; }, getBoundingClientRect: () => ({ left: layout ? layout.boxLeft : 0 }) };
      const names = { getBoundingClientRect: () => ({ width: layout ? layout.nameW : 0 }) };
      const cells = () => { const out = []; const re = /<div class="schedule-cell[^"]*" data-staff-id="([^"]*)" data-date="([^"]*)">/g; let m; while ((m = re.exec(viewHTML))) { const c = { dataset: { staffId: m[1].replace(/&[a-z#0-9]+;/g, '?'), date: m[2] } }; out.push(c); } return out; };
      let wired = [];
      const view = {
        get innerHTML() { return viewHTML; },
        set innerHTML(h) { viewHTML = h; dom = DOM.fromHTML(h); },
        querySelectorAll: sel => { if (sel === '.schedule-cell') { wired = cells(); return wired; } return []; },
        querySelector: sel => {
          calls.push(sel);
          if (!layout) return null;
          if (sel === '.schedule-scroll') return box;
          if (sel === '.schedule-staff-cell') return names;
          if (sel === '.schedule-head.schedule-today') {
            const m = /<div class="schedule-head schedule-today">([A-Za-z]+)/.exec(viewHTML);
            if (!m) return null;
            const idx = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(m[1]);
            return { getBoundingClientRect: () => ({ left: layout.boxLeft + layout.nameW + idx * layout.dayW - box.scrollLeft }) };
          }
          return null;
        },
      };
      const w = {
        console: { log() {}, error() {}, warn() {} }, Intl, Date, Math, Number, String, JSON, isNaN, Promise,
        window: o.ops ? { STOREOPS_APP: 'ops' } : {},
        state: { token: 'tok', me: { role: o.role, staffId: 'S_ME' } },
        $: id => (id === 'view-schedule' ? view : dom.$(id)),
        haptic: () => {}, loadScheduleTab: () => {},
        editScheduleCell: (s, d) => { edits.push([s, d]); },
        calls, edits, clicks, view: () => viewHTML, box, wired: () => wired,
      };
      vm.createContext(w);
      vm.runInContext(NEEDED.map(n => H.fnSource(js, n)).join('\n\n'), w);
      if (o.frozen) vm.runInContext(FROZEN, w);
      return w;
    }
    const fn = (w, name) => vm.runInContext(name, w);

    // A week with every state a cell can be in, for this week and for last week (every day of it is in the past).
    const probe = world({ role: 'admin', ops: true });
    const monday = fn(probe, 'isoDate')(fn(probe, 'mondayOf')(fn(probe, 'todayMidnight')()));
    const plus = (d, n) => { const x = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)); return x.toISOString().slice(0, 10); };
    const STAFF = [['S_1', 'Maya Chen'], ['S_2', 'Daniel Okafor'], ['S_3', 'Jordan Reyes'], ['S_4', 'Sam Patel'], ['S_5', 'Priya Nair'], ['S_6', HOSTILE]];
    const mk = (staffId, date, status, o) => Object.assign({ staffId, date, attendanceId: 'A_' + staffId + date, status, scheduledStart: '', scheduledEnd: '', hoursWorked: 0, scheduledHours: 0, actualHours: 0, hoursBasis: '' }, o);
    const KINDS = [
      s => mk(s[0], s[1], 'scheduled', { scheduledStart: '09:00', scheduledEnd: '23:00', scheduledHours: 14 }),            // scheduled, a time range
      s => mk(s[0], s[1], 'in_progress', {}),                                                                              // in progress, nothing else (still open when past)
      s => mk(s[0], s[1], 'worked', { hoursWorked: 7.25, actualHours: 7.25 }),                                              // worked, hours only
      s => mk(s[0], s[1], 'worked', { scheduledStart: '09:00', scheduledEnd: '17:00', hoursWorked: 7, scheduledHours: 8, actualHours: 7 }),                      // the differ flag
      s => mk(s[0], s[1], 'worked', { scheduledStart: '09:00', scheduledEnd: '17:00', hoursWorked: 7, scheduledHours: 8, actualHours: 7, hoursBasis: 'scheduled' }), // reviewed
      s => mk(s[0], s[1], 'cancelled', { scheduledStart: '08:30', scheduledEnd: '16:30', scheduledHours: 8 }),              // cancelled
      s => null,                                                                                                            // empty
      s => mk(s[0], s[1], 'in_progress', { scheduledStart: '12:00', scheduledEnd: '20:00', scheduledHours: 8 }),            // in progress with a range
    ];
    const weekFrom = start => {
      const days = []; for (let i = 0; i < 7; i++) days.push({ date: plus(start, i), dayName: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i] });
      const cells = [];
      STAFF.forEach(([id], si) => days.forEach((d, di) => { const c = KINDS[(si + di) % KINDS.length]([id, d.date]); if (c) cells.push(c); }));
      return { weekStart: start, weekEnd: plus(start, 6), days, staff: STAFF.map(([staffId, name]) => ({ staffId, name })), cells };
    };
    const THIS = weekFrom(monday), LAST = weekFrom(plus(monday, -7)), NEXT = weekFrom(plus(monday, 7));
    const render = (o, week) => { const w = world(o); fn(w, 'renderScheduleTab')(week); return w; };

    // Apps Script: byte for byte the frozen grid, no extra statement.
    {
      let n = 0, same = 0, quiet = 0, plain = 0;
      ROLES.forEach(role => [THIS, LAST, NEXT].forEach(week => {
        const a = render({ role, ops: false }, week), f = render({ role, ops: false, frozen: true }, week);
        n++; if (a.view() === f.view() && a.view().length > 500) same++;
        if (a.calls.length === 0 && a.box.scrollLeft === 0) quiet++;
        if (a.view().indexOf('sched-swipe') === -1 && a.view().indexOf('hours differ') === -1 && /sched≠worked/.test(a.view()) === /sched≠worked/.test(f.view())) plain++;
      }));
      t.ok(label + ': Apps Script: the grid is the frozen one byte for byte, for every role, this week, last week and next (' + same + ' of ' + n + ')', n === 12 && same === n);
      t.ok(label + ': Apps Script: the screen looks at no element and scrolls nothing (no extra statement), and says nothing new (' + quiet + ' and ' + plain + ' of ' + n + ')', quiet === n && plain === n);
    }

    // The Operations app: the frozen grid but for the differ flag's words and a line saying the days scroll.
    {
      let n = 0, same = 0, hint = 0, words = 0;
      ROLES.forEach(role => [THIS, LAST, NEXT].forEach(week => {
        const a = render({ role, ops: true }, week), f = render({ role, ops: true, frozen: true }, week);
        const undone = a.view().replace(/<div class="sched-swipe">[^<]*<\/div>/g, '').replace(/⚠︎ hours differ/g, '⚠︎ sched≠worked');
        n++; if (undone === f.view()) same++;
        if ((a.view().match(/<div class="sched-swipe">Swipe sideways for the other days<\/div>/g) || []).length === 1) hint++;
        const differs = (f.view().match(/⚠︎ sched≠worked/g) || []).length;
        if (differs > 0 && (a.view().match(/⚠︎ hours differ/g) || []).length === differs && a.view().indexOf('sched≠worked') === -1) words++;
      }));
      t.ok(label + ': Operations app: put the two changes back and the grid is the frozen one, for every role and week (' + same + ' of ' + n + ')', n === 12 && same === n);
      t.ok(label + ': Operations app: the line saying the days scroll is there once (' + hint + ' of ' + n + ')', hint === n);
      t.ok(label + ': Operations app: the differ flag says "⚠︎ hours differ" and never the long "sched≠worked" (' + words + ' of ' + n + ')', words === n);
      const adminGrid = render({ role: 'admin', ops: true }, LAST).view();
      t.ok(label + ': Operations app: every state is still there (scheduled, in progress, worked, cancelled, an empty dash, a time range, hours only, reviewed, differ, still open)',
        ['sched-scheduled', 'sched-in_progress', 'sched-worked', 'sched-cancelled', 'sched-empty', '09:00–23:00', '7.25h', '✓ scheduled', '⚠︎ hours differ', 'still open: needs an end time'].every(x => adminGrid.indexOf(x) !== -1));
      t.ok(label + ': Operations app: hostile names are escaped', adminGrid.indexOf('<img') === -1 && adminGrid.indexOf('&lt;img') !== -1);
    }

    // The same cells are tappable, for the same roles, and do the same thing.
    {
      let n = 0, same = 0, counted = 0;
      ROLES.forEach(role => [true, false].forEach(ops => {
        const a = render({ role, ops }, THIS), f = render({ role, ops, frozen: true }, THIS);
        const tap = w => { w.wired().forEach(c => { if (typeof c.onclick === 'function') c.onclick(); }); return JSON.stringify(w.edits); };
        const ta = tap(a), tf = tap(f);
        n++; if (ta === tf) same++;
        const want = role === 'admin' || role === 'manager' ? STAFF.length * 7 : 0;
        if (a.edits.length === want) counted++;
      }));
      t.ok(label + ': a tap on a cell asks for the same sheet as before, for every role, in both apps (' + same + ' of ' + n + '); a cell is wired for an admin and a manager only (' + counted + ' of ' + n + ')', n === 8 && same === n && counted === n);
    }

    // Today in view.
    {
      const L = { nameW: 64, dayW: 98, boxLeft: 16, scrollWidth: 64 + 7 * 98, clientWidth: 64 + 3 * 98 };
      const lastLeft = L.scrollWidth - L.clientWidth;
      // The function on its own, for every day of the week as today.
      const got = [0, 1, 2, 3, 4, 5, 6].map(idx => {
        const w = world({ role: 'admin', ops: true, layout: L });
        const view = { querySelector: sel => (sel === '.schedule-scroll' ? w.box : sel === '.schedule-staff-cell' ? { getBoundingClientRect: () => ({ width: L.nameW }) } : { getBoundingClientRect: () => ({ left: L.boxLeft + L.nameW + idx * L.dayW }) }) };
        fn(w, 'scheduleShowToday_')(view);
        return w.box.scrollLeft;
      });
      t.eq(label + ': today beside the names, whichever day it is, and the last whole run when it is near the end (a whole day each time)', got, [0, 98, 196, 294, 392, 392, 392].map(v => Math.min(v, lastLeft)));
      const w2 = world({ role: 'admin', ops: true, layout: L }); w2.box.scrollLeft = 5;
      fn(w2, 'scheduleShowToday_')({ querySelector: sel => (sel === '.schedule-scroll' ? w2.box : sel === '.schedule-staff-cell' ? { getBoundingClientRect: () => ({ width: L.nameW }) } : null) });
      t.eq(label + ': a week with no today in it is left where it is (its Monday)', w2.box.scrollLeft, 5);
      t.eq(label + ': with no grid on the screen it does nothing and throws nothing', (() => { const w = world({ role: 'admin', ops: true }); fn(w, 'scheduleShowToday_')({ querySelector: () => null }); return w.box.scrollLeft; })(), 0);
      // Through the render: this week scrolls (today's index), last week and next stay at Monday, in the Operations app only.
      const todayIdx = Math.round((fn(probe, 'todayMidnight')() - new Date(+monday.slice(0, 4), +monday.slice(5, 7) - 1, +monday.slice(8, 10))) / 86400000);
      const thisW = render({ role: 'manager', ops: true, layout: L }, THIS);
      t.eq(label + ': Operations app: this week opens at today (' + todayIdx + ' days from Monday)', thisW.box.scrollLeft, Math.min(todayIdx * L.dayW, lastLeft));
      t.eq(label + ': Operations app: last week and next week open at their Monday', [render({ role: 'manager', ops: true, layout: L }, LAST).box.scrollLeft, render({ role: 'manager', ops: true, layout: L }, NEXT).box.scrollLeft], [0, 0]);
      t.eq(label + ': Apps Script: this week does not scroll', render({ role: 'manager', ops: false, layout: L }, THIS).box.scrollLeft, 0);
      t.ok(label + ': the scroll is behind isOpsApp_() and only the scroll box moves (never scrollIntoView, never the page)',
        /if \(isOpsApp_\(\)\) scheduleShowToday_\(view\);/.test(H.fnSource(js, 'renderScheduleTab')) && !/scrollIntoView|scrollTo\(/.test(H.fnSource(js, 'scheduleShowToday_')) && /box\.scrollLeft = /.test(H.fnSource(js, 'scheduleShowToday_')));
      t.ok(label + ': "Jump to this week" runs the same render (it reloads the week, as before)', /todayLink\.onclick = \(\) => \{ haptic\(\); state\.weekStart = mondayOf\(todayMidnight\(\)\); loadScheduleTab\(\); \};/.test(H.fnSource(js, 'renderScheduleTab')));
    }
  }]);
});

(async () => {
  for (const [label, job] of jobs) {
    try { await job(); } catch (e) { t.ok(label + ': ran without throwing — ' + (e && e.stack || e), false); }
  }
  t.done();
})();
