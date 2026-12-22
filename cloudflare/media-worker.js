// Lagringen för ljud och video hos Cloudflare: ett litet program (en Worker) framför en R2-hink.
// Koden klistras in i Workern "quizahoy-media". Hinken ska vara kopplad under namnet BUCKET.
//
//   GET    /f/<sökväg>                 hämta en fil. Öppet för alla, som i Supabase, men sökvägen går inte att gissa.
//   GET    /usage                      hur mycket som används                      (bara värdar)
//   POST   /start {path, type, size}   börja en uppladdning                        (bara värdar)
//   PUT    /part?path&id&n             en bit av filen, högst PART byte            (bara värdar)
//   POST   /done {path, id, parts}     sätt ihop bitarna                           (bara värdar)
//   POST   /abort {path, id}           avbryt                                      (bara värdar)
//   DELETE /f/<sökväg>                 ta bort en fil                              (bara värdar)
//
// Här finns inga hemliga nycklar. Den som anropar skickar sin inloggning från Supabase, och Supabase
// svarar på om det är en värd.
//
// Spärren mot kostnader: 10 GB är gratis. En uppladdning som skulle ta oss över CAP får nej, även räknat
// med uppladdningar som pågår.
const SUPABASE = 'https://ccjiallkgqvkhldbcsgr.supabase.co'
const CAP = 9e9                        // 9 GB, så att det finns marginal upp till gränsen på 10 GB
const MAX = 200 * 1024 * 1024          // största filen
const PART = 16 * 1024 * 1024          // största biten. Cloudflare tar emot högst 100 MB per anrop.
const WAIT = 'vantar/'                 // en tom fil per pågående uppladdning, med storleken i metadata
const OLD = 24 * 3600e3                // en uppladdning som är äldre än så räknas som avbruten
const PATH = /^[0-9a-f-]{36}\/(ljud|video)\/[0-9a-f-]{36}\.[a-z0-9]{2,5}$/

const CORS = {
  'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD, POST, PUT, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, apikey, content-type, range', 'access-control-expose-headers': 'content-length, content-range, etag',
  'access-control-max-age': '86400'
}
const json = (x, status = 200) => Response.json(x, { status, headers: CORS })
class No extends Error { constructor(status, text) { super(text); this.status = status } }

async function needHost(req) {
  const auth = req.headers.get('authorization'), apikey = req.headers.get('apikey')
  if (!auth || !apikey) throw new No(401, 'Logga in som värd först')
  const r = await fetch(`${SUPABASE}/rest/v1/rpc/am_i_host`, { method: 'POST', headers: { authorization: auth, apikey, 'content-type': 'application/json' }, body: '{}' })
  if (!r.ok || await r.json() !== true) throw new No(403, 'Bara värdarna kan ladda upp och ta bort filer')
}

// Allt som ligger i hinken, plus det som håller på att laddas upp. Gamla avbrutna uppladdningar städas bort.
async function usage(env) {
  let used = 0, files = 0, cursor
  do {
    const l = await env.BUCKET.list({ cursor, include: ['customMetadata'] })
    for (const o of l.objects) {
      if (!o.key.startsWith(WAIT)) { used += o.size; files++; continue }
      const m = o.customMetadata || {}
      if (Date.now() - o.uploaded.getTime() < OLD) { used += Number(m.size) || MAX; continue }
      try { await env.BUCKET.resumeMultipartUpload(o.key.slice(WAIT.length), m.id).abort() } catch {}
      await env.BUCKET.delete(o.key)
    }
    cursor = l.truncated ? l.cursor : null
  } while (cursor)
  return { used, files, cap: CAP }
}

const goodPath = p => { if (!PATH.test(p || '')) throw new No(400, 'Ogiltig sökväg'); return p }

