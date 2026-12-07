// ============================================================
//  no-archive-class — nobody is told to add the paid storage class again
// ============================================================
//  On Dec 6, 2026 Cloudflare billed US$9.90 for five R2 "Infrequent Access"
//  operations. That class has no free allowance, bills every operation by the
//  million (rounded UP), and a lifecycle rule that moves a file into it is
//  itself an operation. Our own cost table already said "the free allowance is
//  Standard storage only"; the setup checklist told the owner to add the rule
//  anyway (card P5-12c). This suite stops that advice coming back unnoticed:
//
//   1. No file under docs/ or ops/ tells a reader to add, create, set up, put,
//      apply, enable or configure that class or a rule moving files into it.
//      A passage that says NOT to is allowed, but only in a file on the list
//      below, and only when the SAME sentence says "do not", "not advised",
//      "never", "no such rule" or "remove". (A sentence that describes the
//      rule without telling anyone to set it, such as "the storage rule costs
//      more than it saves", has no instruction verb and needs no allowance.)
//   2. Nothing that configures or deploys sets a storage class or a lifecycle
//      transition: ops/wrangler.toml, ops/tools, the workflows, ops/package.json
//      and the code under ops/src (comments aside). The backups' 90-day rule
//      DELETES; that is not a transition and stays.
//
//  Why a root suite and not an ops test: it reads docs/ as well as ops/, needs
//  no database, and runs in the same quick job as the docs guard.
// ============================================================
const fs = require('fs');
const path = require('path');
const H = require('./_lib/harness');
const t = H.suite('No archive class — Infrequent Access is never advised');

const ROOT = H.REPO;

// The files where a corrected passage may say "do not add a rule ...". Adding a file here is a decision.
const MAY_SAY_DO_NOT = [
  'docs/guides/hosted-setup-checklist.md',
  'docs/guides/hosted-deploy.md',
  'docs/components/receipts.md',
  'docs/components/settings.md',
];

const CLASS_TERM = /infrequent[ _-]?access|cheaper (?:archive )?(?:storage|class)|archive (?:class|storage)|storage[ _-]class/i;
// An instruction to a reader: a verb that makes the rule, or "Move ..." opening a sentence. Not "moves" or "move" inside a description.
const INSTRUCTION = /\b(add|create|set up|put|apply|enable|configure|turn on)\b|^\W*move\b/i;
const SAYS_NOT = /\b(do not|don't|not advised|never|no such rule|remove)\b/i;

const SKIP_DIRS = new Set(['node_modules', '.git', '.wrangler', 'dist', 'public']);
const TEXT = /\.(md|ts|mjs|js|json|toml|yml|yaml|txt|sql)$/;
function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (TEXT.test(name) && !/package-lock\.json$|\.generated\.ts$/.test(name)) out.push(p);
  }
  return out;
}

// Split a file into sentences with their line numbers. A paragraph is a run of non-blank lines; line breaks inside
// it are only wrapping, so a sentence is found across them. A table cell or a sentence end closes a sentence.
function sentences(text) {
  const out = [];
  const para = /[^\n]+(?:\n[^\n]+)*/g;
  let m;
  while ((m = para.exec(text))) {
    const flat = m[0].replace(/\n/g, ' ');
    const sent = /(?:[^.!?|]|[.!?](?!\s|$))+(?:[.!?|]+|$)/g;
    let s;
    while ((s = sent.exec(flat))) {
      const at = m.index + s.index + (s[0].length - s[0].trimStart().length);
      out.push({ text: s[0], line: text.slice(0, at).split('\n').length });
    }
  }
  return out;
}

// The rule itself, over a text: the sentences that tell someone to set the class, minus the permitted "do not" ones.
function advice(rel, text) {
  const hits = [];
  for (const s of sentences(text)) {
    if (!CLASS_TERM.test(s.text) || !INSTRUCTION.test(s.text)) continue;
    if (MAY_SAY_DO_NOT.includes(rel) && SAYS_NOT.test(s.text)) continue;
    hits.push(rel + ':' + s.line + '  ' + s.text.trim().slice(0, 110));
  }
  return hits;
}

