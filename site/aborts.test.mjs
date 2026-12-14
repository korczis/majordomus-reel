// The aborted-request exemption of the browser gate (site/aborts.mjs): yarn test:unit
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { classify, posterServed, posterUrls } from './aborts.mjs';

let server;
let base;
before(async () => {
  server = createServer((req, rsp) => {
    if (req.url === '/v/ok-phone.jpg') rsp.writeHead(200, { 'content-type': 'image/jpeg' }).end('jpeg');
    else if (req.url === '/v/html-phone.jpg') rsp.writeHead(200, { 'content-type': 'text/html' }).end('<p>');
    else rsp.writeHead(404, { 'content-type': 'text/html' }).end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
});
after(() => server.close());

const data = { cuts: [
  { id: 'film', formats: { phone: { poster: 'v/ok-phone.jpg' }, desktop: { poster: 'v/gone-desktop.jpg' } } },
  { id: 'story', formats: { phone: { poster: 'v/html-phone.jpg' } } },
  { id: 'empty' },
] };
const ABORTED = 'net::ERR_ABORTED';

test('posterUrls lists every format poster of a language as absolute URLs', () => {
  assert.deepEqual([...posterUrls(data, base)].sort(),
    [`${base}v/gone-desktop.jpg`, `${base}v/html-phone.jpg`, `${base}v/ok-phone.jpg`]);
});

test('an aborted video request is tolerated as media', () => {
  assert.equal(classify({ url: `${base}v/film-phone.mp4`, errorText: ABORTED, resourceType: 'other' }), 'media');
  assert.equal(classify({ url: `${base}stream`, errorText: ABORTED, resourceType: 'media' }), 'media');
});

test('an aborted poster of the page language goes to the poster check', () => {
  const posters = posterUrls(data, base);
  assert.equal(classify({ url: `${base}v/ok-phone.jpg`, errorText: ABORTED, resourceType: 'image' }, posters), 'poster');
  assert.equal(classify({ url: `${base}v/ok-phone.jpg#x`, errorText: ABORTED, resourceType: 'image' }, posters), 'poster');
});

test('every other aborted or failed request fails', () => {
  const posters = posterUrls(data, base);
  // an image that is not a poster of this language
  assert.equal(classify({ url: `${base}og/film.jpg`, errorText: ABORTED, resourceType: 'image' }, posters), 'fail');
  // a poster of another language: this page's set does not list it
  assert.equal(classify({ url: `${base}v/ok-phone.jpg`, errorText: ABORTED, resourceType: 'image' }, new Set()), 'fail');
  assert.equal(classify({ url: `${base}v/ok-phone.jpg`, errorText: ABORTED, resourceType: 'image' }), 'fail');
  // a poster that failed for any reason but an abort
  assert.equal(classify({ url: `${base}v/ok-phone.jpg`, errorText: 'net::ERR_FAILED', resourceType: 'image' }, posters), 'fail');
  assert.equal(classify({ url: `${base}v/film-phone.mp4`, errorText: 'net::ERR_CONNECTION_RESET', resourceType: 'media' }), 'fail');
});

test('a poster served as a JPEG is confirmed', async () => {
  assert.equal(await posterServed(`${base}v/ok-phone.jpg`), null);
});

test('negative control: an aborted poster that answers 404 still fails', async () => {
  const url = `${base}v/gone-desktop.jpg`;
  assert.equal(classify({ url, errorText: ABORTED, resourceType: 'image' }, posterUrls(data, base)), 'poster');
  assert.equal(await posterServed(url), 'the poster answers 404 text/html');
});

test('a poster served as anything but a JPEG fails', async () => {
  assert.equal(await posterServed(`${base}v/html-phone.jpg`), 'the poster answers 200 text/html');
  const bare = async () => ({ status: 200, headers: new Headers(), body: null });
  assert.equal(await posterServed(`${base}v/x.jpg`, bare), 'the poster answers 200');
});

test('a poster that cannot be fetched fails', async () => {
  const refused = await posterServed('http://127.0.0.1:9/v/ok-phone.jpg');
  assert.match(refused, /^the poster cannot be fetched \(/);
  const thrown = await posterServed('x', async () => { throw new Error('boom'); });
  assert.equal(thrown, 'the poster cannot be fetched (boom)');
});
