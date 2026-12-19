// Frågekorten i lagens telefoner. Samma kod används av redigerarens mobilvy,
// så det du ser i 📱 Mobilvy är exakt det lagen får.
import { esc } from './ui.js'

// Sant/falskt sparas som ett flerval med just alternativen Sant och Falskt
export const isTF = q => q.kind === 'mc' && q.options?.length === 2 && q.options[0] === 'Sant' && q.options[1] === 'Falskt'

export function cardHTML(q, label) {
  if (q.layout?.slider) return `
    <div class="card" id="c-${q.id}"><div class="ql">${esc(label)}</div>
      <div class="sldwrap" id="o-${q.id}"></div>
      <p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div>`
  if (q.layout?.order) return `
    <div class="card" id="c-${q.id}"><div class="ql">${esc(label)}</div>
      <p class="mut segnote">Dra i ≡ eller använd pilarna. Överst = först.</p>
      <ol class="ordlist" id="o-${q.id}"></ol>
      <p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div>`
  if (q.layout?.cols) {
    // Segment: en numrerad rad per låt (eller vad det nu är), med en ruta per kolumn
    const { cols, rows } = q.layout, nc = cols.length
    return `
    <div class="card" id="c-${q.id}"><div class="ql">${esc(label)}</div>
      ${q.layout.any ? '<p class="mut segnote">Ordningen spelar ingen roll.</p>' : ''}
      <div class="segg c${nc}">${Array.from({ length: rows }, (_, r) => `
        <div class="segrow"><span class="segn">${r + 1}</span>${cols.map((c, j) => { const k = r * nc + j
          return `<div class="segcell"><input id="f-${q.id}-${k}" data-q="${q.id}" data-k="${k}" maxlength="100" autocomplete="off" autocapitalize="sentences" placeholder="${esc(c)}" aria-label="Rad ${r + 1}, ${esc(c)}">
            <div class="typing" id="t-${q.id}-${k}"></div></div>` }).join('')}</div>`).join('')}</div>
      <p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div>`
  }
  if (q.kind === 'text') return `
    <div class="card" id="c-${q.id}"><div class="ql">${esc(label)}</div>
      ${q.fields.map((f, k) => `<label for="f-${q.id}-${k}">${esc(f)}</label>
        <input id="f-${q.id}-${k}" data-q="${q.id}" data-k="${k}" maxlength="100" autocomplete="off" autocapitalize="sentences">
        <div class="typing" id="t-${q.id}-${k}"></div>`).join('')}
      <p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div>`
  return `
    <div class="card" id="c-${q.id}"><div class="ql">${esc(label)}</div>
      <div class="opts${isTF(q) ? ' tf' : ''}" id="o-${q.id}"></div>
      <p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div>`
}

// Knapparna för flerval och sant/falskt, med namnen på dem som har röstat
export const optsHTML = (q, votes, mine, nameOf) => q.options.map((o, i) => {
  const who = votes.filter(v => v.choice === o).map(v => esc(nameOf(v.member_id)))
  return `<button class="opt${mine === o ? ' sel' : ''}${isTF(q) ? (i ? ' no' : ' yes') : ''}" data-act="vote" data-q="${q.id}" data-i="${i}">${isTF(q) ? (i ? '✗ ' : '✓ ') : ''}${esc(o)}<span>${who.length ? who.join(', ') : '&nbsp;'}</span></button>`
}).join('')

export const EMPTY_TEXT = 'Skriv svaret här. Alla i laget ser det direkt.'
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
  const votes = o.votes || [], done = o.final != null
  const locked = props.filter(p => p.locked_at)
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
      ${done ? `<div class="sldmark final" style="left:${pc(o.final)}%"><span class="sldl"><span class="sldv">✓ ${esc(fmt(q.layout, o.final))}</span></span></div>` : props.map(mark).join('')}</div>
    <div class="bsends"><span>${esc(fmt(q.layout, sl.min))}</span><span>${esc(fmt(q.layout, sl.max))}</span></div>
    ${locked.length && !done ? `<ul class="sldprops">${locked.map(p => {
      const who = votes.filter(v => v.choice === p.member_id), mineV = who.some(v => v.member_id === o.me)
      return `<li><i style="--c:${o.colorOf(p.member_id)}"></i><span><b>${esc(fmt(q.layout, p.vals[0]))}</b> <small>${esc(p.member_id === o.me ? 'ditt förslag' : o.nameOf(p.member_id))}${who.length ? ' · röster: ' + who.map(v => esc(v.member_id === o.me ? 'du' : o.nameOf(v.member_id))).join(', ') : ''}</small></span>
        ${mineV ? '<button class="sec small" disabled>✓ Din röst</button>' : `<button class="pri small" data-act="svote" data-q="${q.id}" data-m="${p.member_id}">Rösta</button>`}
        ${o.isCap ? `<button class="veto small" data-act="spick" data-q="${q.id}" data-m="${p.member_id}">Välj</button>` : ''}</li>` }).join('')}</ul>` : ''}`
}
export const EMPTY_SLD = 'Tryck på ➕ Lägg ett förslag och dra din markör. Lås den när du är nöjd, sedan röstar laget.'
