# 0034. Sign-in limits per name, per address and overall; known phones are never locked out

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [app shell and auth](../components/app-shell-and-auth.md), [staff admin](../components/staff-admin.md)

## Context

The Operations app is on a public address. Staff sign in by choosing their
name from a list anyone can read (`rpcGetActiveStaffForLogin`) and typing a
PIN of 4 to 8 digits (most are 4). The review of Dec 5
([item A1](../plans/2026-12-review-before-real-data.md)) found the only limit
was per name: 5 refusals within an hour locked that name for the rest of the
hour. So an outsider got about 120 guesses a day per person, and could lock
any named person out for an hour, again and again, so that a cashier could
not open a till. Also: "Account is inactive" was said before the PIN was
checked (anyone could learn who had left); the typed name went into the
audit log as typed (a PIN typed into the name box was stored in clear, and
an outsider could add audit rows without limit); and the lockout message
told a cashier mid-shift to wait an hour, nothing else.

## Decision

**Four buckets, all counted in the database, all on refused attempts only**
(a wrong PIN, an unknown name, a switched-off person, a person with no PIN;
an attempt a limit stopped before its PIN was checked is not counted again).
Each is a fixed window of an hour that starts at its first refusal. The
numbers and their reasons are in one place, `ops/src/auth/limits.ts`.

| Bucket | Limit | Stops | Kept in |
|---|---|---|---|
| name | 5 an hour (Settings may change it, as before) | that name, from phones that are not known | `login_failures` |
| address | 20 an hour, across all names | that address, from phones that are not known | `signin_refusals` |
| overall | 200 an hour, across everything | every phone that is not known | `signin_refusals` |
| known phone | 10 an hour for that phone and its person | that phone | `signin_refusals` |

- **The address** is what Cloudflare says the client is (`CF-Connecting-IP`,
  which Cloudflare overwrites). An IPv6 address counts as its /64 (one home
  or phone line). It is kept only as an HMAC-SHA-256 with the PIN pepper as
  key, never in clear. With no address (a local run, a test) the address
  bucket is skipped.
