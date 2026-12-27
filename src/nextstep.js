// Den gula knappen i Kör quiz: räknar ut vad som är nästa steg just nu.
// Här finns bara reglerna, ingen koppling till skärmen eller databasen, så att de går att läsa uppifrån och ner.
//
// c beskriver läget:
//   view    'scen' eller 'ratt' (vilken flik värden har framme)
//   mode    vad storbilden visar: lobby, slide, status, scores, reveal, grading, podium, camera
//   slides  [{ kind, name, type, q, r, wheel, poll }]  q = frågan på slajden, r = rundan den hör till, wheel = snurrhjulet, poll = 'poll' eller 'box' (åsikter)
//   i       slajden som syns (eller är förberedd när storbilden visar något annat)
//   pick    slajden som är vald i slajdlistan, eller -1
//   rounds  [{ id, name, solo, status }]
//   qs      [{ id, nr, label, r, left, shown, done }]  left = orättade svar, shown = avslöjad, done = avslöjad och rättad
//   sel     frågan som är vald i rättningen (id)
//   doubts  hur många tveksamma svar den har
//   buzz    { open, turn, right, all }  spaken på frågan som syns, eller null
//   trap    { step, n, all, next }  trappan som syns, eller null. all = alla lag har låst, next = nästa ledtråd
//   media   { kind, name } ljud eller video på slajden som inte har spelats än, eller null
//   bet     { n, of } så många lag har satsat, när lagen satsar på frågan som syns, annars null
//   live    { sent, none, missing } livefrågan som syns, eller null. missing = det som saknas innan den går att skicka
//   nofacit frågan som är vald i rättningen har inget facit än (bara livefrågor)
//   ready   { n, of } hur många lag som är klara
//   lines   { k, of, trap } avslöjandet som pågår steg för steg, eller null. Para ihop: k linjer av of är framme.
//           Trappan (trap: true): ledtråd k av of visas igen, med lagen som låste där
//   wheel   { spun, busy, sized } snurrhjulet på slajden som syns, eller null. busy = det snurrar just nu, sized = fälten är olika stora
//   poll    { open, sub } omröstningen eller önskelådan på slajden som syns, eller null. open = null när den inte har öppnats än
//   over    tiden är ute på frågan som syns
//   line    slajden som linjen "Rättningen börjar" ligger efter, eller -1. Slajderna efter den är avslutningen
//
// Svaret: { label, sub, act, d } där act och d blir knappens data-act och data-*. Utan act går den inte att trycka på.
// { judge: true } betyder att knappen delas i Rätt och Fel.
const thing = r => r.solo ? 'frågan' : 'rundan'
const ref = r => r.solo ? r.name.toLowerCase() : r.name

// Frågan som rättningen öppnas på. Mitt i quizet: den ni är på, eller den senaste om slajden inte har någon fråga.
// När rättningen börjar på slutet: den första som inte är rättad, sedan den första som inte är avslöjad.
export function gradeStart({ slides, i, qs, rounds, mode, line = -1 }) {
  const ended = rounds.length > 0 && rounds.every(r => r.status === 'closed')
  const atLine = mode === 'slide' && line >= 0 && i >= line && !rounds.some(r => r.status === 'open')
  const closed = qs.filter(q => q.r.status === 'closed')
  const first = (ended || atLine) && closed.find(q => q.left) || ended && closed.find(q => !q.done)
  if (first) return first
  const here = slides.slice(0, i + 1).map(s => s.q).filter(q => q && q.r.status !== 'draft').pop()
  return here || (slides.some(s => s.q) ? null : qs.find(q => q.r.status === 'open') || closed.at(-1)) || qs[0] || null
}

// Finns det en tidigare fråga som är rättad men inte avslöjad? Då väntar avslöjandet tills allt är rättat,
// så att lagen får se facit i rätt ordning.
export const heldBack = (qs, q) => qs.slice(0, Math.max(0, qs.indexOf(q))).some(x => x.r.status === 'closed' && !x.left && !x.done)

