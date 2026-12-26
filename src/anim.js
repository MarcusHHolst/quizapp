// Animationerna på en slajd: hur de sparas, räknas ut och spelas. Tidslinjen i redigeraren finns i src/timeline.js.
//
// En slajd med animationer har fältet anim:
//   { stops: [0.7, 1.3],                       (klickstoppen, i sekunder. Där väntar slajden på nästa klick)
//     layers: [ { id, items: ['id', 'id'],     (sakerna som rör sig tillsammans, med sina id:n)
//                 tr: { pos: [{ t, v: [x, y], e }], sc: [{ t, v, e }], rot: […], op: […] } } ] }
// t är sekunder från början. pos är hur långt från sin plats laget är, i procent av slajden. sc är storleken (1 = som
// ritad), rot är grader och op är synligheten i procent. e är hur rörelsen går till nästa keyframe: ett namn ur EASE,
// eller en egen kurva [x1, y1, x2, y2] med två handtag, som i After Effects (x = andel av tiden, y = andel av vägen).
// Ett lager kan också ha loop: { a, b, m }. Biten mellan a och b (sekunder) spelas en gång som vanligt och går sedan om igen, även
// medan slajden väntar på ett klick. m är 'om' (om från början) eller 'ft' (fram och tillbaka). Se loopVal.
//
// Klickstoppen delar tidslinjen i steg. Steg 0 är allt före första stoppet och spelas av sig självt när slajden visas.
// Varje klick i Kör quiz (ett delmoment) spelar nästa steg. Vilket steg som visas ligger i quizets display:
//   { mode: 'slide', slide: id, media: { slide: id, step: 2, … } }
// Steget ligger i media för att den redan skickas till storbilden och mobilerna. Där ligger också videokommandona
// (i, cmd, n, vol). Ett nytt steg behåller dem, och numret n avgör om ett kommando är nytt, så en video börjar aldrig om.
//
// En slajd utan anim ritas precis som förut och rörs aldrig av koden här.
import { SHAPES } from './shapes.js'

