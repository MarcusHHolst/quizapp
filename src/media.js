// Mediefilerna: bilder, ljud och video laddas upp till Supabase Storage och får en rad i biblioteket
// (tabellen media, se supabase/migrations/033_mediebibliotek.sql). Samma fil laddas aldrig upp två gånger:
// varje fil har ett fingeravtryck (hash) och finns det redan används filen som ligger där.
//
// Var en fil ligger står i fältet store. En ny lagringsplats, som Cloudflare R2, läggs till i STORES.
import { sb } from './supabase.js'
import { uid } from './slides.js'

export const MAX_MB = { image: 10, audio: 25, video: 50 }

const bucket = () => sb.storage.from('media')
const STORES = {
  supabase: {
    async put(path, blob, type) {
      const { error } = await bucket().upload(path, blob, { contentType: type, cacheControl: '31536000', upsert: false })
      if (error) throw error
    },
    url: path => bucket().getPublicUrl(path).data.publicUrl,
    async remove(paths) { const { error } = await bucket().remove(paths); if (error) throw error }
  }
}
const storeFor = () => 'supabase'   // vilken lagringsplats en ny fil hamnar på

const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data }
// Raden från databasen, med adresserna som slajderna använder
const withUrls = m => {
  const at = p => p ? STORES[m.store].url(p) : null
  return { ...m, url: at(m.path), poster: at(m.poster), thumb: at(m.thumb), files: [m.path, m.poster, m.thumb].filter(Boolean) }
}

export async function listMedia() {
  const { used, files } = await rpc('media_list')
  return { used: Number(used) || 0, files: files.filter(m => STORES[m.store]).map(withUrls) }
}
export const renameMedia = (id, name) => rpc('media_rename', { p_id: id, p_name: name })
// Databasen säger nej om filen används. Först därefter tas själva filen bort.
export async function deleteMedia(m) {
  if (await rpc('media_delete', { p_id: m.id })) await STORES[m.store].remove(m.files)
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
// only: 'image' om bara en bild duger, t.ex. som bakgrund
export async function uploadMedia(file, quizId, { only = null, onStep = () => {} } = {}) {
  const kind = kindOfFile(file)
  if (only === 'image' && kind !== 'image') throw new Error('Det där är ingen bild')
  if (!kind) throw new Error(`${file.name} är varken bild, ljud eller video`)
  const max = MAX_MB[kind], tooBig = b => b.size > max * 1024 * 1024, mb = file.size / 1024 / 1024
  if (kind !== 'image' && tooBig(file)) throw new Error(`${file.name} är ${Math.round(mb)} MB. Högst ${max} MB går${kind === 'video' ? ', så korta klippet eller exportera det i 720p' : ''}.`)
  const name = nameOf(file)
  onStep(`Kollar ${name}…`)
  const img = kind === 'image' ? await readImage(file) : null
  const blob = img?.blob || file, type = img?.type || typeOf(file), ext = img?.ext || extOf(file) || type.split('/')[1].replace(/\W.*/, '').slice(0, 5)
  if (tooBig(blob)) throw new Error(`Bilden är större än ${max} MB`)
  const hash = await sha(file)
  // Svarar inte biblioteket ska det ändå gå att ladda upp
  const same = await findSame(kind, hash, blob).catch(() => null)
  if (same) return { ...withUrls(same), known: true }

  const poster = kind === 'video' ? await readVideo(file) : null
  onStep(`Laddar upp ${name} (${mb < 1 ? `${Math.round(blob.size / 1024)} kB` : `${(blob.size / 1024 / 1024).toFixed(1).replace('.', ',')} MB`})…${mb > 10 ? ' Det kan ta en stund.' : ''}`)
  const store = storeFor(kind), id = uid(), base = `${quizId}/${{ image: '', audio: 'ljud/', video: 'video/' }[kind]}${id}`
  const row = { store, path: `${base}.${ext}`, kind, name, size: blob.size, hash, poster: null, thumb: null }
  // Stillbilden och den lilla bilden är bara extra. Kommer de inte upp går filen ändå att använda.
  const extra = async (key, path, b) => { if (b) try { await STORES[store].put(path, b, b.type); row[key] = path } catch {} }
  await Promise.all([STORES[store].put(row.path, blob, type), extra('poster', `${base}.jpg`, poster),
    extra('thumb', `mini/${id}.${img?.thumb?.type === 'image/png' ? 'png' : 'jpg'}`, img?.thumb)])
  return withUrls(await rpc('media_add', { p_file: row }).catch(() => row))
}
