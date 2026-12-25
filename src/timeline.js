// Tidslinjen i redigeraren: här animeras det som ligger på slajden. Den ligger ovanför anteckningarna och öppnas
// med Animera-knappen. Hur en animation sparas och räknas ut står i src/anim.js.
//
// Är tidslinjen stängd fungerar redigeraren precis som vanligt och visar slajden i viloläge, med allt framme.
// Varje egenskap har ett stoppur: på = den är animerad. Knappen Kurvor växlar raderna mot kurvan för en egenskap, där
// man drar i keyframes och handtag. Högerklick lägger en keyframe för en vald egenskap.
// Flera keyframes markeras med en ruta (dra på en tom yta) eller Ctrl-klick (Cmd på Mac), och flyttas, ändras och tas bort ihop.
// Knappen Loopa låter ett lager, eller den markerade biten av det, gå om och om igen. Loopen är det blå bandet på lagrets rad.
// Den som senast klickade i tidslinjen (here) arbetar där: då gäller Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+A och Delete keyframes, inte
// sakerna på slajden. Skift-dra i keyframes klonar dem.
// Värdena ligger på raderna, som i After Effects: dra i siffran i sidled eller klicka och skriv. Är stoppuret på blir det en keyframe
// vid den röda linjen, är det av ändras saken på slajden. Position fälls ut till X och Y.
// Är den öppen visas slajden som den ser ut vid den röda linjen (T). Med "Spela in" på blir det man drar i keyframes.
import './timeline.css'
import { esc } from './ui.js'
import { ic, ib } from './icons.js'
import { PROPS, DEF, PROP_NAMES, EASE, PRESETS, r5, allKeys, layerKeys, dur, val, segAt, segStart, segEnd, moving, animOf, bounds, poseOf, pose, run, loopVal, loops, advance, ticker, keyTimes, fitLoops,
  handles, exactLayer, layerOf, layerFor, dropLayer, dropProp, sortKeys, keyAt, setKey, holdKey, addPreset, layerName, stepName, itemName } from './anim.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), HW = 9 / 16
const sec = t => `${t.toFixed(2).replace('.', ',')} s`
const MAC = /Mac|iPhone|iPad/.test(navigator.platform)   // där är Ctrl-klick ett högerklick
const CLIP = 'quiz-keyframes', KEYMARK = 'quizappen-keyframes:'
const HKEY = 'tidslinje-hojd', NONE = { stops: [], layers: [] }

