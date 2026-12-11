// ============================================================
//  ui-schedule-save — Save on the Schedule's cell sheet never lies and never loses a shift (card K7)
// ============================================================
//  A design reviewer found, on the live Operations app (Dec 10), that Save on the sheet a tap on a Schedule cell opens
//  said "Saved" when nothing was saved (an empty day, both boxes blank), CANCELLED an existing shift when both boxes
//  were cleared and still said "Saved", cancelled first and only then asked the server for the new times (so a refusal
//  left the shift gone), and took free text for times ("9", "9am", "25:00" were stored as typed and feed the hours
//  that are paid). Inside Apps Script none of it changes (the old app is frozen). In the Operations app:
//   - nothing is sent until what was typed is a shift: both times, each a real 24-hour time (H, HH, H:MM, HH:MM, turned
//     into HH:MM), the end after the start; otherwise one plain sentence under the boxes, the sheet stays open and no
//     call is made;
//   - a blank Save is refused in words and never cancels;
//   - a change is ONE call, rpcScheduleShift (the server updates the day's row in place), never cancel-then-create, so a
//     refusal by the server loses nothing and says why under the boxes;
//   - the toast says what happened ("Scheduled 09:00–17:00", "Changed to 10:00–18:00"), never a bare "Saved";
//   - unchanged times on an existing shift: nothing is called, the sheet closes;
//   - the boxes are the phone's time picker (type=time), 44 px high, text 12 px or more;
//   - inside Apps Script the sheet is the frozen copy (_lib/schedule-save-before-k7.txt, commit 41e70e4): the same
//     markup and the same calls, in the same order, for a blank Save, one box and both.
// ============================================================
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const H = require('./_lib/harness');
const DOM = require('./_lib/dom');
const t = H.suite('The Schedule cell sheet: Save says what happened and never loses a shift (card K7)');
const FROZEN = fs.readFileSync(path.join(__dirname, '_lib', 'schedule-save-before-k7.txt'), 'utf8');

const NEEDED = ['esc', 'isOpsApp_', 'scheduleCellOffers_', 'managerMayFix_', 'torontoWall_', 'torontoToday_', 'scheduleTarget_',
  'scheduleTime_', 'scheduleOpsBoxesHTML_', 'scheduleSaveCheck_', 'scheduleSaveHandler_', 'editScheduleCell'];
const DAY = '2999-01-07'; // a future day: no correction buttons, so the sheet is only the schedule controls
const SCHEDULED = { staffId: 'S2', date: DAY, attendanceId: 'A2', status: 'scheduled', scheduledStart: '10:00', scheduledEnd: '14:00' };
const ODD = { staffId: 'S4', date: DAY, attendanceId: 'A4', status: 'scheduled', scheduledStart: '9am', scheduledEnd: '5' };
const CANCELLED = { staffId: 'S5', date: DAY, attendanceId: 'A5', status: 'cancelled', scheduledStart: '10:00', scheduledEnd: '14:00' };
const WEEK = {
  staff: [{ staffId: 'S2', name: 'Eli Stone' }, { staffId: 'S3', name: 'Dara Vance' }, { staffId: 'S4', name: 'Ravi Shore' }, { staffId: 'S5', name: 'Cleo Marsh' }],
  cells: [SCHEDULED, { staffId: 'S3', date: DAY, attendanceId: null, status: null, scheduledStart: '', scheduledEnd: '' }, ODD, CANCELLED],
};
const settle = () => new Promise(r => setImmediate(() => setImmediate(r)));

