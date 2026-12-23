// Ändringar i presentationen som små bitar ("ops") i stället för hela presentationen.
// Då kan två värdar jobba samtidigt: det som ändrats skickas slajd för slajd, och
// databasen och den andra värden lägger ihop det. Samma regler gäller i databasen
// (patch_presentation i migration 015) som här.
//
//   { op: 'slide', slide, after }  lägg in eller ersätt en slajd (ny slajd hamnar efter slajden med id = after).
//                                  Direkt mellan värdarna följer prev med, slajden före ändringen, så att bara
//                                  det som faktiskt ändrats läggs in (mergeSlide)
//   { op: 'del', id }              ta bort en slajd
//   { op: 'order', ids }           ny ordning (slajdar som inte finns i listan hamnar sist)
//   { op: 'meta', meta }           allt utom slajdarna, t.ex. quizInSlides

// En ögonblicksbild att jämföra med: ordningen, varje slajd som text och resten
export function snapshot(deck) {
  const { slides, ...meta } = deck
  return { order: slides.map(s => s.id), slides: new Map(slides.map(s => [s.id, JSON.stringify(s)])), meta: JSON.stringify(meta) }
}

// Vad har ändrats sedan ögonblicksbilden?
export function diffOps(base, deck) {
  const ops = [], ids = deck.slides.map(s => s.id), now = new Set(ids)
  deck.slides.forEach((s, i) => {
    if (base.slides.get(s.id) !== JSON.stringify(s)) ops.push({ op: 'slide', slide: s, after: i ? ids[i - 1] : null })
  })
  for (const id of base.order) if (!now.has(id)) ops.push({ op: 'del', id })
  const kept = base.order.filter(id => now.has(id)), mine = ids.filter(id => base.slides.has(id))
  if (kept.join() !== mine.join()) ops.push({ op: 'order', ids })
  const { slides, ...meta } = deck
  if (JSON.stringify(meta) !== base.meta) ops.push({ op: 'meta', meta })
  return ops
}

// Lägg in ändringarna i en presentation. Returnerar id:n på slajdar som ändrats eller tagits bort.
export function applyOps(deck, ops) {
  const touched = new Set()
  for (const o of ops || []) {
    if (o.op === 'slide' && o.slide?.id) {
      const i = deck.slides.findIndex(s => s.id === o.slide.id)
      if (i >= 0) deck.slides[i] = o.slide
      else {
        const a = o.after == null ? -1 : deck.slides.findIndex(s => s.id === o.after)
        deck.slides.splice(o.after == null ? 0 : a >= 0 ? a + 1 : deck.slides.length, 0, o.slide)
      }
      touched.add(o.slide.id)
    }
    if (o.op === 'del') { deck.slides = deck.slides.filter(s => s.id !== o.id); touched.add(o.id) }
    if (o.op === 'order' && Array.isArray(o.ids)) {
      const pos = new Map(o.ids.map((id, k) => [id, k]))
      deck.slides = deck.slides.map((s, k) => [s, pos.has(s.id) ? pos.get(s.id) : 1e6 + k]).sort((x, y) => x[1] - y[1]).map(x => x[0])
    }
    if (o.op === 'meta' && o.meta) { for (const k of Object.keys(deck)) if (k !== 'slides') delete deck[k]; Object.assign(deck, o.meta) }
  }
  return touched
}

// ---------- Linjen där rättningen börjar ----------
// deck.gradeAfter är id:t på slajden som linjen ligger efter. Finns ingen linje (eller slajden) blir svaret -1.
export const lineAt = deck => deck?.gradeAfter ? deck.slides.findIndex(s => s.id === deck.gradeAfter) : -1
// Frågor som ligger efter linjen. De hör hemma före den, annars hinner lagen inte svara innan ni rättar.
export const pastLine = deck => { const i = lineAt(deck); return i < 0 ? [] : deck.slides.slice(i + 1).filter(s => s.kind === 'question') }
// Lägg linjen efter de n första slajderna. Den ligger alltid efter minst en slajd.
export function putLine(deck, n) { const s = deck.slides[Math.max(1, n) - 1]; if (s) deck.gradeAfter = s.id; else delete deck.gradeAfter }

// Slå ihop ett värde: mine är hur det ser ut här, prev är det den andra värden utgick från och next det den gjorde om det till.
// Bara det som den andra faktiskt har ändrat läggs in. Har båda ändrat samma sak gäller den andras om win är sant.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
function mergeValue(mine, prev, next, win) {
  if (same(prev, next)) return mine
  if (same(mine, prev) || same(mine, next)) return structuredClone(next)
  if ([mine, prev, next].every(isObj) && mine.kind === prev.kind && prev.kind === next.kind) { mergeKeys(mine, prev, next, win); return mine }
  if ([mine, prev, next].every(Array.isArray) && mine.length === prev.length && prev.length === next.length) return mine.map((v, k) => mergeValue(v, prev[k], next[k], win))
  return win ? structuredClone(next) : mine
}
function mergeKeys(mine, prev, next, win, skip = []) {
  for (const k of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    if (skip.includes(k) || same(prev[k], next[k])) continue
    const v = mergeValue(mine[k], prev[k], next[k], win)
    if (v === undefined) delete mine[k]; else mine[k] = v
  }
}
// Texten och formatet på dess delar (runs) hör ihop och byts alltid tillsammans
function mergeItem(mine, prev, next, win) {
  mergeKeys(mine, prev, next, win, ['text', 'runs'])
  const words = x => [x.text ?? null, x.runs ?? null], a = words(prev), b = words(next), m = words(mine)
  if (same(a, b) || !(win || same(m, a))) return
  for (const k of ['text', 'runs']) if (k in next) mine[k] = structuredClone(next[k]); else delete mine[k]
}

// Lägg in det den andra värden ändrade på en slajd, fält för fält, så att två kan jobba på samma slajd samtidigt.
// old är slajden här (eller i en kopia för ångra), prev och next är slajden före och efter den andras ändring.
// Det jag själv har markerat (mine) rörs inte.
export function mergeSlide(old, prev, next, mine = new Set(), win = true) {
  const byId = s => new Map((s.items || []).map(it => [it.id, it])), ids = s => (s.items || []).map(it => it.id)
  mergeKeys(old, prev, next, win, ['items'])
  const was = byId(prev), now = byId(next)
  old.items = (old.items || []).filter(it => mine.has(it.id) || !was.has(it.id) || now.has(it.id))
  for (const [id, it] of now) {
    if (mine.has(id) || same(was.get(id), it)) continue
    const o = old.items.find(x => x.id === id)
    if (o) mergeItem(o, was.get(id) || {}, it, win); else if (!was.has(id)) old.items.push(structuredClone(it))
  }
  // Ny ordning, t.ex. något som lagts längst fram
  const both = ids(prev).filter(id => now.has(id)), order = ids(next).filter(id => was.has(id))
  if (!same(both, order)) {
    const pos = new Map(ids(next).map((id, k) => [id, k]))
    old.items = old.items.map((it, k) => [it, pos.get(it.id) ?? 1e6 + k]).sort((a, b) => a[1] - b[1]).map(x => x[0])
  }
}
