// Ett quiz som en fil på datorn, med bilder, ljud och video i. Filen är en vanlig zip som heter .quizahoy:
//   quiz.json   frågor, facit, slajder och anteckningar, i samma form som i säkerhetskopian, och listan med filerna
//   media/…     själva filerna, precis som de ligger i biblioteket
// Lag, namn och svar följer aldrig med. YouTube, Vimeo och GIF:ar är länkar och förblir det.
// Vid uppladdning blir det alltid ett nytt quiz. Filer som finns kvar i biblioteket används igen, resten laddas upp.
import { sb } from './supabase.js'
import { listMedia, uploadMedia, isOurs } from './media.js'
import { savedFile } from './offline.js'
import { restoreCopy } from './backup.js'
import { uid } from './slides.js'

const VERSION = 1, MAX = 2 ** 32 - 1   // större än 4 GB klarar inte det enkla zip-formatet
export const EXT = '.quizahoy'
const no = text => { throw new Error(text) }

// ---------- Zip utan packning (bilder, ljud och video går ändå inte att packa mer) ----------
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n })
async function crc(blob) {
  let c = -1
  for (let at = 0; at < blob.size; at += 8e6) for (const b of new Uint8Array(await blob.slice(at, at + 8e6).arrayBuffer())) c = TABLE[(c ^ b) & 255] ^ (c >>> 8)
  return ~c >>> 0
}
// Tal i zip skrivs med minsta byten först. parts: [antal byte, talet]
function bytes(...parts) {
  const v = new DataView(new ArrayBuffer(parts.reduce((s, [n]) => s + n, 0))); let at = 0
  for (const [n, x] of parts) { n === 2 ? v.setUint16(at, x, true) : v.setUint32(at, x, true); at += n }
  return v.buffer
}
export async function makeZip(files) {
  const out = [], list = []; let at = 0, dir = 0
  for (const { name, blob } of files) {
    const n = new TextEncoder().encode(name), sum = await crc(blob)
    // version, namnet är utf-8, ingen packning, tid, datum (1 jan 1980), kontrollsumma, storlek två gånger, namnets längd, inget extra
    const info = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 33], [4, sum], [4, blob.size], [4, blob.size], [2, n.length], [2, 0]]
    out.push(bytes([4, 0x04034b50], ...info), n, blob)
    list.push(bytes([4, 0x02014b50], [2, 20], ...info, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]), n)
    at += 30 + n.length + blob.size; dir += 46 + n.length
    if (at + dir > MAX) no('Quizet är för stort för en fil. Prova utan videor.')
  }
  return new Blob([...out, ...list, bytes([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, dir], [4, at], [2, 0])], { type: 'application/octet-stream' })
}
// Ger en Map: namn -> { blob, sum }
export async function readZip(file) {
  const bad = 'Filen går inte att läsa. Är det en quizfil, och kom den hem hel?'
  const view = async (a, b) => new DataView(await file.slice(a, b).arrayBuffer())
  try {
    const from = Math.max(0, file.size - 65557), end = await view(from); let e = end.byteLength - 22
    while (e >= 0 && end.getUint32(e, true) !== 0x06054b50) e--
    if (e < 0) no(bad)
    const count = end.getUint16(e + 10, true), at = end.getUint32(e + 16, true), dir = await view(at, at + end.getUint32(e + 12, true)), all = new Map()
    for (let i = 0, p = 0; i < count; i++) {
      if (dir.getUint32(p, true) !== 0x02014b50 || dir.getUint16(p + 10, true)) no(bad)
      const size = dir.getUint32(p + 24, true), len = dir.getUint16(p + 28, true), start = dir.getUint32(p + 42, true)
      const name = new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, len)), head = await view(start, start + 30)
      const data = start + 30 + head.getUint16(26, true) + head.getUint16(28, true)
      if (data + size > at) no(bad)
      all.set(name, { blob: file.slice(data, data + size), sum: dir.getUint32(p + 16, true) })
      p += 46 + len + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true)
    }
    return all
  } catch { return no(bad) }
}