const EPS = 0.001
export const PROPS = ['pos', 'sc', 'rot', 'op']
export const DEF = { pos: [0, 0], sc: 1, rot: 0, op: 100 }
export const PROP_NAMES = { pos: 'Position', sc: 'Storlek', rot: 'Rotation', op: 'Synlighet' }
export const EASE = { mjuk: 'Mjuk', jamn: 'Jämn fart', studs: 'Studsig', direkt: 'Hoppa direkt' }
const EF = {
  mjuk: u => u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2,
  jamn: u => u,
  studs: u => 1 + 2.7 * Math.pow(u - 1, 3) + 1.7 * Math.pow(u - 1, 2),
  direkt: () => 0
}
// De färdiga rörelserna som handtag, så att man kan börja från dem i kurvredigeraren. "Hoppa direkt" har inga.
const HANDLES = { mjuk: [0.65, 0, 0.35, 1], jamn: [0.33, 0.33, 0.67, 0.67], studs: [0.34, 1.56, 0.64, 1] }
const isCurve = e => Array.isArray(e) && e.length === 4 && e.every(Number.isFinite)
export const handles = e => isCurve(e) ? e : HANDLES[e] || (e === 'direkt' ? null : HANDLES.mjuk)
// Hur långt rörelsen har kommit (0 till 1) när andelen u av tiden har gått
function bezier([x1, y1, x2, y2], x) {
  let lo = 0, hi = 1, u = x
  for (let i = 0; i < 22; i++) { u = (lo + hi) / 2; if (3 * x1 * u * (1 - u) ** 2 + 3 * x2 * u * u * (1 - u) + u ** 3 < x) lo = u; else hi = u }
  return 3 * y1 * u * (1 - u) ** 2 + 3 * y2 * u * u * (1 - u) + u ** 3
}
const ease = (e, u) => isCurve(e) ? bezier(e, u) : (EF[e] || EF.mjuk)(u)
export const r5 = t => Math.max(0, Math.round(t * 20) / 20)   // tider hamnar på hela tjugondelar
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const n0 = v => Number.isFinite(Number(v)) ? Number(v) : 0
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ---------- Räkna ut ----------
export const allKeys = a => a.layers.flatMap(l => PROPS.flatMap(p => l.tr[p] || []))
export const layerKeys = l => PROPS.flatMap(p => l.tr[p] || [])
export const dur = a => Math.max(0, ...a.stops, ...allKeys(a).map(k => k.t))
// Värdet för en egenskap vid tiden t
export function val(l, p, t) {
  const k = l.tr[p]
  if (!k?.length) return DEF[p]
  if (t <= k[0].t) return k[0].v
  for (let i = 1; i < k.length; i++) if (t < k[i].t) {
    const a = k[i - 1], b = k[i], u = ease(a.e, (t - a.t) / (b.t - a.t)), m = (x, y) => x + (y - x) * u
    return p === 'pos' ? [m(a.v[0], b.v[0]), m(a.v[1], b.v[1])] : m(a.v, b.v)
  }
  return k.at(-1).v
}
// Loopar egenskapen? Den behöver minst två keyframes i biten som loopar.
const inLoop = (q, t) => t >= q.a - 0.01 && t <= q.b + 0.01
const looped = (l, p) => !!l.loop && (l.tr[p] || []).filter(k => inLoop(l.loop, k.t)).length > 1
export const HELD = -Infinity   // klockan för en loop som ska stå still
// Värdet för en egenskap vid tiden t, med loopen inräknad. extra är hur länge (sekunder) loopen har gått medan tidslinjen
// stod still. Har egenskapen en senare keyframe slutar loopen där: den glider dit i steget där den keyframen ligger.
export function loopVal(l, p, t, stops = [], extra = 0) {
  const q = l.loop
  if (!looped(l, p) || t < q.b - EPS) return val(l, p, t)
  const n = l.tr[p].find(k => k.t > q.b + 0.01); if (n && t >= n.t) return val(l, p, t)
  const len = q.b - q.a, x = t + extra - q.b, m = x % (2 * len)
  const v = val(l, p, !(x > 0) ? q.b : q.m === 'ft' ? (m < len ? q.b - m : q.a + m - len) : q.a + x % len)
  const from = n && Math.max(q.b, ...stops.filter(s => s < n.t - EPS))
  if (!n || t <= from) return v
  const u = EF.mjuk((t - from) / (n.t - from)), mix = (a, b) => a + (b - a) * u
  return p === 'pos' ? [mix(v[0], n.v[0]), mix(v[1], n.v[1])] : mix(v, n.v)
}
// Finns det något som loopar när tidslinjen står still vid tiden t?
export const loops = (a, t) => a.layers.some(l => l.loop && t >= l.loop.b - EPS && PROPS.some(p => looped(l, p) && !l.tr[p].some(k => k.t > l.loop.b + 0.01 && k.t <= t + EPS)))
// Låt looparnas egna klockor gå d sekunder. Varje loop börjar när tidslinjen har nått dess slut.
export const advance = (a, clocks, t, d) => { for (const l of a.layers) if (l.loop && t >= l.loop.b - EPS) clocks[l.id] = (clocks[l.id] || 0) + d }
export const keyTimes = l => [...new Set(layerKeys(l).map(k => k.t))].sort((x, y) => x - y)
// Håll looparna på keyframes som finns. En loop utan två keyframes försvinner.
export function fitLoops(a) {
  for (const l of a.layers) if (l.loop) {
    const ts = keyTimes(l).filter(t => inLoop(l.loop, t))
    if (ts.length > 1) { l.loop.a = ts[0]; l.loop.b = ts.at(-1) } else delete l.loop
  }
}
// Stegen: vilket steg tiden t hör till, och när steg k börjar och slutar
export const segAt = (a, t) => a.stops.filter(s => s <= t + EPS).length
export const segStart = (a, k) => k ? a.stops[k - 1] : 0
export const segEnd = (a, k) => a.stops[k] ?? Math.max(dur(a), segStart(a, k))
// Lagren som faktiskt rör sig i steg k
export function moving(a, k) {
  const A = segStart(a, k), B = segEnd(a, k)
  return a.layers.filter(l => PROPS.some(p => (l.tr[p] || []).some((b, i, ks) => {
    if (!i) return false
    // Sträckan efter en loop: loopen slutar i steget där nästa keyframe ligger
    if (looped(l, p) && inLoop(l.loop, ks[i - 1].t) && !inLoop(l.loop, b.t)) return b.t > A + EPS && b.t <= B + EPS
    return !same(ks[i - 1].v, b.v) && ks[i - 1].t < B - EPS && b.t > A + EPS
  })))
}

