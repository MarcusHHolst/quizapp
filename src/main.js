// Quizappen, steg 4 bit 1: skapa lag, gå med via lagets QR-kod och se laget live.
//
// Så fungerar adresserna:
//   /                 -> skapa ett lag i testquizet
//   /?quiz=KOD        -> skapa ett lag i quizet med den koden
//   /?lag=KOD         -> gå med i ett lag (det är den länken lagets QR-kod pekar på)
import QRCode from 'qrcode'
import { sb, configured } from './supabase.js'
import './style.css'

const app = document.getElementById('app')
const params = new URLSearchParams(location.search)
const quizCode = params.get('quiz') || 'test'
const teamCode = params.get('lag')
const SAVE = 'quizapp.jag'   // telefonen kommer ihåg vem du är, så du kommer tillbaka efter en omladdning

// Gör text ofarlig innan den sätts in i sidan
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const loadMe = () => { try { return JSON.parse(localStorage.getItem(SAVE)) } catch { return null } }
const saveMe = v => { try { v ? localStorage.setItem(SAVE, JSON.stringify(v)) : localStorage.removeItem(SAVE) } catch {} }
const nice = e => (e?.message || 'Något gick fel').replace(/^.*?ERROR:\s*/, '')

async function start() {
  if (!configured) {
    app.innerHTML = `<h1>Nästan klart</h1><p>Appen hittar inte Supabase. Lägg in <b>VITE_SUPABASE_URL</b> och <b>VITE_SUPABASE_KEY</b> i Vercel och publicera igen.</p>`
    return
  }
  const me = loadMe()
  if (me) {
    const { data } = await sb.from('members').select('id, team_id').eq('id', me.member_id).maybeSingle()
    if (data) return teamView(me)
    saveMe(null)
  }
  if (teamCode) return joinView()
  createView()
}

// ---- Skapa lag ----
function createView() {
  app.innerHTML = `
    <p class="kick">Välkommen till kvällens quiz</p>
    <h1>Skapa ert lag</h1>
    <form id="f">
      <label for="team">Lagnamn</label>
      <input id="team" maxlength="40" autocomplete="off" required>
      <label for="name">Ditt namn</label>
      <input id="name" maxlength="30" autocomplete="given-name" required>
      <button class="pri" id="go">Skapa lag</button>
      <div id="msg"></div>
    </form>
    <p class="mut">Den som skapar laget blir kapten. Sedan scannar lagkamraterna lagets egen QR-kod.</p>`
  form(async () => {
    const { data, error } = await sb.rpc('create_team', {
      p_quiz_code: quizCode, p_team_name: val('team'), p_member_name: val('name')
    })
    if (error) throw error
    return data
  })
}

// ---- Gå med via lagets QR ----
async function joinView() {
  const { data: team } = await sb.from('teams').select('id, name').eq('join_code', teamCode).maybeSingle()
  if (!team) {
    app.innerHTML = `<h1>Hittar inte laget</h1><p>QR-koden verkar inte stämma. Be kaptenen visa den igen.</p>`
    return
  }
  app.innerHTML = `
    <p class="kick">Du har scannat lagets QR-kod</p>
    <h1>Gå med i ${esc(team.name)}</h1>
    <form id="f">
      <label for="name">Ditt namn</label>
      <input id="name" maxlength="30" autocomplete="given-name" required>
      <button class="pri" id="go">Gå med</button>
      <div id="msg"></div>
    </form>`
  form(async () => {
    const { data, error } = await sb.rpc('join_team', { p_team_code: teamCode, p_member_name: val('name') })
    if (error) throw error
    return data
  })
}

const val = id => document.getElementById(id).value.trim()

// Gemensam hantering av formulären: skicka, visa fel, gå vidare till lagvyn
function form(send) {
  const f = document.getElementById('f'), go = document.getElementById('go'), msg = document.getElementById('msg')
  f.addEventListener('submit', async e => {
    e.preventDefault()
    go.disabled = true; msg.innerHTML = ''
    try {
      const me = await send()
      saveMe(me)
      history.replaceState(null, '', location.pathname)   // ta bort ?lag= ur adressen
      teamView(me)
    } catch (err) {
      msg.innerHTML = `<p class="err">${esc(nice(err))}</p>`
      go.disabled = false
    }
  })
}

// ---- Lagvyn: QR-kod och vilka som är med, live ----
async function teamView(me) {
  let team = null, members = [], online = new Set(), synced = false

  async function load() {
    const [t, m] = await Promise.all([
      sb.from('teams').select('name, join_code').eq('id', me.team_id).single(),
      sb.from('members').select('id, name, joined_at').eq('team_id', me.team_id).order('joined_at')
    ])
    team = t.data; members = m.data || []
    draw()
  }

  function draw() {
    if (!team) return
    // Kapten = den aktiva som gick med först. Styrman = nästa aktiva.
    const isOn = m => !synced || online.has(m.id)
    const active = members.filter(isOn)
    const cap = active[0]?.id, sty = active[1]?.id
    const link = `${location.origin}/?lag=${team.join_code}`
    app.innerHTML = `
      <p class="kick">Ni är med!</p>
      <h1>${esc(team.name)}</h1>
      <p class="mut">Väntar på att värdarna öppnar första rundan.</p>
      <div class="qr"><img id="qr" alt="Lagets QR-kod"><p>Lagkamrater scannar den här koden för att gå med. ${members.length} av 5 i laget.</p></div>
      <h2>Laget</h2>
      <ul class="members">${members.map(m => `
        <li class="${isOn(m) ? '' : 'off'}"><span class="dot"></span>
          <span>${esc(m.name)}</span>
          ${m.id === cap ? '<span class="role">Kapten</span>' : m.id === sty ? '<span class="role">Styrman</span>' : ''}
          ${m.id === me.member_id ? '<span class="me">(du)</span>' : ''}
          ${isOn(m) ? '' : '<span class="me">borta</span>'}
        </li>`).join('')}</ul>
      <button class="link" id="leave">Lämna laget på den här telefonen</button>`
    QRCode.toDataURL(link, { margin: 1, width: 280 }).then(u => { const i = document.getElementById('qr'); if (i) i.src = u })
    document.getElementById('leave').onclick = () => { saveMe(null); sb.removeAllChannels(); location.href = '/' }
  }

  // Live: nya medlemmar (databasen) och vem som har appen öppen just nu (presence)
  const ch = sb.channel(`lag-${me.team_id}`, { config: { presence: { key: me.member_id } } })
  ch.on('presence', { event: 'sync' }, () => { online = new Set(Object.keys(ch.presenceState())); synced = true; draw() })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'members', filter: `team_id=eq.${me.team_id}` }, load)
    .subscribe(status => { if (status === 'SUBSCRIBED') ch.track({ at: Date.now() }) })

  await load()
}

start()