const pending = [];
H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const lifted = NEEDED.map(n => H.fnSource(js, n)).join('\n\n');

  function world(opts) {
    let dom = DOM.fromHTML('');
    const w = {
      calls: [], sheets: [], toasts: [], closed: 0, reloads: 0,
      console: { log() {}, error() {}, warn() {} },
      Intl, Date, Math, Number, String, JSON, isNaN, Promise,
      window: opts.ops ? { STOREOPS_APP: 'ops' } : {},
      state: { token: 'tok', me: { role: opts.role || 'manager', staffId: 'S_ME' }, scheduleRoles: { S2: 'employee', S3: 'employee', S4: 'employee', S5: 'employee' } },
      $: id => dom.$(id),
      openSheet: spec => { w.sheets.push(spec); dom = DOM.fromHTML(String(spec.bodyHTML) + String(spec.actionsHTML || '')); },
      closeSheet: () => { w.closed++; },
      haptic: () => {},
      toast: (m, k) => w.toasts.push([m, k]),
      confirm: () => true,
      handleRpcError: e => w.toasts.push([e.message, 'error']),
      loadScheduleTab: () => { w.reloads++; },
      call: (method, ...args) => {
        w.calls.push([method].concat(args));
        const a = opts.answer ? opts.answer(method, args) : {};
        return a instanceof Error ? Promise.reject(a) : Promise.resolve(a);
      },
    };
    vm.createContext(w);
    vm.runInContext(lifted, w);
    if (opts.frozen) vm.runInContext(FROZEN, w); // the frozen editScheduleCell replaces the current one
    w.open = (staffId, date) => { vm.runInContext('editScheduleCell', w)(staffId, date || DAY, WEEK); return w; };
    w.dom = () => dom;
    w.type = (start, end) => { dom.get('schedStart').value = start; dom.get('schedEnd').value = end; };
    w.save = async () => { await dom.fire(dom.get('saveSchedBtn'), 'click'); await settle(); };
    w.err = () => (dom.get('schedErr') ? dom.get('schedErr').textContent : null);
    return w;
  }
  // Open a cell as a manager, type, press Save.
  async function press(opts, staffId, start, end) {
    const w = world(opts).open(staffId);
    w.type(start, end);
    await w.save();
    return w;
  }
  const OPS = { ops: true };
  const SAID_BLANK = 'Type a start and an end time. To remove this shift, use Cancel shift.';
  const quiet = (name, w, say) => {
    t.eq(label + ': ' + name + ': nothing is called', w.calls, []);
    t.ok(label + ': ' + name + ': the sheet stays open, no toast, no reload', w.closed === 0 && w.toasts.length === 0 && w.reloads === 0);
    if (say !== undefined) t.eq(label + ': ' + name + ': one plain sentence under the boxes', w.err(), say);
  };

  pending.push((async () => {
    // ── 1 and 2. A blank Save is refused, in words, and never cancels ──
    quiet('an empty day, both boxes blank', await press(OPS, 'S3', '', ''), SAID_BLANK);
    quiet('an existing shift, both boxes cleared (it used to cancel the shift)', await press(OPS, 'S2', '', ''), SAID_BLANK);
    quiet('both boxes only spaces', await press(OPS, 'S2', '  ', ' '), SAID_BLANK);

    // ── one box only ──
    quiet('an empty day, only a start', await press(OPS, 'S3', '09:00', ''), 'Type both a start time and an end time.');
    quiet('an existing shift, only an end', await press(OPS, 'S2', '', '17:00'), 'Type both a start time and an end time.');

    // ── 4. What is a time ──
    const REFUSED = ['25:00', '24:00', '9am', '9:5', '9:60', '12:60', 'noon', '09:00:00', '-1', '9.30', '0900', ':30', '9:', '100', '１２'];
    for (const bad of REFUSED) {
      const w = await press(OPS, 'S3', bad, '23:59');
      quiet('"' + bad + '" as the start', w);
      t.ok(label + ': "' + bad + '" as the start says it is not a time', /is not a time/.test(w.err() || ''));
      const w2 = await press(OPS, 'S3', '00:00', bad);
      quiet('"' + bad + '" as the end', w2);
    }
    const ACCEPTED = [['9', '09:00'], ['09', '09:00'], ['9:30', '09:30'], ['09:30', '09:30'], ['0', '00:00'], ['00:00', '00:00'], ['23', '23:00'], [' 9:05 ', '09:05']];
    for (const [typed, want] of ACCEPTED) {
      const w = await press(OPS, 'S3', typed, '23:59');
      t.eq(label + ': "' + typed + '" is sent as ' + want, w.calls, [['rpcScheduleShift', 'tok', { staffId: 'S3', date: DAY, scheduledStart: want, scheduledEnd: '23:59' }]]);
    }
    t.eq(label + ': 23:59 is the last minute of the day', (await press(OPS, 'S3', '23:58', '23:59')).calls.length, 1);

    // ── end equal to or before the start: refused (the pay code would read it as an overnight shift of 12 hours or more) ──
    quiet('the end equals the start', await press(OPS, 'S3', '09:00', '09:00'), 'The end is the same as the start. Pick an end after the start.');
    quiet('the end is before the start', await press(OPS, 'S2', '17:00', '09:00'), 'The end is before the start. A shift cannot run past midnight here: schedule it as two days.');
    quiet('the end is before the start, spelled loosely', await press(OPS, 'S3', '9', '8:59'));

    // ── a good Schedule on an empty day: one call, toast says what ──
    {
      const w = await press(OPS, 'S3', '09:00', '17:00');
      t.eq(label + ': an empty day: one call, rpcScheduleShift, nothing cancelled', w.calls, [['rpcScheduleShift', 'tok', { staffId: 'S3', date: DAY, scheduledStart: '09:00', scheduledEnd: '17:00' }]]);
      t.eq(label + ': an empty day: the toast says "Scheduled 09:00–17:00"', w.toasts, [['✓ Scheduled 09:00–17:00', 'success']]);
      t.ok(label + ': an empty day: the sheet closes and the week reloads', w.closed === 1 && w.reloads === 1);
    }

    // ── 3. Replacing a shift is one call and cannot lose it ──
    {
      const w = await press(OPS, 'S2', '10:00', '18:00');
      t.eq(label + ': a changed shift: ONE call, the schedule call, no cancel at all', w.calls, [['rpcScheduleShift', 'tok', { staffId: 'S2', date: DAY, scheduledStart: '10:00', scheduledEnd: '18:00' }]]);
      t.eq(label + ': a changed shift: the toast says "Changed to 10:00–18:00"', w.toasts, [['✓ Changed to 10:00–18:00', 'success']]);
      t.ok(label + ': a changed shift: the sheet closes and the week reloads', w.closed === 1 && w.reloads === 1);
      t.ok(label + ': no toast of this sheet ever says a bare Saved', w.toasts.every(x => !/saved/i.test(x[0])));
    }
    {
      const w = await press(Object.assign({ answer: () => new Error('Cannot schedule: attendance A2 is already worked') }, OPS), 'S2', '11:00', '15:00');
      t.eq(label + ': the server refuses: only the one call was made (the shift was not cancelled first)', w.calls.map(c => c[0]), ['rpcScheduleShift']);
      t.ok(label + ': the server refuses: the sheet stays open, the reason is under the boxes, no toast, no reload', w.closed === 0 && w.toasts.length === 0 && w.reloads === 0 && w.err() === 'Cannot schedule: attendance A2 is already worked');
      t.ok(label + ': the server refuses: Save is usable again and says Save', w.dom().get('saveSchedBtn').disabled === false);
      w.dom().get('schedErr').textContent = '';
    }
    {
      const w = world(Object.assign({ answer: () => new Error('NOT_LOGGED_IN: sign in again') }, OPS)).open('S2');
      w.type('11:00', '15:00');
      await w.save();
      t.ok(label + ': a signed-out session goes to the sign-in handler, not under the boxes', w.toasts.length === 1 && w.toasts[0][1] === 'error' && w.err() === '');
    }

    // ── 5. Unchanged times ──
    {
      const w = await press(OPS, 'S2', '10:00', '14:00');
      t.eq(label + ': unchanged times on an existing shift: nothing is called', w.calls, []);
      t.ok(label + ': unchanged times: the sheet closes and says "No change", no reload', w.closed === 1 && w.reloads === 0 && w.toasts.length === 1 && w.toasts[0][0] === 'No change');
      t.ok(label + ': unchanged times: not "Saved"', w.toasts.every(x => !/saved/i.test(x[0])));
    }

    // ── A row the old app wrote with free text ──
    {
      const w = world(OPS).open('S4');
      t.eq(label + ': a stored "9am" shows an empty box, and "5" shows as 05:00', [w.dom().get('schedStart').value, w.dom().get('schedEnd').value], ['', '05:00']);
      t.ok(label + ': a stored value that is not a time stays readable under the boxes', /Recorded as 9am to 5\./.test(w.sheets[0].bodyHTML));
      w.type('09:00', '17:00');
      await w.save();
      t.eq(label + ': it can be opened and fixed: one call with the real times', w.calls, [['rpcScheduleShift', 'tok', { staffId: 'S4', date: DAY, scheduledStart: '09:00', scheduledEnd: '17:00' }]]);
      t.eq(label + ': fixing it says "Changed to 09:00–17:00"', w.toasts, [['✓ Changed to 09:00–17:00', 'success']]);
      // a stored "9" typed back as 09:00 is a change (the stored text is not HH:MM), so it is sent and repaired
      const loose = Object.assign({}, SCHEDULED, { attendanceId: 'A9', staffId: 'S2', scheduledStart: '9', scheduledEnd: '17' });
      const w3 = world(OPS);
      vm.runInContext('editScheduleCell', w3)('S2', DAY, { staff: WEEK.staff, cells: [loose] });
      w3.type('09:00', '17:00'); await w3.save();
      t.eq(label + ': a stored "9" to "17" typed as 09:00 to 17:00 is saved, so the row is repaired', w3.calls.length, 1);
    }
    // A cancelled day is scheduled again, and says so
    {
      const w = await press(OPS, 'S5', '10:00', '14:00');
      t.eq(label + ': a cancelled day, same times: scheduled again, one call', w.calls.map(c => c[0]), ['rpcScheduleShift']);
      t.eq(label + ': a cancelled day: "Scheduled 10:00–14:00" (not "Changed")', w.toasts, [['✓ Scheduled 10:00–14:00', 'success']]);
    }

    // ── the boxes ──
    {
      const w = world(OPS).open('S2');
      const body = w.sheets[0].bodyHTML;
      t.ok(label + ': the Operations app\'s boxes are the phone\'s time picker, filled with the stored time',
        /<input type="time" id="schedStart"[^>]*value="10:00"/.test(body) && /<input type="time" id="schedEnd"[^>]*value="14:00"/.test(body));
      t.ok(label + ': the sentence for a refusal has a place under the boxes (role=alert)', /<div class="sched-err" id="schedErr" role="alert"><\/div>/.test(body));
      t.ok(label + ': the boxes have labels that focus them', /<label for="schedStart">/.test(body) && /<label for="schedEnd">/.test(body));
      const s = world({ ops: false }).open('S2');
      t.ok(label + ': Apps Script keeps its text boxes and has no sentence place', /type="text" id="schedStart"/.test(s.sheets[0].bodyHTML) && s.sheets[0].bodyHTML.indexOf('schedErr') === -1 && s.sheets[0].bodyHTML.indexOf('type="time"') === -1);
      const e = world(OPS).open('S3');
      t.ok(label + ': an empty day shows empty boxes and a "Schedule" button', /id="schedStart"[^>]*value=""/.test(e.sheets[0].bodyHTML) && />Schedule<\/button>/.test(e.sheets[0].actionsHTML));
    }

    // ── Apps Script: the frozen copy, call for call ──
    {
      let n = 0, same = 0, bad = [];
      const cases = [['S3', '', ''], ['S3', '09:00', ''], ['S3', '', '17:00'], ['S3', '09:00', '17:00'], ['S3', '9am', '25:00'],
        ['S2', '', ''], ['S2', '10:00', ''], ['S2', '', '14:00'], ['S2', '11:00', '15:00'], ['S2', '10:00', '14:00'], ['S2', '17:00', '09:00'], ['S5', '10:00', '14:00']];
      for (const [id, a, b] of cases) {
        for (const answer of [undefined, (m) => (m === 'rpcScheduleShift' ? new Error('refused') : {})]) {
          const cur = world({ ops: false, role: 'manager', answer }).open(id); cur.type(a, b); await cur.save();
          const old = world({ ops: false, role: 'manager', answer, frozen: true }).open(id); old.type(a, b); await old.save();
          n++;
          const eq = JSON.stringify([cur.calls, cur.toasts, cur.closed, cur.reloads, cur.sheets]) === JSON.stringify([old.calls, old.toasts, old.closed, old.reloads, old.sheets]);
          if (eq && cur.sheets.length === 1) same++; else bad.push([id, a, b]);
        }
      }
      t.ok(label + ': inside Apps Script, Save makes the same calls, in the same order, with the same toasts and markup as the frozen copy (' + same + ' of ' + n + ')', n === 24 && same === n);
      // and the frozen copy really is the old behaviour (so the comparison above is not empty)
      const blank = world({ ops: false, role: 'manager' }).open('S2'); blank.type('', ''); await blank.save();
      t.eq(label + ': (the old app, for the record) a blank Save on a shift cancels it and says Saved', [blank.calls.map(c => c[0]), blank.toasts], [['rpcCancelScheduledShift'], [['✓ Saved', 'success']]]);
      const emptyDay = world({ ops: false, role: 'manager' }).open('S3'); emptyDay.type('', ''); await emptyDay.save();
      t.eq(label + ': (the old app, for the record) a blank Save on an empty day calls nothing and says Saved', [emptyDay.calls, emptyDay.toasts], [[], [['✓ Saved', 'success']]]);
    }

    // ── It lives behind isOpsApp_(), and the old handler is still there ──
    {
      const src = H.fnSource(js, 'editScheduleCell');
      t.ok(label + ': the page binds the new Save only behind isOpsApp_()', /\n\s*if \(saveBtn && isOpsApp_\(\)\) saveBtn\.onclick = scheduleSaveHandler_\(saveBtn, cell, staffId, date\);/.test(src));
      t.ok(label + ': the new boxes are chosen only behind isOpsApp_()', /\n\s*if \(isOpsApp_\(\)\) bodyHTML = scheduleOpsBoxesHTML_\(cell\);/.test(src));
      t.ok(label + ': the old Save is still there, untouched, for Apps Script', src.indexOf("await call('rpcCancelScheduledShift', state.token, cell.attendanceId, 'Replaced');") !== -1);
      t.ok(label + ': the new handler never calls cancel', H.fnSource(js, 'scheduleSaveHandler_').indexOf('rpcCancelScheduledShift') === -1);
    }
  })());
});

