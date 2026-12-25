// Mediefilerna laddas upp och får en rad i biblioteket
// (tabellen media, se supabase/migrations/033_mediebibliotek.sql). Samma fil laddas aldrig upp två gånger:
// varje fil har ett fingeravtryck (hash) och finns det redan används filen som ligger där.
//
// Var en fil ligger står i fältet store:
//   supabase  bilder, videornas stillbilder, och ljud och video från tiden före Cloudflare
//   r2        ljud och video hos Cloudflare, genom programmet i cloudflare/media-worker.js
import { sb } from './supabase.js'
import { uid } from './slides.js'

export const MAX_MB = { image: 10, audio: 25, video: 200 }
export const QUOTA = { supabase: 1024 ** 3, r2: 9e9 }   // Cloudflare ger 10 GB gratis, men vi säger stopp vid 9 (CAP i media-worker.js)
const R2 = 'https://quizahoy-media.marcus-371.workers.dev'
const BACKUP_MB = 50   // så stora filer tar Supabase emot, om Cloudflare inte svarar

const bucket = () => sb.storage.from('media')
const STORES = {
  supabase: {
    async put(path, blob, type) {
      const { error } = await bucket().upload(path, blob, { contentType: type, cacheControl: '31536000', upsert: false })
      if (error) throw error
    },
    url: path => bucket().getPublicUrl(path).data.publicUrl,
    async remove(paths) { const { error } = await bucket().remove(paths); if (error) throw error }
  },
  r2: {
    // Stora filer skickas i bitar, så att ett hack i nätet bara kostar en bit
    async put(path, blob, type, onPart = () => {}) {
      const { id, part } = await r2('POST', '/start', { path, type, size: blob.size }), parts = []
      try {
        for (let at = 0; at < blob.size; at += part) {
          onPart(at / blob.size)
          parts.push(await r2('PUT', `/part?${new URLSearchParams({ path, id, n: parts.length + 1 })}`, blob.slice(at, at + part)))
        }
        onPart(1)
        await r2('POST', '/done', { path, id, parts })
      } catch (e) { r2('POST', '/abort', { path, id }).then(() => STORES.r2.remove([path])).catch(() => {}); throw e }
    },
    url: path => `${R2}/f/${path}`,
    async remove(paths) { for (const p of paths) await r2('DELETE', `/f/${p}`) }
  }
}
// Är det en adress till en av våra egna filer?
export const isOurs = url => typeof url === 'string' && Object.values(STORES).some(s => url.startsWith(s.url('')))
const storeFor = kind => kind === 'image' ? 'supabase' : 'r2'   // mobilerna laddar bilderna, så de ligger kvar hos Supabase

// Anropa lagringen hos Cloudflare med värdens inloggning. Försöker några gånger om nätet hackar.
export async function r2(method, path, body) {
  for (let i = 0; ; i++) {
    let r = null
    try {
      const { data: { session } } = await sb.auth.getSession()
      r = await fetch(R2 + path, { method, body: body && !(body instanceof Blob) ? JSON.stringify(body) : body,
        headers: { authorization: `Bearer ${session?.access_token}`, apikey: import.meta.env.VITE_SUPABASE_KEY } })
      const x = await r.json()
      if (r.ok) return x
      if (r.status < 500 || r.status === 507) throw Object.assign(new Error(x.error), { said: true })
    } catch (e) { if (e.said) throw e }
    if (i >= 3) throw Object.assign(new Error('Fick ingen kontakt med lagringen hos Cloudflare. Försök igen om en stund.'), { away: true })
    await new Promise(ok => setTimeout(ok, 1000 * 2 ** i))
  }
}

const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data }
// Raden från databasen, med adresserna som slajderna använder
const withUrls = m => {
  const small = p => p ? STORES.supabase.url(p) : null   // stillbilden och den lilla bilden ligger alltid hos Supabase
  return { ...m, url: STORES[m.store].url(m.path), poster: small(m.poster), thumb: small(m.thumb), extras: [m.poster, m.thumb].filter(Boolean) }
}

