// Tidslinjen i redigeraren: här animeras det som ligger på slajden. Den ligger ovanför anteckningarna och öppnas
// med Animera-knappen. Hur en animation sparas och räknas ut står i src/anim.js.
//
// Är tidslinjen stängd fungerar redigeraren precis som vanligt och visar slajden i viloläge, med allt framme.
// Är den öppen visas slajden som den ser ut vid den röda linjen (T). Med "Spela in" på blir det man drar i keyframes.
import './timeline.css'
import { esc } from './ui.js'
import { ic, ib } from './icons.js'
import { PROPS, DEF, PROP_NAMES, EASE, PRESETS, r5, allKeys, layerKeys, dur, val, segAt, segStart, segEnd, moving, animOf, bounds, poseOf, pose, run,
  exactLayer, layerOf, layerFor, dropLayer, sortKeys, keyAt, setKey, holdKey, addPreset, layerName, stepName, itemName } from './anim.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), HW = 9 / 16
const sec = t => `${t.toFixed(2).replace('.', ',')} s`
const HKEY = 'tidslinje-hojd', NONE = { stops: [], layers: [] }

// host: det tidslinjen behöver från redigeraren (se presenter.js)
export function createTimeline(host) {
  const { root, grip, list, slide, ids, select, snap, changed, blocked, toast } = host
  let open = false, T = 0, ks = null, rec = true, zoom = 1, pps = 100, start = 'click', together = true, dir = 'le'
  let stop = null, waiting = false, sliding = false, td = null, h = +localStorage.getItem(HKEY) || 0
  const wide = new Set()   // lagren som är utfällda, med en rad per egenskap
  root.innerHTML = '<div class="tlbar" role="toolbar" aria-label="Tidslinjens verktyg"></div><div class="tlscroll"><div class="tlgrid"></div></div>'
  const bar = root.children[0], box = root.children[1], grid = box.firstChild
  const A = () => slide()?.anim || NONE
  const need = () => slide().anim ||= { stops: [], layers: [] }
  const byId = id => A().layers.find(l => l.id === id)
  const layer = () => open ? exactLayer(A(), ids()) : null          // lagret för just det som är markerat
  const members = l => l.items.map(id => slide().items.find(it => it.id === id)).filter(Boolean)
  const nameW = () => innerWidth <= 860 ? 118 : 176
  const onSlide = () => slide()?.items || []

  // ---------- Ändra ----------
  // Varje ändring: kopia för ångra, ändra, spara, rita. Utan lager och stopp försvinner fältet från slajden.
  function commit() { const a = slide()?.anim; if (a && !a.layers.length && !a.stops.length) delete slide().anim; changed() }
  function edit(fn) { halt(); snap(); fn(); commit(); refresh() }
  function refresh() { host.refresh() }

  // ---------- Slajden ----------
  // Ställ sakerna som de är vid den röda linjen. Det markerade anas alltid, även när det är genomskinligt.
  function poseNow() {
    if (!open || blocked() || !slide()?.anim) return
    pose(host.stage(), slide(), slide().anim, T, stop ? null : new Set(ids()))
  }
  // Var en sak syns just nu, som om den låg där (för ramar, hjälplinjer och rutan man drar)
  function at(it) {
    const l = open && !blocked() && layerOf(A(), it.id); if (!l) return it
    const p = poseOf(l, members(l), it, T), w = it.w * p.s, hh = it.h * p.s
    return { ...it, x: it.x + it.w / 2 + p.x - w / 2, y: it.y + it.h / 2 + p.y / HW - hh / 2, w, h: hh, rot: (it.rot || 0) + p.rot }
  }
  // Ramen runt lagret som är markerat, och vägen det rör sig
  function frame() {
    const l = layer(); if (stop || waiting) return waiting ? '<button class="twait" data-a="t-play">Klicka för att fortsätta</button>' : ''
    if (!l) return null
    const b = bounds(members(l)), [x, y] = val(l, 'pos', T), s = Math.max(0.05, val(l, 'sc', T)), w = b.w * s, hh = b.h * s, k = l.tr.pos
    let path = ''
    if (k?.length > 1) {
      const pt = v => [b.x + b.w / 2 + v[0], (b.y + b.h / 2 + v[1]) * HW], from = k[0].t, len = k.at(-1).t - from
      const line = Array.from({ length: 41 }, (_, i) => pt(val(l, 'pos', from + len * i / 40)).join()).join(' ')
      path = `<svg class="tpath" viewBox="0 0 100 56.25"><polyline points="${line}"/>${k.map(q => { const [cx, cy] = pt(q.v); return `<circle cx="${cx}" cy="${cy}" r=".8"/>` }).join('')}</svg>`
    }
    const top = b.y + b.h / 2 + y - hh / 2
    return `${path}<div class="sbox tlbox" style="left:${b.x + b.w / 2 + x - w / 2}%;top:${top}%;width:${w}%;height:${hh}%;transform:rotate(${val(l, 'rot', T)}deg)">${rec ? `<span class="hdl" data-h="t-sc" style="left:100%;top:100%;cursor:nwse-resize" title="Storlek"></span><span class="hdl rot" data-h="t-rot" style="left:50%;${top > 8 ? 'top:-30px' : 'top:26px'}" title="Dra för att rotera">↻</span>` : ''}</div>`
  }

  // Dra på slajden: presenter.js sköter musen och hjälplinjerna, här blir det keyframes
  function grab(kind) {
    const l = layer(); if (!l || !rec) return null
    const b = bounds(members(l)), [x, y] = val(l, 'pos', T)
    return { kind, id: l.id, v: structuredClone(val(l, kind, T)), home: b, c: [b.x + b.w / 2 + x, b.y + b.h / 2 + y], last: null }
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
  function nudge(dx, dy) { const l = layer(); if (!l || !rec) return false; const v = val(l, 'pos', T); edit(() => { T = r5(T); setKey(A(), l, 'pos', T, [v[0] + dx, v[1] + dy]) }); return true }

  // ---------- Spela ----------
  function halt() { if (stop) { stop(); stop = null; T = r5(T) } waiting = false }
  const tick = t => { T = t; poseNow(); head() }
  function play(only = false) {
    const a = A()
    if (stop) { halt(); refresh(); return }
    const go = waiting; waiting = false
    if (!go && !only && T >= dur(a) - 0.01) T = 0
    let k = segAt(a, T); if (!go && !only && T === 0 && a.stops[0] === 0) k = 0
    const to = segEnd(a, k), done = () => { stop = null; T = to; waiting = !only && k < a.stops.length; refresh() }
    if (to <= T) { done(); return }
    stop = run(T, to, tick, done); refresh()
  }
  // Tryck på slajden medan det spelas pausar, och vid ett klickstopp fortsätter det. Svarar om trycket togs om hand.
  function press(e) {
    if (e.target.closest?.('.twait')) return true
    if (!open) return false
    if (stop || waiting) { play(); return true }
    ks = null; return false   // nu gäller Delete det man tar i på slajden, inte en keyframe
  }

  // ---------- Rita tidslinjen ----------
  const keysOf = k => { if (!k || k.stop) return []; const l = byId(k.l); return l ? PROPS.filter(p => !k.p || k.p === p).flatMap(p => (l.tr[p] || []).filter(q => Math.abs(q.t - k.t) < 0.01)) : [] }
  const px = t => 14 + t * pps
  function head() {
    const n = bar.querySelector('.tlnow'), p = grid.querySelector('.tlhead')
    if (n) n.textContent = sec(T); if (p) p.style.left = `${nameW() + px(T)}px`
  }
  function drawBar() {
    const l = layer(), sx = bar.scrollLeft, e0 = keysOf(ks)[0]?.e
    bar.innerHTML = `${ib('t-home', 'home', 'Till början')}${ib('t-play', stop ? 'pause' : 'play', stop ? 'Pausa (mellanslag)' : 'Spela (mellanslag)', { attr: 'id="tlplay"' })}<span class="tlnow">${sec(T)}</span><i class="sep"></i>
      <button class="tw rec" data-a="t-rec" aria-pressed="${rec}" title="På: det du ändrar blir en keyframe. Av: du flyttar hela animationen."><i></i><span>Spela in</span></button>
      <button class="tw" data-a="t-addk" title="Lägg en keyframe vid den röda linjen" ${l ? '' : 'disabled'}>${ic('keyf')}<span>Keyframe</span></button>
      <button class="tw" data-a="t-adds" title="Här väntar animationen på nästa klick">${ic('flag')}<span>Klickstopp</span></button>
      ${ks && !ks.stop ? `<i class="sep"></i>${Object.entries(EASE).map(([k, n]) => ib('t-ease', `e_${k}`, `${n} till nästa keyframe`, { v: k, on: e0 === k })).join('')}` : ''}${ks ? ib('t-delk', 'trash', ks.stop ? 'Ta bort klickstoppet' : 'Ta bort keyframen') : ''}
      <span class="tlend">${ib('t-zo', 'minus', 'Zooma ut', { off: zoom <= 1 })}${ib('t-zi', 'plus', 'Zooma in')}${ib('t-close', 'x', 'Stäng tidslinjen')}</span>`
    bar.scrollLeft = sx
  }
  function drawTl() {
    if (!open || !slide()) return
    drawBar()
    const a = A(), s = slide(), l = layer(), n = nameW(), len = Math.max(2.4, dur(a) + 0.5)
    pps = Math.max(60, (box.clientWidth - n - 30) / len * zoom)
    const step = pps >= 220 ? 0.25 : pps >= 90 ? 0.5 : 1, W = n + px(len) + 16
    let ticks = ''; for (let t = 0; t <= len; t += step) ticks += `<i class="tk" style="left:${px(t)}px">${Number.isInteger(t) ? `${t} s` : ''}</i>`
    const on = (id, p, t) => ks && ks.l === id && (ks.p || null) === p && Math.abs(ks.t - t) < 0.01
    const key = (id, p, t) => `<span class="k${on(id, p, t) ? ' on' : ''}" data-l="${esc(id)}" data-p="${p || ''}" data-t="${t}" style="left:${px(t)}px" title="${sec(t)}"></span>`
    grid.style.width = `${W}px`
    grid.innerHTML = `<div class="trow ru"><div class="nm">Lager</div><div class="tr">${ticks}${a.stops.map((t, i) => { const what = stepName(s, a, i + 1)
        return `<span class="fl${what ? '' : ' none'}${ks?.stop && Math.abs(ks.t - t) < 0.01 ? ' on' : ''}" data-s="${i}" style="left:${px(t)}px" title="${esc(what || 'Inget händer här än')}">Klick ${i + 1}</span>` }).join('')}</div></div>
      ${a.stops.map(t => `<i class="sl" style="left:${n + px(t) - 1}px"></i>`).join('')}
      ${a.layers.map(q => {
        const ts = [...new Set(layerKeys(q).map(k => k.t))].sort((x, y) => x - y), o = wide.has(q.id), nm = esc(layerName(s, q)), id = esc(q.id)
        return `<div class="trow${l === q ? ' s' : ''}"><div class="nm">${ib('t-exp', o ? 'down1' : 'next', `Visa egenskaper för ${nm}`, { v: id, attr: `aria-expanded="${o}"` })}<button class="t" data-a="t-lay" data-v="${id}" title="${nm}">${nm}</button>${l === q ? ib('t-dell', 'trash', 'Ta bort animationen', { v: id }) : ''}</div>
          <div class="tr">${ts.length > 1 ? `<i class="bar" data-b="${id}" style="left:${px(ts[0])}px;width:${(ts.at(-1) - ts[0]) * pps}px"></i>` : ''}${ts.map(t => key(q.id, null, t)).join('')}</div></div>`
          + (o ? PROPS.map(p => `<div class="trow p"><div class="nm"><span>${PROP_NAMES[p]}</span>${dia(q, p)}</div><div class="tr">${(q.tr[p] || []).map(k => key(q.id, p, k.t)).join('')}</div></div>`).join('') : '')
      }).join('')}
      ${a.layers.length ? '' : `<p class="tl0" style="width:${box.clientWidth}px">Inget är animerat här än.<br>Markera något på slajden och tryck på Animera.</p>`}<i class="tlhead"></i>`
    head()
  }
  const dia = (l, p) => `<button class="ic" data-a="t-kp" data-l="${esc(l.id)}" data-v="${p}" title="Keyframe för ${PROP_NAMES[p].toLowerCase()} här" aria-label="Keyframe för ${PROP_NAMES[p].toLowerCase()} här" aria-pressed="${!!keyAt(l, p, T)}"><i class="dia"></i></button>`

  // Slajden får alltid minst 160 px kvar i höjd
  function size() {
    root.hidden = grip.hidden = !open; if (!open) return
    if (matchMedia('(max-width:860px)').matches) { root.style.height = ''; return }
    const show = root.parentElement.querySelector('.eshow').offsetHeight, now = root.offsetHeight
    root.style.height = `${clamp(h || 230, 120, Math.max(120, show + now - 160))}px`
  }
  function draw() { sync(); size(); drawTl(); drawList() }

  // ---------- Panelen till höger ----------
  // Keyframen eller klickstoppet som är markerat finns kvar bara så länge lagret är det
  const sync = () => { const a = A(); if (ks && !(ks.stop ? a.stops.some(t => Math.abs(t - ks.t) < 0.01) : keysOf(ks).length && layer()?.id === ks.l)) ks = null }
  // Det markerade: reglage för värdena vid den röda linjen
  function panel() {
    const l = layer(), many = ids().length > 1
    if (!l) return `<section><button class="tlcta" data-a="t-menu">${ic('ani')} Animera${many ? ' tillsammans' : ''}</button></section>`
    const [x, y] = val(l, 'pos', T), one = (id, name, min, max, step, v, unit, p) => `<div class="av"><label for="av-${id}">${name}</label><input type="range" id="av-${id}" data-av="${id}" min="${min}" max="${max}" step="${step}" value="${v}"><output>${Math.round(v)}${unit}</output>${p ? dia(l, p) : ''}</div>`
    return `<section class="avs"><h3>Animationen vid ${sec(T)}</h3>${one('x', 'I sidled', -100, 100, 1, x, '')}${one('y', 'Höjdled', -100, 100, 1, y, '', 'pos')}${one('sc', 'Storlek', 5, 300, 5, val(l, 'sc', T) * 100, ' %', 'sc')}${one('rot', 'Rotation', -360, 360, 5, val(l, 'rot', T), '°', 'rot')}${one('op', 'Synlighet', 0, 100, 5, val(l, 'op', T), ' %', 'op')}
      <p class="mut">Dra i reglagen eller direkt på slajden, så sätts en keyframe vid den röda linjen.</p>
      <button class="b" data-a="t-menu">${ic('ani')} Lägg till en färdig animation</button><button class="link" data-a="t-dell" data-v="${esc(l.id)}">Ta bort animationen</button></section>`
  }
  // Inget markerat: i vilken ordning allt händer
  function drawList() {
    const s = slide(), a = animOf(s)
    list.hidden = !a || !!ids().length; if (list.hidden) { list.innerHTML = ''; return }
    const n = [...Array(a.stops.length + 1).keys()].filter(k => k || moving(a, 0).length)
    list.innerHTML = `<h3>Så spelas slajden</h3><div class="tlsteps">${n.map(k => `<button data-a="t-seg" data-v="${k}">${k ? `Klick ${k}` : 'När slajden visas'}<small>${esc(stepName(s, a, k))}</small></button>`).join('')}</div>${s.kind === 'question' ? '<p class="mut">Lagens mobiler väntar med det som inte har visats på storbilden än.</p>' : ''}`
  }
  function slideTo(el) {
    const l = layer(), k = el.dataset.av, v = +el.value; if (!l) return
    if (!sliding) { halt(); snap(); sliding = true }
    T = r5(T); const [x, y] = val(l, 'pos', T)
    setKey(A(), l, k === 'x' || k === 'y' ? 'pos' : k, T, k === 'x' ? [v, y] : k === 'y' ? [x, v] : k === 'sc' ? v / 100 : v)
    el.nextElementSibling.textContent = `${Math.round(v)}${{ sc: ' %', op: ' %', rot: '°' }[k] || ''}`
    el.parentElement.querySelector('.ic')?.setAttribute('aria-pressed', 'true')
    changed(); drawTl(); poseNow(); host.drawSel()
  }
  function slideEnd() { sliding = false; refresh() }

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
    commit(); show(true); ks = null; select(r.layers[0].items); T = r.from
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
      edit(() => { const l = layerFor(need(), ids()); T = r5(T); PROPS.forEach(p => holdKey(l, p, T)); wide.add(l.id); ks = { l: l.id, p: null, t: T } })
      toast('Flytta den röda linjen och ändra något, så skapas nästa keyframe')
    },
    home() { halt(); T = 0; refresh() }, play() { play() },
    rec() { rec = !rec; refresh(); toast(rec ? 'Det du ändrar blir keyframes' : 'Nu flyttar du hela animationen när du drar') },
    addk() { const id = layer()?.id; if (id) edit(() => { const l = byId(id); T = r5(T); const used = PROPS.filter(p => l.tr[p]); (used.length ? used : PROPS).forEach(p => holdKey(l, p, T)); ks = { l: id, p: null, t: T } }) },
    adds() {
      const t = r5(T); if (A().stops.some(x => Math.abs(x - t) < 0.01)) return toast('Det finns redan ett klickstopp här')
      edit(() => { const a = need(); a.stops.push(t); a.stops.sort((x, y) => x - y); ks = { stop: 1, t } })
    },
    ease(v) { edit(() => keysOf(ks).forEach(k => { k.e = v })) },
    delk() {
      edit(() => {
        if (ks.stop) A().stops = A().stops.filter(t => Math.abs(t - ks.t) > 0.01)
        else { const l = byId(ks.l), gone = keysOf(ks); for (const p of PROPS) if (l.tr[p]) { l.tr[p] = l.tr[p].filter(k => !gone.includes(k)); if (!l.tr[p].length) delete l.tr[p] } if (!layerKeys(l).length) dropLayer(A(), l.id) }
        ks = null
      })
    },
    kp(v, b) {
      edit(() => {
        const l = byId(b.dataset.l); T = r5(T); const k = keyAt(l, v, T)
        if (k) { l.tr[v] = l.tr[v].filter(q => q !== k); if (!l.tr[v].length) delete l.tr[v]; ks = null } else { holdKey(l, v, T); ks = { l: l.id, p: v, t: T } }
      })
    },
    exp(v) { if (wide.has(v)) wide.delete(v); else wide.add(v); drawTl() },
    lay(v) { halt(); ks = null; select(byId(v).items); refresh() },
    dell(v) { edit(() => { dropLayer(A(), v); T = Math.min(T, dur(A())); ks = null }); toast('Animationen är borta, det du animerade är kvar') },
    seg(v) { show(true); halt(); const a = animOf(slide()); T = segStart(a, +v); ks = null; const to = segEnd(a, +v); if (to > T) stop = run(T, to, tick, () => { stop = null; T = to; refresh() }); refresh() },
    zo() { zoom = Math.max(1, zoom / 1.5); drawTl() }, zi() { zoom = Math.min(8, zoom * 1.5); drawTl(); box.scrollLeft = T * pps - 120 },
    close() { show(false) }
  }

  // ---------- Dra i tidslinjen ----------
  const tx = e => (e.clientX - box.getBoundingClientRect().left + box.scrollLeft - nameW() - 14) / pps
  // Fäst mot klickstopp, den röda linjen och andra keyframes som är nära
  const near = (t, own) => { for (const x of [...A().stops, T, ...allKeys(A()).filter(k => !own.includes(k)).map(k => k.t)]) if (Math.abs(x - t) * pps < 6) return x; return t }
  box.addEventListener('pointerdown', e => {
    if (e.button || !e.isPrimary || !slide() || e.target.closest('.nm')) return
    const k = e.target.closest('.k'), f = e.target.closest('.fl'), b = e.target.closest('.bar'), x = tx(e)
    halt()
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
    if (!td.moved) { if (Math.abs(x - td.x) * pps < 4) return; td.moved = true; snap() }
    if (td.l && !a.layers.includes(td.l)) { td = null; return }   // den andra värden ändrade slajden under tiden
    if (td.m === 'k') { const t = r5(near(td.t0 + x - td.x, td.g)); td.g.forEach(k => { k.t = t }); ks.t = t; for (const p of PROPS) td.l.tr[p]?.sort((p1, p2) => p1.t - p2.t) }
    if (td.m === 'b') { const first = Math.min(...td.o), d = r5(near(Math.max(0, first + x - td.x), td.g)) - first; td.g.forEach((k, i) => { k.t = r5(td.o[i] + d) }) }
    if (td.m === 'f') { const t = r5(near(td.t0 + x - td.x, [])); if (!a.stops.some((s, i) => i !== td.i && Math.abs(s - t) < 0.01)) { a.stops[td.i] = t; a.stops.sort((p, q) => p - q); td.i = a.stops.indexOf(t); ks.t = t } }
    const was = pps; drawTl(); poseNow()
    if (was !== pps) { td.x = tx(e); if (td.m === 'b') td.o = td.g.map(k => k.t); else td.t0 = ks.t }   // skalan ändrades: räkna vidare härifrån
  })
  const end = e => {
    const d = td; td = null; if (!d) return
    if (d.m === 'tap') { if (e.type === 'pointerup' && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8) { T = r5(clamp(tx(e), 0, 99)); ks = null; refresh() } return }
    if (d.moved) {
      // Släpps en keyframe på en annan ersätter den den
      if (d.m === 'k') for (const p of PROPS) if (d.l.tr[p]) { const mine = d.l.tr[p].filter(k => d.g.includes(k)); d.l.tr[p] = d.l.tr[p].filter(k => mine.includes(k) || !mine.some(q => Math.abs(q.t - k.t) < 0.01)); sortKeys(d.l) }
      commit()
    }
    refresh()
  }
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end)

  // Handtaget ovanför tidslinjen: dra för att ändra höjden
  let gd = null
  const setH = v => { h = v; if (h) localStorage.setItem(HKEY, h); else localStorage.removeItem(HKEY); size() }
  grip.addEventListener('pointerdown', e => { if (e.button) return; gd = { y: e.clientY, h: root.offsetHeight }; grip.setPointerCapture(e.pointerId); grip.classList.add('on') })
  grip.addEventListener('pointermove', e => { if (gd) setH(Math.round(clamp(gd.h + gd.y - e.clientY, 120, 700))) })
  grip.addEventListener('lostpointercapture', () => { gd = null; grip.classList.remove('on') })
  grip.addEventListener('dblclick', () => setH(0))
  grip.addEventListener('keydown', e => { const d = { ArrowUp: 24, ArrowDown: -24 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); setH(clamp(root.offsetHeight + d, 120, 700)) } })
  addEventListener('resize', () => { if (open) { size(); drawTl() } })

  return {
    get open() { return open }, get rec() { return rec }, get busy() { return !!(stop || waiting) },
    layer, layerOf: id => open ? layerOf(A(), id) : null, at, frame, pose: poseNow, press, grab, pull, nudge, panel, menu, draw, slideTo, slideEnd, halt,
    act: (a, v, b) => ACT[a]?.(v, b),
    // En annan slajd är framme, eller slajden har ändrats: visa hur den ser ut när allt är klart
    entered() { halt(); ks = null; zoom = 1; T = dur(A()) },
    sync() { sync(); T = Math.max(0, T) },
    key(e) {   // tangenter som gäller tidslinjen när den är öppen. Svarar om tangenten togs om hand.
      if (!open) return false
      if (e.key === ' ' && !e.target.closest('button:not(#tlplay)')) { e.preventDefault(); play(); return true }
      if (ks && ['Delete', 'Backspace'].includes(e.key)) { e.preventDefault(); ACT.delk(); return true }
      if (e.key === 'Escape' && (stop || waiting || ks)) { halt(); ks = null; refresh(); return true }
      return false
    }
  }
}