// Slajdens animation så som den ska spelas: bara lager med saker som finns, och bara klickstopp där något händer.
// null = slajden är inte animerad.
export function animOf(s) {
  const raw = s?.anim
  if (!raw || !Array.isArray(raw.layers)) return null
  const ids = new Set((s.items || []).map(it => it.id).filter(Boolean))
  const layers = raw.layers.map(l => ({ ...l, items: (l?.items || []).filter(id => ids.has(id)), tr: l?.tr || {} })).filter(l => l.items.length && layerKeys(l).length)
  if (!layers.length) return null
  for (const l of layers) if (!(Number.isFinite(l.loop?.a) && l.loop.b - l.loop.a >= 0.04)) delete l.loop
  const a = { stops: (raw.stops || []).filter(Number.isFinite).sort((x, y) => x - y), layers }
  a.stops = a.stops.filter((_, i) => moving(a, i + 1).length)
  return a
}
export const stepsOf = s => animOf(s)?.stops.length || 0   // antalet klick
// Steget som gäller för en slajd, ur quizets display.media
export const stepOf = (s, media) => clamp(media?.slide === s?.id ? Math.round(n0(media?.step)) : 0, 0, stepsOf(s))

// Rutan runt flera saker, i procent av slajden
export const bounds = its => {
  const x = Math.min(...its.map(i => n0(i.x))), y = Math.min(...its.map(i => n0(i.y)))
  return { x, y, w: Math.max(...its.map(i => n0(i.x) + n0(i.w))) - x, h: Math.max(...its.map(i => n0(i.y) + n0(i.h))) - y }
}
const HW = 9 / 16   // slajdens höjd mot dess bredd
// Var en sak är vid tiden t: förflyttning (i procent av slajdens bredd, båda ledena), rotation, storlek och synlighet
export function poseOf(l, its, it, t, stops = [], extra = HELD) {
  const now = p => loopVal(l, p, t, stops, extra)
  const b = bounds(its), [ox, oy] = now('pos'), s = Math.max(0.01, now('sc')), rot = now('rot'), r = rot * Math.PI / 180
  // Laget snurrar och växer runt sin gemensamma mitt
  const dx = n0(it.x) + n0(it.w) / 2 - (b.x + b.w / 2), dy = (n0(it.y) + n0(it.h) / 2 - (b.y + b.h / 2)) * HW
  return { x: ox + s * (dx * Math.cos(r) - dy * Math.sin(r)) - dx, y: oy * HW + s * (dx * Math.sin(r) + dy * Math.cos(r)) - dy, rot, s, op: clamp(now('op'), 0, 100) }
}
// Syns saken på slajden vid tiden t? (inte genomskinlig, inte utanför kanten) En loop räknas som stillastående, så att en video
// i något som blinkar inte startar och stannar hela tiden.
function visible(l, its, it, t, stops) {
  const p = poseOf(l, its, it, t, stops); if (p.op <= 5 || p.s <= 0.05) return false
  const cx = n0(it.x) + n0(it.w) / 2 + p.x, cy = n0(it.y) + n0(it.h) / 2 + p.y / HW, w = n0(it.w) * p.s / 2, h = n0(it.h) * p.s / 2
  return cx + w > 1 && cx - w < 99 && cy + h > 1 && cy - h < 99
}
const membersOf = (s, l) => l.items.map(id => s.items.find(it => it.id === id)).filter(Boolean)

