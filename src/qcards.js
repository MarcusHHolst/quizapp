// Frågekorten i lagens telefoner. Samma kod används av redigerarens mobilvy,
// så det du ser i 📱 Mobilvy är exakt det lagen får.
import { esc } from './ui.js'
import { isBetting, betCardHTML } from './bet.js'
import { trapCard } from './trap.js'
import { LETTERS, isMulti, hasPics, ballot, caption } from './mc.js'

// Sant/falskt sparas som ett flerval med just alternativen Sant och Falskt
export const isTF = q => q.kind === 'mc' && !q.layout && q.options?.length === 2 && q.options[0] === 'Sant' && q.options[1] === 'Falskt'

// Livefrågan innan värdarna har skickat den: bara rubriken, inget att svara på
export const isIdle = q => !!q?.live && !q.live.sent

// nr: frågans nummer på en egen rad ovanför frågan (så ser det ut i lagens mobiler)
export function cardHTML(q, label, nr) {
  const ql = `${nr ? `<div class="qtop"><span>Fråga ${nr}</span></div>` : ''}<div class="ql">${esc(label)}</div>${q.bet && !isBetting(q) ? `<p class="betnote" id="bn-${q.id}"></p>` : ''}`
  if (isBetting(q)) return betCardHTML(q, ql)
  if (isIdle(q)) return `
    <div class="card livewait" id="c-${q.id}">${ql}
      <p class="livemic" aria-hidden="true">🎤</p><p><b>Det här händer på scenen!</b></p>
      <p class="mut">Håll ögonen öppna. Kommer det en fråga dyker den upp här.</p></div>`
  if (q.layout?.brain) {
    // Kasta in: en ruta att skriva i, som töms efter varje förslag, och lagets gemensamma lista
    const { max, bonus } = q.layout.brain
    return `
    <div class="card brain" id="c-${q.id}">${ql}
      <p class="mut segnote">Kasta in ett förslag i taget. 1 p per träff, fel gissningar ger aldrig minus.${Number(bonus) ? ` Alla rätt ger ${esc(String(bonus).replace('.', ','))} p i bonus! 🎉` : ''}</p>
      <form class="brainform" data-bq="${q.id}" autocomplete="off">
        <input id="bi-${q.id}" maxlength="100" autocomplete="off" autocapitalize="sentences" enterkeyhint="send" placeholder="Skriv ett förslag" aria-label="Ditt förslag">
        <button class="pri" type="submit" id="bb-${q.id}">Kasta in</button></form>
      <div class="bcount" id="bc-${q.id}">${max ? `0 av ${max} förslag` : ''}</div>
      <ul class="brainlist" id="o-${q.id}"></ul>
      <div class="qfoot"><p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div></div>`
  }
  if (q.layout?.buzz) {
    // Snabbhetsfrågan: spaken (bara kaptenen kan dra), och i Skriv först ett vanligt delat svarsfält ovanför
    const write = q.layout.buzz.mode === 'write'
    return `
    <div class="card buzzc" id="c-${q.id}">${ql}
      <p class="mut segnote">${write ? '⚡ Snabbast vinner. Skriv och lås svaret tillsammans, sedan drar kaptenen i spaken.' : '⚡ Snabbast vinner. Kaptenen drar i spaken och laget ropar ut svaret.'}</p>
      ${write ? `<label for="f-${q.id}-0">Svar</label>
        <input id="f-${q.id}-0" data-q="${q.id}" data-k="0" maxlength="100" autocomplete="off" autocapitalize="sentences">
        <div class="typing" id="t-${q.id}-0"></div>
        <div class="qfoot"><p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div>` : `<p class="st" id="s-${q.id}" hidden></p><div class="row" id="b-${q.id}" hidden></div>`}
      <div class="lever" id="lv-${q.id}"></div>
      <ol class="bqueue" id="bq-${q.id}"></ol></div>`
  }
  if (q.layout?.trap) return `
    <div class="card trapc" id="c-${q.id}">${ql}
      <div id="tp-${q.id}">${trapCard({ ...q.layout.trap, step: 0, clues: [], locks: [] })}</div>
      <label for="f-${q.id}-0">Svar</label>
      <input id="f-${q.id}-0" data-q="${q.id}" data-k="0" maxlength="100" autocomplete="off" autocapitalize="sentences">
      <div class="typing" id="t-${q.id}-0"></div>
      <div class="qfoot"><p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div></div>`
  if (q.layout?.slider || q.layout?.pin) return `
    <div class="card" id="c-${q.id}">${ql}
      <div class="sldwrap" id="o-${q.id}"></div>
      <div class="qfoot"><p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div></div>`
  if (q.layout?.pair) return `
    <div class="card pairc" id="c-${q.id}">${ql}
      ${q.layout.all ? '<p class="mut segnote">Allt måste vara rätt för att ge poäng.</p>' : ''}
      <div class="kp-board" id="o-${q.id}"></div>
      <div class="qfoot"><p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div></div>`
  if (q.layout?.order) return `
    <div class="card" id="c-${q.id}">${ql}
      <p class="mut segnote">Dra i ≡ eller använd pilarna. Överst = först.</p>
      <ol class="ordlist" id="o-${q.id}"></ol>
      <div class="qfoot"><p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div></div>`
  if (q.layout?.cols) {
    // Segment: en numrerad rad per låt (eller vad det nu är), med en ruta per kolumn
    const { cols, rows } = q.layout, nc = cols.length
    return `
    <div class="card" id="c-${q.id}">${ql}
      ${q.layout.any ? '<p class="mut segnote">Ordningen spelar ingen roll.</p>' : ''}
      <div class="segg c${nc}">${Array.from({ length: rows }, (_, r) => `
        <div class="segrow"><span class="segn">${r + 1}</span>${cols.map((c, j) => { const k = r * nc + j
          return `<div class="segcell"><input id="f-${q.id}-${k}" data-q="${q.id}" data-k="${k}" maxlength="100" autocomplete="off" autocapitalize="sentences" placeholder="${esc(c)}" aria-label="Rad ${r + 1}, ${esc(c)}">
            <div class="typing" id="t-${q.id}-${k}"></div></div>` }).join('')}</div>`).join('')}</div>
      <div class="qfoot"><p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div></div>`
  }
  if (q.kind === 'text') return `
    <div class="card" id="c-${q.id}">${ql}
      ${q.fields.map((f, k) => `<label for="f-${q.id}-${k}">${esc(f)}</label>
        <input id="f-${q.id}-${k}" data-q="${q.id}" data-k="${k}" maxlength="100" autocomplete="off" autocapitalize="sentences">
        <div class="typing" id="t-${q.id}-${k}"></div>`).join('')}
      <div class="qfoot"><p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div></div>`
  // Flerval: ett val per person, eller flera om flera kan vara rätt
  const m = q.layout?.mc
  return `
    <div class="card" id="c-${q.id}">${ql}
      ${isMulti(q) ? `<p class="mut segnote">${m.pick === 1 ? 'Välj 1.' : m.pick ? `Välj ${m.pick}.` : 'Flera kan vara rätt. Markera alla ni tror på.'}${m.all ? ' Allt måste vara rätt för att ge poäng.' : ''}</p>` : ''}
      <div class="opts${isTF(q) ? ' tf' : ''}${hasPics(q) ? ' pics' : ''}${isMulti(q) ? ' multi' : ''}" id="o-${q.id}"></div>
      <div class="qfoot"><p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div></div>`
}