// ── CSS: tap targets and text, under html.ops-app (read from the source page) ──
function cssChecks() {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'Index.html'), 'utf8');
  const block = html.slice(html.indexOf('/* Card K7: the Schedule'), html.indexOf('/* end of card K7 */'));
  t.section('The CSS of the card');
  t.ok('the card has a CSS block', block.length > 50);
  const rule = sel => { const m = new RegExp(sel.replace(/[.[\]"()]/g, '\\$&') + '\\s*\\{([^}]*)\\}').exec(block); return m ? m[1] : ''; };
  const px = (body, prop) => { const m = new RegExp('(?:^|[;\\s])' + prop + '\\s*:\\s*(\\d+)px').exec(body); return m ? Number(m[1]) : null; };
  const time = rule('html.ops-app .sheet-field input[type="time"]');
  t.ok('a time box is at least 44 px high', px(time, 'min-height') >= 44);
  t.ok('a time box\'s text is 16 px (a phone does not zoom in on it)', px(time, 'font-size') >= 16);
  t.ok('the refusal sentence is 12 px or more', px(rule('html.ops-app .sched-err'), 'font-size') >= 12);
  t.ok('the note about a stored value is 12 px or more', px(rule('html.ops-app .sched-note'), 'font-size') >= 12);
  t.ok('every selector of the card is under html.ops-app', block.split('\n').filter(l => /\{/.test(l)).every(l => /^\s*html\.ops-app /.test(l)));
  t.ok('no text under 12 px in the card', (block.match(/font-size:\s*(\d+)px/g) || []).every(x => Number(/(\d+)/.exec(x)[1]) >= 12));
}

pending.push(Promise.resolve().then(cssChecks));
Promise.all(pending).then(() => t.done()).catch(e => { console.log('  ✗ suite threw: ' + (e && e.stack || e)); process.exit(1); });