// Har saken synts på storbilden någon gång fram till och med steg k?
export function seen(s, it, k) {
  const a = animOf(s), l = it?.id && a?.layers.find(l => l.items.includes(it.id)); if (!l) return true
  const end = segEnd(a, clamp(k, 0, a.stops.length)), its = membersOf(s, l)
  return [0, end, ...layerKeys(l).map(q => q.t).filter(t => t < end)].some(t => visible(l, its, it, t, a.stops))
}
// Har frågan (bind 'label') eller alternativen ('options') visats? Finns texten inte på slajden räknas den som visad.
export const bindSeen = (s, bind, k) => { const its = (s?.items || []).filter(it => it.bind === bind); return !its.length || its.some(it => seen(s, it, k)) }
export const questionSeen = (s, k) => bindSeen(s, 'label', k) && bindSeen(s, 'options', k)

// ---------- Rita och spela ----------
// Ställ sakerna i en ritad slajd som de är vid tiden t. ghost: saker som alltid ska anas i redigeraren (id:n).
// clocks: looparnas klockor (advance), eller null om looparna ska stå still.
export function pose(stage, s, a, t, ghost = null, clocks = null) {
  if (!stage || !a) return
  for (const l of a.layers) {
    const its = membersOf(s, l)
    for (const it of its) {
      const el = stage.querySelector(`.si[data-i="${s.items.indexOf(it)}"]`); if (!el) continue
      const p = poseOf(l, its, it, t, a.stops, clocks ? clocks[l.id] || 0 : HELD), own = it.type === 'shape' ? 1 : clamp(n0(it.op ?? 100), 0, 100) / 100   // formens egen synlighet ligger längre in
      el.style.transform = `translate(${p.x.toFixed(3)}cqw,${p.y.toFixed(3)}cqw) rotate(${(p.rot + n0(it.rot)).toFixed(2)}deg) scale(${p.s.toFixed(4)})`
      el.style.opacity = ghost?.has(it.id) ? Math.max(0.28, p.op / 100 * own) : p.op / 100 * own
    }
  }
}
// Kör tiden från a till b. Klockan styr, så en långsam dator hoppar bilder i stället för att komma efter.
export function run(from, to, onTime, done) {
  let id, t0 = null
  const f = now => {
    t0 ??= now
    const t = Math.min(to, from + (now - t0) / 1000)
    onTime(t)
    if (t >= to) done?.(); else id = requestAnimationFrame(f)
  }
  id = requestAnimationFrame(f)
  return () => cancelAnimationFrame(id)
}
// Klockan för looparna: anropar onTick(sekunder sedan sist) tills den stoppas eller onTick svarar false
export function ticker(onTick) {
  let id, last = null
  const f = now => { const d = last == null ? 0 : Math.min(0.1, (now - last) / 1000); last = now; if (onTick(d) !== false) id = requestAnimationFrame(f) }
  id = requestAnimationFrame(f)
  return () => cancelAnimationFrame(id)
}
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

