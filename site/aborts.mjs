// Which failed request in the browser gate (site/test.mjs) is not a defect of the page.
//
// - An aborted video range request is how a browser stops buffering: tolerated.
// - An aborted poster: the viewer gives every story its own poster (app.js, `vplayer.poster`), so
//   opening the next story while the previous poster is still on the wire makes the browser abort
//   it. Over loopback a poster arrives before the next click and this never shows; on the live
//   site it does on every run (owner's decision, 2026-12-14). It is tolerated only when the URL is
//   a `formats[].poster` of the data/reel.json of the page's own language, the failure is
//   net::ERR_ABORTED, and a direct fetch of the same URL answers 200 image/jpeg, so a missing or
//   wrong poster still fails. Every other aborted image fails.

// every format's poster of a language's data, as absolute URLs (paths are relative to the root)
export const posterUrls = (data, base) => new Set(data.cuts.flatMap((c) =>
  Object.values(c.formats || {}).map((f) => new URL(f.poster, base).href)));

// 'media': tolerated; 'poster': tolerated once posterServed() confirms it; 'fail': a defect
export const classify = ({ url, errorText, resourceType }, posters = new Set()) => {
  if (errorText !== 'net::ERR_ABORTED') return 'fail';
  if (resourceType === 'media' || /\.mp4$/.test(url)) return 'media';
  return posters.has(url.replace(/#.*$/, '')) ? 'poster' : 'fail';
};

// null when the poster is served as a JPEG, else what is wrong with it
export async function posterServed(url, fetchImpl = fetch) {
  try {
    const r = await fetchImpl(url);
    const type = r.headers.get('content-type') || '';
    await r.body?.cancel();
    return r.status === 200 && /^image\/jpeg/.test(type) ? null : `the poster answers ${r.status} ${type}`.trim();
  } catch (e) {
    return `the poster cannot be fetched (${e.cause?.code || e.message})`;
  }
}
