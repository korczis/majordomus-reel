// The Verify production plumbing, with a fake gh: site/await-production.sh (the wait for the commit
// production serves, and the re-check after the checks) and site/dispatch-verify.sh (the dispatch
// after a deploy). yarn test:unit
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SITE = dirname(fileURLToPath(import.meta.url));
const AWAIT = join(SITE, 'await-production.sh');
const DISPATCH = join(SITE, 'dispatch-verify.sh');

const COMMIT = '6429c67267499b149e25e5bf0562136333e7ca02';
const OTHER = 'e4274d8aace08088ef00d443fa78b4cde5faf4bb';
const PAGES = 'd27f05fdf604ddcc502d34e1619238da93dffd1a';
const OLD_PAGES = '1111111111111111111111111111111111111111';

// a gh that answers each kind of call from a file, one line per call (the last line repeats);
// a line FAIL makes that call fail; every call is logged to `calls`
const FAKE = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_DIR/calls"
answer() {
  local n; n=$(( $(cat "$FAKE_DIR/n_$1" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_DIR/n_$1"
  local line; line=$(sed -n "\${n}p" "$FAKE_DIR/$1" 2>/dev/null)
  [ -n "$line" ] || line=$(tail -n 1 "$FAKE_DIR/$1" 2>/dev/null)
  [ "$line" = FAIL ] && { echo "HTTP 502: fake failure" >&2; exit 1; }
  [ "$line" = EMPTY ] && line=""
  printf '%s\\n' "$line"
}
case "$*" in
  *commits/gh-pages*) answer heads ;;
  *pages/builds/latest*) answer builds ;;
  "workflow run"*) answer dispatch ;;
  "run list"*) answer runs ;;
  *) echo "unexpected: $*" >&2; exit 2 ;;