export function nextStep(c) {
  const { slides, rounds, qs, i, mode, line = -1 } = c
  const qsOf = r => qs.filter(q => q.r === r)
  const open = rounds.find(r => r.status === 'open')
  const closedQs = qs.filter(q => q.r.status === 'closed'), ended = rounds.length > 0 && rounds.every(r => r.status === 'closed')
  const allShown = ended && qs.every(q => q.done)
  const close = r => ({ label: `Stäng ${thing(r)}`, sub: c.over ? 'Tiden är ute' : c.live?.none && !c.live.sent ? 'Bara poäng, ingen fråga' : !c.ready?.of ? 'Lagens svar låses' : c.ready.n >= c.ready.of ? 'Alla lag är klara' : `${c.ready.n} av ${c.ready.of} lag är klara`, act: 'close', d: { r: r.id, now: 1 } })
  // Rakt till prispallen efter sista facit, så att ställningen inte avslöjar vinnaren. Den visas med knappen Ställning.
  const podium = { label: 'Visa prispallen', sub: 'Alla frågor är avslöjade', act: 'display', d: { m: 'podium' } }
  const finished = { label: 'Kvällen är klar', sub: 'Tack för ikväll!' }
  const first = line < 0 ? -1 : slides.findIndex((x, k) => k > line && x.kind === 'slide')   // avslutningens första slajd
  const unseen = () => { const k = slides.findIndex(x => x.kind === 'question' && x.r?.status === 'draft')
    return k < 0 ? null : { label: `Visa fråga ${slides[k].q?.nr ?? ''}`.trim(), sub: 'Den har inte visats än', act: 'slide', d: { n: k } } }
  const grade = () => { const q = closedQs.find(q => q.left) || closedQs.find(q => !q.done); return { label: qs.some(q => q.shown) ? 'Fortsätt rätta' : 'Börja rätta', sub: q ? `Fråga ${q.nr} av ${qs.length}` : '', act: 'view', d: { v: 'ratt' } } }

  // ---------- Trappan: ledtrådarna visas igen en i taget, sedan kommer svaret och poängen ----------
  if (c.lines?.trap && (c.view === 'ratt' || !slides[c.pick])) return c.lines.k < c.lines.of
    ? { label: `Visa steg ${c.lines.k + 1} av ${c.lines.of}`, sub: 'Vilka låste där?', act: 'pline', d: { k: c.lines.k + 1 } }
    : { label: 'Visa svaret', sub: 'Poängen kommer samtidigt', act: 'pline', d: { k: 0 } }
  // ---------- Para ihop: de rätta linjerna ritas en i taget, sedan kommer poängen ----------
  if (c.lines && !c.lines.trap && (c.view === 'ratt' || !slides[c.pick])) return c.lines.k < c.lines.of
    ? { label: `Rita linje ${c.lines.k + 1} av ${c.lines.of}`, sub: 'Visas på storbilden direkt', act: 'pline', d: { k: c.lines.k + 1 } }
    : { label: 'Visa poängen', sub: 'Lagens mobiler visar facit', act: 'pline', d: { k: 0 } }

  // ---------- Rättningen ----------
  if (c.view === 'ratt') {
    const back = sub => ({ label: 'Tillbaka till scenen', sub, act: 'view', d: { v: 'scen' } })
    if (!closedQs.length) return back('Inget att rätta än')
    if (c.nofacit) return { label: 'Skriv facit först', sub: 'Eller sätt poängen själv' }
    const q = qs.find(q => q.id === c.sel), go = (q, sub = q.label) => ({ label: `${q.left ? 'Rätta' : 'Gå till'} fråga ${q.nr}`, sub, act: 'gsel', d: { q: q.id } })
    if (!ended) {   // kvällen pågår: rätta utan att något syns för lagen
      if (q?.r.status === 'closed' && q.left) return { label: 'Godkänn poängen', sub: 'Storbilden ändras inte', act: 'accept', d: { q: q.id, r: q.r.id } }
      const n = closedQs.find(q => q.left)
      return n ? go(n) : back('Allt hittills är rättat')
    }
    if (q && !q.done && heldBack(qs, q)) {
      if (q.left) return { label: 'Godkänn poängen', sub: 'Avslöjas sedan, i tur och ordning', act: 'accept', d: { q: q.id, r: q.r.id } }
      const n = qs.slice(qs.indexOf(q) + 1).find(q => q.left) || qs.find(q => q.left)
      return n ? go(n) : go(qs.find(q => !q.done), 'Allt är rättat, dags att avslöja')
    }
    if (q && !q.done) return {
      label: q.left ? 'Godkänn och avslöja' : 'Avslöja',
      sub: q.left && c.doubts ? `Kolla ${c.doubts} ${c.doubts === 1 ? 'tveksamt' : 'tveksamma'} först` : 'Visas på storbilden direkt', act: 'reveal', d: { q: q.id } }
    const n = qs.slice(qs.indexOf(q) + 1).find(q => !q.done) || qs.find(q => !q.done)
    return n ? go(n) : mode === 'podium' ? back('Prispallen visas') : podium
  }

  // ---------- En slajd är vald i slajdlistan ----------
  const p = slides[c.pick]
  if (p) {
    const r = p.kind === 'slide' ? null : p.r, what = p.q ? `Fråga ${p.q.nr}` : r?.name
    return { label: `Visa slajd ${c.pick + 1}`, act: 'slide', d: { n: c.pick, pick: 1 },
      sub: !r ? p.name : r.status === 'open' ? `${what} är öppen` : r.status === 'closed' ? `${what} är redan stängd` : open ? `${open.name} stängs och ${what.toLowerCase()} öppnas` : `${what} öppnas för lagen` }
  }

  // ---------- Scenen, när storbilden visar något annat än presentationen ----------
  const s = slides[i], later = r => slides.some((x, k) => k > i && x.kind === 'question' && x.r === r)
  if (mode !== 'slide') {
    if (mode === 'camera') return { label: 'Stäng kameran', sub: `Tillbaka till ${c.back}`, act: 'camback', d: {} }
    if (mode === 'podium') {
      if (first < 0) return finished
      const n = Math.max(first, i)
      return { label: slides[n].wheel ? 'Visa snurrhjulet' : 'Visa avslutningen', sub: slides[n].wheel ? 'Slumpen får bestämma' : slides[n].name || `Slajd ${n + 1}`, act: 'slide', d: { n } }
    }
    if (allShown) return podium
    if (ended && ['grading', 'reveal'].includes(mode)) return grade()
    if (slides.length) return mode === 'lobby' && rounds.every(r => r.status === 'draft') && i === 0
      ? { label: 'Starta kvällen', sub: 'Visar första slajden', act: 'display', d: { m: 'slide' } }
      : { label: `Visa slajd ${i + 1}`, sub: 'Tillbaka till presentationen', act: 'display', d: { m: 'slide' } }
    // Ett quiz utan presentation: rundorna öppnas och stängs härifrån
    const next = rounds.find(r => r.status === 'draft')
    if (open) return close(open)
    if (next) return { label: `Öppna ${thing(next)}`, sub: next.name, act: 'open', d: { r: next.id } }
    return ended ? grade() : { label: 'Inga frågor än', sub: 'Bygg quizet i presentationen' }
  }

  // ---------- Scenen med presentationen ----------
  if (c.wheel?.busy) return { label: 'Snurrar…', sub: 'Slumpen bestämmer' }
  if (c.wheel && !c.wheel.spun) return { label: 'SNURRA', sub: c.wheel.sized ? 'Större fält har större chans' : 'Alla fält har lika stor chans', act: 'spin', d: {} }
  if (c.poll && c.poll.open !== false) {
    const what = s.poll === 'box' ? 'önskelådan' : 'omröstningen'
    return c.poll.open ? { label: `Stäng ${what}`, sub: c.poll.sub, act: 'pclose', d: {} } : { label: `Öppna ${what}`, sub: 'Alla svarar i sin mobil', act: 'popen', d: {} }
  }
  if (s?.r?.status === 'draft' && s.kind !== 'slide') {
    if (open) return { label: `Stäng ${ref(open)}`, sub: `Då öppnas ${ref(s.r)}`, act: 'close', d: { r: open.id, now: 1 } }
    return { label: `Öppna ${thing(s.r)}`, sub: s.r.name, act: 'open', d: { r: s.r.id } }
  }
  if (s?.q && s.r.status === 'open') {
    if (c.bet) return { label: 'Visa frågan', sub: !c.bet.of ? 'Insatserna låses' : c.bet.n >= c.bet.of ? 'Alla lag har satsat' : `${c.bet.n} av ${c.bet.of} lag har satsat`, act: 'betshow', d: { q: s.q.id } }
    const b = c.buzz
    if (b) {
      if (b.turn) return { judge: true }
      if (!c.over && !b.right) {
        if (!b.open) return { label: 'Släpp spaken', sub: 'När du har läst klart', act: 'bzrel', d: { q: s.q.id } }
        if (!b.all) return { label: 'Väntar på ett drag', sub: 'Spaken är fri', wait: true }
      }
    } else if (c.media && !c.over) return { label: c.media.kind === 'video' ? 'Spela videon' : 'Spela ljudet', sub: c.media.name, act: 'mplay', d: {} }
    // Trappan: en ledtråd i taget tills alla har visats eller alla lag har låst
    const T = c.trap
    if (T && !c.over && T.step < T.n && !(T.step && T.all)) return { label: T.step ? `Visa ledtråd ${T.step + 1}` : 'Visa första ledtråden', sub: `${T.n - T.step} p${T.next ? `: ${T.next.length > 40 ? T.next.slice(0, 39) + '…' : T.next}` : ''}`, act: 'trap', d: { q: s.q.id }, wait: T.step > 0 }
    const L = c.live
    if (L && !L.sent && !L.none) return L.missing ? { label: L.missing === 'Skriv frågan' ? 'Skriv frågan' : 'Skriv klart frågan', sub: L.missing === 'Skriv frågan' ? 'Lagen ser den inte än' : L.missing, act: 'lwrite', d: {}, wait: true }
        : { label: 'Skicka frågan', sub: s.q.draft, act: 'lsend', d: { q: s.q.id } }
  }
  if (open && !later(open)) return close(open)
  // Vid linjen börjar rättningen. En fråga som aldrig har visats går före, så att den inte missas.
  if (line >= 0 && i >= line) {
    if (ended && !allShown) return grade()
    if (i === line && allShown) return podium
    const q = i === line && !ended && unseen()
    if (q) return q
  }
  const n = slides[i + 1]
  if (n) return n.kind === 'question'
    ? { label: `Visa fråga ${n.q?.nr ?? ''}`.trim(), sub: n.type, act: 'slide', d: { n: i + 1 } }
    : n.wheel ? { label: 'Visa snurrhjulet', sub: 'Slumpen får bestämma', act: 'slide', d: { n: i + 1 } }
    : n.poll ? { label: n.poll === 'box' ? 'Visa önskelådan' : 'Visa omröstningen', sub: n.name, act: 'slide', d: { n: i + 1 } }
    : { label: 'Nästa slajd', sub: n.kind === 'round' ? `Rundstart: ${n.name}` : n.name, act: 'slide', d: { n: i + 1 } }
  if (allShown) return line >= 0 ? finished : podium
  if (ended) return grade()
  // Sista slajden, men någon fråga har aldrig visats
  return unseen() || { label: 'Sista slajden', sub: '' }
}