export async function listMedia() {
  const { used, files, folders } = await rpc('media_list')
  return { folders: folders || null, used: Number(used) || 0, files: files.filter(m => STORES[m.store]).map(withUrls) }   // used: utrymmet hos Supabase
}
export const renameMedia = (id, name) => rpc('media_rename', { p_id: id, p_name: name })
// Mappar i biblioteket. De sorterar bara listan, filerna ligger kvar på samma adress.
export const saveFolder = (id, name, parent = null) => rpc('media_folder_save', { p_id: id, p_name: name, p_parent: parent })
export const colorFolder = (id, color) => rpc('media_folder_color', { p_id: id, p_color: color })
export const deleteFolder = id => rpc('media_folder_delete', { p_id: id })
export const moveMedia = (files, folders, to) => rpc('media_move', { p_files: files, p_folders: folders, p_to: to })
// Databasen säger nej om filen används. Först därefter tas själva filen bort.
export async function deleteMedia(m) {
  if (await rpc('media_delete', { p_id: m.id })) {
    await STORES[m.store].remove([m.path])
    if (m.extras.length) await STORES.supabase.remove(m.extras)
  }
}

// ---------- Vad är det för fil? ----------
const TYPES = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime'
}
const extOf = file => file.name.match(/\.([a-z0-9]{2,5})$/i)?.[1].toLowerCase() || ''
const typeOf = file => file.type || TYPES[extOf(file)] || ''
export const kindOfFile = file => typeOf(file).match(/^(image|audio|video)\//)?.[1] || null
// Bilder man klistrar in har inget eget namn
const nameOf = file => { const n = file.name.replace(/\.[^.]+$/, '').trim(); return !n || /^(image|bild)$/i.test(n) ? 'Inklistrad bild' : n }

const sha = async blob => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('')

// ---------- Bilder ----------
const MAX_SIDE = 1920   // längsta sida i pixlar, räcker för en projektor i full HD
const THUMB_W = 360

export const loadImage = src => new Promise((ok, fail) => {
  const i = new Image()
  i.onload = () => ok(i); i.onerror = () => fail(new Error('Bilden gick inte att läsa. Prova en JPG eller PNG.'))
  i.src = src
})
const toBlob = (src, w, h, type, q) => new Promise(ok => {
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h))
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height)
  c.toBlob(ok, type, q)
})
// Krymp bilden innan den laddas upp, så den tar lite plats och laddar snabbt i mobilerna.
// GIF:ar lämnas orörda så att animationen följer med.
async function readImage(file) {
  const src = URL.createObjectURL(file)
  try {
    const img = await loadImage(src), w = img.naturalWidth, h = img.naturalHeight
    const png = file.type === 'image/png'   // PNG kan ha genomskinlig bakgrund, t.ex. en logga
    const clear = png || file.type === 'image/gif' || file.type === 'image/webp', k = Math.min(1, THUMB_W / w)
    const thumb = await toBlob(img, w * k, h * k, clear ? 'image/png' : 'image/jpeg', 0.75)
    if (file.type === 'image/gif') return { blob: file, type: file.type, ext: 'gif', thumb }
    const type = png ? 'image/png' : 'image/jpeg', scale = Math.min(1, MAX_SIDE / Math.max(w, h))
    const blob = await toBlob(img, w * scale, h * scale, type, 0.85)
    // Blev PNG:en större än originalet behåller vi originalet
    return { blob: png && scale === 1 && file.size < blob.size ? file : blob, type, ext: png ? 'png' : 'jpg', thumb }
  } finally { URL.revokeObjectURL(src) }
}

// ---------- Video ----------
// Läs in videon lokalt först: går den att spela i webbläsaren, och ta en stillbild
function readVideo(file) {
  return new Promise((ok, fail) => {
    const v = document.createElement('video'), src = URL.createObjectURL(file)
    const done = (f, x) => { URL.revokeObjectURL(src); f(x) }
    v.muted = true; v.playsInline = true; v.preload = 'auto'
    v.onerror = () => done(fail, new Error(`${file.name} går inte att spela i webbläsaren. Exportera den som MP4 (H.264), t.ex. med HandBrake.`))
    v.onloadedmetadata = () => { if (!v.videoWidth) return v.onerror(); v.currentTime = Math.min(1, (v.duration || 2) / 10) }
    v.onseeked = async () => { const w = Math.min(1280, v.videoWidth); done(ok, await toBlob(v, w, w * v.videoHeight / v.videoWidth, 'image/jpeg', 0.8)) }
    v.src = src
  })
}

