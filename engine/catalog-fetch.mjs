// Allowlisted HTTPS catalog reader with bounded reads, LRU cache, and origin cooldowns.
const ALLOW = new Map([
  ['ambientcg.com', '/api/v2/full_json'], ['api.polyhaven.com', '/assets'],
  ['api.openverse.org', '/v1/audio/'], ['commons.wikimedia.org', '/w/api.php'],
]);
const HEADERS = Object.freeze({
  'User-Agent': 'SaltKitAssetSearch/1.1 (local developer catalog)',
  Accept: 'application/json',
});
const MAX_RES_BYTES = 2.5 * 1024 * 1024;
const DEFAULT_COOLDOWN_MS = 15000;
const MAX_COOLDOWN_MS = 300000;

const abortError = () => Object.assign(new Error('Request aborted'), { name: 'AbortError' });
const cancelBody = (res) => { res?.body?.cancel?.().catch(() => {}); };

function parseUrl(input) {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : '';
  if (!/^https:\/\/[^/?#:@\\]+\//i.test(raw)) throw new Error('URL not allowed');
  let u;
  try { u = new URL(raw); } catch { throw new Error('URL not allowed'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || ALLOW.get(u.hostname) !== u.pathname) {
    throw new Error('URL not allowed');
  }
  u.hash = '';
  return { key: u.href, origin: u.origin };
}

function retryAfterMs(headers, t) {
  const raw = typeof headers?.get === 'function'
    ? headers.get('retry-after')
    : headers?.['retry-after'] ?? headers?.['Retry-After'];
  if (!raw) return DEFAULT_COOLDOWN_MS;
  const val = String(raw).trim();
  if (/^\d+$/.test(val)) return Number(val) > 0 ? Math.min(Number(val) * 1000, MAX_COOLDOWN_MS) : DEFAULT_COOLDOWN_MS;
  const at = Date.parse(val);
  return Number.isFinite(at) && at > t ? Math.min(at - t, MAX_COOLDOWN_MS) : DEFAULT_COOLDOWN_MS;
}

function raceAbort(promise, signal, makeErr) {
  if (signal.aborted) return Promise.reject(makeErr());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(makeErr());
    const off = () => signal.removeEventListener('abort', onAbort);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then((v) => { off(); resolve(v); }, (e) => { off(); reject(e); });
  });
}

async function readBounded(res, signal, makeErr) {
  if (typeof res.body?.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await raceAbort(reader.read(), signal, makeErr);
        if (done) break;
        if (!value?.byteLength) continue;
        const view = value instanceof Uint8Array ? value : new Uint8Array(value);
        if ((total += view.byteLength) > MAX_RES_BYTES) throw new Error('Response too large');
        chunks.push(view);
      }
    } catch (err) { reader.cancel().catch(() => {}); throw err; }
    finally { try { reader.releaseLock(); } catch {} }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.byteLength; }
    return out;
  }
  const buf = typeof res.arrayBuffer === 'function'
    ? new Uint8Array(await raceAbort(res.arrayBuffer(), signal, makeErr))
    : typeof res.text === 'function'
      ? new TextEncoder().encode(await raceAbort(res.text(), signal, makeErr))
      : null;
  if (!buf) throw new Error('Catalog fetch failed');
  if (buf.byteLength > MAX_RES_BYTES) throw new Error('Response too large');
  return buf;
}