// Spelaren på storbilden, i mobilerna och i förhandsvisningen. show() anropas varje gång slajden ritats om eller steget ändrats.
// onItem(i, visas): en sak har blivit synlig eller gömd (för videor). still: looparna rör sig inte (lagens mobiler, för batteriets skull).
export function createPlayer({ onItem, still = false } = {}) {
  let id = null, step = 0, t = 0, stop = null, idle = null, clocks = {}, vis = new Map(), S = null, A = null, stage = null, wait = null
  const halt = () => { stop?.(); stop = null; idle?.(); idle = null; clearTimeout(wait); wait = null }
  const frame = () => {
    pose(stage, S, A, t, null, still || calm() ? null : clocks)
    if (!onItem) return
    for (const l of A.layers) { const its = membersOf(S, l); for (const it of its) { const v = visible(l, its, it, t, A.stops); if (vis.get(it.id) !== v) { const was = vis.has(it.id); vis.set(it.id, v); if (was) onItem(S.items.indexOf(it), v) } } }
  }
  // Tidslinjen står still vid tiden to. Det som loopar går vidare tills nästa klick, eller tills slajden försvinner.
  function rest(to) {
    t = to; frame()
    if (still || calm() || !loops(A, t)) return
    idle = ticker(d => { if (!stage?.isConnected) { idle = null; return false } advance(A, clocks, t, d); frame() })
  }
  function play(from, to, delay = 0) {
    t = from; frame()
    if (to <= from || calm()) { rest(to); return }
    const go = () => { wait = null; stop = run(from, to, x => { t = x; if (stage?.isConnected) frame() }, () => { stop = null; rest(to) }) }
    if (delay) wait = setTimeout(go, delay); else go()
  }
  return {
    // fresh: slajden har precis kommit fram. delay: vänta in slajdens övergång (ms). settle: hoppa direkt till hur det ser ut efteråt.
    show(el, s, k = 0, { fresh = s?.id !== id, delay = 0, settle = false } = {}) {
      const a = animOf(s)
      stage = el; S = s
      if (!a) { halt(); A = null; id = s?.id ?? null; step = 0; vis.clear(); return }
      const moved = !A || !same(A, a); A = a; k = clamp(k, 0, a.stops.length)
      if (fresh) {
        halt(); vis = new Map(); clocks = {}; id = s.id; step = k
        if (k === 0 && !settle) play(0, segEnd(a, 0), delay); else rest(segEnd(a, k))
      } else if (k > step && !settle) { halt(); step = k; play(segStart(a, k), segEnd(a, k)) }
      else if (k !== step || settle) { halt(); step = k; rest(segEnd(a, k)) }
      else if (moved || (!stop && !wait)) { halt(); rest(segEnd(a, k)) } else frame()   // samma steg: slajden är bara omritad
    },
    hidden: i => { const it = S?.items?.[i]; return !!it && vis.get(it.id) === false },
    reset() { halt(); id = null; A = null; vis.clear() },
    get busy() { return !!(stop || wait) }
  }
}