// host: det tidslinjen behöver från redigeraren (se presenter.js)
export function createTimeline(host) {
  const { root, grip, row, list, slide, ids, select, snap, changed, blocked, toast } = host
  let open = false, T = 0, ks = null, rec = true, zoom = 1, pps = 100, start = 'click', together = true, dir = 'le'
  let stop = null, waiting = false, td = null, graph = false, last = {}, gp = 'pos', gl = null, gv = null, cmT = 0, h = +localStorage.getItem(HKEY) || 0
  // Markerat: ks = { l, p, t } är en keyframe (p null = alla egenskaper), { stop, t } ett klickstopp och { many } alla i mk
  let mk = new Set(), clocks = {}, idle = null, here = false   // clocks: hur länge looparna har gått, idle: de går medan tidslinjen står still
  let vd = null, ve = null, xy = false   // vd: man drar i ett värde, ve: man skriver ett ({ l, f }), xy: Position är utfälld
  const wide = new Set()   // lagren som är utfällda, med en rad per egenskap
  root.innerHTML = '<div class="tlbar" role="toolbar" aria-label="Tidslinjens verktyg"></div><div class="tlscroll"><div class="tlgrid"></div></div>'
  const bar = root.children[0], box = root.children[1], grid = box.firstChild
  const A = () => slide()?.anim || NONE
  const need = () => slide().anim ||= { stops: [], layers: [] }
  const byId = id => A().layers.find(l => l.id === id)
  const layer = () => open ? exactLayer(A(), ids()) : null          // lagret för just det som är markerat
  const members = l => l.items.map(id => slide().items.find(it => it.id === id)).filter(Boolean)
  const nameW = () => innerWidth <= 860 ? 214 : 296
  const onSlide = () => slide()?.items || []

  // ---------- Ändra ----------
  // Varje ändring: kopia för ångra, ändra, spara, rita. Utan lager och stopp försvinner fältet från slajden.
  function commit() { const a = slide()?.anim; if (a) fitLoops(a); if (a && !a.layers.length && !a.stops.length) delete slide().anim; changed() }
  function edit(fn) { halt(); snap(); fn(); commit(); refresh() }
  function refresh() { host.refresh() }

  // Värdet som syns vid den röda linjen, med loopen inräknad
  const now = (l, p) => loopVal(l, p, T, A().stops, clocks[l.id] || 0)
  const hold = (l, p) => holdKey(l, p, T, A().stops)
  const playing = () => !!stop || (!!idle && !waiting)

  // ---------- Värdena på raderna ----------
  // f: x, y, sc, rot eller op. X och Y är mitten av saken, i procent av slajden (50 = mitt på).
  const VAL = { x: ['X', 0.2, ''], y: ['Y', 0.2, ''], sc: ['Storlek', 1, ' %'], rot: ['Rotation', 1, '°'], op: ['Synlighet', 1, ' %'] }   // namn, steg per pixel, enhet
  const propOf = f => f === 'x' || f === 'y' ? 'pos' : f
  const home = l => { const b = bounds(members(l)); return [b.x + b.w / 2, b.y + b.h / 2] }
  const ownRot = l => { const m = members(l); return m.length === 1 ? m[0].rot || 0 : 0 }
  const valOf = (l, f) => f === 'x' ? home(l)[0] + now(l, 'pos')[0] : f === 'y' ? home(l)[1] + now(l, 'pos')[1] : f === 'sc' ? now(l, 'sc') * 100 : f === 'rot' ? ownRot(l) + now(l, 'rot') : l.tr.op ? now(l, 'op') : members(l)[0]?.op ?? 100
  const numb = v => String(Math.round(v * 10) / 10).replace('.', ',')
  const show1 = (l, f) => numb(valOf(l, f)) + VAL[f][2]
  // Utan stoppur ändras saken själv. Storleken ändrar man då på slajden, och flera saker ihop eller en linje går inte att vrida så.
  const fixedVal = (l, f) => !l.tr[propOf(f)] && (f === 'sc' || (f === 'rot' && (members(l).length > 1 || members(l)[0]?.shape === 'line')))
  function setVal(l, f, v) {
    const p = propOf(f); if (!Number.isFinite(v) || fixedVal(l, f)) return
    v = Math.round(v * 10) / 10
    if (l.tr[p]) {
      T = r5(T)
      if (p === 'pos') { const w = [...now(l, 'pos')], i = f === 'x' ? 0 : 1; w[i] = Math.round((v - home(l)[i]) * 100) / 100; setKey(A(), l, 'pos', T, w) }
      else setKey(A(), l, p, T, f === 'sc' ? clamp(v, 5, 800) / 100 : f === 'op' ? clamp(v, 0, 100) : v - ownRot(l))
      return
    }
    const its = members(l), h = home(l)
    if (f === 'x') its.forEach(it => { it.x = Math.round((it.x + v - h[0]) * 100) / 100 })
    if (f === 'y') its.forEach(it => { it.y = Math.round((it.y + v - h[1]) * 100) / 100 })
    if (f === 'rot') its[0].rot = ((v + 180) % 360 + 360) % 360 - 180
    if (f === 'op') its.forEach(it => { it.op = clamp(Math.round(v), 5, 100) })
  }
  const canEdit = l => { if (!members(l).some(it => it.lock)) return true; toast('Det är låst på slajden. Lås upp det först.'); return false }
  function valBtn(l, f) {
    const off = fixedVal(l, f), n = VAL[f][0]
    if (ve && ve.l === l.id && ve.f === f) return `<input class="vlin" inputmode="decimal" value="${numb(valOf(l, f))}" aria-label="${n}">`
    return `<button class="vl" data-l="${esc(l.id)}" data-vl="${f}" ${off ? 'disabled' : ''} aria-label="${n}, ${show1(l, f)}" title="${off ? 'Starta stoppuret för att ändra värdet här' : `Dra i sidled eller klicka för att skriva. Skift ger större steg.${propOf(f) === 'pos' ? ' 50 är mitt på slajden.' : ''}`}">${show1(l, f)}</button>`
  }
  const vals = () => { for (const b of grid.querySelectorAll('.vl')) { const l = byId(b.dataset.l); if (l) b.textContent = show1(l, b.dataset.vl) } }
  // Skriv in ett värde. Enter eller ett klick bredvid sparar, Esc ångrar, Tabb går till nästa värde.
  function writeVal(l, f) {
    halt(); if (!canEdit(l)) return
    select(l.items); ve = null; refresh(); ve = { l: l.id, f }; drawTl(true)
    const el = grid.querySelector('.vlin'); if (!el) { ve = null; return }
    el.focus(); el.select()
  }
  function endVal(save) {
    const el = grid.querySelector('.vlin'), e = ve; if (!e) return
    ve = null
    const l = byId(e.l), v = parseFloat(String(el?.value).replace(',', '.').replace('−', '-'))
    if (save && l && Number.isFinite(v) && numb(v) !== numb(valOf(l, e.f))) edit(() => setVal(l, e.f, v)); else refresh()
  }
  grid.addEventListener('focusout', e => { if (e.target.matches('.vlin')) endVal(true) })
  grid.addEventListener('keydown', e => {
    const b = e.target
    if (b.matches('.vlin')) {
      e.stopPropagation()
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); endVal(e.key === 'Enter') }
      if (e.key === 'Tab') {
        const at = ve, all = [...grid.querySelectorAll('.vl:not(:disabled),.vlin')], to = all[all.indexOf(b) + (e.shiftKey ? -1 : 1)]?.dataset
        e.preventDefault(); endVal(true); const l = to && byId(to.l || at.l); if (l) writeVal(l, to.vl)
      }
    } else if (b.matches('.vl') && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault(); e.stopPropagation()
      const l = byId(b.dataset.l), f = b.dataset.vl; if (!l || !canEdit(l)) return
      edit(() => setVal(l, f, valOf(l, f) + (/Right|Up/.test(e.key) ? 1 : -1) * (e.shiftKey ? 10 : 1)))
      ;[...grid.querySelectorAll('.vl')].find(x => x.dataset.l === l.id && x.dataset.vl === f)?.focus()
    }
  })
  // Dra i en siffra
  box.addEventListener('pointerdown', e => {
    const b = e.target.closest('.vl'); if (!b || b.disabled || e.button || !e.isPrimary || (e.ctrlKey && MAC)) return
    const l = byId(b.dataset.l); if (!l) return
    e.preventDefault(); if (ve) endVal(true)
    halt(); box.setPointerCapture(e.pointerId); vd = { l, f: b.dataset.vl, x: e.clientX, v: valOf(l, b.dataset.vl), at: e.clientX }
  })
  box.addEventListener('pointermove', e => {
    if (!vd) return
    if (!vd.moved) {
      if (Math.abs(e.clientX - vd.at) < 3) return
      if (!canEdit(vd.l)) { vd = null; return }
      vd.moved = true; select(vd.l.items); snap(); root.classList.add('scrub')
    }
    const l = byId(vd.l.id); if (l !== vd.l) { stopVal(); return }   // den andra värden ändrade slajden under tiden
    vd.v += (e.clientX - vd.x) * VAL[vd.f][1] * (e.shiftKey ? 10 : 1); vd.x = e.clientX
    if (vd.f === 'op') vd.v = clamp(vd.v, l.tr.op ? 0 : 5, 100)
    if (vd.f === 'sc') vd.v = clamp(vd.v, 5, 800)
    setVal(l, vd.f, vd.f === 'x' || vd.f === 'y' ? vd.v : Math.round(vd.v))
    changed(); if (l.tr[propOf(vd.f)]) poseNow(); else host.drawStage()
    drawTl(); host.drawSel()
  })
  function stopVal() { vd = null; root.classList.remove('scrub'); refresh() }
  box.addEventListener('pointerup', () => { if (!vd) return; const d = vd; if (d.moved) { stopVal(); commit(); return } vd = null; if (byId(d.l.id)) writeVal(d.l, d.f) })
  box.addEventListener('pointercancel', () => { if (vd) stopVal() })

  // ---------- Slajden ----------
  // Ställ sakerna som de är vid den röda linjen. Det markerade anas alltid, även när det är genomskinligt.
  function poseNow() {
    if (!open || blocked() || !slide()?.anim) return
    pose(host.stage(), slide(), slide().anim, T, stop || idle ? null : new Set(ids()), clocks)
  }
  // Var en sak syns just nu, som om den låg där (för ramar, hjälplinjer och rutan man drar)
  function at(it) {
    const l = open && !blocked() && layerOf(A(), it.id); if (!l) return it
    const p = poseOf(l, members(l), it, T, A().stops, clocks[l.id] || 0), w = it.w * p.s, hh = it.h * p.s
    return { ...it, x: it.x + it.w / 2 + p.x - w / 2, y: it.y + it.h / 2 + p.y / HW - hh / 2, w, h: hh, rot: (it.rot || 0) + p.rot }
  }
  // Ramen runt lagret som är markerat, och vägen det rör sig
  function frame() {
    const l = layer(); if (stop || idle || waiting) return waiting ? '<button class="twait" data-a="t-play">Klicka för att fortsätta</button>' : ''
    if (!l) return null
    const b = bounds(members(l)), [x, y] = now(l, 'pos'), s = Math.max(0.05, now(l, 'sc')), w = b.w * s, hh = b.h * s, k = l.tr.pos
    let path = ''
    if (k?.length > 1) {
      const pt = v => [b.x + b.w / 2 + v[0], (b.y + b.h / 2 + v[1]) * HW], from = k[0].t, len = k.at(-1).t - from
      const line = Array.from({ length: 41 }, (_, i) => pt(val(l, 'pos', from + len * i / 40)).join()).join(' ')
      path = `<svg class="tpath" viewBox="0 0 100 56.25"><polyline points="${line}"/>${k.map(q => { const [cx, cy] = pt(q.v); return `<circle cx="${cx}" cy="${cy}" r=".8"/>` }).join('')}</svg>`
    }
    const top = b.y + b.h / 2 + y - hh / 2
    return `${path}<div class="sbox tlbox" style="left:${b.x + b.w / 2 + x - w / 2}%;top:${top}%;width:${w}%;height:${hh}%;transform:rotate(${now(l, 'rot')}deg)">${rec ? `<span class="hdl" data-h="t-sc" style="left:100%;top:100%;cursor:nwse-resize" title="Storlek"></span><span class="hdl rot" data-h="t-rot" style="left:50%;${top > 8 ? 'top:-30px' : 'top:26px'}" title="Dra för att rotera">↻</span>` : ''}</div>`
  }

  // Dra på slajden: presenter.js sköter musen och hjälplinjerna, här blir det keyframes
  function grab(kind) {
    const l = layer(); if (!l || !rec) return null
    const b = bounds(members(l)), [x, y] = now(l, 'pos')
    return { kind, id: l.id, v: structuredClone(now(l, kind)), home: b, c: [b.x + b.w / 2 + x, b.y + b.h / 2 + y], last: null }
  }
  function pull(g, v) {   // v: förflyttning i procent, eller muspekarens läge (från, till) för storlek och rotation
    const l = byId(g.id); if (!l) return
    T = r5(T); ks = null
    const half = n => Math.round(n * 100) / 100
    if (g.kind === 'pos') setKey(A(), l, 'pos', T, [half(g.v[0] + v[0]), half(g.v[1] + v[1])])
    else {
      const [p0, p1] = v.map(p => [p[0] - g.c[0], (p[1] - g.c[1]) * HW])
      if (g.kind === 'sc') setKey(A(), l, 'sc', T, half(clamp(g.v * Math.hypot(...p1) / Math.max(0.5, Math.hypot(...p0)), 0.05, 8)))
      else {
        let r = g.v + (Math.atan2(p1[1], p1[0]) - Math.atan2(p0[1], p0[0])) * 180 / Math.PI
        if (g.last != null) r += Math.round((g.last - r) / 360) * 360   // flera varv åt samma håll
        g.last = r; setKey(A(), l, 'rot', T, Math.round(r / 5) * 5)
      }
    }
    drawTl(); poseNow()
  }
  function nudge(dx, dy) { const l = layer(); if (!l || !rec) return false; const v = now(l, 'pos'); edit(() => { T = r5(T); setKey(A(), l, 'pos', T, [v[0] + dx, v[1] + dy]) }); return true }

  // Hoppa till förra (-1) eller nästa (1) keyframe bland egenskaperna ps
  function hop(l, ps, d) {
    if (!l) return
    const ts = ps.flatMap(p => l.tr[p] || []).map(k => k.t).sort((x, y) => x - y), t = d > 0 ? ts.find(x => x > T + 0.026) : ts.filter(x => x < T - 0.026).at(-1)
    if (t == null) return
    halt(); T = t; select(l.items); ks = { l: l.id, p: ps.length === 1 ? ps[0] : null, t }; refresh()
  }

  // ---------- Spela ----------
  function halt() { if (stop) { stop(); stop = null; T = r5(T) } idle?.(); idle = null; clocks = {}; waiting = false }
  // Tidslinjen har kommit fram. Det som loopar går vidare tills man pausar eller klickar.
  function rest() { if (loops(A(), T)) { idle?.(); idle = ticker(d => { if (!open || !slide()) { idle = null; return false } advance(A(), clocks, T, d); poseNow(); vals() }) } }
  const tick = t => { T = t; poseNow(); head() }
  function play(only = false) {
    const a = A()
    if (playing()) { halt(); refresh(); return }
    const go = waiting; waiting = false; idle?.(); idle = null; if (!go) clocks = {}
    if (!go && !only && T >= dur(a) - 0.01) T = 0
    let k = segAt(a, T); if (!go && !only && T === 0 && a.stops[0] === 0) k = 0
    const to = segEnd(a, k), done = () => { stop = null; T = to; waiting = !only && k < a.stops.length; rest(); refresh() }
    if (to <= T) { done(); return }
    stop = run(T, to, tick, done); refresh()
  }
  // Tryck på slajden medan det spelas pausar, och vid ett klickstopp fortsätter det. Svarar om trycket togs om hand.
  function press(e) {
    if (e.target.closest?.('.twait')) return true
    if (!open) return false
    if (stop || idle || waiting) { play(); return true }
    ks = null; return false   // nu gäller Delete det man tar i på slajden, inte en keyframe
  }

  // ---------- Rita tidslinjen ----------
  const keysOf = k => { if (!k || k.stop) return []; if (k.many) return [...mk]; const l = byId(k.l); return l ? PROPS.filter(p => !k.p || k.p === p).flatMap(p => (l.tr[p] || []).filter(q => Math.abs(q.t - k.t) < 0.01)) : [] }
  const owner = k => A().layers.find(l => PROPS.some(p => l.tr[p]?.includes(k)))
  // Keyframesen som en romb står för (på lagrets rad är det alla egenskaper som har en just där)
  const under = el => el.matches('.kkf') ? [byId(el.closest('.kgg').dataset.cl).tr[gp][+el.dataset.i]] : keysOf({ l: el.dataset.l, p: el.dataset.p || null, t: +el.dataset.t })
  // Efter att flera har markerats: lagren de hör till markeras också på slajden
  function pickMany() {
    ks = mk.size ? { many: 1 } : null; if (mk.size === 1) { const [k] = mk, l = owner(k); ks = { l: l.id, p: PROPS.find(p => l.tr[p]?.includes(k)), t: k.t } }
    const on = new Set([...mk].map(owner)); if (on.size) select([...on].flatMap(l => l.items)); refresh()
  }
  const px = t => 14 + t * pps
  function head() {
    const n = bar.querySelector('.tlnow'), p = grid.querySelector('.tlhead')
    if (n) n.textContent = sec(T); if (p) p.style.left = `${nameW() + px(T)}px`
    vals()
  }
  function drawBar() {
    const l = layer(), sx = bar.scrollLeft, es = keysOf(ks).map(k => k.e), e0 = es.every(e => e === es[0]) || !ks?.many ? es[0] : null, run = playing()
    bar.classList.toggle('many', !!ks)
    bar.innerHTML = `${ib('t-home', 'home', 'Till början')}${ib('t-play', run ? 'pause' : 'play', run ? 'Pausa (mellanslag)' : 'Spela (mellanslag)', { attr: 'id="tlplay"' })}<span class="tlnow">${sec(T)}</span><i class="sep"></i>
      <button class="tw rec" data-a="t-rec" aria-pressed="${rec}" title="På: det du ändrar blir en keyframe. Av: du flyttar hela animationen."><i></i><span>Spela in</span></button>
      <button class="tw" data-a="t-addk" title="Lägg en keyframe vid den röda linjen" ${l ? '' : 'disabled'}>${ic('keyf')}<span>Keyframe</span></button>
      <button class="tw" data-a="t-adds" title="Här väntar animationen på nästa klick">${ic('flag')}<span>Klickstopp</span></button>
      <button class="tw" data-a="t-graph" aria-pressed="${graph}" title="Växla mellan keyframes och kurvor (Skift+F3)">${ic('graph')}<span>Kurvor</span></button>
      <button class="tw" data-a="t-loop" aria-pressed="${!!l?.loop}" title="Loopa lagret, eller bara keyframesen du har markerat" ${l || ks?.many ? '' : 'disabled'}>${ic('loop')}<span>Loopa</span></button>
      ${ks && !ks.stop ? `<i class="sep"></i>${Object.entries(EASE).map(([k, n]) => ib('t-ease', `e_${k}`, `${n} till nästa keyframe`, { v: k, on: e0 === k })).join('')}${Array.isArray(e0) ? ib('t-graph1', 'e_egen', 'Egen kurva', { on: true }) : ''}` : ''}${ks ? ib('t-delk', 'trash', ks.stop ? 'Ta bort klickstoppet' : ks.many ? `Ta bort ${mk.size} keyframes` : 'Ta bort keyframen') : ''}
      <span class="tlend">${ib('t-zo', 'minus', 'Zooma ut', { off: zoom <= 1 })}${ib('t-zi', 'plus', 'Zooma in')}</span>`
    bar.scrollLeft = sx
  }
  function drawTl(force = false) {
    if (!open || !slide() || (ve && !force)) return   // medan man skriver ett värde får raderna ligga
    drawBar()
    const a = A(), s = slide(), l = layer(), n = nameW(), len = Math.max(2.4, dur(a) + 0.5)
    pps = Math.max(60, (box.clientWidth - n - 30) / len * zoom)
    const step = pps >= 220 ? 0.25 : pps >= 90 ? 0.5 : 1, W = n + px(len) + 16
    let ticks = ''; for (let t = 0; t <= len; t += step) ticks += `<i class="tk" style="left:${px(t)}px">${Number.isInteger(t) ? `${t} s` : ''}</i>`
    const on = (id, p, t) => ks?.many ? keysOf({ l: id, p, t }).every(k => mk.has(k)) : ks && ks.l === id && (ks.p || null) === p && Math.abs(ks.t - t) < 0.01
    const key = (id, p, t) => `<span class="k${on(id, p, t) ? ' on' : ''}" data-l="${esc(id)}" data-p="${p || ''}" data-t="${t}" style="left:${px(t)}px" title="${sec(t)}"></span>`
    grid.style.width = `${W}px`
    grid.innerHTML = `<div class="trow ru"><div class="nm">${graph ? `<button class="t" data-a="t-graph" title="Tillbaka till alla lager">${ic('prev')} Alla lager</button>` : 'Lager'}</div><div class="tr">${ticks}${a.stops.map((t, i) => { const what = stepName(s, a, i + 1)
        return `<span class="fl${what ? '' : ' none'}${ks?.stop && Math.abs(ks.t - t) < 0.01 ? ' on' : ''}" data-s="${i}" style="left:${px(t)}px" title="${esc(what || 'Inget händer här än')}">Klick ${i + 1}</span>` }).join('')}</div></div>
      ${a.stops.map(t => `<i class="sl" style="left:${n + px(t) - 1}px"></i>`).join('')}
      ${graph && a.layers.length ? drawGraph(W - n) : a.layers.map(q => {
        const ts = [...new Set(layerKeys(q).map(k => k.t))].sort((x, y) => x - y), o = wide.has(q.id), nm = esc(layerName(s, q)), id = esc(q.id)
        return `<div class="trow${l === q ? ' s' : ''}" data-cl="${id}"><div class="nm">${ib('t-exp', o ? 'down1' : 'next', `Visa egenskaper för ${nm}`, { v: id, attr: `aria-expanded="${o}"` })}<button class="t" data-a="t-lay" data-v="${id}" title="${nm}">${nm}</button>${l === q ? ib('t-dell', 'trash', 'Ta bort animationen', { v: id }) : ''}</div>
          <div class="tr">${ts.length > 1 ? `<i class="bar" data-b="${id}" style="left:${px(ts[0])}px;width:${(ts.at(-1) - ts[0]) * pps}px"></i>` : ''}${ts.map(t => key(q.id, null, t)).join('')}${band(q, len)}</div></div>`
          + (o ? PROPS.map(p => `<div class="trow p${q.tr[p] ? '' : ' off'}" data-cl="${id}" data-cp="${p}">${chan(q, p)}<div class="tr">${(q.tr[p] || []).map(k => key(q.id, p, k.t)).join('')}</div></div>${p === 'pos' ? subs(q) : ''}`).join('') : '')
      }).join('')}
      ${a.layers.length ? '' : `<p class="tl0" style="width:${box.clientWidth}px">Inget är animerat här än.<br>Markera något på slajden och tryck på Animera.</p>`}<i class="tlhead"></i>`
    head()
  }
  const dia = (l, p) => `<button class="ic" data-a="t-kp" data-l="${esc(l.id)}" data-v="${p}" title="Keyframe för ${PROP_NAMES[p].toLowerCase()} här" aria-label="Keyframe för ${PROP_NAMES[p].toLowerCase()} här" aria-pressed="${!!keyAt(l, p, T)}"><i class="dia"></i></button>`

  // Det blå bandet är biten som loopar, och det streckade visar hur länge den går om. Ändarna går att dra.
  function band(l, len) {
    const q = l.loop, id = esc(l.id); if (!q) return ''
    const to = Math.max(q.b, Math.min(len, ...keyTimes(l).filter(t => t > q.b + 0.01)))
    return `<i class="lpb" data-lp="${id}" style="left:${px(q.a)}px;width:${(q.b - q.a) * pps}px" title="Loopen: tryck för att ändra"></i><i class="lpx" style="left:${px(q.b)}px;width:${(to - q.b) * pps}px"></i>${['a', 'b'].map(e => `<i class="lph" data-lp="${id}" data-e="${e}" style="left:${px(q[e])}px" title="Dra för att ändra var loopen ${e === 'a' ? 'börjar' : 'slutar'}"></i>`).join('')}<span class="lpi" style="left:${px(q.b) + 14}px">${ic('loop')}</span>`
  }

  // X och Y under Position. I kurvorna har de samma färg som sin linje.
  const subs = l => !xy ? '' : ['x', 'y'].map((f, i) => `<div class="trow p sub${l.tr.pos ? '' : ' off'}" data-cl="${esc(l.id)}" data-cp="pos"><div class="nm"><span class="${graph && gp === 'pos' ? `c${i}` : ''}">${VAL[f][0]}</span>${valBtn(l, f)}</div><div class="tr"></div></div>`).join('')
  // En egenskaps rad: stoppur, namn (visar kurvan), värdet, förra keyframen, keyframe här, nästa keyframe
  function chan(l, p) {
    const k = l.tr[p] || [], n = PROP_NAMES[p].toLowerCase(), at = `data-l="${esc(l.id)}"`
    return `<div class="nm">${ib('t-watch', 'watch', k.length ? `Stäng av stoppuret: tar bort alla keyframes för ${n}` : `Starta stoppuret: animera ${n} från den röda linjen`, { v: p, on: !!k.length, attr: at })}<button class="c" data-a="t-chan" data-v="${p}" ${at} title="Visa kurvan för ${n}">${PROP_NAMES[p]}</button>${p === 'pos' ? ib('t-xy', xy ? 'down1' : 'next', xy ? 'Dölj X och Y' : 'Visa X och Y', { attr: `aria-expanded="${xy}"` }) : valBtn(l, p)}${ib('t-kprev', 'prev', 'Till förra keyframen', { v: p, off: !k.some(q => q.t < T - 0.026), attr: at })}${dia(l, p)}${ib('t-knext', 'next', 'Till nästa keyframe', { v: p, off: !k.some(q => q.t > T + 0.026), attr: at })}</div>`
  }

  // ---------- Kurvorna ----------
  // Kurvan för en egenskap (gp) i lagret man arbetar med: tiden i sidled och värdet i höjdled. Läget har två linjer, i sidled
  // och höjdled, som delar på samma handtag. gv är skalan. Den ligger still medan man drar.
  const vx = (v, x) => x == null ? v : v[x]
  const shown = (p, v) => p === 'sc' ? v * 100 : v
  const UNIT = { pos: '', sc: ' %', rot: '°', op: ' %' }, SPAN = { pos: 10, sc: 0.2, rot: 10, op: 20 }
  const axes = p => p === 'pos' ? [0, 1] : [null]
  const mainAxis = (p, a, b) => p !== 'pos' ? null : Math.abs(b.v[0] - a.v[0]) >= Math.abs(b.v[1] - a.v[1]) ? 0 : 1   // linjen som rör sig mest har handtagen
  const firstProp = l => PROPS.find(p => l.tr[p]) || 'pos'
  // Lagret som kurvorna visar: det markerade, annars det senaste. Är något utan animation markerat finns det inget att visa.
  const graphLayer = () => layer() || (ids().length ? null : byId(gl) || A().layers[0])
  // Var saken ligger utan animation, så att kurvan visar samma siffror som raderna
  const base = (l, p) => { const h = p === 'pos' ? home(l) : null, o = p === 'rot' ? ownRot(l) : 0; return (v, x) => vx(v, x) + (h ? h[x] : o) }
  function scale(l, p, k, H) {
    const vb = base(l, p), vs = k.flatMap(q => axes(p).map(x => vb(q.v, x)))
    for (let i = 1; i < k.length; i++) {
      const a = k[i - 1], b = k[i], x = mainAxis(p, a, b), z = handles(a.e), v0 = vb(a.v, x), d = vb(b.v, x) - v0
      for (let j = 1; j < 16; j++) for (const y of axes(p)) vs.push(vb(val(l, p, a.t + (b.t - a.t) * j / 16), y))
      if (z) vs.push(v0 + d * z[1], v0 + d * z[3])
    }
    let lo = Math.min(...vs), hi = Math.max(...vs)
    if (hi - lo < SPAN[p]) { const m = (lo + hi) / 2; lo = m - SPAN[p] / 2; hi = m + SPAN[p] / 2 }
    return { y: v => H - 20 - (v - lo) / (hi - lo) * (H - 48), v: y => lo + (H - 20 - y) / (H - 48) * (hi - lo), lo, hi }
  }
  function drawGraph(W) {
    const l = graphLayer(), H = Math.max(xy ? 230 : 196, matchMedia('(max-width:860px)').matches ? 0 : box.clientHeight - 35)
    if (!l) return `<div class="kgr" style="height:${H}px"><p class="tl0" style="width:${box.clientWidth}px">Det markerade är inte animerat än.<br>Tryck på Animera, så finns det kurvor att forma.</p></div>`
    if (gl !== l.id) { gl = l.id; if (!l.tr[gp]) gp = firstProp(l) }
    const p = gp, k = l.tr[p] || [], id = esc(l.id)
    const left = `<div class="kgl"><b title="${esc(layerName(slide(), l))}">${esc(layerName(slide(), l))}</b>${PROPS.map(q => `<div class="trow p${q === p ? ' now' : ''}" data-cl="${id}" data-cp="${q}">${chan(l, q)}</div>${q === 'pos' ? subs(l) : ''}`).join('')}${p === 'pos' && k.length && !xy ? '<p class="kleg"><span class="c0">I sidled</span><span class="c1">Höjdled</span></p>' : ''}</div>`
    const wrap = html => `<div class="kgr" style="height:${H}px">${left}<div class="kgg" data-cl="${id}" data-cp="${p}">${html}</div></div>`
    if (!k.length) return wrap(`<div class="kge">${PROP_NAMES[p]} är inte animerad än.<button class="b" data-a="t-watch" data-v="${p}" data-l="${id}">Starta stoppuret</button></div>`)
    if (!gv || !td) gv = scale(l, p, k, H)
    const vb = base(l, p), { y, lo, hi } = gv, f1 = n => n.toFixed(1), num = v => String(Math.round(shown(p, v) * 10) / 10).replace('.', ',') + UNIT[p]
    // Linjer med jämna värden
    const raw = (shown(p, hi) - shown(p, lo)) / 3, mag = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 5, 10].find(q => q * mag >= raw) * mag
    let svg = '', dots = ''
    for (let i = Math.ceil(shown(p, lo) / st - 0.001); i * st <= shown(p, hi) + 0.001; i++) { const v = p === 'sc' ? i * st / 100 : i * st; svg += `<line class="ax" x1="0" x2="${W}" y1="${f1(y(v))}" y2="${f1(y(v))}"/><text x="${W - 8}" y="${f1(y(v) - 4)}" text-anchor="end">${num(v)}</text>` }
    for (const x of axes(p)) {
      let d = `M0 ${f1(y(vb(k[0].v, x)))}H${f1(px(k[0].t))}`
      for (let i = 1; i < k.length; i++) {
        const a = k[i - 1], b = k[i]
        if (!handles(a.e)) { d += `H${f1(px(b.t))}V${f1(y(vb(b.v, x)))}`; continue }
        const n = Math.round(clamp((b.t - a.t) * pps / 4, 12, 60))
        for (let j = 1; j <= n; j++) { const t = a.t + (b.t - a.t) * j / n; d += `L${f1(px(t))} ${f1(y(vb(j === n ? b.v : val(l, p, t), x)))}` }
      }
      svg += `<path class="cv c${x || 0}" d="${d}H${W}"/>`
      k.forEach((q, i) => { dots += `<i class="kkf${ks?.many ? mk.has(q) ? ' on' : '' : ks && ks.l === l.id && (!ks.p || ks.p === p) && Math.abs(ks.t - q.t) < 0.01 ? ' on' : ''}" data-i="${i}" data-x="${x ?? ''}" style="left:${px(q.t)}px;top:${y(vb(q.v, x))}px" title="${sec(q.t)}, ${num(vb(q.v, x))}"></i>` })
    }
    // Handtagen: runt den markerade keyframen, eller alla om de är få. Står värdet still finns det ingen kurva att forma.
    const s = ks && ks.l === l.id && (!ks.p || ks.p === p) ? k.findIndex(q => Math.abs(q.t - ks.t) < 0.01) : -1
    for (let i = 1; i < k.length; i++) {
      if (s >= 0 ? i !== s && i - 1 !== s : k.length > 4) continue
      const a = k[i - 1], b = k[i], z = handles(a.e), x = mainAxis(p, a, b), v0 = vb(a.v, x), d = vb(b.v, x) - v0
      if (!z || Math.abs(d) < 0.001) continue
      for (const [e, q] of [[0, a], [1, b]]) {
        const hx = px(a.t + (b.t - a.t) * z[e * 2]), hy = y(v0 + d * z[e * 2 + 1])
        svg += `<line class="hl" x1="${f1(px(q.t))}" y1="${f1(y(vb(q.v, x)))}" x2="${f1(hx)}" y2="${f1(hy)}"/>`
        dots += `<i class="khd" data-i="${i - 1}" data-e="${e}" style="left:${hx}px;top:${hy}px" title="Dra för att forma kurvan. Dubbelklicka för mjuk."></i>`
      }
    }
    return wrap(`<svg>${svg}</svg>${dots}`)
  }
  const graphY = e => e.clientY - (grid.querySelector('.kgg')?.getBoundingClientRect().top || 0)
  // Dra en keyframe: tid i sidled och värde i höjdled (Skift låser till en av dem). Dra ett handtag: forma kurvan.
  function dragGraph(e, x) {
    const p = td.p, k = td.l.tr[p] || [], q = td.q, i = k.indexOf(q); if (i < 0) { td = null; return }
    if (td.m === 'gk') {
      let dt = x - td.x, dv = gv.v(graphY(e)) - gv.v(td.y)
      if (e.shiftKey) { if (Math.abs(e.clientX - td.cx) > Math.abs(e.clientY - td.cy)) dv = 0; else dt = 0 }
      q.t = r5(clamp(near(td.t0 + dt, [q]), i ? k[i - 1].t + 0.05 : 0, k[i + 1] ? k[i + 1].t - 0.05 : 99))
      const w = vx(td.v0, td.ax) + dv, v = p === 'sc' ? clamp(Math.round(w * 100) / 100, 0.05, 8) : p === 'op' ? clamp(Math.round(w), 0, 100) : p === 'rot' ? Math.round(w) : Math.round(w * 2) / 2
      if (td.ax == null) q.v = v; else { q.v = [...td.v0]; q.v[td.ax] = v }
      ks.t = q.t
    } else {
      const b = k[i + 1]; if (!b) { td = null; return }
      const ax = mainAxis(p, q, b), v0 = base(td.l, p)(q.v, ax), d = vx(b.v, ax) - vx(q.v, ax), z = [...(handles(q.e) || handles('mjuk'))], r = n => Math.round(n * 100) / 100
      z[td.e * 2] = r(clamp((x - q.t) / (b.t - q.t), 0, 1)); z[td.e * 2 + 1] = e.shiftKey ? td.e : r(clamp((gv.v(graphY(e)) - v0) / d, -2, 3))
      q.e = z
    }
    drawTl(); poseNow(); host.drawSel()
  }

  // ---------- Kopiera, klipp ut och klistra in keyframes ----------
  // Urklippet: { layers: [{ id, keys: [{ p, t, v, e }] }] }, där t räknas från den första keyframen. Det ligger i webbläsaren, så det
  // går att klistra in på en annan slajd. I datorns urklipp läggs bara en markör (KEYMARK), så att den vet vad som kopierades sist.
  const clip = () => { try { const c = JSON.parse(localStorage.getItem(CLIP)); return c?.layers?.length ? c : null } catch { return null } }
  // Svarar med markören, eller null om inget var markerat
  function copy(cut = false) {
    const keys = keysOf(ks), n = keys.length; if (!n) { toast('Markera en eller flera keyframes först'); return null }
    const t0 = Math.min(...keys.map(k => k.t))
    localStorage.setItem(CLIP, JSON.stringify({ layers: [...new Set(keys.map(owner))].map(l => ({ id: l.id, keys: PROPS.flatMap(p => (l.tr[p] || []).filter(k => keys.includes(k)).map(k => ({ p, t: r5(k.t - t0), v: k.v, e: k.e }))) })) }))
    const text = `${KEYMARK}${n}`; navigator.clipboard?.writeText(text).catch(() => {})
    if (cut) ACT.delk()
    toast(cut ? 'Keyframes urklippta' : 'Keyframes kopierade. Klistra in dem vid den röda linjen.'); return text
  }
  // Klistra in vid den röda linjen. Från ett lager: till det som är markerat, även något som inte är animerat än. Från flera: till sina egna lager.
  function paste() {
    const c = clip(); if (!c) { toast('Det finns inga kopierade keyframes'); return }
    if (!open) { toast('Öppna Animera under slajden för att klistra in keyframes'); return }
    const sel = ids(), one = c.layers.length === 1, l = layer(), some = [...new Set(sel.map(id => layerOf(A(), id)).filter(Boolean))]
    let to = one && sel.length ? (l ? [l] : some).map(q => [q, c.layers[0]]) : c.layers.map(q => [byId(q.id), q]).filter(([q]) => q)
    const fresh = one && sel.length && !to.length
    if (!to.length && !fresh) { toast(one ? 'Markera det som ska få keyframesen, på slajden eller i tidslinjen' : 'De lagren finns inte på den här slajden. Kopiera ett lager i taget.'); return }
    edit(() => {
      if (fresh) to = [[layerFor(need(), sel), c.layers[0]]]
      T = r5(T); mk = new Set()
      for (const [q, from] of to) for (const { p, t, v, e } of from.keys) { const k = { t: r5(T + t), v: structuredClone(v), e: structuredClone(e) }; (q.tr[p] ||= []).push(k); mk.add(k) }
      settle([...mk])
    })
    pickMany()
  }

  // ---------- Högerklick ----------
  const ci = (a, icon, text, { v = '', off = false, on = false, more = '' } = {}) => `<button data-a="t-${a}" data-v="${v}" role="menuitem" class="${on ? 'on' : ''}" ${off ? 'disabled' : ''}><span class="ci">${ic(icon)}${text}</span>${more}</button>`
  // Loopens meny. Öppnas efter klicket, som annars stänger den direkt.
  function loopMenu(l, x, y) {
    const v = esc(l.id), q = l.loop
    setTimeout(() => host.ctx({ clientX: x, clientY: y }, `<small class="ch">Loopar från ${sec(q.a)} till ${sec(q.b)}</small>${ci('lom', 'loop', 'Om från början', { v, on: q.m !== 'ft' })}${ci('lft', 'swap', 'Fram och tillbaka', { v, on: q.m === 'ft' })}<hr>${ci('ltry', 'play', 'Spela loopen', { v })}${ci('loff', 'trash', 'Ta bort loopen', { v })}<small class="ch lpt">Loopen går på storbilden, även medan ni väntar på nästa klick. Den slutar vid lagrets nästa keyframe.</small>`))
  }
  const eases = e0 => Object.entries(EASE).map(([v, n]) => ci('ease', `e_${v}`, n, { v, on: e0 === v })).join('')
  const copies = () => ci('copy', 'copy', 'Kopiera', { more: '<kbd>Ctrl+C</kbd>' }) + ci('cut', 'cut', 'Klipp ut', { more: '<kbd>Ctrl+X</kbd>' })
  // Raderna för att lägga en keyframe vid tiden t, för alla egenskaper eller bara en
  function addMenu(t, one = null) {
    cmT = r5(t); const l = layer()
    return `<small class="ch">Lägg keyframe vid ${sec(cmT)}</small>${(one ? [one] : PROPS).map(p => ci('cadd', 'keyf', PROP_NAMES[p], { v: p, off: !!l && !!keyAt(l, p, cmT) })).join('')}${one ? '' : ci('cadd', 'keyf', 'Alla fyra')}`
  }
  function context(e) {
    if (!open || !slide()) return
    e.preventDefault(); halt(); td = null
    const f = e.target.closest('.fl'), k = e.target.closest('.k,.kkf'), c = e.target.closest('[data-cl]')
    if (f) { ks = { stop: 1, t: A().stops[+f.dataset.s] }; refresh(); host.ctx(e, ci('delk', 'trash', 'Ta bort klickstoppet', { more: '<kbd>Delete</kbd>' })); return }
    if (k && ks?.many && under(k).every(q => mk.has(q))) {
      host.ctx(e, `<small class="ch">${mk.size} keyframes</small>${copies()}${ci('loop', 'loop', 'Loopa de här')}<hr>${eases()}<hr>${ci('delk', 'trash', 'Ta bort alla', { more: '<kbd>Delete</kbd>' })}`); return
    }
    const l = c && byId(c.dataset.cl); if (!l) return
    const one = c.dataset.cp || null, t = tx(e)
    ks = !k ? null : k.dataset.t != null ? { l: l.id, p: k.dataset.p || null, t: +k.dataset.t } : { l: l.id, p: gp, t: l.tr[gp][+k.dataset.i].t }
    const at = e.target.closest('.tr,.kgg') ? clamp(near(t, []), 0, 99) : T
    select(l.items); refresh()
    if (!ks) { host.ctx(e, `${addMenu(at, one)}<hr>${ci('paste', 'paste', 'Klistra in vid röda linjen', { off: !clip(), more: '<kbd>Ctrl+V</kbd>' })}` + (one || graph ? '' : `${ci('loop', 'loop', l.loop ? 'Ändra loopen' : 'Loopa lagret')}`)); return }
    const e0 = keysOf(ks)[0]?.e
    host.ctx(e, `<small class="ch">Keyframe vid ${sec(ks.t)}</small>${copies()}<hr>${eases(e0)}${ci('graph1', 'graph', 'Forma kurvan själv', { on: Array.isArray(e0) })}<hr>${ci('delk', 'trash', 'Ta bort keyframen', { more: '<kbd>Delete</kbd>' })}`)
  }
  root.addEventListener('contextmenu', context)

  // Raden ovanför anteckningarna finns alltid där och fäller upp och ner tidslinjen
  function drawRow() {
    const a = animOf(slide()), n = a?.stops.length, html = `${ic('ani')}<b>Animera</b><span>${a ? `${a.layers.length} lager${n ? `, ${n} klick` : ''}` : 'Inget är animerat här än'}</span>${ic(open ? 'down1' : 'up1')}`
    if (row.dataset.h !== html) { row.innerHTML = html; row.dataset.h = html }
    row.setAttribute('aria-expanded', open); row.title = open ? 'Fäll ner tidslinjen' : 'Fäll upp tidslinjen'
  }
  // Slajden får alltid minst 160 px kvar i höjd
  function size() {
    row.hidden = !slide(); root.hidden = grip.hidden = !open || row.hidden; drawRow(); if (!open) return
    if (matchMedia('(max-width:860px)').matches) { root.style.height = ''; return }
    const show = root.parentElement.querySelector('.eshow').offsetHeight, now = root.offsetHeight
    root.style.height = `${clamp(Math.max(h || 230, graph ? 330 : 0), 120, Math.max(120, show + now - 160))}px`
  }
  function draw() { sync(); size(); drawTl(); drawList() }

  // ---------- Panelen till höger ----------
  // Keyframen eller klickstoppet som är markerat finns kvar bara så länge lagret är det
  const sync = () => {
    const a = A(); if (ks?.many) { const all = new Set(allKeys(a)); mk = new Set([...mk].filter(k => all.has(k))); if (!mk.size) ks = null; return }
    if (ks && !(ks.stop ? a.stops.some(t => Math.abs(t - ks.t) < 0.01) : keysOf(ks).length && layer()?.id === ks.l)) ks = null
  }
  // Det markerade: värdena finns på raderna i tidslinjen, här finns resten
  function panel() {
    const l = layer(), many = ids().length > 1
    if (!l) return `<section><button class="tlcta" data-a="t-menu">${ic('ani')} Animera${many ? ' tillsammans' : ''}</button></section>`
    return `<section class="avs"><h3>Animationen</h3><p class="mut">Position, storlek, rotation och synlighet ändrar du på raderna i tidslinjen.</p>
      <button class="b" data-a="t-menu">${ic('ani')} Lägg till en färdig animation</button><button class="link" data-a="t-dell" data-v="${esc(l.id)}">Ta bort animationen</button></section>`
  }
  // Inget markerat: i vilken ordning allt händer
  function drawList() {
    const s = slide(), a = animOf(s)
    list.hidden = !a || !!ids().length; if (list.hidden) { list.innerHTML = ''; return }
    const n = [...Array(a.stops.length + 1).keys()].filter(k => k || moving(a, 0).length)
    list.innerHTML = `<h3>Så spelas slajden</h3><div class="tlsteps">${n.map(k => `<button data-a="t-seg" data-v="${k}">${k ? `Klick ${k}` : 'När slajden visas'}<small>${esc(stepName(s, a, k))}</small></button>`).join('')}</div>${s.kind === 'question' ? '<p class="mut">Lagens mobiler väntar med det som inte har visats på storbilden än.</p>' : ''}`
  }
  // ---------- Menyn med färdiga animationer ----------
  function menu() {
    const n = ids().length, its = onSlide().filter(it => ids().includes(it.id))
    const b = (a, v, t, on) => `<button data-a="t-${a}" data-v="${v}" aria-pressed="${on}">${t}</button>`, pre = q => q.map(([v, t]) => `<button data-a="t-pre" data-v="${v}">${ic(v)}${t}</button>`).join('')
    return `<span class="popmenu tlmenu" role="dialog" aria-label="Animera"><b>Animera ${esc(its.map(it => itemName(it, slide())).join(' + '))}</b>
      ${n > 1 ? `<span class="tseg">${b('tog', '1', 'Tillsammans', together)}${b('tog', '', 'En i taget', !together)}</span>` : ''}
      <span class="tseg">${b('start', 'click', 'Vid klick', start === 'click')}${b('start', 'auto', 'Av sig självt', start === 'auto')}</span>
      <b>Kommer in</b><span class="tpre">${pre(PRESETS.slice(0, 4))}</span>
      <span class="tdir"><span>Glider in från</span>${[['le', 'arr', 'vänster'], ['ri', 'arl', 'höger'], ['up', 'down', 'ovan'], ['dn', 'up', 'nedan']].map(([v, i, t]) => ib('t-dir', i, `Från ${t}`, { v, on: dir === v })).join('')}</span>
      <b>Medan det syns, och ut</b><span class="tpre">${pre(PRESETS.slice(4))}</span>
      <button class="b" data-a="t-own">Gör egen med keyframes</button></span>`
  }
  function preset(name) {
    const sel = ids(), sets = together || sel.length < 2 ? [sel] : sel.map(id => [id])
    halt(); snap()
    const r = addPreset(slide(), name, sets, { click: start === 'click', dir })
    commit(); show(true); ks = null; if (r.layers.length === 1) wide.add(r.layers[0].id); select(r.layers[0].items); T = r.from
    host.closeMenu()
    stop = run(r.from, r.to, tick, () => { stop = null; T = r.to; refresh() }); refresh()
    grid.querySelector('.trow.s')?.scrollIntoView({ block: 'nearest' })
  }

  // ---------- Knapparna ----------
  function show(on) { if (open === on) return; halt(); open = on; ks = null; T = on ? dur(A()) : 0; zoom = 1; refresh(); size(); drawTl() }
  const ACT = {
    ani() { if (ids().length) { show(true); host.openMenu() } else { show(!open); if (open && !A().layers.length) toast('Markera något på slajden för att animera det') } },
    menu() { show(true); host.openMenu() },
    tog(v) { together = !!v; host.openMenu() }, start(v) { start = v; host.openMenu() }, dir(v) { dir = v; host.openMenu() }, pre: preset,
    own() {
      host.closeMenu(); show(true)
      edit(() => { const l = layerFor(need(), ids()); T = r5(T); PROPS.forEach(p => hold(l, p)); wide.add(l.id); ks = { l: l.id, p: null, t: T } })
      toast('Flytta den röda linjen och ändra något, så skapas nästa keyframe')
    },
    home() { halt(); T = 0; refresh() }, play() { play() },
    rec() { rec = !rec; refresh(); toast(rec ? 'Det du ändrar blir keyframes' : 'Nu flyttar du hela animationen när du drar') },
    addk() { const id = layer()?.id; if (id) edit(() => { const l = byId(id); T = r5(T); const used = PROPS.filter(p => l.tr[p]); (used.length ? used : PROPS).forEach(p => hold(l, p)); ks = { l: id, p: null, t: T } }) },
    adds() {
      const t = r5(T); if (A().stops.some(x => Math.abs(x - t) < 0.01)) return toast('Det finns redan ett klickstopp här')
      edit(() => { const a = need(); a.stops.push(t); a.stops.sort((x, y) => x - y); ks = { stop: 1, t } })
    },
    ease(v) { edit(() => keysOf(ks).forEach(k => { k.e = v })) },
    delk() {
      edit(() => {
        if (ks.stop) A().stops = A().stops.filter(t => Math.abs(t - ks.t) > 0.01)
        else {
          const gone = keysOf(ks)
          for (const l of new Set(gone.map(owner))) {
            for (const p of PROPS) if (l.tr[p]) { l.tr[p] = l.tr[p].filter(k => !gone.includes(k)); if (!l.tr[p].length) delete l.tr[p] }
            if (!layerKeys(l).length) dropLayer(A(), l.id)
          }
        }
        ks = null
      })
    },
    kp(v, b) {
      edit(() => {
        const l = byId(b.dataset.l); T = r5(T); const k = keyAt(l, v, T)
        if (k) { l.tr[v] = l.tr[v].filter(q => q !== k); if (!l.tr[v].length) delete l.tr[v]; ks = null } else { hold(l, v); ks = { l: l.id, p: v, t: T } }
      })
    },
    watch(p, b) {
      edit(() => {
        const l = byId(b.dataset.l); T = r5(T); gp = p; select(l.items)
        if (l.tr[p]) { dropProp(A(), l, p); ks = null; toast(`Keyframes för ${PROP_NAMES[p].toLowerCase()} är borta. Ångra med Ctrl+Z.`) }
        else { hold(l, p); ks = { l: l.id, p, t: T }; toast('Stoppuret går. Flytta den röda linjen och ändra värdet.') }
      })
    },
    // Loopa: de markerade keyframesen, annars hela lagret. Loopar det redan öppnas bara menyn.
    loop(v, b) {
      const some = keysOf(ks), l = ks?.many ? owner(some[0]) : layer(); if (!l) return
      const mine = [...new Set(some.filter(k => owner(k) === l).map(k => k.t))], part = mine.length > 1, ts = part ? mine : keyTimes(l), a = Math.min(...ts), z = Math.max(...ts), r = b.getBoundingClientRect()
      if (ts.length < 2) return toast('En loop behöver minst två keyframes. Lägg en till och prova igen.')
      if (!l.loop || (part && (l.loop.a !== a || l.loop.b !== z))) { edit(() => { l.loop = { a, b: z, m: l.loop?.m || 'om' }; select(l.items) }); toast(part ? 'De markerade keyframesen loopar nu' : 'Lagret loopar nu. Dra i det blå bandet för att välja vilken del.') }
      const at = r.width ? r : bar.querySelector('[data-a=t-loop]').getBoundingClientRect(); loopMenu(l, at.left, at.bottom + 4)
    },
    lom(v) { edit(() => { byId(v).loop.m = 'om' }) }, lft(v) { edit(() => { byId(v).loop.m = 'ft' }) }, loff(v) { edit(() => { delete byId(v).loop }) },
    ltry(v) { halt(); T = byId(v).loop.a; play() },
    kprev(p, b) { hop(byId(b.dataset.l), [p], -1) }, knext(p, b) { hop(byId(b.dataset.l), [p], 1) },
    graph() { halt(); graph = !graph; gv = null; if (graph && ks?.p) gp = ks.p; refresh() },
    // Kurvan för den markerade keyframen
    graph1() { const l = byId(ks?.l); if (l) { gl = l.id; gp = ks.p || PROPS.find(p => keyAt(l, p, ks.t)) || firstProp(l) } graph = false; ACT.graph() },
    chan(p, b) { const l = byId(b.dataset.l); halt(); select(l.items); if (ks?.p !== p) ks = null; gl = l.id; gp = p; graph = true; refresh() },
    cadd(p) {
      if (!ids().length) return
      edit(() => { const l = layerFor(need(), ids()); T = cmT; for (const q of p ? [p] : PROPS) hold(l, q); if (p) gp = p; wide.add(l.id); ks = { l: l.id, p: p || null, t: T } })
    },
    xy() { xy = !xy; drawTl() },
    exp(v) { if (wide.has(v)) wide.delete(v); else wide.add(v); drawTl() },
    lay(v) { halt(); ks = null; select(byId(v).items); refresh() },
    dell(v) { edit(() => { dropLayer(A(), v); T = Math.min(T, dur(A())); ks = null }); toast('Animationen är borta, det du animerade är kvar') },
    seg(v) { show(true); halt(); const a = animOf(slide()); T = segStart(a, +v); ks = null; const to = segEnd(a, +v); if (to > T) stop = run(T, to, tick, () => { stop = null; T = to; rest(); refresh() }); else rest(); refresh() },
    zo() { zoom = Math.max(1, zoom / 1.5); drawTl() }, zi() { zoom = Math.min(8, zoom * 1.5); drawTl(); box.scrollLeft = T * pps - 120 },
    row() { show(!open); here = open },
    copy() { copy() }, cut() { copy(true) }, paste() { paste() }
  }

  // Var arbetar man? Verktygen och panelen till höger hör till båda och ändrar inget.
  document.addEventListener('pointerdown', e => { if (e.target.closest('#tl,#tlsize')) here = true; else if (e.target.closest('.eshow,.eside,#notes')) here = false }, true)

  // ---------- Dra i tidslinjen ----------
  const tx = e => (e.clientX - box.getBoundingClientRect().left + box.scrollLeft - nameW() - 14) / pps
  // Fäst mot klickstopp, den röda linjen och andra keyframes som är nära
  const near = (t, own) => { for (const x of [...A().stops, T, ...allKeys(A()).filter(k => !own.includes(k)).map(k => k.t)]) if (Math.abs(x - t) * pps < 6) return x; return t }
  const toggle = g => { const all = keysOf(ks), had = g.every(k => all.includes(k)); mk = new Set(all); g.forEach(k => had ? mk.delete(k) : mk.add(k)); pickMany() }
  box.addEventListener('pointerdown', e => {
    if (e.button || !e.isPrimary || !slide() || e.target.closest('.nm,.kgl,button')) return
    if (e.ctrlKey && MAC) return   // menyn öppnas
    const add = e.ctrlKey || e.metaKey || (e.shiftKey && !graph), hit = e.target.closest('.k,.kkf'), lp = e.target.closest('[data-lp]')
    if (lp) {
      const l = byId(lp.dataset.lp), en = lp.dataset.e; halt(); box.setPointerCapture(e.pointerId); ks = null; select(l.items)
      td = { m: 'lp', l, e: en, x: tx(e), t0: l.loop[en], cx: e.clientX, cy: e.clientY }; refresh(); return
    }
    if (hit && e.shiftKey && !graph && !e.ctrlKey && !e.metaKey) {   // Skift: dra klonar, ett klick lägger till i markeringen
      halt(); box.setPointerCapture(e.pointerId); td = { m: 'clone', x: tx(e), cx: e.clientX, cy: e.clientY, own: under(hit) }; return
    }
    if (hit && add) {   // lägg till eller ta bort ur markeringen
      halt(); toggle(under(hit)); return
    }
    if (hit && ks?.many && mk.size > 1 && under(hit).every(k => mk.has(k))) {   // dra i en av de markerade: alla följer med
      halt(); box.setPointerCapture(e.pointerId); const g = [...mk]
      td = { m: 'mk', x: tx(e), y: graph ? graphY(e) : null, cx: e.clientX, cy: e.clientY, g, own: under(hit), t0: under(hit)[0].t, p: gp, ax: hit.dataset.x ? +hit.dataset.x : null, o: g.map(k => k.t), v: g.map(k => structuredClone(k.v)), lo: new Map(A().layers.map(l => [l, l.loop && { ...l.loop }])) }
      refresh(); return
    }
    if (e.pointerType !== 'touch' && !hit && !e.target.closest('.khd,.fl,.ru') && (add || !e.target.closest('.bar'))) {   // tom yta: en ruta, eller flytta den röda linjen
      halt(); box.setPointerCapture(e.pointerId); td = { m: 'box', cx: e.clientX, cy: e.clientY, sx: box.scrollLeft, sy: box.scrollTop, x: tx(e), old: add ? keysOf(ks) : [] }; refresh(); return
    }
    const k = e.target.closest('.k'), f = e.target.closest('.fl'), b = e.target.closest('.bar'), x = tx(e)
    halt()
    const g = e.target.closest('.kkf,.khd')
    if (g) {
      const l = byId(g.closest('.kgg').dataset.cl), q = l.tr[gp][+g.dataset.i]
      // Dubbelklick på ett handtag: tillbaka till mjuk. (Raderna ritas om vid första trycket, så webbläsarens dblclick når aldrig handtaget.)
      if (g.matches('.khd')) { if (last.q === q && e.timeStamp - last.at < 400) { last.q = null; edit(() => { q.e = 'mjuk' }); return } last = { q, at: e.timeStamp } }
      box.setPointerCapture(e.pointerId); select(l.items); if (g.matches('.kkf')) ks = { l: l.id, p: gp, t: q.t }
      td = { m: g.matches('.kkf') ? 'gk' : 'gh', l, q, p: gp, e: +g.dataset.e, ax: g.dataset.x ? +g.dataset.x : null, x, y: graphY(e), cx: e.clientX, cy: e.clientY, t0: q.t, v0: structuredClone(q.v) }
      refresh(); return
    }
    if (!k && !f && !b && !e.target.closest('.ru') && e.pointerType === 'touch') { td = { m: 'tap', x: e.clientX, y: e.clientY }; return }   // låt fingret rulla
    box.setPointerCapture(e.pointerId)
    if (k) { const l = byId(k.dataset.l); ks = { l: l.id, p: k.dataset.p || null, t: +k.dataset.t }; td = { m: 'k', x, l, g: keysOf(ks), t0: ks.t }; select(l.items) }
    else if (f) { const i = +f.dataset.s; ks = { stop: 1, t: A().stops[i] }; td = { m: 'f', x, i, t0: ks.t } }
    else if (b) { const l = byId(b.dataset.b), g = layerKeys(l); ks = null; td = { m: 'b', x, l, g, o: g.map(q => q.t) }; select(l.items) }
    else { td = { m: 's' }; ks = null; T = r5(clamp(near(x, []), 0, 99)) }
    refresh()
  })
  box.addEventListener('pointermove', e => {
    if (!td || td.m === 'tap') return
    const x = tx(e), a = A()
    if (td.m === 's') { T = r5(near(clamp(x, 0, (grid.clientWidth - nameW() - 30) / pps), [])); head(); poseNow(); host.drawSel(); return }
    if (td.m === 'box') { drawBox(e); return }
    if (td.m === 'clone') { if (Math.hypot(e.clientX - td.cx, e.clientY - td.cy) < 4) return; if (!owner(td.own[0])) { td = null; return } startClone() }
    if (!td.moved) { if (td.m === 'lp' && !td.e) return; if (td.m[0] === 'g' || td.m === 'mk' ? Math.hypot(e.clientX - td.cx, e.clientY - td.cy) < 3 : Math.abs(x - td.x) * pps < 4) return; td.moved = true; snap() }
    if (td.l && !a.layers.includes(td.l)) { td = null; return }   // den andra värden ändrade slajden under tiden
    if (td.m === 'mk' && !owner(td.g[0])) { td = null; return }
    if (td.m === 'lp') { dragLoop(x); return }
    if (td.m === 'mk') { dragMany(e, x); return }
    if (td.m[0] === 'g') { dragGraph(e, x); return }
    if (td.m === 'k') { const t = r5(near(td.t0 + x - td.x, td.g)), q = td.l.loop; if (q) for (const s of ['a', 'b']) if (Math.abs(q[s] - ks.t) < 0.01) q[s] = t; td.g.forEach(k => { k.t = t }); ks.t = t; for (const p of PROPS) td.l.tr[p]?.sort((p1, p2) => p1.t - p2.t) }
    if (td.m === 'b') { const first = Math.min(...td.o), d = r5(near(Math.max(0, first + x - td.x), td.g)) - first; td.g.forEach((k, i) => { k.t = r5(td.o[i] + d) }); if (td.l.loop) { td.lo ||= { ...td.l.loop }; for (const s of ['a', 'b']) td.l.loop[s] = r5(td.lo[s] + d) } }
    if (td.m === 'f') { const t = r5(near(td.t0 + x - td.x, [])); if (!a.stops.some((s, i) => i !== td.i && Math.abs(s - t) < 0.01)) { a.stops[td.i] = t; a.stops.sort((p, q) => p - q); td.i = a.stops.indexOf(t); ks.t = t } }
    const was = pps; drawTl(); poseNow()
    if (was !== pps) { td.x = tx(e); if (td.m === 'b') { td.o = td.g.map(k => k.t); td.lo = td.l.loop && { ...td.l.loop } } else td.t0 = ks.t }   // skalan ändrades: räkna vidare härifrån
  })
  // Rutan man drar: allt som hamnar i den markeras. Den följer med när tidslinjen rullar.
  function drawBox(e) {
    const w = box.getBoundingClientRect(), x0 = td.cx - (box.scrollLeft - td.sx), y0 = td.cy - (box.scrollTop - td.sy)
    if (!td.moved && Math.hypot(e.clientX - td.cx, e.clientY - td.cy) < 4) return
    td.moved = true
    const x1 = clamp(e.clientX, w.left + nameW(), w.right), y1 = clamp(e.clientY, w.top + 34, w.bottom), R = { l: Math.min(x0, x1), r: Math.max(x0, x1), t: Math.min(y0, y1), b: Math.max(y0, y1) }
    mk = new Set(td.old)
    const all = [...grid.querySelectorAll('.k,.kkf')]
    for (const el of all) { const q = el.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2; if (x > R.l - 5 && x < R.r + 5 && y > R.t - 5 && y < R.b + 5) under(el).forEach(k => mk.add(k)) }
    for (const el of all) el.classList.toggle('on', under(el).every(k => mk.has(k)))
    let m = grid.querySelector('.tlmark'); if (!m) { m = document.createElement('div'); m.className = 'tlmark'; grid.append(m) }
    const g = grid.getBoundingClientRect()
    m.style.cssText = `left:${R.l - g.left}px;top:${R.t - g.top}px;width:${R.r - R.l}px;height:${R.b - R.t}px`
  }
  // Bandets ändar fäster vid lagrets keyframes
  function dragLoop(x) {
    const q = td.l.loop; if (!q) { td = null; return }
    const at = td.t0 + x - td.x, t = keyTimes(td.l).reduce((m, k) => Math.abs(k - at) < Math.abs(m - at) ? k : m)
    if (td.e === 'a' ? t < q.b - 0.04 : t > q.a + 0.04) q[td.e] = t
    drawTl(); poseNow()
  }
  function dragMany(e, x) {
    let dt = x - td.x, dv = td.y == null ? 0 : gv.v(graphY(e)) - gv.v(td.y)
    if (e.shiftKey && td.y != null) { if (Math.abs(e.clientX - td.cx) > Math.abs(e.clientY - td.cy)) dv = 0; else dt = 0 }
    const first = Math.min(...td.o), d = r5(Math.max(0, near(td.t0 + dt, td.g) - td.t0 + first)) - first
    const step = { pos: 0.5, sc: 0.01, rot: 1, op: 1 }[td.p], lim = { sc: [0.05, 8], op: [0, 100] }[td.p] || [-1e4, 1e4], add = v => clamp(Math.round(Math.round((v + dv) / step) * step * 100) / 100, ...lim)
    td.g.forEach((k, i) => {
      k.t = r5(td.o[i] + d)
      if (td.y != null) { if (td.ax == null) k.v = dv ? add(td.v[i]) : td.v[i]; else { k.v = [...td.v[i]]; if (dv) k.v[td.ax] = add(k.v[td.ax]) } }
    })
    for (const l of A().layers) {
      const q = td.lo.get(l)   // sitter loopens ände på en keyframe som flyttas följer den med
      if (q && l.loop) for (const s of ['a', 'b']) l.loop[s] = td.g.some((k, i) => Math.abs(td.o[i] - q[s]) < 0.01 && owner(k) === l) ? r5(q[s] + d) : q[s]
      for (const p of PROPS) l.tr[p]?.sort((a, b) => a.t - b.t)
    }
    const was = pps; drawTl(); poseNow(); host.drawSel()
    if (was !== pps) { td.x = tx(e); td.t0 = td.own[0].t; td.o = td.g.map(k => k.t); if (td.lo.size) td.lo = new Map(A().layers.map(l => [l, l.loop && { ...l.loop }])) }
  }
  // Kopiorna läggs där keyframesen låg, och sedan flyttas originalen som vanligt. Loopen stannar hos det som ligger kvar.
  function startClone() {
    const all = keysOf(ks), g = td.own.every(k => all.includes(k)) ? all : td.own
    snap()
    for (const k of g) { const l = owner(k), p = PROPS.find(p => l.tr[p]?.includes(k)); l.tr[p].push(structuredClone(k)) }
    mk = new Set(g); ks = { many: 1 }; select([...new Set(g.map(owner))].flatMap(l => l.items))
    td = { ...td, m: 'mk', moved: true, y: null, g, t0: td.own[0].t, p: gp, ax: null, o: g.map(k => k.t), v: [], lo: new Map() }
  }
  // Släpps en keyframe på en annan ersätter den den
  const settle = g => { for (const l of A().layers) { for (const p of PROPS) if (l.tr[p]) { const mine = l.tr[p].filter(k => g.includes(k)); l.tr[p] = l.tr[p].filter(k => mine.includes(k) || !mine.some(q => Math.abs(q.t - k.t) < 0.01)) } sortKeys(l) } }
  const end = e => {
    const d = td; td = null; if (!d) return
    if (d.m === 'box') {
      if (d.moved) { pickMany(); return }
      if (e.type === 'pointerup') { ks = null; T = r5(clamp(near(d.x, []), 0, 99)) } refresh(); return
    }
    if (d.m === 'clone') { if (e.type === 'pointerup' && owner(d.own[0])) toggle(d.own); return }
    if (d.m === 'lp' && !d.moved) { if (d.l.loop && e.type === 'pointerup') loopMenu(d.l, d.cx, d.cy + 10); return }
    if (d.m === 'mk' && !d.moved) { const l = owner(d.own[0]); if (l) { ks = { l: l.id, p: d.own.length > 1 ? null : PROPS.find(p => l.tr[p]?.includes(d.own[0])), t: d.own[0].t }; select(l.items) } refresh(); return }
    if (d.m === 'tap') { if (e.type === 'pointerup' && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8) { T = r5(clamp(tx(e), 0, 99)); ks = null; refresh() } return }
    if (d.moved) {
      if (d.m === 'k' || d.m === 'mk') settle(d.g)
      commit()
      if (d.m === 'mk') { pickMany(); return }
    }
    refresh()
  }
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end)

  // Handtaget ovanför tidslinjen: dra för att ändra höjden
  let gd = null
  const setH = v => { h = v; if (h) localStorage.setItem(HKEY, h); else localStorage.removeItem(HKEY); size(); if (graph) drawTl() }
  grip.addEventListener('pointerdown', e => { if (e.button) return; gd = { y: e.clientY, h: root.offsetHeight }; grip.setPointerCapture(e.pointerId); grip.classList.add('on') })
  grip.addEventListener('pointermove', e => { if (gd) setH(Math.round(clamp(gd.h + gd.y - e.clientY, 120, 700))) })
  grip.addEventListener('lostpointercapture', () => { gd = null; grip.classList.remove('on') })
  grip.addEventListener('dblclick', () => setH(0))
  grip.addEventListener('keydown', e => { const d = { ArrowUp: 24, ArrowDown: -24 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); setH(clamp(root.offsetHeight + d, 120, 700)) } })
  addEventListener('resize', () => { if (open) { size(); drawTl() } })

  return {
    get open() { return open }, get active() { return open && here }, copy, paste, owns: text => text.startsWith(KEYMARK), get rec() { return rec }, get busy() { return !!(stop || idle || waiting) },
    layer, layerOf: id => open ? layerOf(A(), id) : null, at, frame, pose: poseNow, press, grab, pull, nudge, panel, menu, draw, context, addMenu: () => layer() || ids().length ? addMenu(T) : '', halt,
    act: (a, v, b) => ACT[a]?.(v, b),
    // En annan slajd är framme, eller slajden har ändrats: visa hur den ser ut när allt är klart
    entered() { halt(); ks = null; ve = null; zoom = 1; T = dur(A()) },
    sync() { sync(); T = Math.max(0, T) },
    selectAll() { halt(); mk = new Set(graph && graphLayer() ? graphLayer().tr[gp] || [] : allKeys(A())); pickMany() },
    key(e) {   // tangenter som gäller tidslinjen när den är öppen. Svarar om tangenten togs om hand.
      if (!open) return false
      if (e.key === ' ' && !e.target.closest('button:not(#tlplay)')) { e.preventDefault(); play(); return true }
      if (e.key === 'F3' && e.shiftKey) { e.preventDefault(); ACT.graph(); return true }
      if (/^[jk]$/i.test(e.key) && layer()) { hop(layer(), graph ? [gp] : PROPS, e.key.toLowerCase() === 'j' ? -1 : 1); return true }   // som i After Effects
      if (['Delete', 'Backspace'].includes(e.key) && (ks || here)) { e.preventDefault(); if (ks) ACT.delk(); else toast('Markera en keyframe först. Klicka på slajden om du vill ta bort något där.'); return true }
      if (e.key === 'Escape' && (stop || idle || waiting || ks)) { halt(); ks = null; refresh(); return true }
      return false
    }
  }
}