// Internal read-only JSON. Sharing the parsed object also lets the adapter's
// WeakMap keep its search index until the raw metadata is evicted.
export function catalogReader({
  fetchImpl = globalThis.fetch,
  now = Date.now,
  maxBytes = 5 * 1024 * 1024,
  maxRows = 24,
  ttl = 1800000,
  timeout = 5500,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('Fetch unavailable');
  const cache = new Map(), inFlight = new Map(), cooldowns = new Map();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let cacheBytes = 0;

  const drop = (k) => { const e = cache.get(k); if (e) { cache.delete(k); cacheBytes -= e.bytes; } };
  const put = (k, text, bytes) => {
    drop(k);
    if (ttl <= 0 || maxRows <= 0 || maxBytes <= 0 || bytes > maxBytes) return;
    const t = now();
    for (const [ek, ev] of cache) if (t >= ev.exp) drop(ek);
    while (cache.size > 0 && (cache.size >= maxRows || cacheBytes + bytes > maxBytes)) drop(cache.keys().next().value);
    cache.set(k, { text, bytes, exp: t + ttl });
    cacheBytes += bytes;
  };

  function startJob(key, origin) {
    const ctrl = new AbortController();
    let timedOut = false, done = false;
    const makeErr = () => (timedOut ? new Error('Request timed out') : abortError());
    const timer = Number.isFinite(timeout) ? setTimeout(() => { timedOut = true; ctrl.abort(); }, timeout) : undefined;
    const finish = () => { if (!done) { done = true; clearTimeout(timer); if (inFlight.get(key) === job) inFlight.delete(key); } };
    const promise = (async () => {
      let res;
      try {
        const req = Promise.resolve(fetchImpl(key, {
          method: 'GET', headers: { ...HEADERS }, credentials: 'omit', redirect: 'error', cache: 'no-store', signal: ctrl.signal,
        }));
        req.then((r) => { if (ctrl.signal.aborted) cancelBody(r); }, () => {});
        res = await raceAbort(req, ctrl.signal, makeErr);
      } catch { throw ctrl.signal.aborted ? makeErr() : new Error('Catalog fetch failed'); }
      if (!res || typeof res.status !== 'number') throw new Error('Catalog fetch failed');
      if (res.redirected || (res.status >= 300 && res.status < 400)) { cancelBody(res); throw new Error('Redirects not allowed'); }
      if (res.status === 429 || res.status === 503) {
        const t = now();
        cooldowns.set(origin, Math.max(cooldowns.get(origin) || 0, t + retryAfterMs(res.headers, t)));
        cancelBody(res);
        throw new Error('Origin rate limited');
      }
      if (res.status < 200 || res.status >= 300) { cancelBody(res); throw new Error('Catalog request failed'); }
      let buf;
      try { buf = await readBounded(res, ctrl.signal, makeErr); } catch (err) {
        if (err?.message === 'Response too large') { ctrl.abort(); throw err; }
        throw ctrl.signal.aborted ? makeErr() : new Error('Catalog fetch failed');
      }
      let value;
      try { value = JSON.parse(decoder.decode(buf)); } catch { throw new Error('Invalid JSON response'); }
      if (!done && !ctrl.signal.aborted) put(key, value, buf.byteLength);
      return value;
    })();
    const job = { promise, waiters: 0, cancel() { if (!done) { finish(); ctrl.abort(); } } };
    promise.finally(finish).catch(() => {});
    inFlight.set(key, job);
    return job;
  }

  function join(job, signal) {
    if (signal?.aborted) return Promise.reject(abortError());
    job.waiters += 1;
    return new Promise((resolve, reject) => {
      let settled = false;
      const off = () => signal?.removeEventListener('abort', onAbort);
      const onAbort = () => { if (!settled) { settled = true; off(); if (--job.waiters === 0) job.cancel(); reject(abortError()); } };
      signal?.addEventListener('abort', onAbort, { once: true });
      job.promise.then(
        (text) => { if (!settled) { settled = true; off(); resolve(text); } },
        (err) => { if (!settled) { settled = true; off(); reject(err); } }
      );
    });
  }

  return async function get(url, { signal } = {}) {
    if (signal?.aborted) throw abortError();
    const { key, origin } = parseUrl(url);
    const hit = cache.get(key);
    if (hit) {
      if (now() < hit.exp) { cache.delete(key); cache.set(key, hit); return hit.text; }
      drop(key);
    }
    if (inFlight.has(key)) return join(inFlight.get(key), signal);
    const until = cooldowns.get(origin);
    if (until !== undefined && now() < until) throw new Error('Origin rate limited');
    if (until !== undefined) cooldowns.delete(origin);
    if (inFlight.size >= 4) throw new Error('Catalog is busy. Retry shortly.');
    if (timeout <= 0 || Number.isNaN(timeout)) throw new Error('Request timed out');
    return join(startJob(key, origin), signal);
  };
}