// ---------- Ändra (redigeraren) ----------
const key = (t, v, e = 'mjuk') => ({ t, v, e })
export const newId = () => 'l' + Math.random().toString(36).slice(2, 9)
export const layerOf = (a, id) => a?.layers.find(l => l.items.includes(id))
export const exactLayer = (a, ids) => { const l = ids[0] && layerOf(a, ids[0]); return l && ids.every(i => l.items.includes(i)) ? l : null }
export function sortKeys(l) {
  for (const p of PROPS) {
    if (!l.tr[p]) continue
    l.tr[p].sort((a, b) => a.t - b.t)
    l.tr[p] = l.tr[p].filter((k, i, a) => !(a[i + 1] && Math.abs(a[i + 1].t - k.t) < 0.01))
    if (!l.tr[p].length) delete l.tr[p]
  }
}
export const keyAt = (l, p, t) => (l.tr[p] || []).find(k => Math.abs(k.t - t) < 0.026)
// En ny keyframe rör sig som den före. En egen kurva är formad för sin sträcka och ärvs inte.
const easeBefore = (k, t) => { const e = k.filter(q => q.t < t).at(-1)?.e; return isCurve(e) ? 'mjuk' : e }
// Sätt ett värde vid tiden t. Är det lagets första keyframe för egenskapen får steget också en i början, så att det blir en rörelse.
export function setKey(a, l, p, t, v) {
  t = r5(t)
  const k = l.tr[p] ||= [], s = r5(segStart(a, segAt(a, t))), e = keyAt(l, p, t)
  if (e) e.v = v
  else { if (!k.length && t > s) k.push(key(s, structuredClone(DEF[p]))); k.push(key(t, v, easeBefore(k, t))) }
  sortKeys(l)
}
// Frys värdet som det är just vid tiden t
export function holdKey(l, p, t, stops = []) {
  if (keyAt(l, p, t)) return
  const v = structuredClone(loopVal(l, p, t, stops)), k = l.tr[p] ||= []
  k.push(key(r5(t), v, easeBefore(k, t))); sortKeys(l)
}
// Stoppuret av: egenskapen slutar röra sig. Klickstopp som blir tomma försvinner.
export function dropProp(a, l, p) { const had = filled(a); delete l.tr[p]; clean(a, had) }
// Flytta allt från tiden at och framåt
export function shift(a, at, d) {
  a.stops = a.stops.map(s => s >= at - EPS ? r5(s + d) : s)
  for (const k of allKeys(a)) if (k.t >= at - EPS) k.t = r5(k.t + d)
  for (const { loop: q } of a.layers) if (q) for (const e of ['a', 'b']) if (q[e] >= at - EPS) q[e] = r5(q[e] + d)
}
// Klickstopp som hade något före ändringen (had, från filled) men är tomma nu tas bort, och luckan stängs
export const filled = a => a.stops.map((_, i) => moving(a, i + 1).length > 0)
export function clean(a, had) {
  for (let i = a.stops.length; i > 0; i--) if (had[i - 1] && !moving(a, i).length) {
    const s = a.stops[i - 1], d = (a.stops[i] ?? s) - s
    a.stops.splice(i - 1, 1); if (d) shift(a, s, -d)
  }
}
// Laget för just de här sakerna. Har de inget eget får de ett, och tas bort ur sina gamla lager.
export function layerFor(a, ids) {
  let l = a.layers.find(l => l.items.length === ids.length && ids.every(i => l.items.includes(i))); if (l) return l
  const had = filled(a)
  dropItems(a, ids, had)
  l = { id: newId(), items: [...ids], tr: {} }; a.layers.push(l)
  return l
}
export function dropItems(a, ids, had = filled(a)) {
  a.layers.forEach(l => { l.items = l.items.filter(i => !ids.includes(i)) })
  a.layers = a.layers.filter(l => l.items.length); clean(a, had)
}
export function dropLayer(a, id) { const had = filled(a); a.layers = a.layers.filter(l => l.id !== id); clean(a, had) }
// Städa efter en ändring av slajden: borttagna saker lämnar sina lager, och utan lager försvinner hela fältet
export function prune(s) {
  const a = s.anim; if (!a) return
  const ids = new Set(s.items.map(it => it.id)), gone = a.layers.flatMap(l => l.items).filter(id => !ids.has(id))
  if (gone.length) dropItems(a, gone)
  if (!a.layers.length) delete s.anim
}
// Kopior av saker på samma slajd får egna lager som rör sig likadant och samtidigt. map: gammalt id -> nytt id
export function copyLayers(from, to, map) {
  const add = (from?.layers || []).map(l => ({ ...structuredClone(l), id: newId(), items: l.items.filter(i => map.has(i)).map(i => map.get(i)) })).filter(l => l.items.length)
  if (add.length) to.layers.push(...add)
}