// The second rule, over a configuration or code text: a line (not a comment) that names a class or a transition.
const CONFIG_TERM = /storage[ _-]class|InfrequentAccess|infrequent[ _-]?access|lifecycle[^\n]*\b(transition|storage)|transition[^\n]*(storage|class)/i;
function configHits(rel, text) {
  const hits = [];
  text.split('\n').forEach((line, i) => {
    const code = line.trim();
    if (/^(#|\/\/|\*|\/\*)/.test(code)) return;
    if (CONFIG_TERM.test(code)) hits.push(rel + ':' + (i + 1) + '  ' + code.slice(0, 110));
  });
  return hits;
}

// ── 1. The advice ───────────────────────────────────────────
t.section('No file under docs/ or ops/ tells a reader to add the Infrequent Access class');
const files = walk(path.join(ROOT, 'docs'), []).concat(walk(path.join(ROOT, 'ops'), []));
t.ok('the scan finds the docs and the ops files (' + files.length + ')', files.length > 100);
const adviceHits = [];
for (const f of files) {
  const rel = path.relative(ROOT, f).split(path.sep).join('/');
  adviceHits.push(...advice(rel, fs.readFileSync(f, 'utf8')));
}
t.eq('no sentence advises it' + (adviceHits.length ? ': ' + adviceHits.join(' || ') : ''), adviceHits, []);

// ── 2. The configuration ────────────────────────────────────
t.section('Nothing that configures or deploys sets a storage class or a lifecycle transition');
const configFiles = ['ops/wrangler.toml', 'ops/package.json']
  .map(r => path.join(ROOT, r))
  .concat(walk(path.join(ROOT, 'ops', 'tools'), []), walk(path.join(ROOT, 'ops', 'src'), []), walk(path.join(ROOT, '.github', 'workflows'), []));
t.ok('wrangler.toml, the tools, the workflows and the app code are all scanned', configFiles.length > 20);
const configFound = [];
for (const f of configFiles) {
  const rel = path.relative(ROOT, f).split(path.sep).join('/');
  configFound.push(...configHits(rel, fs.readFileSync(f, 'utf8')));
}
t.eq('none does' + (configFound.length ? ': ' + configFound.join(' || ') : ''), configFound, []);

// ── 3. The rules have teeth (on text that is not in the repository) ──
t.section('The rules fail on the sentence that caused the bill, and let the corrected wording through');
const OLD = 'Add a rule that moves a file to the cheaper infrequent access storage after 30 days.';
t.ok('the old checklist sentence is caught', advice('docs/guides/hosted-setup-checklist.md', OLD).length === 1);
t.ok('...also when the file is wrapped over two lines', advice('docs/guides/x.md', 'Add a rule that moves a file to the cheaper\ninfrequent access storage after 30 days.').length === 1);
t.ok('...and in a table cell', advice('docs/guides/x.md', '| Receipts | Private. Create a lifecycle rule to the InfrequentAccess class |').length === 1);
t.ok('"do not" is allowed in a listed file', advice('docs/guides/hosted-setup-checklist.md', 'Do not add a rule that moves files to "infrequent access" storage.').length === 0);
t.ok('...but not in a file that is not listed', advice('docs/guides/other.md', 'Do not add a rule that moves files to "infrequent access" storage.').length === 1);
t.ok('...and not when the "do not" is in the sentence before', advice('docs/guides/hosted-setup-checklist.md', 'Do not be tempted. Add a rule that moves files to "infrequent access" storage.').length === 1);
t.ok('a sentence about the class with no instruction in it is fine', advice('docs/components/x.md', 'Infrequent Access has no free allowance.').length === 0);
t.ok('storage_class in wrangler.toml is caught', configHits('ops/wrangler.toml', '[[r2_buckets]]\nbucket_name = "x"\nstorage_class = "InfrequentAccess"').length === 1);
t.ok('...but not as a comment', configHits('ops/wrangler.toml', '# never set storage_class = "InfrequentAccess"').length === 0);
t.ok('a lifecycle rule that deletes is fine', configHits('ops/wrangler.toml', 'npx wrangler r2 bucket lifecycle add storeops-backups keep-90-days --expire-days 90').length === 0);
t.ok('a lifecycle transition is caught', configHits('ops/tools/x.mjs', 'run("wrangler r2 bucket lifecycle add b r --transition-storage-class IA")').length === 1);

t.done();