esac
`;

let root;
before(() => { root = mkdtempSync(join(tmpdir(), 'reel-scripts-')); });
after(() => rmSync(root, { recursive: true, force: true }));

let n = 0;
const fakeGh = (answers = {}) => {
  const dir = join(root, `gh-${++n}`);
  spawnSync('mkdir', ['-p', dir]);
  const gh = join(dir, 'gh');
  writeFileSync(gh, FAKE);
  chmodSync(gh, 0o755);
  for (const [k, lines] of Object.entries(answers)) writeFileSync(join(dir, k), `${lines.join('\n')}\n`);
  const calls = () => (existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') : []);
  return { gh, dir, calls };
};
const run = (script, args, env, cwd = SITE) => {
  const r = spawnSync('bash', [script, ...args], { cwd, encoding: 'utf8',
    env: { ...process.env, GITHUB_OUTPUT: '', PAGES_SHA: '', ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const wait = (heads, builds, extra = {}) => {
  const fake = fakeGh({ heads, builds });
  const r = run(AWAIT, [extra.commit || COMMIT], { GH: fake.gh, FAKE_DIR: fake.dir, ATTEMPTS: '3',
    INTERVAL: '0', ...extra.env });
  return { ...r, calls: fake.calls() };
};
const deployOf = (sha, pages = PAGES) => `${pages} deploy: site from ${sha}`;

// ---- site/await-production.sh ------------------------------------------------------------------
test('wait: gh-pages names the commit and Pages built it -> passes and outputs the gh-pages sha', () => {
  const output = join(root, 'github-output');
  writeFileSync(output, '');
  const r = wait([deployOf('6429c67')], [`built ${PAGES}`], { env: { GITHUB_OUTPUT: output } });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, new RegExp(`production serves ${COMMIT}: gh-pages ${PAGES}`));
  assert.match(r.out, new RegExp(`pages_sha=${PAGES}`));
  assert.equal(readFileSync(output, 'utf8'), `pages_sha=${PAGES}\n`);
  assert.equal(r.calls.length, 2);
});

test('wait: production names another commit -> fails after the bounded attempts, naming it', () => {
  const r = wait([deployOf('6429c67')], [`built ${PAGES}`], { commit: OTHER });
  assert.equal(r.code, 1);
  assert.match(r.err, new RegExp(`production does not serve ${OTHER} after 3 attempt\\(s\\): production names `
    + `6429c67 \\(gh-pages ${PAGES}: "deploy: site from 6429c67"\\), not ${OTHER}`));
  assert.equal(r.calls.filter((c) => c.includes('pages/builds')).length, 0, 'no build is read for another commit');
  assert.equal(r.calls.length, 3);
});

test('wait: a full-length sha in the message matches too; fewer than 7 digits never does', () => {
  assert.equal(wait([deployOf(COMMIT)], [`built ${PAGES}`]).code, 0);
  const short = wait([deployOf('6429c6')], [`built ${PAGES}`]);
  assert.equal(short.code, 1);
  assert.match(short.err, /production names no commit/);
});

test('wait: a gh-pages head that is not a deploy names no commit', () => {
  const r = wait([`${PAGES} Initial commit`], [`built ${PAGES}`]);
  assert.equal(r.code, 1);
  assert.match(r.err, /production names no commit \(gh-pages d27f05f[0-9a-f]*: "Initial commit"\)/);
});

test('wait: gh-pages moves to the commit during the wait -> passes', () => {
  const r = wait([deployOf('e4274d8', OLD_PAGES), deployOf('6429c67')], [`built ${PAGES}`]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\[1\/3\] production names e4274d8/);
});

test('wait: the Pages build is still building, then built -> passes after waiting', () => {
  const r = wait([deployOf('6429c67')], [`building ${PAGES}`, `built ${PAGES}`]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\[1\/3\] gh-pages d27f05f[0-9a-f]* names 6429c6[0-9a-f]*; the Pages build is building/);
});

test('wait: Pages last built an older gh-pages commit -> keeps waiting, then fails bounded', () => {
  const r = wait([deployOf('6429c67')], [`built ${OLD_PAGES}`]);
  assert.equal(r.code, 1);
  assert.match(r.err, new RegExp(`the Pages build is built for ${OLD_PAGES}`));
});

test('wait: a Pages build that errored fails at once', () => {
  const r = wait([deployOf('6429c67')], [`errored ${PAGES}`]);
  assert.equal(r.code, 1);
  assert.match(r.err, new RegExp(`the Pages build of gh-pages ${PAGES} errored`));
  assert.equal(r.calls.length, 2);
});

test('wait: an API failure is retried within the bound', () => {
  const r = wait(['FAIL', deployOf('6429c67')], ['FAIL', `built ${PAGES}`]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\[1\/3\] cannot read gh-pages: HTTP 502/);
  assert.match(r.out, /\[2\/3\] cannot read the Pages build: HTTP 502/);
  const down = wait(['FAIL'], []);
  assert.equal(down.code, 1);
  assert.match(down.err, /after 3 attempt\(s\): cannot read gh-pages/);
});

test('re-check: production still on the gh-pages commit the checks ran on -> passes once', () => {
  const r = wait([deployOf('6429c67')], [`built ${PAGES}`], { env: { PAGES_SHA: PAGES, ATTEMPTS: '60' } });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.calls.length, 2);
});

test('re-check: production moved during the checks -> the check is void', () => {
  const r = wait([deployOf('e4274d8', OLD_PAGES)], [`built ${OLD_PAGES}`], { env: { PAGES_SHA: PAGES } });
  assert.equal(r.code, 1);
  assert.match(r.err, new RegExp(`production moved during the check: gh-pages is ${OLD_PAGES} `
    + `\\(deploy: site from e4274d8\\), the check ran on ${PAGES}; the check is void`));
  assert.equal(r.calls.length, 1);
});

test('wait: a commit is required', () => {
  const r = run(AWAIT, [], {});
  assert.notEqual(r.code, 0);
  assert.match(r.err, /usage: site\/await-production.sh <commit>/);
});

// ---- site/dispatch-verify.sh -------------------------------------------------------------------
const GIT_ENV = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
// a clone whose origin has main; `pushed` false leaves origin empty
const checkout = ({ pushed = true } = {}) => {
  const dir = mkdtempSync(join(root, 'repo-'));
  git(dir, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  git(dir, 'init', '-q', '-b', 'main', 'work');
  const work = join(dir, 'work');
  git(work, 'remote', 'add', 'origin', join(dir, 'origin.git'));
  writeFileSync(join(work, 'a.txt'), 'a\n');
  git(work, 'add', 'a.txt');
  git(work, 'commit', '-q', '-m', 'a');
  if (pushed) git(work, 'push', '-q', 'origin', 'main');
  return work;
};
const dispatch = (work, answers, env = {}) => {
  const fake = fakeGh(answers);
  const r = spawnSync('bash', [DISPATCH], { cwd: work, encoding: 'utf8', env: { ...process.env, ...GIT_ENV,
    GH: fake.gh, FAKE_DIR: fake.dir, LIST_ATTEMPTS: '2', LIST_INTERVAL: '0', ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr, calls: fake.calls() };
};

test('dispatch: the deployed source is origin/main head -> dispatches and prints the run URL', () => {
  const work = checkout();
  const head = git(work, 'rev-parse', 'HEAD');
  const url = 'https://github.com/korczis/majordomus-reel/actions/runs/1';
  const r = dispatch(work, { dispatch: ['ok'], runs: ['EMPTY', url] });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.trim(), `Verify production dispatched for ${head.slice(0, 7)}: ${url}`);
  assert.equal(r.calls[0], 'workflow run verify-production.yml --ref main');
  assert.match(r.calls[1], new RegExp(`^run list --workflow verify-production.yml --branch main --event `
    + `workflow_dispatch --limit 5 --json url,headSha --jq .*${head}`));
});

test('dispatch: the run is not listed within the bound -> says so, still exit 0', () => {
  const r = dispatch(checkout(), { dispatch: ['ok'], runs: ['EMPTY'] });
  assert.equal(r.code, 0);
  assert.match(r.out, /dispatched for [0-9a-f]{7}: the run is not listed yet; gh run list --workflow verify-production.yml/);
  assert.equal(r.calls.length, 3);
});

test('dispatch: a source that is not origin/main head -> no dispatch, says why', () => {
  const work = checkout();
  writeFileSync(join(work, 'b.txt'), 'b\n');
  git(work, 'add', 'b.txt');
  git(work, 'commit', '-q', '-m', 'b');
  const r = dispatch(work, { dispatch: ['ok'] });
  assert.equal(r.code, 0);
  assert.match(r.out, /^no Verify production dispatched: the deployed source [0-9a-f]{7} is not origin\/main's head [0-9a-f]{7}/);
  assert.deepEqual(r.calls, []);
});

test('dispatch: uncommitted tracked changes -> no dispatch, says why', () => {
  const work = checkout();
  writeFileSync(join(work, 'a.txt'), 'changed\n');
  const r = dispatch(work, { dispatch: ['ok'] });
  assert.equal(r.code, 0);
  assert.match(r.out, /^no Verify production dispatched: the deployed tree has uncommitted changes/);
  assert.deepEqual(r.calls, []);
});

test('dispatch: origin has no main -> no dispatch, says why', () => {
  const r = dispatch(checkout({ pushed: false }), { dispatch: ['ok'] });
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), 'no Verify production dispatched: cannot read origin/main');
});

test('dispatch: gh missing -> the deploy does not fail, and it says so', () => {
  const r = dispatch(checkout(), {}, { GH: join(root, 'no-such-gh') });
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), 'no Verify production dispatched: gh is not installed; run it by hand: '
    + 'gh workflow run verify-production.yml --ref main');
});

test('dispatch: gh workflow run fails -> the deploy does not fail, and it says so', () => {
  const r = dispatch(checkout(), { dispatch: ['FAIL'] });
  assert.equal(r.code, 0);
  assert.match(r.out, /^no Verify production dispatched: gh workflow run failed \(HTTP 502: fake failure\); run it by hand/);
});

test('deploy.sh runs the dispatch after its push and never fails on it', () => {
  const deploy = readFileSync(join(SITE, 'deploy.sh'), 'utf8').trim().split('\n');
  assert.equal(deploy.at(-2), 'echo "deployed $src to gh-pages"');
  assert.equal(deploy.at(-1), 'site/dispatch-verify.sh || echo "no Verify production dispatched: site/dispatch-verify.sh failed"');
});
