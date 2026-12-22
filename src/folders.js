// Mapparna och högerklicksmenyn. Samma sak används i mediebiblioteket (library.js) och i Mina quiz (gallery.js).
// En mapp är { id, parent, name, color }, där parent är mappen den ligger i.
import { esc } from './ui.js'
import { ic } from './icons.js'

// Färgerna på mapparna. Namnet till vänster sparas i databasen, tomt är den vanliga grå.
export const COLORS = { rod: ['Röd', '#e0344d'], orange: ['Orange', '#e87a1d'], gul: ['Gul', '#d9a400'], gron: ['Grön', '#2f9e62'], turkos: ['Turkos', '#1799a8'], bla: ['Blå', '#3f7fe0'], lila: ['Lila', '#8f5bd6'], rosa: ['Rosa', '#dd5fa8'] }
export const tint = f => COLORS[f?.color] ? ` style="--fc:${COLORS[f.color][1]}"` : ''

// Frågor om mapparna. list() ger den aktuella listan, eller null om databasen saknar mappar.
export function folderTree(list) {
  const folder = id => list()?.find(f => f.id === id)
  const inside = id => (list() || []).filter(f => f.parent === id).sort((a, b) => a.name.localeCompare(b.name, 'sv', { numeric: true }))
  const pathOf = id => { const p = []; for (let f = folder(id); f && !p.includes(f); f = folder(f.parent)) p.unshift(f); return p }
  const pathText = id => pathOf(id).map(f => f.name).join(' › ')
  return { folder, inside, pathOf, pathText }
}

// ---------- Rader i menyn ----------
export const row = (c, text, more = '') => `<button data-c="${c}" role="menuitem"${more}>${text}</button>`
export const colorRow = f => `<div class="mlcols" role="group" aria-label="Mappens färg">${[['', ['Ingen färg', '']], ...Object.entries(COLORS)].map(([k, [name, c]]) => `<button data-c="color" data-v="${k}" role="menuitemradio" aria-checked="${(f.color || '') === k}" aria-label="${name}" title="${name}"${c ? ` style="--fc:${c}"` : ''}></button>`).join('')}</div>`
// Andra steget i "Flytta till…": alla mappar, med undermapparna indragna.
//   out: namnet på platsen utanför mapparna.  now: där det ligger nu (går inte att välja), eller undefined.  skip: mappen som flyttas
export function moveRows(tree, { out, now, skip }) {
  const list = (at, depth) => tree.inside(at).filter(f => f.id !== skip).map(f => `<button data-c="move" data-v="${f.id}" role="menuitem" style="padding-left:${10 + depth * 18}px"${f.id === now ? ' disabled' : ''}><span class="mlin"${tint(f)}>${ic('folder')}${esc(f.name)}</span></button>${list(f.id, depth + 1)}`).join('')
  return `<button data-c="move" data-v="" role="menuitem"${now === null ? ' disabled' : ''}>${out}</button><hr>${list(null, 0) || '<p class="mut">Det finns ingen mapp att flytta till än.</p>'}`
}

// ---------- Menyn ----------
// Ser ut som menyn för slajdens innehåll (.ctx) och ritas i host, så att den hamnar överst även i en ruta.
// onChoose(knappen, about) körs när man väljer en rad. about är det som menyn öppnades för.
export function createMenu(host, onChoose) {
  let el = null, about = null
  const close = () => { el?.remove(); el = about = null }
  // Håll menyn innanför fönstret
  function place(x, y) {
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8))}px`; el.style.top = `${Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8))}px`
    ;(el.querySelector('button:not(:disabled)') || el).focus()   // utan val tar menyn själv emot Esc
  }
  function open(x, y, html, what) {
    close()
    el = document.createElement('div'); el.className = 'ctx mlctx'; el.setAttribute('role', 'menu'); el.tabIndex = -1; el.innerHTML = html
    about = what; host.append(el); place(x, y)
  }
  // Byt innehållet, t.ex. till listan med mappar
  function fill(html) { const r = el.getBoundingClientRect(); el.innerHTML = html; place(r.left, r.top) }
  // Ett klick bredvid stänger bara menyn, så att man inte råkar välja något bakom den
  host.addEventListener('click', e => {
    if (!el) return
    e.stopImmediatePropagation(); e.preventDefault()
    if (!el.contains(e.target)) return close()
    const b = e.target.closest('[data-c]'); if (b) onChoose(b, about)
  }, true)
  host.addEventListener('keydown', e => {
    if (!el) return
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close() }
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]
    if (step) { e.preventDefault(); const all = [...el.querySelectorAll('button:not(:disabled)')]; all[(all.indexOf(document.activeElement) + step + all.length) % all.length]?.focus() }
  }, true)
  window.addEventListener('blur', close)
  host.addEventListener('scroll', e => { if (el && !el.contains(e.target)) close() }, true)
  host.addEventListener('dragstart', close)
  return { open, fill, close, contains: t => !!el?.contains(t) }
}
