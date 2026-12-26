// Snurrhjulet: ett moment utan poäng. Slumpen väljer ett fält, till exempel temat för nästa quiz.
//
// På slajden ligger hjulet som en sak med bind 'wheel':
//   wheel: { r: 'Nästa quiz handlar om', rim: '#ffcf33', f: [{ t: 'Disney', c: '#fff4e0' }, …] }   (2 till 12 fält)
// När värdarna snurrar läggs resultatet i quizets display, så att storbilden, Kör quiz och mobilerna visar samma sak:
//   media: { slide, spin: { slide, n, at, i, p, ms, t, c } }
//     i = fältet som vann, p = var i fältet pilen stannar (0–1), ms = hur länge hjulet snurrar, t och c = fältets text och färg
//   media: { slide, won: { r, t, c } }   på slajderna efter hjulet, så att mobilerna minns vad det blev
//   media: { slide, f: [{ t, c, w }] }   fälten kommer från en omröstning eller önskelåda (src/poll.js) i stället för från
//     slajden. w = fältets storlek. När hjulet har snurrat ligger de i spin.f
// Vinnaren lottas i Kör quiz innan hjulet börjar snurra. Chansen är exakt så stor som fältet, och alla är lika stora om inget w finns.
import { esc } from './ui.js'

export const WHEEL_MIN = 2, WHEEL_MAX = 12, WHEEL_TITLE = 'Nästa quiz handlar om'
export const PALETTES = {
  Quizahoy: ['#ffcf33', '#d3203f', '#fff4e0', '#f47b20', '#12807a'],
  Disco: ['#ff4fa3', '#ffe14d', '#35c9e8', '#7a3fe0', '#ff8a3c'],
  Hav: ['#0b4f7d', '#f4e3c1', '#1fa2a8', '#ff6b57', '#bfe6ee'],
  Retro: ['#d9532c', '#f0b63f', '#2f7f79', '#f6ead0', '#7b3b2a']
}
const HOLD = 900   // så länge hjulet står still innan temat fyller skärmen
const REST = -20   // hjulets vinkel innan någon har snurrat
const hex = (c, d) => /^#[0-9a-f]{6}$/i.test(c || '') ? c : d
const lum = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
export const inkOn = c => lum(c) > 0.2 ? '#1a0d10' : '#ffffff'

// Paletten runt hjulet. Sista fältet ligger intill det första, så de får inte samma färg.
export const paintFields = (n, p) => Array.from({ length: n }, (_, i) => p[i === n - 1 && n % p.length === 1 ? 2 : i % p.length])
export const blankWheel = () => ({ r: WHEEL_TITLE, rim: '#ffcf33', f: paintFields(8, PALETTES.Quizahoy).map(c => ({ t: '', c })) })
// Ett nytt fält får den färg som används minst, men aldrig samma som grannarna
export function newField(w) {
  const used = c => w.f.filter(f => f.c === c).length, all = [...new Set([...w.f.map(f => f.c), ...PALETTES.Quizahoy])]
  return { t: '', c: all.filter(c => c !== w.f.at(-1).c && c !== w.f[0].c).sort((a, b) => used(a) - used(b))[0] }
}
export const wheelOf = s => { const w = s?.items?.find(it => it.wheel)?.wheel; return Array.isArray(w?.f) && w.f.length ? w : null }
export const wheelTitle = w => String(w.r || '').trim() || WHEEL_TITLE
// Slajden med fälten från åsikterna, om den här slajden har fått sådana
export function withFields(s, media) {
  const f = media?.slide === s?.id && (media?.spin?.f || media?.f); if (!Array.isArray(f) || f.length < 2 || !wheelOf(s)) return s
  return { ...s, items: s.items.map(it => it.wheel ? { ...it, wheel: { ...it.wheel, f } } : it) }
}
export const weighted = w => w.f.some(f => sizeOf(f) !== sizeOf(w.f[0]))
const sizeOf = f => Number.isInteger(f.w) && f.w > 0 ? f.w : 1
// Var varje fält börjar och hur brett det är, i grader
function angles(w) {
  const sum = w.f.reduce((a, f) => a + sizeOf(f), 0); let s = 0
  return w.f.map(f => { const a = sizeOf(f) / sum * 360, x = { s, a }; s += a; return x })
}
const fieldName = (w, i) => String(w.f[i]?.t || '').trim() || `Fält ${i + 1}`

// ---------- Slumpen ----------
// Ett heltal från 0 till n - 1. Webbläsarens kryptografiska slumptal, och de sista ojämna talen kastas så att inget fält gynnas.
export function draw(n) {
  const u = new Uint32Array(1), top = 4294967296 - 4294967296 % n
  do crypto.getRandomValues(u); while (u[0] >= top)
  return u[0] % n
}
export function newSpin(s) {
  const w = wheelOf(s), now = Date.now()
  let i = 0, r = draw(w.f.reduce((a, f) => a + sizeOf(f), 0)); while (r >= sizeOf(w.f[i])) r -= sizeOf(w.f[i++])
  return { slide: s.id, n: now, at: now, i, p: 0.08 + draw(8401) / 10000, ms: 8200 + draw(1200), t: fieldName(w, i), c: hex(w.f[i].c, '#ffcf33') }
}
export const spinOf = (s, media) => s && media?.spin?.slide === s.id && wheelOf(s) ? media.spin : null