// ---------- Spara ----------
// Alla adresser i quizet som pekar på våra egna filer
const linksIn = quiz => [...new Set(JSON.stringify(quiz).match(/https:\/\/[^\s"'()<>\\]+/g) || [])].filter(isOurs)
const kindOf = url => url.match(/\/(ljud|video)\/[^/]+$/)?.[1].replace('ljud', 'audio') || 'image'

// Vad som skulle hamna i filen: { quiz, media: [{ url, kind, name, size, poster }] }
export async function lookInto(id) {
  const [{ data, error }, { files }] = await Promise.all([sb.rpc('quiz_copies'), listMedia()])
  if (error) throw error
  const quiz = data.quizzes.find(z => z.id === id) || no('Quizet finns inte kvar')
  const byUrl = new Map(files.map(m => [m.url, m])), posters = new Set(files.map(m => m.poster).filter(Boolean))
  // Videornas stillbilder görs om vid uppladdningen, så de behöver inte ligga i filen
  const media = linksIn(quiz).filter(u => byUrl.has(u) || !posters.has(u))
    .map(url => { const m = byUrl.get(url); return { url, kind: m?.kind || kindOf(url), name: m?.name || '', size: Number(m?.size) || 0, poster: m?.poster || null } })
  return { quiz, media }
}

// Hämta en fil. Ger null om den är borttagen.
async function grab(url, signal, onGot) {
  const have = await savedFile(url); if (have) return have
  const r = await fetch(url, { cache: 'no-store', signal })
  if (r.status >= 400 && r.status < 500) return null
  if (!r.ok) throw new Error('Servern svarade inte')
  const parts = [], reader = r.body.getReader(), total = Number(r.headers.get('content-length')) || 0; let got = 0
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onGot(got) }
  if (total && got < total && !r.headers.get('content-encoding')) throw new Error('Filen kom inte hel')
  return new Blob(parts, { type: r.headers.get('content-type') || '' })
}
const clean = s => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 60)

// onStep(del 0–1, text).  Ger { blob, name, lost }, där lost är filerna som inte längre finns
export async function saveQuiz({ quiz, media }, { video = true, signal, onStep = () => {} } = {}) {
  const take = media.filter(m => video || m.kind !== 'video'), total = take.reduce((s, m) => s + m.size, 0) || 1
  const files = [], lost = [], rows = []; let done = 0
  for (const m of media) {
    const row = { ...m, file: null }; rows.push(row)
    if (!take.includes(m)) continue
    onStep(done / total, `Hämtar ${m.name || 'en fil'}…`)
    let blob
    for (let i = 0; ; i++) {
      try { blob = await grab(m.url, signal, got => onStep(Math.min(1, (done + got) / total), `Hämtar ${m.name || 'en fil'}…`)); break } catch (e) {
        if (signal?.aborted) throw e
        if (i >= 2) no(`Det gick inte att hämta ${m.name || 'en av filerna'}. Kolla nätet och försök igen.`)
        await new Promise(ok => setTimeout(ok, 1000 * 2 ** i))
      }
    }
    done += m.size
    if (!blob) { lost.push(m); continue }
    row.type = blob.type; row.size = blob.size
    row.file = `media/${files.length + 1} ${clean(m.name) || m.kind}.${m.url.split('.').pop()}`
    files.push({ name: row.file, blob })
  }
  onStep(1, 'Packar ihop filen…')
  const { title, date, deck, rounds } = quiz
  const info = new Blob([JSON.stringify({ app: 'quizahoy', version: VERSION, saved: new Date().toISOString(), quiz: { title, date, deck, rounds }, media: rows })])
  const blob = await makeZip([{ name: 'quiz.json', blob: info }, ...files])
  signal?.throwIfAborted()
  return { blob, name: `${clean(title) || 'Quiz'}${date ? ` ${date}` : ''}${EXT}`, lost }
}

// ---------- Ladda upp ----------
// Filen kan vara ändrad av någon annan. Id:n och liknande sätts in rakt av när slajderna ritas, så där
// släpps bara bokstäver och siffror igenom. All annan text görs ofarlig när den visas.
const PLAIN = new Set(['id', 'kind', 'type', 'group', 'slide', 'shape', 'mask', 'transition', 'p'])
const safe = x => !x || typeof x !== 'object' || Object.entries(x).every(([k, v]) => PLAIN.has(k) && typeof v === 'string' ? /^[\w.:-]*$/.test(v) : safe(v))

// Läs filen utan att ändra något. Ger { quiz, media, zip }
export async function openQuiz(file) {
  const zip = await readZip(file), head = zip.get('quiz.json') || no('Det där är ingen quizfil från Quizahoy')
  let x
  try { x = JSON.parse(await head.blob.text()) } catch { no('Quizfilen är skadad') }
  if (x?.app !== 'quizahoy') no('Det där är ingen quizfil från Quizahoy')
  if (x.version > VERSION) no('Filen är sparad i en nyare version av Quizahoy. Ladda om sidan och försök igen.')
  const q = x.quiz
  if (typeof q?.title !== 'string' || !Array.isArray(q.rounds) || (q.deck && !Array.isArray(q.deck.slides)) || !Array.isArray(x.media) || !safe(q)) no('Quizfilen är skadad')
  if (q.date && !/^\d{4}-\d\d-\d\d$/.test(q.date)) q.date = null
  const media = x.media.filter(m => isOurs(m?.url)).map(m => ({ ...m, name: String(m.name || ''), poster: isOurs(m.poster) ? m.poster : null }))
  return { quiz: q, media, zip }
}

// Ger { code, lost }, där lost är filerna som varken finns i quizfilen eller i biblioteket.
// Filerna laddas upp först. Går något fel skapas inget quiz, och nästa försök hittar det som redan kom upp.
export async function uploadQuiz({ quiz, media, zip }, title, { signal, onStep = () => {} } = {}) {
  onStep(0, 'Kollar biblioteket…')
  const have = new Set((await listMedia()).files.map(m => m.url)), swap = new Map(), lost = [], home = uid()
  const todo = media.filter(m => !have.has(m.url)), total = todo.reduce((s, m) => s + (zip.get(m.file)?.blob.size || 0), 0) || 1
  let done = 0
  for (const m of todo) {
    signal?.throwIfAborted()
    const part = zip.get(m.file); if (!part) { lost.push(m); continue }
    onStep(done / total, `Laddar upp ${m.name || 'en fil'}…`)
    if (await crc(part.blob) !== part.sum) no(`${m.name || 'En av filerna'} i quizfilen är skadad`)
    const file = new File([part.blob], `${m.name || 'Fil'}.${m.file.split('.').pop()}`, { type: String(m.type || '') })
    const made = await uploadMedia(file, home, { exact: true, onStep: text => onStep(done / total, text) })
    swap.set(m.url, made.url); if (m.poster && made.poster) swap.set(m.poster, made.poster)
    done += part.blob.size
  }
  signal?.throwIfAborted()
  onStep(1, 'Skapar quizet…')
  const text = JSON.stringify(quiz).replace(/https:\/\/[^\s"'()<>\\]+/g, u => swap.get(u) || u)
  return { code: await restoreCopy(JSON.parse(text), title), lost }
}