// Knapparna för flerval och sant/falskt, med namnen på dem som har röstat
// mine: det valda alternativet, eller en lista när flera kan vara rätt
export const optsHTML = (q, votes, mine, nameOf) => q.options.map((o, i) => {
  if (isMulti(q) || hasPics(q)) {
    const on = [mine].flat().includes(o), src = q.layout.mc.imgs?.[i], t = src ? caption(o, i) : o
    const who = votes.filter(v => (isMulti(q) ? ballot(v.choice) : [v.choice]).includes(o)).map(v => esc(nameOf(v.member_id)))
    return `<button class="opt${on ? ' sel' : ''}${src ? ' pic' : ''}" data-act="vote" data-q="${q.id}" data-i="${i}" aria-pressed="${on}" aria-label="${esc(src ? `${LETTERS[i]}${t ? `, ${t}` : ''}` : o)}">${src ? `<em class="oimg"><img src="${esc(src)}" alt="" draggable="false"><b>${LETTERS[i]}</b></em>` : ''}${t ? `<em class="otxt">${esc(t)}</em>` : ''}<span>${who.length ? who.join(', ') : '&nbsp;'}</span></button>`
  }
  const who = votes.filter(v => v.choice === o).map(v => esc(nameOf(v.member_id)))
  return `<button class="opt${mine === o ? ' sel' : ''}${isTF(q) ? (i ? ' no' : ' yes') : ''}" data-act="vote" data-q="${q.id}" data-i="${i}">${isTF(q) ? (i ? '✗ ' : '✓ ') : ''}${esc(o)}<span>${who.length ? who.join(', ') : '&nbsp;'}</span></button>`
}).join('')

