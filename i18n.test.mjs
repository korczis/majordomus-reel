// The narration's command names and the texts the page composes (i18n.mjs): yarn test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unmark, codeSpans, codeFindings, scriptedTexts } from './i18n.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));

test('the voice says a marked command plainly', () => {
  assert.equal(unmark('and `plan next` names the one issue'), 'and plan next names the one issue');
  assert.equal(unmark('no command here'), 'no command here');
});

test('the commands a narration marks as code', () => {
  assert.deepEqual(codeSpans('runs `doctor`, then the `finish` contract'), ['doctor', 'finish']);
  assert.deepEqual(codeSpans('nothing marked'), []);
});

test('a translation names as code exactly the commands the English names', () => {
  assert.deepEqual(codeFindings('plan', 'and `plan next` recomputes', 'a `plan next` přepočítá', 'cs'), []);
  assert.deepEqual(codeFindings('plan', 'and `plan next` recomputes', 'a plan next přepočítá', 'cs'),
    ['cs: scene plan: the command `plan next` the English narration names is not named as code']);
  assert.deepEqual(codeFindings('hooks', 'runs doctor', 'spustí `doctor`', 'cs'),
    ['cs: scene hooks: `doctor` is code here but not in the English narration']);
  // a command named twice is named twice
  assert.equal(codeFindings('x', '`a` and `a`', '`a`', 'cs').length, 1);
});

test('an unclosed mark is refused in either language', () => {
  assert.deepEqual(codeFindings('x', 'runs `doctor', 'spustí `doctor`', 'cs'),
    ['en: scene x: an unclosed ` in the narration']);
  assert.ok(codeFindings('x', '`a`', '`a` `', 'cs').includes('cs: scene x: an unclosed ` in the narration'));
});

test('the texts the page composes through tr, found in its script', () => {
  assert.deepEqual(scriptedTexts("a ${window.tr('Use cases it shows')} b ${window.tr('it\\'s')} "
    + "${window.tr('Use cases it shows')} ${tr(x)}"), ['Use cases it shows', "it's"]);
});

test('every command the film narrates is marked, in English and in Czech', () => {
  const en = JSON.parse(readFileSync(join(DIR, 'scenes.json'), 'utf8'));
  const cs = JSON.parse(readFileSync(join(DIR, 'lang', 'cs.json'), 'utf8'));
  const byId = Object.fromEntries(en.map((s) => [s.id, s.vo]));
  assert.deepEqual(codeSpans(byId.intent), ['plan next']);
  assert.deepEqual(codeSpans(byId.plan), ['plan next']);
  for (const s of en) assert.deepEqual(codeFindings(s.id, s.vo, cs.scenes[s.id].vo, 'cs'), []);
  // the composed heading of the desktop's use cases has its translation
  const html = readFileSync(join(DIR, 'reel.html'), 'utf8');
  for (const k of scriptedTexts(html)) assert.ok(k in cs.text, `cs.json translates "${k}"`);
});