// Hur många millisekunder som är kvar tills resultatet får visas (0 = det är klart, null = ingen har snurrat).
// Såg den här skärmen hjulet innan det snurrades räknas tiden härifrån, så att en klocka som går fel inte avslöjar något.
export function spinWatch() {
  let seen = '', key = '', start = 0
  return (s, media) => {
    const sp = spinOf(s, media), k = sp ? `${s.id}:${sp.n}` : ''
    if (k && k !== key) start = performance.now() - (seen === s.id ? 0 : Math.max(0, Date.now() - sp.at))
    key = k; seen = wheelOf(s) ? s.id : ''
    return sp ? Math.max(0, start + sp.ms + HOLD - performance.now()) : null
  }
}

// ---------- Så ser hjulet ut ----------
let pen = null
const width = (t, size) => { pen ??= document.createElement('canvas').getContext('2d'); pen.font = `700 ${size}px Rubik,sans-serif`; return pen.measureText(t).width }
// Texterna mäts när hjulet ritas, så typsnittet måste ha hunnit laddas
export const wheelFont = () => Promise.race([document.fonts?.load('700 40px Rubik').catch(() => {}), new Promise(ok => setTimeout(ok, 1500))])
// Störst möjliga text i ett fält, på en eller två rader. Nära navet är fältet smalt, så hög text får börja längre ut.
function layText(t, deg) {
  const words = t.split(/\s+/), ways = [[t], ...words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')])]
  for (let size = 74; size > 14; size -= 2) for (const lines of ways) {
    const inner = Math.max(95, lines.length * size * 0.51 / Math.tan(Math.min(deg * Math.PI / 360, 1.4)))
    if (inner + Math.max(...lines.map(l => width(l, size))) <= 380) return { size, lines }
  }
  return { size: 14, lines: ways[0] }
}
// Krymper stor text så att längsta ordet får plats. room = så många tecken som ryms i full storlek.
const fit = (t, room) => Math.min(1, room / Math.max(...String(t).split(/\s+/).map(w => w.length))).toFixed(3)
const at = (r, deg) => { const a = deg * Math.PI / 180; return `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}` }
const DARK = '#1a0d10'

export function wheelHTML(w, bg) {
  const n = w.f.length, ang = angles(w), rim = hex(w.rim, '#ffcf33'), title = wheelTitle(w)
  const knobs = ang.map(({ s }) => `<g transform="rotate(${s})"><rect x="415" y="-11" width="42" height="22" fill="${rim}" stroke="${DARK}" stroke-width="5"/><rect x="446" y="-17" width="42" height="34" rx="15" fill="${rim}" stroke="${DARK}" stroke-width="5"/></g>`).join('')
  const slices = w.f.map((f, i) => {
    const c = hex(f.c, '#ffcf33'), { s, a } = ang[i], { size, lines } = layText(fieldName(w, i), a)
    return `<path d="M0 0L${at(394, s)}A394 394 0 ${a > 180 ? 1 : 0} 1 ${at(394, s + a)}Z" fill="${c}" stroke="${DARK}" stroke-width="5" stroke-linejoin="round"/>
      <g transform="rotate(${s + a / 2})" fill="${inkOn(c)}" font-size="${size}">${lines.map((l, k) => `<text x="380" y="${((k - (lines.length - 1) / 2) * size * 1.02).toFixed(1)}">${esc(l)}</text>`).join('')}</g>`
  }).join('')
  return `<div class="wh" style="color:${inkOn(hex(bg, '#6e0a1d'))}"><div class="whb">
      <svg class="whd" viewBox="-492 -492 984 984" style="transform:rotate(${REST}deg)" role="img" aria-label="Snurrhjul med ${n} fält">${knobs}<circle r="416" fill="${rim}" stroke="${DARK}" stroke-width="6"/>${slices}<circle r="66" fill="${rim}" stroke="${DARK}" stroke-width="6"/><circle r="30" fill="${DARK}"/></svg>
      <svg class="whp" viewBox="-492 -492 1066 984" aria-hidden="true"><g><path d="M424 0 L556 -36 Q570 0 556 36Z" fill="#fff" stroke="${DARK}" stroke-width="7" stroke-linejoin="round"/><circle cx="536" r="11" fill="${DARK}"/></g></svg>
    </div><div class="whn"><small></small><b style="--k:${fit(title, 12)}">${esc(title)}…</b></div></div>`
}
// Temat över hela slajden
function resultHTML(w, sp) {
  const cs = w.f.map(f => hex(f.c, '#ffcf33')).filter(c => c !== sp.c)
  const bits = cs.length ? Array.from({ length: 46 }, (_, i) => `<i style="left:${draw(100)}%;background:${cs[i % cs.length]};--d:${2.4 + draw(20) / 10}s;--w:${draw(14) / 10}s;--dx:${draw(30) - 15}cqw;--r:${draw(1400) - 700}deg"></i>`).join('') : ''
  return `<div class="wres" style="background:${hex(sp.c, '#ffcf33')};color:${inkOn(hex(sp.c, '#ffcf33'))}">${bits}<p>${esc(wheelTitle(w))}</p><b style="--k:${fit(sp.t, 8.2)}">${esc(sp.t)}</b></div>`
}
// I lagens mobiler. won är tomt tills hjulet har stannat.
export const wheelCard = (w, won, small) => won
  ? `<section class="wcard${small ? ' small' : ''}" style="background:${hex(won.c, '#ffcf33')};color:${inkOn(hex(won.c, '#ffcf33'))}"><p>${esc(wheelTitle(w))}</p><b style="--k:${fit(won.t, 8)}">${esc(won.t)}</b>${wheelTitle(w) === WHEEL_TITLE ? '<p>Dags att börja plugga!</p>' : ''}</section>`
  : '<section class="wcard wait"><b style="--k:.7">Titta på storbilden</b><p>Där avgör snurrhjulet.</p></section>'

// ---------- Snurra ----------
// Rör hjulet på en ritad slajd. show anropas varje gång skärmen ritas om och gör bara något när läget är nytt.
//   tick()  en kant passerar pilen       done()  temat visas (bara om skärmen var med när det snurrades)
export function createSpinner({ tick = () => {}, done = () => {} } = {}) {
  const watch = spinWatch()
  let el = null, key = '', raf = 0, told = ''
  const stop = () => { cancelAnimationFrame(raf); raf = 0 }
  function reset() { stop(); el = null; key = ''; watch(null) }
  function show(stage, s, media) {
    const w = wheelOf(s), box = w && stage?.querySelector('.st-wheel'); if (!box) return reset()
    const sp = spinOf(s, media), left = watch(s, media), k = `${s.id}:${sp?.n || ''}`
    if (k === key && box === el) return
    stop(); key = k; el = box
    const disc = box.querySelector('.whd'), ptr = box.querySelector('.whp g'), small = box.querySelector('.whn small'), big = box.querySelector('.whn b')
    const n = w.f.length, ang = angles(w), mod = (x, m) => ((x % m) + m) % m
    if (!sp) {   // tillbaka till början, t.ex. när quizet har nollställts
      stage.querySelector('.wres')?.remove()
      disc.style.transform = `rotate(${REST}deg)`; small.textContent = ''; big.textContent = `${wheelTitle(w)}…`; big.style.setProperty('--k', fit(wheelTitle(w), 12))
      return
    }
    const i = Math.min(sp.i, n - 1), goal = -(ang[i].s + sp.p * ang[i].a), turns = matchMedia('(prefers-reduced-motion:reduce)').matches ? 2 : 7
    const total = turns * 360 + mod(goal - REST, 360), begin = performance.now() - (sp.ms + HOLD - left)
    small.textContent = wheelTitle(w)
    let cell = null, flap = 0, was = 0, name = ''
    const pose = t => {
      const rot = REST + total * (1 - (1 - t) ** 3.4) * Math.min(1, 0.35 + t * 8), d = mod(-rot, 360), k = ang.findLastIndex(x => x.s <= d), c = Math.floor(-rot / 360) * n + k, now = fieldName(w, k)
      if (cell !== null && c !== cell) { flap = 1; tick() }
      cell = c; disc.style.transform = `rotate(${rot.toFixed(3)}deg)`; ptr.setAttribute('transform', `rotate(${(-20 * flap).toFixed(2)} 548 0)`)
      if (now !== name) { name = now; big.textContent = now; big.style.setProperty('--k', fit(now, 12)) }
    }
    const end = () => {
      stage.querySelector('.wres')?.remove(); stage.insertAdjacentHTML('beforeend', resultHTML(w, sp))
      const fresh = left > 0 && told !== key; told = key
      if (fresh) done(); else stage.querySelector('.wres').classList.add('still')
    }
    if (!left) { pose(1); end(); return }
    const frame = now => {
      const ms = Math.max(0, now - begin); flap = ms >= sp.ms ? 0 : flap * Math.exp(-Math.min(60, now - (was || now)) / 70); was = now
      pose(Math.min(1, ms / sp.ms))
      if (ms < sp.ms + HOLD) raf = requestAnimationFrame(frame); else end()
    }
    raf = requestAnimationFrame(frame)
  }
  return { show, reset }
}
