// Fönstret Lagen i Kör quiz: alla lag med sina medlemmar, och de som väntar på att bli insläppta.
// Med mus drar man en person till ett lag, och högerklick visar valen. På platta och mobil trycker man på personen och sedan på laget.
import QRCode from 'qrcode'
import { esc, toast, call } from './ui.js'
import { flagSVG } from './flag.js'
import { createMenu, row } from './folders.js'

const NO_PHONE = Date.parse('2001-01-01')   // en plats som värdarna har lagt till men som ingen telefon har tagit
export const seatFree = m => Date.parse(m.last_seen) < NO_PHONE

// h: { dlg, S, quiz, alive, head, ico, isOpen, reload, render, bonus, undo }
export function createTeams(h) {
  const { dlg, S, quiz } = h
  let pick = null       // den som är vald: { k: 'r' (väntar) eller 'm' (medlem), id }
  let sure = null       // väntar på "Ja, flytta" när en runda är öppen: { m, to }
  let adding = null     // laget som får en ny medlem
  let qr = null         // { id, url }
  let busy = false, dragging = false

  const asks = () => S.asks || []
  const size = t => S.members.filter(m => m.team_id === t.id).length
  const full = t => size(t) >= quiz.team_max
  const team = id => S.teams.find(t => t.id === id)
  const person = p => p && (p.k === 'r' ? asks().find(r => r.id === p.id) : S.members.find(m => m.id === p.id))
  const reset = () => { pick = sure = adding = qr = null; menu.close() }

  // ---------- Innehållet ----------
  const isPick = (k, id) => pick?.k === k && pick.id === id
  function askRow(r) {
    const no = r.status === 'no', to = team(r.team_id)?.name || 'laget'
    return `<li class="lp ${no ? 'no' : ''}" draggable="true" data-k="r" data-id="${r.id}"><button class="lpb" data-act="lpick" data-k="r" data-v="${r.id}" aria-pressed="${isPick('r', r.id)}"><b>${esc(r.name)}</b>
      <small>${no ? `${r.by === 'Värdarna' ? 'Ni sa nej' : `${esc(r.by)} sa nej`} till ${esc(to)}` : r.back ? `Vill tillbaka till ${esc(to)} på en ny telefon${r.here ? '. Platsen används just nu' : ''}` : `Vill till ${esc(to)}`}</small></button>
      <span class="lpa">${no ? '' : `<button class="sec" data-act="askno" data-v="${r.id}" aria-label="Säg nej till ${esc(r.name)}">Nej</button>`}<button class="pri" data-act="askyes" data-v="${r.id}" aria-label="Släpp in ${esc(r.name)} i ${esc(to)}">Släpp in</button></span></li>`
  }
  function memberRow(m) {
    return `<li class="lp" draggable="true" data-k="m" data-id="${m.id}"><button class="lpb" data-act="lpick" data-k="m" data-v="${m.id}" aria-pressed="${isPick('m', m.id)}"><span class="ln"><i class="ldot ${h.alive(m) ? 'on' : ''}"></i><b>${esc(m.name)}</b></span>
      <small>${h.alive(m) ? '' : seatFree(m) ? 'Ingen mobil än' : m.ashore ? 'I land' : 'Borta'}</small></button></li>`
  }
  function teamCard(t) {
    const p = person(pick), mine = pick?.k === 'm' && p?.team_id === t.id, back = pick?.k === 'r' && p?.back && p.team_id === t.id
    return `<section class="lteam" data-drop="${t.id}"><div class="lth">${flagSVG(t.flag, t.name, 'fchip')}<h3>${esc(t.name)}</h3><span>${size(t)} av ${quiz.team_max}</span><button class="kic" data-act="lmenu" data-t="${t.id}" aria-label="Val för ${esc(t.name)}" aria-haspopup="menu">⋯</button></div>
      ${p && !mine ? `<button class="pri lhere" data-act="lhere" data-t="${t.id}" ${full(t) && !back ? 'disabled' : ''}>${full(t) && !back ? 'Laget är fullt' : `${pick.k === 'r' ? 'Släpp in' : 'Flytta'} ${esc(p.name)} hit`}</button>` : ''}
      <ul>${S.members.filter(m => m.team_id === t.id).map(memberRow).join('') || '<li class="mut">Ingen är med just nu</li>'}</ul>
      ${adding === t.id ? `<div class="ladd"><label for="ladd">Namn på den nya medlemmen</label><input id="ladd" data-own="ladd" maxlength="30" autocomplete="off"><button class="pri" data-act="laddgo" data-t="${t.id}">Lägg till</button><button class="sec" data-act="laddno">Avbryt</button>
        <p class="mut">Personen skannar sedan lagets QR-kod och trycker på sitt namn. Utan mobil går också bra.</p></div>`
        : full(t) ? '' : `<button class="sec" data-act="ladd" data-t="${t.id}">+ Lägg till medlem</button>`}
      ${qr?.id === t.id ? `<div class="lqr"><img src="${qr.url}" alt="QR-kod till ${esc(t.name)}"><p>Den som skannar kommer rakt in i ${esc(t.name)}.</p><button class="sec" data-act="lqr" data-t="${t.id}">Dölj koden</button></div>` : ''}</section>`
  }
  function html() {
    const p = person(pick); if (pick && !p) pick = null
    const a = asks(), wait = a.filter(r => r.status === 'waiting'), no = a.filter(r => r.status === 'no'), gone = S.goneTeams || []
    const to = sure && team(sure.to), sm = sure && S.members.find(m => m.id === sure.m)
    return `${h.head('Lagen')}
      ${to && sm ? `<div class="lhint" role="alert"><p><b>En runda är öppen.</b> Flyttar du ${esc(sm.name)} till ${esc(to.name)} nu försvinner personens röster i det gamla laget.</p><button class="pri" data-act="lsure">Flytta ändå</button><button class="sec" data-act="lstop">Avbryt</button></div>`
        : p ? `<div class="lhint"><p><b>${esc(p.name)}</b> är vald. Välj laget hen ska till.</p>${pick.k === 'm' && seatFree(p) ? `<button class="sec" data-act="lseat" data-v="${p.id}">Ta bort platsen</button>` : ''}<button class="sec" data-act="lstop">Avbryt</button></div>` : ''}
      <div class="lgrid"><aside><h3>Väntar på att komma in${wait.length ? ` <span class="lnum">${wait.length}</span>` : ''}</h3>
        ${wait.length ? `<ul>${wait.map(askRow).join('')}</ul>` : '<p class="mut">Ingen väntar just nu.</p>'}
        ${no.length ? `<h3>Har fått nej</h3><p class="mut">Blev det fel? Du kan släppa in dem ändå.</p><ul>${no.map(askRow).join('')}</ul>` : ''}
        ${gone.length ? `<h3>Borttagna lag</h3><ul>${gone.map(g => `<li class="lp"><span class="lpb"><b>${esc(g.name)}</b><small>${g.n} ${g.n === 1 ? 'medlem' : 'medlemmar'}</small></span><span class="lpa"><button class="sec" data-act="lrest" data-t="${g.id}">Ta tillbaka</button></span></li>`).join('')}</ul>` : ''}</aside>
      <div class="lteams">${S.teams.map(teamCard).join('') || '<p class="mut">Inga lag än. De dyker upp här när någon har skapat ett.</p>'}</div></div>
      <p class="mut">${matchMedia('(hover:hover)').matches ? 'Dra en person till ett lag, eller högerklicka för fler val.' : 'Tryck på en person och sedan på laget hen ska till.'}</p>`
  }

  // ---------- Det som händer ----------
  // Ett anrop i taget, så att två snabba tryck inte gör samma sak två gånger
  async function run(fn) {
    if (busy) return
    busy = true
    try { await fn() } catch {}   // felet visas redan av call
    busy = false
    S.askStale = true
    await h.reload()
  }
  function send(p, to) {
    const who = person(p), dest = team(to); if (!who || !dest) return
    if (p.k === 'm') {
      if (who.team_id === to) return
      if (h.isOpen() && !seatFree(who)) { sure = { m: who.id, to }; pick = null; h.render(); return }
      return move(who, dest)
    }
    return run(async () => {
      if (await call('answer_join', { p_request: who.id, p_ok: true, p_team: to }) === 'yes') toast(`${who.name} är insläppt i ${dest.name}`)
      pick = null
    })
  }
  const move = (m, dest) => run(async () => { await call('move_member', { p_member: m.id, p_team: dest.id }); toast(`${m.name} är flyttad till ${dest.name}`); pick = sure = null })
  const showQr = id => qr?.id === id ? (qr = null, h.render()) : run(async () => {
    const code = await call('team_code', { p_team: id })
    qr = { id, url: await QRCode.toDataURL(`${location.origin}/?lag=${code}`, { margin: 1, width: 500 }) }
  })
  const back = t => run(async () => { await call('team_restore', { p_team: t.id }); toast(`${t.name} är tillbaka`) })
  const addTo = id => { adding = id; h.render(); document.getElementById('ladd')?.focus() }
  function addNow(id) {
    const name = document.getElementById('ladd')?.value.trim()
    if (!name) { toast('Skriv ett namn först'); return }
    return run(async () => { await call('add_seat', { p_team: id, p_name: name }); adding = null; toast(`${name} har en plats i laget`) })
  }

  function act(name, b) {
    const t = team(b.dataset.t), v = b.dataset.v
    if (name === 'lpick') { sure = null; pick = isPick(b.dataset.k, v) ? null : { k: b.dataset.k, id: v }; h.render() }
    else if (name === 'lstop') { pick = sure = null; h.render() }
    else if (name === 'lhere') send(pick, b.dataset.t)
    else if (name === 'lsure') { const m = S.members.find(x => x.id === sure?.m), d = team(sure?.to); m && d ? move(m, d) : (sure = null, h.render()) }
    else if (name === 'lseat') run(async () => { await call('drop_seat', { p_member: v }); pick = null })
    else if (name === 'ladd') addTo(b.dataset.t)
    else if (name === 'laddno') { adding = null; h.render() }
    else if (name === 'laddgo') addNow(b.dataset.t)
    else if (name === 'lqr') showQr(b.dataset.t)
    else if (name === 'lrest') { const g = (S.goneTeams || []).find(x => x.id === b.dataset.t); if (g) back(g) }
    else if (name === 'lmenu' && t) { const r = b.getBoundingClientRect(); menu.open(r.right - 220, r.bottom + 4, teamRows(t), { t: t.id }) }
    else return false
    return true
  }

  // ---------- Högerklick och ⋯ ----------
  const started = () => S.rounds.some(r => r.status !== 'draft')
  const flagOpen = t => t.flag_open || (!started() && !t.flag_ready)
  const teamRows = t => `${row('add', 'Lägg till medlem', full(t) ? ' disabled' : '')}${row('qr', qr?.id === t.id ? 'Dölj QR-koden' : 'Visa lagets QR-kod')}${row('bonus', 'Ge bonus')}
    ${started() || t.flag_ready ? row('flag', flagOpen(t) ? 'Lås flaggan' : 'Låt laget ändra flaggan') : ''}<hr>${row('del', 'Ta bort laget…', ' class="danger"')}`
  const moveTo = (p, w) => S.teams.filter(t => p.k === 'r' || t.id !== w.team_id).map(t => row('to', `${p.k === 'r' ? 'Släpp in i' : 'Flytta till'} ${esc(t.name)}${full(t) ? ' (fullt)' : ''}`, ` data-v="${t.id}"${full(t) && !(p.k === 'r' && w.back && w.team_id === t.id) ? ' disabled' : ''}`)).join('')
  function personRows(p) {
    const w = person(p)
    return `${moveTo(p, w) || '<p class="mut">Det finns inget annat lag än.</p>'}${p.k === 'r' && w.status === 'waiting' ? `<hr>${row('no', 'Säg nej')}` : ''}${p.k === 'm' && seatFree(w) ? `<hr>${row('seat', 'Ta bort platsen', ' class="danger"')}` : ''}`
  }
  const menu = createMenu(dlg, (b, a) => {
    const c = b.dataset.c, t = a.t && team(a.t)
    if (c === 'del') { menu.fill(`<p class="lwarn"><b>Ta bort ${esc(t.name)}?</b><br>Lagets medlemmar, svar och poäng försvinner. Du kan ta tillbaka laget här i fönstret.</p>${row('delyes', 'Ja, ta bort laget', ' class="danger"')}${row('stop', 'Avbryt')}`); return }
    menu.close()
    if (c === 'add') addTo(a.t)
    if (c === 'qr') showQr(a.t)
    if (c === 'bonus') h.bonus(a.t)
    if (c === 'flag' && t) run(() => call('host_flag', { p_team: a.t, p_action: flagOpen(t) ? 'lock' : 'unlock' }))
    if (c === 'delyes' && t) run(async () => { await call('team_remove', { p_team: t.id }); toast(`${t.name} är borttaget`); h.undo(`${t.name} togs bort`, () => call('team_restore', { p_team: t.id })) })
    if (c === 'to') send(a.p, b.dataset.v)
    if (c === 'no') run(() => call('answer_join', { p_request: a.p.id, p_ok: false }))
    if (c === 'seat') run(() => call('drop_seat', { p_member: a.p.id }))
  })
  const at = e => { const x = e.target.closest?.('.lp[data-id]'); return x && { k: x.dataset.k, id: x.dataset.id } }
  dlg.addEventListener('contextmenu', e => {
    const p = at(e), t = e.target.closest('[data-drop]'); if (!p && !t || e.target.closest('input, img')) return
    e.preventDefault()
    if (p && !person(p)) return
    menu.open(e.clientX, e.clientY, p ? personRows(p) : teamRows(team(t.dataset.drop)), p ? { p } : { t: t.dataset.drop })
  })
  dlg.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'ladd') { e.preventDefault(); addNow(adding) } })

  // ---------- Dra och släpp ----------
  let held = null
  const over = e => held && e.target.closest?.('[data-drop]')
  const mark = el => dlg.querySelectorAll('.lteam.over').forEach(x => x !== el && x.classList.remove('over'))
  const okDrop = t => { const w = person(held); return w && (held.k === 'r' ? !full(t) || (w.back && w.team_id === t.id) : w.team_id !== t.id && !full(t)) }
  dlg.addEventListener('dragstart', e => {
    held = at(e); if (!held) return
    dragging = true   // fönstret ritas inte om medan man drar, annars tappar man taget
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', person(held)?.name || '')
  })
  dlg.addEventListener('dragover', e => {
    const el = over(e), t = el && team(el.dataset.drop); mark(el)
    if (t && okDrop(t)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; el.classList.add('over') }
  })
  dlg.addEventListener('drop', e => { const el = over(e); if (!el) return; e.preventDefault(); const p = held; end(); send(p, el.dataset.drop) })
  const end = () => { held = null; dragging = false; mark(); h.render() }
  dlg.addEventListener('dragend', () => { if (dragging) end() })

  return { html, act, reset, get dragging() { return dragging } }
}
