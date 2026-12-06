// transport.js — gives the page a google.script.run that talks HTTP.
//
// The page was written against Apps Script's google.script.run. This file
// supplies the same surface (withSuccessHandler, withFailureHandler,
// withUserObject, then any RPC name) over POST /rpc/<name>. When the page is
// running inside Apps Script, google.script.run already exists and this file
// does nothing.
//
// Wire format: request body {"args": [...]}. Answers:
//   {"ok": true,  "result": <json>}
//   {"ok": false, "error": {"message": "..."}}
// A failure handler always receives an Error whose message is the server's
// message, or NETWORK_ERROR when there is no readable answer.
//
// Three things the person sees, done here and not in the page (card R8), so that the page inside Apps Script,
// which never loads this file, is exactly what it was:
//   1. A call that has waited more than 150 ms shows a thin line at the top (#opsProgress, styled by the page);
//      it counts every call in flight and goes when none is left, whatever way each one ended.
//   2. The SAME write (same name, same arguments) is never sent twice while the first is on its way: the second
//      asks join the first and get its answer. A double tap cannot book a till or a payment twice.
//   3. An answer that belongs to a person who is no longer signed in (they signed out, or someone else signed in)
//      is dropped without a word. The page says who is signed in by changing window.STOREOPS_SESSION; a call
//      remembers the value it was sent under.
(function () {
  if (window.google && window.google.script && window.google.script.run) return;

  const NETWORK_ERROR = 'NETWORK_ERROR';

  // Read an answer into { ok, result } or { ok: false, message }.
  function parse(res, text) {
    let body;
    try { body = JSON.parse(text); } catch (e) { body = null; }
    if (body && body.ok === true && res.ok) return { ok: true, result: body.result === undefined ? null : body.result };
    if (body && body.ok === false && body.error && typeof body.error.message === 'string') {
      return { ok: false, message: body.error.message };
    }
    return { ok: false, message: NETWORK_ERROR };
  }

  function settle(answer, success, failure, user) {
    // Handlers run outside the request's promise chain so that one that
    // throws can never be taken for a failed call.
    if (answer.ok) {
      if (!success) return;
      try { success(answer.result, user); } catch (e) { console.error(e); }
      return;
    }
    const err = new Error(answer.message);
    if (!failure) { console.error(err.message); return; }
    try { failure(err, user); } catch (e) { console.error(e); }
  }

  // ── What the person sees while a call waits ───────────────
  const SLOW_MS = 150;
  const GIVE_UP_MS = 90000; // a call that never answers does not keep the line on for ever
  const flights = new Set();
  let bar = null;

  function showBar(on) {
    if (typeof document === 'undefined' || !document.body) return;
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'opsProgress';
      bar.setAttribute('aria-hidden', 'true');
      document.body.appendChild(bar);
    }
    bar.classList.toggle('show', on);
  }
  // On once any call has waited past 150 ms, and then on until NO call is left (the calls are counted: one
  // answering does not switch the line off under another that is still waiting).
  let lit = false;
  function refreshBar() {
    let slow = false;
    flights.forEach(f => { if (f.slow) slow = true; });
    lit = flights.size > 0 && (slow || lit);
    showBar(lit);
  }
  function startFlight() {
    const f = { slow: false, timer: null, giveUp: null };
    f.timer = setTimeout(() => { f.timer = null; f.slow = true; refreshBar(); }, SLOW_MS);
    f.giveUp = setTimeout(() => endFlight(f), GIVE_UP_MS);
    flights.add(f);
    return f;
  }
  function endFlight(f) {
    clearTimeout(f.timer);
    clearTimeout(f.giveUp);
    if (flights.delete(f)) refreshBar();
  }
  // The page calls this when the person who is signed in changes (and when someone signs out): nothing that is
  // still on its way is waited for any more.
  window.opsCallsReset_ = function () {
    flights.forEach(f => { clearTimeout(f.timer); clearTimeout(f.giveUp); });
    flights.clear();
    refreshBar();
  };

  const isRead = method => method.indexOf('rpcGet') === 0;
  const sessionNow = () => window.STOREOPS_SESSION || 0;
  const writesOnTheWay = new Map(); // "name:arguments" -> the listeners of the request that is on its way

  function send(method, args, success, failure, user) {
    const mine = { success, failure, user, session: sessionNow() };
    const key = isRead(method) ? null : method + ':' + JSON.stringify(args);
    if (key !== null && writesOnTheWay.has(key)) { writesOnTheWay.get(key).push(mine); return; }
    const listeners = [mine];
    if (key !== null) writesOnTheWay.set(key, listeners);
    const flight = startFlight();
    let answer;
    fetch('/rpc/' + encodeURIComponent(method), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ args: args }),
    })
      .then(res => res.text().then(text => parse(res, text)))
      .catch(() => ({ ok: false, message: NETWORK_ERROR }))
      .then(a => { answer = a; })
      .then(() => {
        endFlight(flight);
        if (key !== null) writesOnTheWay.delete(key);
        listeners.forEach(l => {
          // Someone else (or no one) is signed in now: this answer is not for them.
          if (l.session !== sessionNow()) return;
          settle(answer, l.success, l.failure, l.user);
        });
      });
  }

  // Each step returns a fresh, immutable chain, so handlers never leak
  // between calls started from the same google.script.run.
  function chain(success, failure, user) {
    return new Proxy({}, {
      get(_, name) {
        if (typeof name !== 'string' || name === 'then') return undefined;
        if (name === 'withSuccessHandler') return fn => chain(fn, failure, user);
        if (name === 'withFailureHandler') return fn => chain(success, fn, user);
        if (name === 'withUserObject') return obj => chain(success, failure, obj);
        return (...args) => { send(name, args, success, failure, user); };
      },
    });
  }

  window.google = window.google || {};
  window.google.script = window.google.script || {};
  window.google.script.run = chain(null, null, undefined);
  // The page shows the screens that only the Operations app has when this is set (ADR-0023).
  window.STOREOPS_APP = 'ops';
})();