// ---------- Uppladdning ----------
// Finns filen redan? Äldre filer saknar fingeravtryck. Har någon av dem exakt samma storlek hämtas den och jämförs.
async function findSame(kind, hash, blob) {
  const list = (await rpc('media_find', { p_hash: hash, p_size: blob.size })).filter(m => m.kind === kind && STORES[m.store])
  const same = list.find(m => m.hash === hash)
  if (same) return same
  const mine = list.length ? await sha(blob) : ''
  for (const m of list.slice(0, 5)) {
    try {
      const r = await fetch(withUrls(m).url)
      if (r.ok && await sha(await r.blob()) === mine) return await rpc('media_add', { p_file: { store: m.store, path: m.path, kind, hash } })
    } catch {}
  }
}

// Ladda upp en fil, eller hitta den i biblioteket. Ger raden med url, och known: true om den redan fanns.
// only: 'image' om bara en bild duger, t.ex. som bakgrund.  folder: mappen i biblioteket som en ny fil hamnar i
// exact: ladda upp bilden precis som den är, t.ex. ur en quizfil där den redan är krympt
export async function uploadMedia(file, quizId, { only = null, folder = null, exact = false, onStep = () => {} } = {}) {
  const kind = kindOfFile(file)
  if (only === 'image' && kind !== 'image') throw new Error('Det där är ingen bild')
  if (!kind) throw new Error(`${file.name} är varken bild, ljud eller video`)
  const max = MAX_MB[kind], tooBig = b => b.size > max * 1024 * 1024, mb = file.size / 1024 / 1024
  if (kind !== 'image' && tooBig(file)) throw new Error(`${file.name} är ${Math.round(mb)} MB. Högst ${max} MB går${kind === 'video' ? ', så korta klippet eller exportera det i 720p eller 1080p' : ''}.`)
  const name = nameOf(file)
  onStep(`Kollar ${name}…`)
  const img = kind === 'image' ? await readImage(file) : null
  if (img && exact) Object.assign(img, { blob: file, type: typeOf(file), ext: extOf(file) })
  const blob = img?.blob || file, type = img?.type || typeOf(file), ext = img?.ext || extOf(file) || type.split('/')[1].replace(/\W.*/, '').slice(0, 5)
  if (tooBig(blob)) throw new Error(`Bilden är större än ${max} MB`)
  const hash = await sha(file)
  // Svarar inte biblioteket ska det ändå gå att ladda upp
  const same = await findSame(kind, hash, blob).catch(() => null)
  if (same) return { ...withUrls(same), known: true }

  const poster = kind === 'video' ? await readVideo(file) : null
  const size = blob.size < 1024 * 1024 ? `${Math.round(blob.size / 1024)} kB` : `${(blob.size / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
  const step = (part = 0) => onStep(`Laddar upp ${name} (${size})…${part ? ` ${Math.round(part * 100)} %` : mb > 10 ? ' Det kan ta en stund.' : ''}`)
  step()
  const id = uid(), base = `${quizId}/${{ image: '', audio: 'ljud/', video: 'video/' }[kind]}${id}`
  const row = { store: storeFor(kind), path: `${base}.${ext}`, kind, name, size: blob.size, hash, poster: null, thumb: null }
  try { await STORES[row.store].put(row.path, blob, type, step) } catch (e) {
    // Svarar inte Cloudflare får en mindre fil ligga hos Supabase i stället
    if (!e.away || blob.size > BACKUP_MB * 1024 * 1024) throw e
    row.store = 'supabase'; step(); await STORES.supabase.put(row.path, blob, type)
  }
  // Stillbilden och den lilla bilden är bara extra. Kommer de inte upp går filen ändå att använda.
  const extra = async (key, path, b) => { if (b) try { await STORES.supabase.put(path, b, b.type); row[key] = path } catch {} }
  await Promise.all([extra('poster', `${base}.jpg`, poster), extra('thumb', `mini/${id}.${img?.thumb?.type === 'image/png' ? 'png' : 'jpg'}`, img?.thumb)])
  const m = await addRow(row)
  if (folder && m.id) await moveMedia([m.id], [], folder).catch(() => {})   // går det inte hamnar filen utanför mapparna
  return withUrls(m)
}
// Filer hos Supabase hittar biblioteket själv i efterhand. En fil hos Cloudflare som inte kom med i listan
// skulle bara ta plats utan att synas, så då tas den bort igen.
async function addRow(row) {
  for (let i = 0; ; i++) {
    try { return await rpc('media_add', { p_file: row }) } catch (e) {
      if (row.store === 'supabase') return row
      if (i >= 2) { STORES.r2.remove([row.path]).catch(() => {}); throw e }
      await new Promise(ok => setTimeout(ok, 1500))
    }
  }
}
