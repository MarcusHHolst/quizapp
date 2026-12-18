// Presentationens bilder: hur en bild ritas (samma på storbilden, i mobilen och i
// redigeraren) och hur bilder krymps och laddas upp till Supabase Storage.
//
// En bild ser ut så här:
//   { id, bg: '#6e0a1d', bgImage: 'https://…' | null,
//     items: [ { type: 'text',  x, y, w, h, text, size, color, align, bold },
//              { type: 'image', x, y, w, h, src, fit: 'contain' | 'cover' } ] }
// x, y, w och h är procent av bildens bredd och höjd. size är procent av bredden,
// så texten blir lika stor i förhållande till bilden på en mobil som på projektorn.
import { sb } from './supabase.js'
import { esc } from './ui.js'

export const DEFAULT_BG = '#6e0a1d'
const num = (v, d = 0) => Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : d
const color = (c, d) => /^#[0-9a-f]{3,8}$/i.test(c || '') ? c : d
const url = u => /^https:\/\/[^\s"'()<>\\]+$/.test(u || '') ? u : ''
export const uid = () => crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36)

function itemHTML(it, i) {
  const pos = `left:${num(it.x)}%;top:${num(it.y)}%;width:${num(it.w, 20)}%;height:${num(it.h, 10)}%;`
  if (it.type === 'image') {
    const src = url(it.src)
    return `<div class="si st-img" data-i="${i}" style="${pos}">${src ? `<img src="${esc(src)}" style="object-fit:${it.fit === 'cover' ? 'cover' : 'contain'}" alt="" draggable="false">` : ''}</div>`
  }
  const align = ['left', 'center', 'right'].includes(it.align) ? it.align : 'center'
  return `<div class="si st-text" data-i="${i}" style="${pos}color:${color(it.color, '#ffffff')};font-size:${num(it.size, 4)}cqw;text-align:${align};font-weight:${it.bold ? 800 : 500}"><div class="tx">${esc(it.text || '').replace(/\n/g, '<br>')}</div></div>`
}

// Hela bilden som HTML. Den fyller bredden på det den ligger i och håller formatet 16:9.
export function slideHTML(s) {
  if (!s) return `<div class="stage" style="background-color:${DEFAULT_BG}"></div>`
  const img = url(s.bgImage)
  const bg = `background-color:${color(s.bg, DEFAULT_BG)};${img ? `background-image:url('${esc(img)}');` : ''}`
  return `<div class="stage" style="${bg}">${(s.items || []).map(itemHTML).join('')}</div>`
}

export const textItem = (text, o = {}) => ({ type: 'text', x: 10, y: 38, w: 80, h: 24, text, size: 5, color: '#ffffff', align: 'center', bold: true, ...o })
export const blankSlide = () => ({ id: uid(), bg: DEFAULT_BG, bgImage: null, items: [] })

// Gör en bild per fråga (och en rubrikbild per runda) av frågorna i quizet. Facit tas aldrig med.
export function slidesFromQuiz(rounds) {
  const out = []
  rounds.forEach(r => {
    out.push({ ...blankSlide(), items: [textItem(r.title, { size: 7, y: 35, h: 30 })] })
    r.questions.forEach((q, j) => {
      const label = q.label.replace(/^Fråga \d+ · /, '')
      const items = [
        textItem(`Fråga ${j + 1}`, { x: 5, y: 5, w: 40, h: 10, size: 2.6, align: 'left', color: '#ffcf33' }),
        textItem(label, { y: q.kind === 'mc' ? 18 : 30, h: q.kind === 'mc' ? 34 : 40 })
      ]
      if (q.kind === 'mc') items.push(textItem(q.options.map((o, k) => `${'ABCDEF'[k]}. ${o}`).join('\n'), { y: 56, h: 38, size: 3.4, bold: false }))
      out.push({ ...blankSlide(), items })
    })
  })
  return out
}

// Alla bildadresser i en presentation, för att kunna ladda dem i förväg
export const imageUrls = deck => [...new Set((deck?.slides || []).flatMap(s => [s.bgImage, ...(s.items || []).filter(i => i.type === 'image').map(i => i.src)]).filter(u => url(u)))]

// Ladda bilderna i förväg, så de syns direkt när bilden byts
const warmed = new Set()
export function preload(urls) {
  urls.forEach(u => { if (!warmed.has(u)) { warmed.add(u); const i = new Image(); i.src = u } })
}

// ---------- Uppladdning ----------
const MAX = 1920   // längsta sida i pixlar, räcker för en projektor i full HD

function loadImage(file) {
  return new Promise((res, rej) => {
    const i = new Image(), u = URL.createObjectURL(file)
    i.onload = () => { URL.revokeObjectURL(u); res(i) }
    i.onerror = () => { URL.revokeObjectURL(u); rej(new Error('Bilden gick inte att läsa. Prova en JPG eller PNG.')) }
    i.src = u
  })
}

// Krymp bilden innan den laddas upp, så den tar lite plats och laddar snabbt i mobilerna.
// GIF:ar lämnas orörda så att animationen följer med.
async function shrink(file) {
  const img = await loadImage(file)
  const ratio = img.naturalWidth / img.naturalHeight
  if (file.type === 'image/gif') return { blob: file, type: 'image/gif', ext: 'gif', ratio }
  const scale = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight))
  const c = document.createElement('canvas')
  c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale)
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  const png = file.type === 'image/png'   // PNG kan ha genomskinlig bakgrund, t.ex. en logga
  const type = png ? 'image/png' : 'image/jpeg'
  const blob = await new Promise(r => c.toBlob(r, type, 0.85))
  // Blev PNG:en större än originalet behåller vi originalet
  if (png && file.size < blob.size && scale === 1) return { blob: file, type, ext: 'png', ratio }
  return { blob, type, ext: png ? 'png' : 'jpg', ratio }
}

export async function uploadImage(file, quizId) {
  if (!file.type.startsWith('image/')) throw new Error('Det där är ingen bild')
  const { blob, type, ext, ratio } = await shrink(file)
  if (blob.size > 10 * 1024 * 1024) throw new Error('Bilden är större än 10 MB')
  const path = `${quizId}/${uid()}.${ext}`
  const { error } = await sb.storage.from('media').upload(path, blob, { contentType: type, cacheControl: '31536000', upsert: false })
  if (error) throw error
  return { url: sb.storage.from('media').getPublicUrl(path).data.publicUrl, ratio, kb: Math.round(blob.size / 1024) }
}
