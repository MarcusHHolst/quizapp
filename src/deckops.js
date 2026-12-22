// Ändringar i presentationen som små bitar ("ops") i stället för hela presentationen.
// Då kan två värdar jobba samtidigt: det som ändrats skickas slajd för slajd, och
// databasen och den andra värden lägger ihop det. Samma regler gäller i databasen
// (patch_presentation i migration 015) som här.
//
//   { op: 'slide', slide, after }  lägg in eller ersätt en slajd (ny slajd hamnar efter slajden med id = after)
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

// För ångra: lägg in bara det den andra värden faktiskt ändrade (sak för sak) i en äldre kopia av presentationen.
// prev är slajden som den såg ut hos mig innan ändringen kom, next är den nya. Det jag själv jobbar med (mine) rörs inte.
export function mergeSlide(old, prev, next, mine = new Set()) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), byId = s => new Map((s.items || []).map(it => [it.id, it]))
  for (const k of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    if (k === 'items' || same(prev[k], next[k])) continue
    if (k in next) old[k] = structuredClone(next[k]); else delete old[k]
  }
  const was = byId(prev), now = byId(next)
  old.items = (old.items || []).filter(it => mine.has(it.id) || !was.has(it.id) || now.has(it.id))
  for (const [id, it] of now) {
    if (mine.has(id) || same(was.get(id), it)) continue
    const k = old.items.findIndex(x => x.id === id)
    if (k >= 0) old.items[k] = structuredClone(it); else if (!was.has(id)) old.items.push(structuredClone(it))
  }
}
