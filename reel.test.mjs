// reel.html in a real Chrome: a story card lists only the use cases its frame holds, text already
// in the cut's language is not translated again, and a command the narration names is code.
// yarn test:unit; skipped where puppeteer-core or Chrome is missing (the unit CI has neither;
// the render's CHECK=1 is the full gate).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FORMATS = JSON.parse(readFileSync(join(DIR, 'formats.json'), 'utf8')).formats;
const frame = (id) => FORMATS.find((f) => f.id === id);
let puppeteer = null;
try {
  ({ default: puppeteer } = await import('puppeteer-core'));
} catch { /* not installed */ }
const skip = !puppeteer || !existsSync(CHROME) ? 'needs puppeteer-core and Chrome' : false;

let browser;
before(async () => {
  if (!skip) browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
});
after(async () => browser && browser.close());

// a story with `n` long use cases, its titles in the language already (as i18n.mjs hands it)
const story = (n, word = 'Případ') => ({
  id: 'knowledge', title: 'Znalosti repozitáře', url: 'https://majordomus.dev/use-cases/knowledge/',
  use_cases: Array.from({ length: n }, (_, k) => ({ id: `u${k}`,
    title: `${word} ${k + 1}, který je dost dlouhý na to, aby se zalomil na druhý řádek karty` })),
});
const LANG = { lang: 'cs', locale: 'cs-CZ', keep: ['Majordomus'], cues: {},
  text: { 'more on majordomus.dev': 'dalších na majordomus.dev',
    'Use cases it shows': 'Případy užití, které ukazuje',
    'Majordomus · a use-case story': 'Majordomus · příběh z praxe', next: 'další' } };

async function open(f, st, lang, ids, vos, useCases) {
  const page = await browser.newPage();
  await page.setViewport({ width: f.width, height: f.height, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument((fr, s, l, uc) => {
    window.FRAME = fr; window.STORY = s; window.USE_CASES = uc;
    // any fact the page names (facts.mjs derives them for a render)
    window.FACTS = new Proxy({}, { has: () => true, get: (_, k) => (k === 'detail' ? undefined : 7) });
    if (l) window.LANG = l;
  }, f, st, lang, useCases || {});
  await page.setRequestInterception(true);
  // the page and the drawing libraries it loads, as a render loads them; nothing else
  page.on('request', (r) => (/^(file:|https:\/\/cdn\.jsdelivr\.net\/)/.test(r.url()) ? r.continue() : r.abort()));
  await page.goto(pathToFileURL(join(DIR, 'reel.html')).href, { waitUntil: 'load' });
  await page.evaluate((d) => window.setup(d), { durations: ids.map(() => 12), words: ids.map(() => []),
    chunks: [], ids, titles: ids, acts: ids.map(() => ''), useCases: ids.map((id) => (id === 'intent'
      ? Object.keys(useCases || {}) : [])), vos });
  return page;
}

for (const [id, n] of [['phone', 12], ['phone', 2], ['desktop', 30], ['tablet', 3]]) {
  test(`a ${id} story card with ${n} use cases fits its frame`, { skip }, async () => {
    const f = frame(id);
    const page = await open(f, story(n), LANG, ['story'], ['']);
    const r = await page.evaluate((fr) => {
      const card = document.getElementById('story');
      const items = [...card.querySelectorAll('.story-list li')];
      const vis = card.querySelector('.col-vis');
      return { listed: items.filter((li) => !li.classList.contains('more')).length,
        more: (card.querySelector('.story-list li.more') || {}).textContent || '',
        bottom: card.querySelector('.story-url').getBoundingClientRect().bottom,
        floor: fr.height - fr.safe[3], zoom: vis ? Number(vis.style.zoom) : 1,
        misses: window.langMisses(), urlAt: Number(card.querySelector('.story-url').dataset.at) };
    }, f);
    await page.close();
    assert.ok(r.listed >= 1 && r.listed <= n, `listed ${r.listed} of ${n}`);
    if (r.listed < n) assert.equal(r.more, `+${n - r.listed} dalších na majordomus.dev`);
    else assert.equal(r.more, '');
    if (id === 'phone') assert.ok(r.bottom <= r.floor, `address at ${r.bottom} under the floor ${r.floor}`);
    else assert.equal(r.zoom, 1, 'the column keeps the size it was drawn for');
    if (n === 12) assert.ok(r.listed < n, 'a long list folds');
    assert.equal(r.urlAt, +(1.4 + r.listed * 0.42).toFixed(2));
    // the titles came localised: nothing of the card is reported untranslated
    assert.deepEqual(r.misses, []);
  });
}

test('the desktop use cases a scene shows are translated once', { skip }, async () => {
  const uc = { 'a-case': { title: 'Případ v jazyce střihu', category: 'x' } };
  const page = await open(frame('desktop'), null, LANG, ['intent'], ['a `plan next` určí'], uc);
  const r = await page.evaluate(() => ({
    head: document.querySelector('#intent .uc-hd').textContent,
    title: document.querySelector('#intent .uc-row b').textContent,
    misses: window.langMisses(),
  }));
  await page.close();
  assert.equal(r.head, 'Případy užití, které ukazuje');
  assert.equal(r.title, 'Případ v jazyce střihu');
  assert.ok(!r.misses.includes('Případ v jazyce střihu'), 'a localised title is not looked up again');
  assert.ok(!r.misses.includes('Use cases it shows'));
});

test('a command the narration names is code, never translated nor reported', { skip }, async () => {
  const page = await open(frame('desktop'), null, LANG, ['intent'], ['a `plan next`, určí jedno issue']);
  const r = await page.evaluate(() => {
    window.renderAt(6);
    const narr = document.querySelector('#intent .narr');
    return { codes: [...narr.querySelectorAll('code')].map((c) => c.textContent),
      text: narr.textContent.replace(/\s+/g, ' ').trim(), leaks: window.langLeaks() };
  });
  await page.close();
  assert.deepEqual(r.codes, ['plan', 'next']);
  assert.equal(r.text, 'a plan next, určí jedno issue');
  assert.ok(!r.leaks.includes('next'), `leaks: ${r.leaks.join(', ')}`);
});

test('without the marks the same narration leaks the English word', { skip }, async () => {
  const page = await open(frame('desktop'), null, LANG, ['intent'], ['a plan next určí jedno issue']);
  const leaks = await page.evaluate(() => { window.renderAt(6); return window.langLeaks(); });
  await page.close();
  assert.ok(leaks.includes('next'), 'the detector still sees English outside code');
});
