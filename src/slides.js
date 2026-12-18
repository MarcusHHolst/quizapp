// Presentationens bilder: hur en bild ritas (samma på storbilden, i mobilen och i
// redigeraren) och hur bilder krymps och laddas upp till Supabase Storage.
//
// En slajd ser ut så här:
//   { id, kind: 'slide' | 'question' | 'round', bg: '#6e0a1d', bgImage: 'https://…' | null,
//     q: { kind: 'text' | 'mc', label, fields, facit, options },   (bara frågeslajdar, med facit)
//     title: 'Runda 2',                                              (bara rundstart)
//     ref: { r: 2, q: 3 },   (räknas ut: vilken runda och fråga slajden hör till)
//     items: [ { type: 'text',  x, y, w, h, text, size, color, align, bold },
//              { type: 'image', x, y, w, h, src, fit: 'contain' | 'cover' } ] }
// x, y, w och h är procent av bildens bredd och höjd. size är procent av bredden,
// så texten blir lika stor i förhållande till bilden på en mobil som på projektorn.
import { sb } from './supabase.js'
import { esc } from './ui.js'

export const DEFAULT_BG = '#6e0a1d'

// Övergångar när en slajd visas. Ingen övergång är standard.
export const TRANSITIONS = [['none', 'Ingen'], ['fade', 'Tona in'], ['right', 'In från höger'], ['left', 'In från vänster'], ['up', 'In underifrån'], ['zoom', 'Zooma in']]

// Visa en ny slajd i en ruta, med slajdens övergång. Den gamla ligger kvar under tills den nya är framme.
// simple: bara tona (mobiler, så äldre telefoner inte hackar)
export function showSlideIn(wrap, slide, { animate = true, simple = false } = {}) {
  const t = TRANSITIONS.some(([k]) => k === slide?.transition) ? slide.transition : 'none'
  const old = wrap.querySelector('.stage:not(.leaving)')
  wrap.insertAdjacentHTML('beforeend', slideHTML(slide))
  const neu = wrap.lastElementChild
  if (!old) return
  if (!animate || t === 'none' || matchMedia('(prefers-reduced-motion: reduce)').matches) { wrap.querySelectorAll('.stage').forEach(s => { if (s !== neu) s.remove() }); return }
  old.classList.add('leaving')
  neu.classList.add('entering', `tr-${simple ? 'fade' : t}`)
  setTimeout(() => { wrap.querySelectorAll('.stage.leaving').forEach(s => s.remove()); neu.classList.remove('entering', `tr-${simple ? 'fade' : t}`) }, 700)
}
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
  const valign = { top: 'flex-start', bottom: 'flex-end' }[it.valign] || 'center'
  const font = FONTS.includes(it.font) ? it.font : 'Rubik'
  const deco = [it.underline && 'underline', it.strike && 'line-through'].filter(Boolean).join(' ') || 'none'
  const bw = num(it.borderW, 0)
  const box = `${color(it.fill, '') ? `background:${it.fill};` : ''}${bw && color(it.border, '') ? `border:${bw / 10}cqw solid ${it.border};` : ''}${color(it.fill, '') || bw ? 'padding:.6cqw 1cqw;border-radius:.6cqw;' : ''}`
  const style = `${pos}${box}color:${color(it.color, '#ffffff')};font-size:${num(it.size, 4)}cqw;text-align:${align};justify-content:${valign};`
    + `font-family:'${font}',system-ui,sans-serif;font-weight:${it.bold ? 800 : 500};font-style:${it.italic ? 'italic' : 'normal'};text-decoration:${deco};line-height:${num(it.lh, 1.15)}`
  const lines = (it.text || '').split('\n')
  const body = it.list ? `<ul>${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : esc(it.text || '').replace(/\n/g, '<br>')
  return `<div class="si st-text" data-i="${i}" style="${style}"><div class="tx">${body}</div></div>`
}

// Typsnitten som går att välja. De hämtas från Google Fonts första gången de används.
const FULL = 'ital,wght@0,400;0,700;1,400;1,700'
const AXES = { 'Londrina Solid': 'wght@400;900', Inter: FULL, Montserrat: FULL, Poppins: FULL, 'Playfair Display': FULL, Merriweather: FULL, 'Roboto Mono': FULL, Oswald: 'wght@400;700' }
export const FONTS = ['Rubik', 'Londrina Solid', 'Inter', 'Montserrat', 'Poppins', 'Oswald', 'Bebas Neue', 'Anton', 'Playfair Display', 'Merriweather', 'Lobster', 'Pacifico', 'Permanent Marker', 'Bangers', 'Righteous', 'Press Start 2P', 'Roboto Mono']
const loaded = new Set(['Rubik'])
export function loadFonts(deck) {
  const want = new Set((deck?.slides || [deck]).flatMap(s => (s?.items || []).map(i => i.font)).filter(f => FONTS.includes(f) && !loaded.has(f)))
  want.forEach(f => {
    loaded.add(f)
    const l = document.createElement('link'); l.rel = 'stylesheet'
    l.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(f).replace(/%20/g, '+')}${AXES[f] ? ':' + AXES[f] : ''}&display=swap`
    document.head.append(l)
  })
}

export function slideHTML(s) {
  loadFonts(s)
  if (!s) return `<div class="stage" style="background-color:${DEFAULT_BG}"></div>`
  const img = url(s.bgImage)
  const bg = `background-color:${color(s.bg, DEFAULT_BG)};${img ? `background-image:url('${esc(img)}');` : ''}`
  return `<div class="stage" style="${bg}">${(s.items || []).map(itemHTML).join('')}</div>`
}