// Kasta in: lagets lista, senaste förslaget överst. Bara ens egna förslag har ett kryss.
// o: { me, nameOf, locked }
export function brainListHTML(q, vals, owners, o) {
  return (vals || []).map((v, i) => ({ v, m: owners?.[i] })).filter(x => String(x.v).trim()).reverse().map(({ v, m }) => `
    <li class="${m === o.me ? 'mine' : ''}"><span class="bt">${esc(v)}</span><small>${m === o.me ? 'du' : esc(o.nameOf(m) || '')}</small>${m === o.me && !o.locked ? `<button class="ico" data-act="bdel" data-q="${q.id}" data-t="${esc(v)}" aria-label="Ta bort ${esc(v)}">✕</button>` : ''}</li>`).join('')
}
export const EMPTY_BRAIN = 'Alla i laget kan kasta in förslag. Listan syns direkt för hela laget.'

// Spaken. o: { qid, state: 'locked' | 'wait' | 'ready' | 'pulled' | 'done', msg, big }
// Bara 'ready' går att dra i. 'pulled' visar spaken nere.
export function leverHTML(o) {
  return `<div class="lvwrap ${o.state}">
    <button class="lvbtn" data-act="pull" data-q="${o.qid}" ${o.state === 'ready' ? '' : 'disabled'} aria-label="Dra i spaken">
      <span class="lvslot"><span class="lvhandle"></span></span><span class="lvtxt">${esc(o.big || '')}</span></button>
    <p class="lvmsg">${o.msg || ''}</p></div>`
}
// Kön: lagen i den ordning de drog, med tid och rätt/fel
export function queueHTML(queue, o) {
  return queue.map((x, i) => `<li class="${x.team_id === o.me ? 'mine' : ''}${x === o.turn ? ' turn' : ''}${x.result ? ' ' + x.result : ''}">
    <span class="bzn">${i + 1}</span><span class="bzt">${esc(o.nameOf(x.team_id))}${x.team_id === o.me ? ' (ni)' : ''}</span>
    <span class="bzms">${esc(o.fmt(x.ms))}</span><span class="bzres">${x.result === 'right' ? '✅' : x.result === 'wrong' ? '❌' : x === o.turn ? '👉' : ''}</span></li>`).join('')
}

// Rita alternativen. Ligger bilderna redan där byts bara det som ändrats, så att de inte blinkar när någon röstar.
export function drawOpts(el, q, votes, mine, nameOf) {
  const html = optsHTML(q, votes, mine, nameOf), key = JSON.stringify([q.options, q.layout])
  if (!hasPics(q) || el.dataset.k !== key || el.children.length !== q.options.length) { el.innerHTML = html; el.dataset.k = key; return }
  const tmp = document.createElement('div'); tmp.innerHTML = html
  ;[...tmp.children].forEach((b, i) => { const o = el.children[i]; o.className = b.className; o.setAttribute('aria-pressed', b.getAttribute('aria-pressed')); o.lastElementChild.innerHTML = b.lastElementChild.innerHTML })
}

export const EMPTY_TEXT = 'Skriv svaret här. Alla i laget ser det direkt.'
export const EMPTY_TRAP = 'Chansa nu eller vänta på nästa ledtråd? När svaret är låst går det inte att ändra.'
export const EMPTY_MC = 'Alla markerar det de tror på. Majoriteten vinner.'

