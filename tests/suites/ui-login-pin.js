// ============================================================
//  ui-login-pin — the sign-in page takes the PINs the server takes
// ============================================================
//  The Operations app's server and its Staff screen accept a PIN of 4 to 8
//  digits; the sign-in page only let four be typed (maxlength 4) and refused
//  any other length, so a person given a longer PIN could not sign in (found
//  when the hosted staging store was loaded, Dec 5). In the Operations app
//  the page now takes 4 to 8 digits. Inside Apps Script (the live app, whose
//  PINs are four digits) the check and its words are exactly as before.
// ============================================================
const H = require('./_lib/harness');
const t = H.suite('Sign-in PIN length');

const OPEN = "$('loginBtn').onclick = async () => {";
const SENT = "$('loginBtn').disabled = true;";

t.section('The box');
t.ok('the PIN box lets up to eight digits be typed', /maxlength="8"\s+id="loginPin"/.test(H.read('Index.html')));

H.uiScripts().forEach(([label, js]) => {
  t.section('Against ' + label);
  const start = js.indexOf(OPEN);
  const end = js.indexOf(SENT, start);
  t.ok(label + ': the sign-in handler is found', start !== -1 && end > start);
  const head = js.slice(start + OPEN.length, end);
  // The handler up to the point it would send: 'sent', or the words it refuses with.
  const attempt = (ops, pin) => {
    let said = null;
    const f = new Function('$', 'hideLoginError', 'showLoginError', 'isOpsApp_', head + "\nreturn 'sent';");
    const r = f(id => ({ value: id === 'loginPin' ? pin : 'Priya Nair' }), () => {}, m => { said = m; return 'refused'; }, () => ops);
    return r === 'sent' ? 'sent' : said;
  };
  t.eq(label + ': Operations app: 4 to 8 digits are sent; shorter, longer, letters and blank are refused in words',
    ['1234', '123456', '12345678', ' 482913 ', '123', '123456789', '12a4', '12 34', ''].map(p => attempt(true, p)),
    ['sent', 'sent', 'sent', 'sent', 'PIN must be 4 to 8 digits', 'PIN must be 4 to 8 digits', 'PIN must be 4 to 8 digits', 'PIN must be 4 to 8 digits', 'PIN is required']);
  t.eq(label + ': Apps Script: exactly as before (four characters, the old words)',
    ['1234', '123456', '123', '12345678', ''].map(p => attempt(false, p)),
    ['sent', 'PIN must be 4 digits', 'PIN must be 4 digits', 'PIN must be 4 digits', 'PIN is required']);
});

t.done();