- **Known phones (OWASP's "device cookies").** After a successful sign-in on
  the Operations page the server hands the page a device token: 32 random
  bytes as 64 hex characters, for that person. The page keeps it in
  `localStorage` (where it already keeps the session token, one per name, so
  a shared till tablet keeps one for each person) and sends it with that
  name's later sign-ins. The database keeps only its SHA-256, with the person,
  when it was made and when last used (`device_tokens`). At most 5 per person
  (the least recently used goes); dead after 180 days unused; all of a
  person's go when their PIN is set or reset and when they are switched off.
  An attempt with a live token for the name typed is counted only in its own
  bucket and is **not** stopped by the name, address or overall limits. A
  right PIN clears that phone's count and the name's count; nobody else's. A
  token of another person, or a made-up one, is worth nothing: one SHA-256
  and one indexed read, then the attempt is a new phone's.
- **"Let them sign in"** on the Staff screen (`rpcAllowSignIn`; an admin for
  anyone, a manager for an employee, never for someone switched off) gives
  the person one pass: their next attempt within 15 minutes skips every
  limit, once, and uses the pass up, right PIN or wrong. Audited as
  `login.allow` (who, for whom). For a new phone during an attack.
- **One answer.** A wrong name, a wrong PIN, a switched-off person and a
  person with no PIN all get `Invalid name or code`, after exactly one PIN
  hash each (measured: medians within 3 % of each other through the router),
  and all count the same way, so a lock tells nothing either. A switched-off
  person who typed the **right** PIN is told *This account is switched off:
  ask a manager.* (they have proved who they are; it is not counted). The
  limit messages say what happened in plain words and never a count:
  - *Too many wrong tries for this name. Try again in N minutes, or ask a
    manager to let you sign in.*
  - *Too many wrong tries from this network. Try again in N minutes, or ask a
    manager to let you sign in.*
  - *Sign-in on new phones is paused for N minutes: there have been too many
    wrong tries. A phone that has signed in here before still works, or ask a
    manager to let you sign in.*
  - *Too many wrong tries on this phone. Try again in N minutes, or ask a
    manager to let you sign in.*
- **The audit log** never holds what was typed as a name for a refused
  attempt: the matched person's id, or `unknown name` and a 12-character
  keyed hash of the typed name (so repeats can be grouped). At most 30
  refused attempts an hour from one address are written; then one row says
  *more refused attempts from this address were not recorded*.
- A name longer than 100 characters is refused before any database work.
- **Concurrency.** Attempts take transaction-scoped advisory locks in one
  order (overall, address, name, known phone; a known phone takes only the
  last two), so attempts at the same instant are counted one after another:
  twelve at once count as exactly twelve, and only as many get a guess as
  the limit has room for.
- **Housekeeping.** Refusal rows and failed-name rows older than 24 hours,
  dead device tokens and spent passes are removed by the sign-in itself,
  while it holds the overall lock. No scheduled job.
- **The old app and the shared page.** `rpcLogin(name, code)` and its success
  answer are unchanged. The Operations page sends a third argument,
  `{ deviceToken }`, only when `window.STOREOPS_APP === 'ops'`; only then does
  the success answer carry `deviceToken`. Inside Apps Script the page sends
  two arguments and the handler is the old one byte for byte but for the
  Operations-only lines (`tests/suites/ui-signin-devices.js`).
- **Not copied by the nightly copy:** `device_tokens`, `signin_refusals`,
  `signin_passes` (`EXCLUDED` in `ops/src/backup/snapshot.ts`). After a
  restore every phone is a new phone again: one PIN entry each, and no phone
  the owner meant to drop since the copy is trusted again.

## What an outsider can still do

Honestly, with today's 4-digit PINs (10,000 possibilities) and 5 people:

| Attacker | Guesses against one person | Across the store | Expected time to the first PIN broken (of 5) |
|---|---|---|---|
| One address | 5 an hour (name limit), 120 a day | 20 an hour (address limit), 480 a day | ~17 days |
| Many addresses | 5 an hour, 120 a day: unchanged | 25 an hour (5 names × 5), 600 a day; the overall 200 an hour only binds a store with more than 40 names | ~14 days |
| Before this card, one or many addresses | 120 a day | 600 a day | ~14 days |

(Five PINs searched side by side, each without repeats: the first falls after
about 10,000 × 5 ÷ 6 ≈ 8,300 guesses. Against one chosen person: about 5,000
guesses, 6 weeks at 120 a day.)

So this card does **not** make a 4-digit PIN hard to guess for an attacker
with many addresses; it stops one address from doing more than 480 guesses a
day, and it ends the lockout as a weapon against staff on their own phones.
What an outsider can still do:

- **Hold new phones out.** Five refusals lock a name for new phones for an
  hour; 200 refusals an hour pause every new phone in the store. Known phones
  carry on; a manager's "Let them sign in" lets one new phone in.
- **Guess PINs** at the rates above. Longer PINs (6 digits: about 4 years
  at 600 a day for the first of five) or a longer name window now that known
  phones are exempt (5 a day per name: about 11 months for the first of five
  4-digit PINs, 2.7 years for one chosen person) would change this; both are
  the owner's call and not in this card.
- **Add audit rows**: at most 31 an hour per address, so many addresses
  still add many rows.
- **Learn a guessed PIN of someone who has left** ("switched off"), which
  signs nobody in.

The name list does not have to be hidden for this design to hold: known
phones are exempt whatever an outsider knows, and unknown names count and
lock exactly like real ones. Hiding it would make guessing slower (the exact
name must be guessed too); that belongs with two-step sign-in, later.

## Consequences

- ✅ A stranger cannot lock a person out of a phone they have used before.
- ✅ One address gets at most 20 guesses an hour across the whole store.
- ✅ Nothing tells who exists or who has left; the audit log holds no typed
  text; addresses are never stored in clear.
- ⚠️ The first sign-in on each phone after this lands is a "new phone"; so
  is every phone after a PIN change, after 180 days away, and after a restore.
- ⚠️ A store's wifi is one address: during an attack from inside the store's
  network, new phones there wait; known phones do not.
- ⚠️ A token in `localStorage` can be read by script on the page, like the
  session token beside it. It is worth less: it signs nobody in without the
  PIN; it only moves that phone's tries into its own bucket.
- ⚠️ On a shared till tablet, the tablet is a known phone for every person
  who has signed in on it, so a colleague there gets 10 tries an hour at
  another's PIN instead of 5.
- ⚠️ Each attempt costs about 0.2 ms more hashing (two HMACs and a SHA-256,
  against about 17 ms for the PIN check) and a few more database round trips;
  an attempt a limit stops skips the PIN check, so an attack costs the Worker
  less CPU than before.
- ⚠️ The parity harness states the changed answers once
  (`ops/parity/sign-in.ts SIGN_IN_RULE`) and counts its uses.

## Alternatives considered

- **A CAPTCHA:** needs a third-party service on every sign-in and a person at
  a till solving puzzles; does nothing for the lockout.
- **Lock per name only (as before):** the lockout is itself the attack.
- **Longer PINs only:** slows guessing but leaves the lockout as a weapon;
  also changes every person's PIN. A later card may do it as well.
- **Hiding the names only:** names are easy to learn in a small store, and
  hiding them leaves both the guessing rate and the lockout as they were.
- **Exponential delays instead of locks:** a delay held per name is the same
  weapon as a lock; a delay per request ties up Worker time.
- **A cookie instead of localStorage:** the Worker sets no cookies today;
  a cookie would go with every request, for nothing.

## Changed (Dec 6, the owner)

The owner chose the longer name window this record left open (card R5: "yes
as recommended"). A phone that has signed in before is never stopped by the
name's lock, so the lock only holds back phones that are not known, and it
now lasts **a day**: the default of `login_lockout_mins` is **1440** (it was
60, the old app's), `login_max_fails` stays 5. A value stored in Settings
still wins; the real Sheet stores 60 and the import carries it, so the
Settings screen warns while the stored value is under 1440 ("Wrong-PIN lockout
is N minutes. …"), and the cutover guides say to set 1440 after the import.
The staging seed stores 1440.

- The lock's words say hours from an hour left ("Try again in about 23 hours,
  or ask a manager to let you sign in."), whole hours rounded up; minutes
  under an hour, as before.
- Housekeeping removed failed-name rows older than 24 hours; it now keeps them
  for the lock's whole length when Settings makes it longer than a day
  (removing the first row would have ended the lock early). At exactly 1440
  minutes nothing changes: the lock ends at 1440, not before.
- The Staff screen's "locked out" reads the same default.

The guessing numbers, recomputed (4-digit PINs, 5 people, 5 guesses per name
per day; the address and overall limits no longer bind):

| Attacker | Guesses against one chosen person | Across the store | Expected time to a PIN broken |
|---|---|---|---|
| One address | 5 a day | 25 a day (5 names × 5) | one chosen person ~1,000 days (2.7 years); the first of five ~330 days (11 months) |
| Many addresses | 5 a day: the name's lock does not care where from | 25 a day | the same: ~2.7 years, ~11 months |
| Before this change (an hour) | 120 a day | 480 a day from one address, 600 from many | ~6 weeks; ~17 days (one address), ~14 days (many) |

What an outsider can still do changes in one way: five refusals now hold a
person's **new** phones out for a day, not an hour. Their known phones carry
on, and a manager's "Let them sign in" lets one new phone in.