// Ordning: listan som laget sorterar
export const ordHTML = (q, items, locked) => items.map((t, i) => `
  <li class="orditem" data-q="${q.id}" data-i="${i}"><span class="ordh" aria-hidden="true">${locked ? '' : '≡'}</span><span class="ordn">${i + 1}</span><span class="ordt">${esc(t)}</span>
    ${locked ? '' : `<span class="ordbtns"><button class="ico" data-act="up" data-q="${q.id}" data-i="${i}" aria-label="Flytta upp ${esc(t)}" ${i ? '' : 'disabled'}>▲</button><button class="ico" data-act="down" data-q="${q.id}" data-i="${i}" aria-label="Flytta ner ${esc(t)}" ${i < items.length - 1 ? '' : 'disabled'}>▼</button></span>`}</li>`).join('')
export const EMPTY_ORD = 'Sortera tillsammans. Alla i laget ser när någon flyttar något.'

// Reglage: ett tal på reglaget, avrundat till närmaste steg
export function sldSnap(layout, v) {
  const { min, max, step } = layout.slider
  const x = min + Math.round((Math.max(min, Math.min(max, v)) - min) / step) * step
  return Math.round(Math.min(max, x) * 1e6) / 1e6
}
const fmt = (layout, v) => v == null || !Number.isFinite(Number(v)) ? '–'
  : String(Math.round(Number(v) * 1e6) / 1e6).replace('.', ',') + (layout.slider.unit ? ' ' + layout.slider.unit : '')
export const MEMBER_COLORS = ['#ff6b81', '#4dabf7', '#ffd43b', '#51cf66', '#cc5de8']

// Reglaget med allas förslag som färgade markörer, och listan med de låsta förslagen att rösta på.
// o: { me, nameOf, colorOf, votes, final, isCap }
export function sldHTML(q, props, o) {
  const sl = q.layout.slider, pc = v => (Math.max(sl.min, Math.min(sl.max, Number(v))) - sl.min) / (sl.max - sl.min) * 100
  const done = o.final != null
  // Markörer som ligger nära varandra får sina etiketter på olika höjd, så att de inte hamnar på varandra
  const lane = {}, ends = []
  ;[...props].sort((a, b) => a.vals[0] - b.vals[0]).forEach(p => {
    const x = pc(p.vals[0]); let l = ends.findIndex(e => x - e > 18); if (l < 0) l = ends.length
    ends[l] = x; lane[p.member_id] = l
  })
  const lanes = done ? 1 : Math.max(1, ends.length)
  const mark = p => `<div class="sldmark${p.locked_at ? '' : ' draft'}${p.member_id === o.me ? ' mine' : ''}" data-m="${p.member_id}" style="left:${pc(p.vals[0])}%;--c:${o.colorOf(p.member_id)}">
      <span class="sldl" style="margin-bottom:${lane[p.member_id] * 34}px"><span class="sldv">${esc(fmt(q.layout, p.vals[0]))}</span><span class="sldn">${p.locked_at ? '🔒 ' : ''}${esc(p.member_id === o.me ? 'Du' : o.nameOf(p.member_id))}</span></span></div>`
  return `<div style="height:${50 + lanes * 34}px" class="sldtrack${props.some(p => p.member_id === o.me && !p.locked_at) && !done ? ' grab' : ''}" data-q="${q.id}"><div class="sldbar"></div>
      ${done ? `<div class="sldmark final" style="left:${pc(o.final[0])}%"><span class="sldl"><span class="sldv">✓ ${esc(fmt(q.layout, o.final[0]))}</span></span></div>` : props.map(mark).join('')}</div>
    <div class="bsends"><span>${esc(fmt(q.layout, sl.min))}</span><span>${esc(fmt(q.layout, sl.max))}</span></div>
    ${propList(q, props, o, p => `<b>${esc(fmt(q.layout, p.vals[0]))}</b> `)}`
}