export const textItem = (text, o = {}) => ({ type: 'text', x: 10, y: 38, w: 80, h: 24, text, size: 5, color: '#ffffff', align: 'center', bold: true, ...o })
export const blankSlide = (kind = 'slide') => ({ id: uid(), kind, bg: DEFAULT_BG, bgImage: null, items: [] })
export const blankQ = (kind = 'text', label = '') => kind === 'mc'
  ? { kind: 'mc', label, fields: [], facit: '', options: ['', '', ''] }
  : { kind: 'text', label, fields: ['Svar'], facit: [''], options: [] }

// Texter som hänger ihop med frågan: ändras frågan i panelen ändras texten på slajden
const nrItem = () => textItem('Fråga', { x: 5, y: 5, w: 40, h: 10, size: 2.6, align: 'left', color: '#ffcf33', bind: 'nr' })
const labelItem = mc => textItem('', { y: mc ? 18 : 30, h: mc ? 34 : 40, bind: 'label' })
const optItem = () => textItem('', { y: 56, h: 38, size: 3.4, bold: false, bind: 'options' })
const titleItem = () => textItem('', { size: 7, y: 35, h: 30, bind: 'title' })

// Ge en slajd rätt typ. Tomma slajdar får färdiga texter att utgå ifrån.
export function setKind(s, kind) {
  s.kind = kind
  const empty = !s.items.length
  if (kind === 'question') {
    s.q ||= blankQ()
    if (empty) s.items.push(nrItem(), labelItem(s.q.kind === 'mc'))
    if (s.q.kind === 'mc' && !s.items.some(i => i.bind === 'options') && s.items.some(i => i.bind === 'label')) s.items.push(optItem())
  }
  if (kind === 'round' && empty) s.items.push(titleItem())
}

// Uppdatera de kopplade texterna på alla slajdar
export function applyBinds(deck) {
  for (const s of deck.slides) for (const it of s.items) {
    if (!it.bind) continue
    if (it.bind === 'label' && s.q) it.text = s.q.label || 'Skriv frågan i panelen till höger'
    if (it.bind === 'options' && s.q) it.text = s.q.kind === 'mc' ? s.q.options.filter(o => o.trim()).map((o, k) => `${'ABCDEF'[k]}. ${o}`).join('\n') : ''
    if (it.bind === 'nr') it.text = s.kind === 'question' && s.ref?.q ? `Fråga ${s.ref.q}` : 'Fråga'
    if (it.bind === 'title') it.text = s.kind === 'round' ? (s.title || 'Rundans namn') : it.text
  }
}

// Läs ut rundor och frågor ur presentationen, och märk varje slajd med vilken runda och fråga den hör till.
// Allt fram till nästa rundstart hör till samma runda.
export function quizFromDeck(deck) {
  const rounds = []
  let r = null
  for (const s of deck.slides) {
    s.ref = null
    if (s.kind === 'round') { r = { title: s.title || '', questions: [] }; rounds.push(r); s.ref = { r: rounds.length } }
    else if (s.kind === 'question') {
      if (!r) { r = { title: 'Runda 1', questions: [] }; rounds.push(r) }
      const q = s.q || blankQ()
      r.questions.push(q.kind === 'mc'
        ? { kind: 'mc', label: q.label, fields: [], facit: q.facit || '', options: [...q.options] }
        : { kind: 'text', label: q.label, fields: [...q.fields], facit: [...q.facit], options: [] })
      s.ref = { r: rounds.length, q: r.questions.length }
    } else if (r) s.ref = { r: rounds.length }
  }
  return rounds
}

// Gör om frågorna i quizet (från frågeredigeraren) till slajdar: en rundstart per runda och en frågeslajd per fråga
export function slidesFromQuiz(rounds) {
  const out = []
  rounds.forEach(r => {
    const rs = blankSlide('round'); rs.title = r.title; setKind(rs, 'round'); out.push(rs)
    r.questions.forEach(q => {
      const s = blankSlide('question')
      s.q = q.kind === 'mc'
        ? { kind: 'mc', label: q.label.replace(/^Fråga \d+ · /, ''), fields: [], facit: q.facit, options: [...q.options] }
        : { kind: 'text', label: q.label.replace(/^Fråga \d+ · /, ''), fields: [...q.fields], facit: [...q.facit], options: [] }
      setKind(s, 'question'); out.push(s)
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

// ---------- Ljud ----------
// Ljudfiler hör till en slajd (slide.audio) och spelas bara från värddatorn, aldrig i mobilerna.
export const AUDIO_MAX_MB = 25
export async function uploadAudio(file, quizId) {
  if (!file.type.startsWith('audio/') && !/\.(mp3|m4a|aac|wav|ogg|oga|flac|webm)$/i.test(file.name)) throw new Error(`${file.name} är ingen ljudfil`)
  if (file.size > AUDIO_MAX_MB * 1024 * 1024) throw new Error(`${file.name} är större än ${AUDIO_MAX_MB} MB`)
  const ext = (file.name.match(/\.([a-z0-9]{2,5})$/i)?.[1] || 'mp3').toLowerCase()
  const type = file.type || { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac', webm: 'audio/webm' }[ext] || 'audio/mpeg'
  const path = `${quizId}/ljud/${uid()}.${ext}`
  const { error } = await sb.storage.from('media').upload(path, file, { contentType: type, cacheControl: '31536000', upsert: false })
  if (error) throw error
  return { id: uid(), url: sb.storage.from('media').getPublicUrl(path).data.publicUrl, name: file.name.replace(/\.[^.]+$/, ''), kb: Math.round(file.size / 1024) }
}
export const audioClips = deck => (deck?.slides || []).flatMap((s, i) => (s.audio || []).filter(a => url(a.url)).map(a => ({ ...a, slide: s.id, nr: i + 1 })))
