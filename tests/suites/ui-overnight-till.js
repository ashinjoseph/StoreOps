// ============================================================
//  ui-overnight-till — a till still open from an earlier day says so (card K9, the owner, Dec 11)
// ============================================================
//  A till left open past midnight stops paying at that day's midnight (ADR-0046), but it stays open until a
//  person counts the cash. In the Operations app the holder's own card on My Shift, and the card a manager or
//  admin can close it from ("Close for <name>"), say so in plain words: "Open since Thu Dec 10. Paid hours
//  stopped at midnight. Count the cash and close it." The day is Toronto's, from the till's start (the day it
//  was opened is its attendance day), against torontoToday_(), never the device's day. A till opened today says
//  nothing new and renders as it did. Inside Apps Script My Shift is byte for byte the frozen copy (e21233b).
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./_lib/harness');
const t = H.suite('A till open from an earlier Toronto day says its paid hours stopped at midnight (Operations app only)');

const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'shift-card-before-k9.txt'), 'utf8');
const ROLES = ['admin', 'manager', 'payroll_admin', 'employee'];
const NEEDED = ['esc', 'money', 'fmtDate', 'fmtTime', 'fmtDuration', 'dayDate_', 'isOpsApp_', 'torontoWall_', 'torontoToday_', 'sinceText_', 'overnightText_', 'renderShiftCard', 'renderShiftTab'];
const SENTENCE = 'Open since Thu Dec 10. Paid hours stopped at midnight. Count the cash and close it.';

// Times: Thursday Dec 10, 2026 and Friday Dec 11 (Toronto is UTC-5).
const THU_0900 = '2026-12-10T14:00:00.000Z';
const THU_2350 = '2026-12-11T04:50:00.000Z'; // still Thursday in Toronto, already Friday in UTC
const FRI_0810 = '2026-12-11T13:10:00.000Z';
const FRI_0030 = '2026-12-11T05:30:00.000Z';
const THU_2300 = '2026-12-11T04:00:00.000Z';

const card = (company, st, extra) => Object.assign({ company, state: st, authorized: true, expectedFloat: company === 'cstore' ? 250 : 100, cardSplit: true, detail: null }, extra || {});
const mine = start => card('vape', 'open_by_me', { detail: { sessionId: 'VAP-20261210-S_003', startTime: start, openingFloat: 100 } });
const other = (start, closeFor) => card('vape', 'open_by_other', Object.assign({ detail: { staffName: 'Jordan Reyes', startTime: start } },
  closeFor ? { closeFor: { company: 'vape', sessionId: 'VAP-20261210-S_004', staffId: 'S_004', staffName: 'Jordan Reyes', startTime: start, openingFloat: 100 } } : {}));
const STATE = (cards, today) => ({ today: today || '2026-12-11', lotto: null, cashInHand: null, todaySummary: null, recentTill: [], cards: [card('cstore', 'closed')].concat(cards) });