// Färdiga animationer. De fyra första är sätt att komma in. De blir vanliga keyframes, så allt går att ändra efteråt.
export const PRESETS = [['tona', 'Tona in'], ['glid', 'Glid in'], ['poppa', 'Poppa'], ['snurrain', 'Snurra in'], ['puls', 'Pulsera'], ['skaka', 'Skaka'], ['varv', 'Ett varv'], ['ut', 'Tona ut']]
const LEN = { tona: 0.6, glid: 0.6, poppa: 0.5, snurrain: 0.8, puls: 0.6, skaka: 0.5, varv: 1, ut: 0.5 }
// sets: ett lager per grupp av id:n. click: vid ett eget klick, annars av sig självt. Svarar med tiden där det nya spelas och lagren.
export function addPreset(s, name, sets, { click = true, dir = 'le' } = {}) {
  const a = s.anim ||= { stops: [], layers: [] }, isIn = PRESETS.findIndex(p => p[0] === name) < 4, len = LEN[name]
  let first = null, end = 0
  const ls = sets.map(ids => { const l = layerFor(a, ids); if (isIn && layerKeys(l).length) { const had = filled(a); l.tr = {}; delete l.loop; clean(a, had) } return l })
  ls.forEach((l, ix) => {
    let t
    const own = layerKeys(l).map(k => k.t)
    if (click) {
      const all = allKeys(a).map(k => k.t); t = r5(all.length ? Math.max(...all) + 0.1 : 0)
      // Ett tomt klickstopp längst fram i tiden används i stället för att det blir två
      while (a.stops.length && !moving(a, a.stops.length).length) a.stops.pop()
      if (a.stops.length && a.stops.at(-1) >= t) t = r5(a.stops.at(-1) + 0.1)
      a.stops.push(t)
    } else {
      t = own.length ? r5(Math.max(...own) + 0.1) : r5(ix * 0.2)
      const next = a.stops.find(x => x >= t - EPS); if (next != null && next < t + len + 0.1) shift(a, next, r5(t + len + 0.1 - next))
    }
    const e = r5(t + len), put = (p, ...k) => (l.tr[p] ||= []).push(...k), v = p => own.length ? val(l, p, t) : DEF[p], b = bounds(membersOf(s, l))
    if (name === 'tona') put('op', key(t, 0), key(e, 100))
    if (name === 'glid') put('pos', key(t, { le: [-(b.x + b.w + 3), 0], ri: [103 - b.x, 0], up: [0, -(b.y + b.h + 4)], dn: [0, 104 - b.y] }[dir]), key(e, [0, 0]))
    if (name === 'poppa') { put('sc', key(t, 0.3, 'studs'), key(e, 1)); put('op', key(t, 0), key(r5(t + 0.2), 100)) }
    if (name === 'snurrain') { put('rot', key(t, -360), key(e, 0)); put('sc', key(t, 0.2), key(e, 1)); put('op', key(t, 0), key(r5(t + 0.3), 100)) }
    if (name === 'puls') { const x = v('sc'); put('sc', key(t, x), key(r5(t + 0.3), x * 1.3), key(e, x)) }
    if (name === 'skaka') { const x = v('rot'); put('rot', key(t, x), ...[8, -8, 6, -4].map((q, i) => key(r5(t + (i + 1) * 0.1), x + q)), key(e, x)) }
    if (name === 'varv') { const x = v('rot'); put('rot', key(t, x), key(e, x + 360)) }
    if (name === 'ut') put('op', key(t, v('op')), key(e, 0))
    sortKeys(l); first ??= t; end = Math.max(end, e)
  })
  return { from: first, to: end, layers: ls }
}

// ---------- Namn ----------
const BIND = { label: 'Frågan', options: 'Alternativen', nr: 'Frågenumret', title: 'Rubriken', trap: 'Trappan', wheel: 'Snurrhjulet', poll: 'Åsikterna' }
export function itemName(it, s) {
  if (!it) return ''
  if (BIND[it.bind]) return BIND[it.bind]
  const text = String(it.text || '').replace(/\s+/g, ' ').trim()
  if (text) return text.length > 24 ? text.slice(0, 22).trim() + '…' : text
  const base = { image: 'Bild', video: 'Video', shape: SHAPES[it.shape]?.name || 'Form' }[it.type] || 'Text'
  const alike = (s?.items || []).filter(x => x.type === it.type && x.shape === it.shape && !String(x.text || '').trim() && !x.bind)
  return alike.length > 1 ? `${base} ${alike.indexOf(it) + 1}` : base
}
export const layerName = (s, l) => membersOf(s, l).map(it => itemName(it, s)).join(' + ')
export const stepName = (s, a, k) => moving(a, k).map(l => layerName(s, l)).join(', ')
