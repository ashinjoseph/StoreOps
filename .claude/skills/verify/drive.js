// Scratch helpers for driving the local app harness (127.0.0.1:8791) in Chromium.
const { chromium, devices } = require('playwright');
const BASE = 'http://127.0.0.1:8791';
const OUT = __dirname;
async function ctl(path, body) {
  const r = await fetch(BASE + '/__ctl/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  return r.json();
}
async function rpc(name, ...args) {
  const r = await fetch(BASE + '/rpc/' + name, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ args }) });
  return r.json();
}
async function login(name, pin) {
  const r = await rpc('rpcLogin', name, pin, {});
  if (!r.ok) throw new Error('login ' + name + ': ' + JSON.stringify(r));
  return r.result.token;
}
async function browser(device = 'iPhone 13') {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices[device] });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  pg.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  return { b, ctx, pg, errs };
}
async function signIn(pg, name, pin) {
  await pg.goto(BASE + '/');
  await pg.waitForSelector('#loginName option', { state: 'attached' });
  await pg.selectOption('#loginName', { label: name });
  await pg.fill('#loginPin', pin);
  await pg.click('#loginBtn');
  await pg.waitForFunction(() => !document.getElementById('loginScreen').classList.contains('active'), null, { timeout: 15000 });
  await pg.waitForTimeout(1200);
}
const shot = (pg, name) => pg.screenshot({ path: OUT + '/' + name + '.png', fullPage: false });
const text = (pg, sel) => pg.$eval(sel, (e) => e.innerText).catch(() => null);
module.exports = { BASE, OUT, ctl, rpc, login, browser, signIn, shot, text };
