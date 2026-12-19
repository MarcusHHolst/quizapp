// Frågekorten i lagens telefoner. Samma kod används av redigerarens mobilvy,
// så det du ser i 📱 Mobilvy är exakt det lagen får.
import { esc } from './ui.js'

// Sant/falskt sparas som ett flerval med just alternativen Sant och Falskt
export const isTF = q => q.kind === 'mc' && q.options?.length === 2 && q.options[0] === 'Sant' && q.options[1] === 'Falskt'

export function cardHTML(q, label) {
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