async function send(req, env, path) {
  const range = req.headers.has('range')
  let o
  try { o = req.method === 'HEAD' ? await env.BUCKET.head(path) : await env.BUCKET.get(path, range ? { range: req.headers } : {}) }
  catch (e) { if (String(e.message).includes('10039')) return new Response(null, { status: 416, headers: CORS }); throw e }
  if (!o) return json({ error: 'Filen finns inte' }, 404)
  const h = new Headers(CORS)
  o.writeHttpMetadata(h)
  h.set('etag', o.httpEtag); h.set('accept-ranges', 'bytes'); h.set('cache-control', 'public, max-age=31536000, immutable'); h.set('x-content-type-options', 'nosniff')
  let status = 200, len = o.size
  if (range && o.range && req.method === 'GET') {
    const start = o.range.suffix != null ? Math.max(0, o.size - o.range.suffix) : o.range.offset || 0
    len = o.range.suffix != null ? o.size - start : o.range.length ?? o.size - start
    if (len < o.size) { status = 206; h.set('content-range', `bytes ${start}-${start + len - 1}/${o.size}`) }
  }
  h.set('content-length', String(len))
  return new Response(req.method === 'HEAD' ? null : o.body, { status, headers: h })
}

async function handle(req, env) {
  const u = new URL(req.url), is = (m, p) => req.method === m && u.pathname === p
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  const file = u.pathname.startsWith('/f/') ? decodeURIComponent(u.pathname.slice(3)) : null
  if (file != null && (req.method === 'GET' || req.method === 'HEAD')) return send(req, env, goodPath(file))

  await needHost(req)
  if (is('GET', '/usage')) return json(await usage(env))
  if (file != null && req.method === 'DELETE') { await env.BUCKET.delete(goodPath(file)); return json({ ok: true }) }

  if (is('POST', '/start')) {
    const { path, type, size } = await req.json()
    goodPath(path)
    if (!/^(audio|video)\/[\w.+-]+$/.test(type || '')) throw new No(400, 'Bara ljud och video')
    if (!(size > 0 && size <= MAX)) throw new No(413, 'Filen är för stor')
    const now = await usage(env)
    if (now.used + size > CAP) throw new No(507, 'Gratisutrymmet är fullt. Ta bort några filer i biblioteket först.')
    if (await env.BUCKET.head(path)) throw new No(409, 'Filen finns redan')
    const m = await env.BUCKET.createMultipartUpload(path, { httpMetadata: { contentType: type } })
    await env.BUCKET.put(WAIT + path, '', { customMetadata: { id: m.uploadId, size: String(size) } })
    return json({ id: m.uploadId, part: PART })
  }
  if (is('PUT', '/part')) {
    const path = goodPath(u.searchParams.get('path')), n = Number(u.searchParams.get('n')), len = Number(req.headers.get('content-length'))
    if (!(n >= 1 && n <= Math.ceil(MAX / PART))) throw new No(400, 'Fel nummer på biten')
    if (!(len > 0 && len <= PART)) throw new No(413, 'Biten är för stor')
    const p = await env.BUCKET.resumeMultipartUpload(path, u.searchParams.get('id')).uploadPart(n, req.body)
    return json({ partNumber: p.partNumber, etag: p.etag })
  }
  if (is('POST', '/done')) {
    const { path, id, parts } = await req.json()
    goodPath(path)
    const wait = await env.BUCKET.head(WAIT + path)
    const o = await env.BUCKET.resumeMultipartUpload(path, id).complete(parts)
    await env.BUCKET.delete(WAIT + path)
    // Storleken måste stämma med den som räknades mot spärren
    if (o.size !== Number(wait?.customMetadata?.size)) { await env.BUCKET.delete(path); throw new No(400, 'Filen kom inte upp hel. Försök igen.') }
    return json({ size: o.size })
  }
  if (is('POST', '/abort')) {
    const { path, id } = await req.json()
    goodPath(path)
    try { await env.BUCKET.resumeMultipartUpload(path, id).abort() } catch {}
    await env.BUCKET.delete(WAIT + path)
    return json({ ok: true })
  }
  throw new No(404, 'Finns inte')
}

export default {
  async fetch(req, env) {
    try { return await handle(req, env) }
    catch (e) { if (!(e instanceof No)) console.error(e); return json({ error: e instanceof No ? e.message : 'Något gick fel i lagringen' }, e.status || 500) }
  }
}