// Listan med låsta förslag: rösta, och kaptenen kan välja
function propList(q, props, o, what) {
  const votes = o.votes || [], locked = props.filter(p => p.locked_at)
  if (!locked.length || o.final != null) return ''
  return `<ul class="sldprops">${locked.map(p => {
    const who = votes.filter(v => v.choice === p.member_id), mineV = who.some(v => v.member_id === o.me)
    return `<li><i style="--c:${o.colorOf(p.member_id)}"></i><span>${what(p)}<small>${esc(p.member_id === o.me ? 'ditt förslag' : o.nameOf(p.member_id))}${who.length ? ' · röster: ' + who.map(v => esc(v.member_id === o.me ? 'du' : o.nameOf(v.member_id))).join(', ') : ''}</small></span>
      ${mineV ? '<button class="sec small" disabled>✓ Din röst</button>' : `<button class="pri small" data-act="svote" data-q="${q.id}" data-m="${p.member_id}">Rösta</button>`}
      ${o.isCap ? `<button class="veto small" data-act="spick" data-q="${q.id}" data-m="${p.member_id}">Välj</button>` : ''}</li>` }).join('')}</ul>`
}

// Nålar nära bildens kant: etiketten flyttas in, annars klipps den av (bara i mobilen, se lag.css)
export const PIN_EDGES = ['etop', 'eleft', 'eright']
export const pinEdge = (ar, x, y) => [Number(y) * ar < 18 && 'etop', Number(x) < 14 && 'eleft', Number(x) > 86 && 'eright'].filter(Boolean)

// Fäst svar: bilden med allas nålar. Samma lås och röster som reglaget.
export function pinHTML(q, props, o) {
  const { img, ar } = q.layout.pin, done = o.final != null
  const pin = p => `<div class="pinmark${p.locked_at ? '' : ' draft'}${p.member_id === o.me ? ' mine' : ''} ${pinEdge(ar, ...p.vals).join(' ')}" style="left:${p.vals[0]}%;top:${p.vals[1]}%;--c:${o.colorOf(p.member_id)}">
      <span class="pinl">${p.locked_at ? '🔒 ' : ''}${esc(p.member_id === o.me ? 'Du' : o.nameOf(p.member_id))}</span></div>`
  return `<div class="pinbox${props.some(p => p.member_id === o.me && !p.locked_at) && !done ? ' grab' : ''}" data-q="${q.id}" style="aspect-ratio:1/${ar}">
      <img src="${esc(img)}" alt="" draggable="false">
      ${done ? `<div class="pinmark final ${pinEdge(ar, ...o.final).join(' ')}" style="left:${o.final[0]}%;top:${o.final[1]}%"><span class="pinl">✓ Lagets svar</span></div>` : props.map(pin).join('')}</div>
    ${propList(q, props, o, () => '📍 ')}`
}
export const EMPTY_PIN = 'Tryck på ➕ Lägg ett förslag och dra din nål på bilden. Lås den när du är nöjd, sedan röstar laget.'
export const EMPTY_SLD = 'Tryck på ➕ Lägg ett förslag och dra din markör. Lås den när du är nöjd, sedan röstar laget.'

// Fäst svar vid rättning och avslöjande: bilden med rätt punkt, ringarna och lagens nålar.
// marks: [{ label, x, y, cls, delay }]
export function pinBoardHTML(layout, facit, marks) {
  const { img, ar } = layout.pin, [fx, fy, g, y] = (facit || []).map(Number)
  const ring = (r, c) => `<div class="pinring ${c}" style="left:${fx}%;top:${fy}%;width:${2 * r}%"></div>`
  return `<div class="pinbox board" style="aspect-ratio:1/${ar};--ar:${ar}"><img src="${esc(img)}" alt="" draggable="false">
    ${Number.isFinite(fx) ? ring(y, 'y') + ring(g, 'g') + `<div class="pinfacit" style="left:${fx}%;top:${fy}%"></div>` : ''}
    ${marks.filter(m => Number.isFinite(Number(m.x))).map(m => `<div class="pinmark team ${m.cls || ''} ${pinEdge(ar, m.x, m.y).join(' ')}" style="left:${m.x}%;top:${m.y}%;${m.delay != null ? `animation-delay:${m.delay}s` : ''}"><span class="pinl">${esc(m.label)}</span></div>`).join('')}</div>`
}