H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  // overnightText_ is new with K9: a page without it (the code before K9) is lifted without it, so the checks fail, not the lift.
  const lifted = NEEDED.filter(n => n !== 'overnightText_' || js.indexOf('function overnightText_(') !== -1).map(n => H.fnSource(js, n)).join('\n\n');

  function world(opts) {
    const fixed = new Date(opts.now).getTime();
    class FixedDate extends Date { constructor(...a) { if (a.length === 0) super(fixed); else super(...a); } static now() { return fixed; } }
    const els = {};
    const el = id => els[id] || (els[id] = { id, innerHTML: '', querySelectorAll() { return []; }, querySelector() { return null; } });
    const w = {
      console, Intl, Date: FixedDate, Math, Number, String, JSON, isNaN, Object, Array,
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {},
      state: { token: 'tok', me: { role: opts.role || 'employee', staffId: 'S_003' }, runningTimers: [] },
      $: el, el, haptic() {}, setInterval() { return 1; }, switchTab() {},
    };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    if (opts.frozen) vm.runInContext(FROZEN, w);
    return w;
  }
  const html = (opts, data) => { const w = world(opts); vm.runInContext('renderShiftTab', w)(data); return w.el('view-shift').innerHTML; };

  // ── Apps Script: byte for byte as before, whatever the till's day ──
  {
    const answers = [STATE([mine(THU_0900)]), STATE([mine(FRI_0810)]), STATE([other(THU_0900, true)]), STATE([other(THU_0900, false)]), STATE([other(FRI_0810, true)])];
    let same = 0, n = 0;
    ROLES.forEach(role => answers.forEach(a => [FRI_0810, FRI_0030].forEach(now => {
      n++;
      const cur = html({ ops: false, role, now }, a);
      if (cur === html({ ops: false, role, now, frozen: true }, a) && cur.length > 300) same++;
    })));
    t.ok('Apps Script: My Shift is byte for byte the frozen copy, every role, a till from yesterday or today, with or without Close for (' + same + ' of ' + n + ')', same === n);
    t.ok('Apps Script: no word of it, for a till opened yesterday', html({ ops: false, now: FRI_0810 }, STATE([mine(THU_0900)])).indexOf('Paid hours') === -1);
  }

  // ── Operations app: the holder's own card ──
  {
    const h = html({ ops: true, now: FRI_0810 }, STATE([mine(THU_0900)]));
    t.ok('the cashier\'s own till opened yesterday says when, that pay stopped at midnight and what to do', h.indexOf('<div class="till-late-note">' + SENTENCE + '</div>') !== -1);
    t.ok('and the card is marked as needing attention', /class="company-card state-open till-late"/.test(h));
    t.ok('the sentence sits inside the card, with its Close button still there', /data-action="close"[^>]*>Close VAPE<\/button>/.test(h));

    const today = STATE([mine(FRI_0810)]);
    const hToday = html({ ops: true, now: '2026-12-11T20:00:00.000Z' }, today);
    t.ok('a till opened today says nothing new', hToday.indexOf('Paid hours') === -1 && hToday.indexOf('till-late') === -1);
    t.ok('and renders byte for byte as before (the frozen copy, in the Operations app)', hToday === html({ ops: true, now: '2026-12-11T20:00:00.000Z', frozen: true }, today));
  }

  // ── Operations app: the card a manager or admin closes it from ──
  {
    ['manager', 'admin'].forEach(role => {
      const h = html({ ops: true, role, now: FRI_0810 }, STATE([other(THU_0900, true)]));
      t.ok((role === 'admin' ? 'an ' : 'a ') + role + ' sees the sentence on the till they can close for its holder', h.indexOf(SENTENCE) !== -1 && /Close for Jordan Reyes<\/button>/.test(h) && /state-other till-late/.test(h));
    });
    const emp = html({ ops: true, role: 'employee', now: FRI_0810 }, STATE([other(THU_0900, false)]));
    t.ok('someone who cannot close it (no Close for) is not told to count the cash', emp.indexOf('Paid hours') === -1);
    const todayOther = STATE([other(FRI_0810, true)]);
    const hOther = html({ ops: true, role: 'manager', now: '2026-12-11T20:00:00.000Z' }, todayOther);
    t.ok('a till someone opened today: no sentence, byte for byte as before', hOther.indexOf('Paid hours') === -1 && hOther === html({ ops: true, role: 'manager', now: '2026-12-11T20:00:00.000Z', frozen: true }, todayOther));
  }

  // ── Toronto's day, not the device's or UTC's ──
  {
    // 23:50 Thursday in Toronto is Friday in UTC; at 00:30 Friday in Toronto it is from yesterday.
    t.ok('opened 23:50 Thursday (Friday in UTC), seen 00:30 Friday: from Thursday', html({ ops: true, now: FRI_0030 }, STATE([mine(THU_2350)])).indexOf(SENTENCE) !== -1);
    // Opened 09:00 Thursday, seen 23:00 Thursday (Friday in UTC): still today.
    t.ok('opened 09:00 Thursday, seen 23:00 Thursday (Friday in UTC): today, nothing said', html({ ops: true, now: THU_2300 }, STATE([mine(THU_0900)], '2026-12-10')).indexOf('Paid hours') === -1);
    t.ok('no start time: nothing said, nothing thrown', html({ ops: true, now: FRI_0810 }, STATE([mine(null)])).indexOf('Paid hours') === -1);
  }
});

// ── The styles hang off html.ops-app ──
{
  const page = H.read('Index.html');
  const css = (/<style>([\s\S]*?)<\/style>/.exec(page) || [])[1] || '';
  const lines = css.split('\n').filter(l => /till-late/.test(l));
  t.ok('every rule for the sentence and the marked card is under html.ops-app (' + lines.length + ' rules)', lines.length === 2 && lines.every(l => /^\s*html\.ops-app /.test(l)));
}

t.done();
