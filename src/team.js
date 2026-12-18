// Lagets vy i mobilen: skapa eller gå med i ett lag, och spela rundorna tillsammans.
import QRCode from 'qrcode'
import { sb, ensurePlayer } from './supabase.js'
import { esc, nice, toast, call, qlabel } from './ui.js'
import { fx } from './grade.js'
import { showSlideIn } from './slides.js'

export async function teamApp(app, quizCode, teamCode) {
  await ensurePlayer()
  const me = await call('my_team', { p_quiz_code: quizCode })
  if (me) return teamView(app, me)
  if (teamCode) return joinView(app, teamCode)
  createView(app, quizCode)
}

// ---------- Skapa lag ----------
function createView(app, quizCode) {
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
  form(app, () => call('create_team', { p_quiz_code: quizCode, p_team_name: val('team'), p_member_name: val('name') }))
}

// ---------- Gå med via lagets QR ----------
async function joinView(app, teamCode) {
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
  form(app, () => call('join_team', { p_team_code: teamCode, p_member_name: val('name') }))
}

const val = id => document.getElementById(id).value.trim()

function form(app, send) {
  const f = document.getElementById('f'), go = document.getElementById('go')
  f.addEventListener('submit', async e => {
    e.preventDefault()
    go.disabled = true
    try {
      const me = await send()
      const p = new URLSearchParams(location.search); p.delete('lag')   // ta bort ?lag= ur adressen
      history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : ''))
      teamView(app, me)
    } catch { go.disabled = false }
  })
}

// ---------- Lagets vy ----------
function teamView(app, me) {
  const S = { team: null, members: [], online: new Set(), synced: false, rounds: [], questions: [], answers: {}, votes: [], built: null, code: null, display: null }
  const pending = {}   // fält som jag håller på att skriva i och som inte sparats än
  const timers = {}
  const typing = {}    // vem som skriver i vilket fält just nu (från lagkamraterna)
  const revealed = JSON.parse(sessionStorage.getItem(`avslojat-${me.team_id}`) || '{}')   // fråga -> {points, max}

  app.innerHTML = `
    <p class="kick" id="kick"></p>
    <h1 id="tname"></h1>
    <ul class="members" id="mem"></ul>
    <div id="slide"></div>
    <div id="play"></div>
    <details id="qrbox" class="qrd"><summary>Visa lagets QR-kod</summary>
      <div class="qr"><img id="qr" alt="Lagets QR-kod"><p id="qrtext"></p></div></details>
    <button class="link" id="reset">Testfunktion: börja om på den här telefonen</button>`
  const $ = id => document.getElementById(id)

  // --- Hämta data ---
  async function loadTeam() {
    const { data } = await sb.from('teams').select('id, name, join_code, quiz_id').eq('id', me.team_id).single()
    S.team = data
    const { data: z } = await sb.from('quizzes').select('join_code').eq('id', data.quiz_id).single()
    S.code = z?.join_code
  }
  // Vad storbilden visar just nu (används för att visa ställningen i mobilen)
  async function loadDisplay() {
    const { data } = await sb.rpc('public_display', { p_quiz_code: S.code })
    S.display = data
  }
  async function loadMembers() {
    const { data } = await sb.from('members').select('id, name, joined_at').eq('team_id', me.team_id).order('joined_at')
    S.members = data || []
  }
  async function loadRounds() {
    const { data } = await sb.from('rounds').select('id, position, title, status').eq('quiz_id', S.team.quiz_id).order('position')
    S.rounds = data || []
  }
  // Rundan som visas: den öppna, annars den senast stängda
  const current = () => S.rounds.find(r => r.status === 'open') || [...S.rounds].reverse().find(r => r.status === 'closed') || null

  async function loadPlay() {
    const r = current()
    if (!r) { S.questions = []; return }
    const { data: qs } = await sb.from('questions').select('id, round_id, position, kind, label, fields, options').eq('round_id', r.id).order('position')
    S.questions = qs || []
    const ids = S.questions.map(q => q.id)
    if (!ids.length) return
    const [a, v] = await Promise.all([
      sb.from('answers').select('*').eq('team_id', me.team_id).in('question_id', ids),
      sb.from('votes').select('*').eq('team_id', me.team_id).in('question_id', ids)
    ])
    S.answers = {}; (a.data || []).forEach(x => { S.answers[x.question_id] = x })
    S.votes = v.data || []
  }

  // --- Vem är aktiv, kapten och styrman ---
  const isOn = m => !S.synced || S.online.has(m.id)
  const active = () => S.members.filter(isOn)
  const captainId = () => (active()[0] || S.members[0])?.id
  const nameOf = id => S.members.find(m => m.id === id)?.name || '?'

  // --- Rita lagdelen ---
  function drawHeader() {
    if (!S.team) return
    const act = active(), cap = captainId(), sty = act[1]?.id
    $('tname').textContent = S.team.name
    $('mem').innerHTML = S.members.map(m => `
      <li class="${isOn(m) ? '' : 'off'}"><span class="dot"></span><span>${esc(m.name)}</span>
        ${m.id === cap ? '<span class="role">Kapten</span>' : m.id === sty ? '<span class="role">Styrman</span>' : ''}
        ${m.id === me.member_id ? '<span class="me">(du)</span>' : ''}${isOn(m) ? '' : '<span class="me">borta</span>'}
      </li>`).join('')
    $('qrtext').textContent = `Lagkamrater scannar den här koden för att gå med. ${S.members.length} av 5 i laget.`
  }

  // --- Rita rundan ---
  function drawPlay() {
    const r = current()
    const key = r ? `${r.id}:${r.status}:${S.questions.length}` : 'none'
    if (key !== S.built) {
      S.built = key
      if (!r) {
        $('kick').textContent = 'Ni är med!'
        $('play').innerHTML = `<p class="mut">Väntar på att värdarna öppnar första rundan.</p>`
        $('qrbox').open = true
      } else if (r.status === 'open') {
        $('kick').textContent = `${r.title} är öppen`
        $('qrbox').open = false
        $('play').innerHTML = S.questions.map(buildCard).join('')
      } else {
        $('kick').textContent = `${r.title} är stängd`
        $('play').innerHTML = `<h2>Värdarna rättar</h2><p class="mut">Det här blev lagets svar:</p><div id="summary"></div>`
      }
    }
    updateAll()
  }

  function buildCard(q) {
    if (q.kind === 'text') return `
      <div class="card" id="c-${q.id}"><div class="ql">${esc(qlabel(q))}</div>
        ${q.fields.map((f, k) => `<label for="f-${q.id}-${k}">${esc(f)}</label>
          <input id="f-${q.id}-${k}" data-q="${q.id}" data-k="${k}" maxlength="100" autocomplete="off" autocapitalize="sentences">
          <div class="typing" id="t-${q.id}-${k}"></div>`).join('')}
        <p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div>`
    return `
      <div class="card" id="c-${q.id}"><div class="ql">${esc(qlabel(q))}</div>
        <div class="opts" id="o-${q.id}"></div>
        <p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div>`
  }

  // Räkna ut lagets flervalssvar på samma sätt som databasen gör när rundan stängs
  function mcResult(q) {
    const vs = S.votes.filter(v => v.question_id === q.id)
    const c = {}
    vs.forEach(v => { c[v.choice] ??= { n: 0, first: v.voted_at }; c[v.choice].n++; if (v.voted_at < c[v.choice].first) c[v.choice].first = v.voted_at })
    const max = Math.max(0, ...Object.values(c).map(x => x.n))
    const tied = Object.keys(c).filter(o => c[o].n === max && max > 0).sort((a, b) => c[a].first < c[b].first ? -1 : 1)
    const pick = S.answers[q.id]?.captain_pick
    if (!tied.length) return { ans: null, vs }
    if (tied.length === 1) return { ans: tied[0], how: 'majoritet', vs }
    if (tied.includes(pick)) return { ans: pick, how: 'kaptenen valde', tied, vs }
    return { ans: tied[0], how: 'valdes först', tied, vs, open: true }
  }

  // Presentationen: samma bild som på storbilden, överst i mobilen
  function drawSlide() {
    const d = S.display, el = $('slide'); if (!el) return
    const key = d?.mode === 'slide' ? JSON.stringify(d.slide) : ''
    const fresh = el.dataset.k !== key
    if (fresh) {
      el.dataset.k = key
      if (!key) { el.innerHTML = ''; el.dataset.id = '' }
      else {
        if (!el.querySelector('.mslide')) el.innerHTML = '<div class="mslide"></div>'
        showSlideIn(el.querySelector('.mslide'), d.slide, { animate: el.dataset.id !== d.slide.id, simple: true })
        el.dataset.id = d.slide.id
      }
    }
    // Visas en frågeslajd i den öppna rundan: markera frågan och scrolla dit
    const ref = d?.mode === 'slide' ? d.slide?.ref : null, r = current()
    const q = ref?.q && r?.status === 'open' && r.position === ref.r ? S.questions[ref.q - 1] : null
    document.querySelectorAll('.card.now').forEach(c => { if (c.id !== `c-${q?.id}`) c.classList.remove('now') })
    const card = q && document.getElementById(`c-${q.id}`)
    if (card && !card.classList.contains('now')) { card.classList.add('now'); if (fresh) card.scrollIntoView({ behavior: 'smooth', block: 'center' }) }
  }

  function updateAll() {
    drawSlide()
    const r = current()
    if (!r) return
    if (r.status === 'open') S.questions.forEach(updateCard)
    else {
      const el = $('summary'); if (!el) return
      let top = ''
      if (S.display?.mode === 'scores') {
        const rows = S.display.rows || [], i = rows.findIndex(r => r.team_id === me.team_id)
        top = `<div class="card"><div class="ql">${i >= 0 ? `Ni ligger ${i + 1}:${i < 2 ? 'a' : 'e'} med ${fx(Number(rows[i].points))} poäng` : 'Ställning'}</div>
          ${rows.map((r, k) => `<div class="${r.team_id === me.team_id ? 'ok' : ''}">${k + 1}. ${esc(r.team)} · ${fx(Number(r.points))} p</div>`).join('')}</div>`
      }
      // Prispallen: visa lagets placering när storbilden har hunnit visa vinnaren
      if (S.display?.mode === 'podium') {
        const rows = S.display.rows || [], mine = rows.find(r => r.team_id === me.team_id)
        if (mine) {
          const place = 1 + rows.filter(x => Number(x.points) > Number(mine.points)).length
          const head = place === 1 ? '🥇 Ni vann!' : place === 2 ? '🥈 Andra plats!' : place === 3 ? '🥉 Tredje plats!' : `Ni kom på ${place}:e plats`
          top = `<div class="reveal podiumcard ${place <= 3 ? 'right' : 'wait'}" data-k="podium:${place}:${mine.points}">
            <div class="rfacit">${head}</div><div class="rans">${fx(Number(mine.points))} poäng</div>
            <p class="rl">Tack för i kväll!</p></div>`
        }
      }
      // Värdarna avslöjar en fråga: visa ert svar mot facit, stort och i färg
      const d = S.display
      if (d?.mode === 'reveal') {
        const q = S.questions.find(x => x.label === d.label)
        const row = (d.rows || []).find(r => r.team === S.team.name)
        const max = d.kind === 'mc' ? 1 : (d.fields || []).length || 1
        const pts = row?.points == null ? null : Number(row.points)
        if (q && pts != null) { revealed[q.id] = { points: pts, max }; sessionStorage.setItem(`avslojat-${me.team_id}`, JSON.stringify(revealed)) }
        const f = row?.final
        const ans = f == null ? 'Blankt' : d.kind === 'mc' ? f : (f.filter(Boolean).join(' · ') || 'Blankt')
        const facit = d.kind === 'mc' ? d.facit : (d.facit || []).join(' · ')
        const cls = pts == null ? 'wait' : pts >= max ? 'right' : pts > 0 ? 'half' : 'wrong'
        const msg = pts == null ? 'Värdarna rättar fortfarande' : pts >= max ? `Rätt! +${fx(pts)} p` : pts > 0 ? `Delvis rätt, +${fx(pts)} p` : 'Tyvärr, 0 p'
        top = `<div class="reveal ${cls}" data-k="${esc(d.label)}:${pts}">
          <div class="ql">${esc(q ? qlabel(q) : d.label)}</div>
          <p class="rl">Rätt svar</p><div class="rfacit">${esc(facit)}</div>
          <p class="rl">Ert svar</p><div class="rans">${esc(ans)}</div>
          <div class="rres">${msg}</div></div>`
      }
      // Rita bara om avslöjandet när det är nytt, så animationen inte spelas om i onödan
      const oldKey = el.querySelector('.reveal')?.dataset.k, newKey = top.match(/data-k="([^"]*)"/)?.[1]
      if (oldKey && oldKey === newKey) top = el.querySelector('.reveal').outerHTML
      el.innerHTML = top + S.questions.map(q => {
        let txt = 'Blankt'
        if (q.kind === 'text') { const v = S.answers[q.id]?.vals || []; if (v.some(x => x.trim())) txt = q.fields.map((f, k) => `${f}: ${v[k] || '–'}`).join(' · ') }
        else { const res = mcResult(q); if (res.ans) txt = res.ans }
        const rv = revealed[q.id]
        const cls = !rv ? '' : rv.points >= rv.max ? ' c-right' : rv.points > 0 ? ' c-half' : ' c-wrong'
        return `<div class="card${cls}"><div class="ql">${esc(qlabel(q))}</div><div>${esc(txt)}</div>${rv ? `<div class="cpts">${fx(rv.points)} p</div>` : ''}</div>`
      }).join('')
    }
  }

  function updateCard(q) {
    const st = $(`s-${q.id}`), bt = $(`b-${q.id}`)
    if (!st) return
    const isCap = captainId() === me.member_id
    const a = S.answers[q.id] || { vals: [], approved_by: [], locked_at: null }
    if (q.kind === 'text') {
      const locked = !!a.locked_at
      q.fields.forEach((f, k) => {
        const el = $(`f-${q.id}-${k}`)
        if (document.activeElement !== el && !pending[`${q.id}:${k}`]) el.value = a.vals?.[k] || ''
        el.disabled = locked
      })
      const has = (a.vals || []).some(v => v.trim())
      if (locked) { st.innerHTML = `<span class="ok">Låst: ${esc(a.locked_reason)}.</span>`; bt.innerHTML = ''; return }
      if (!has) { st.textContent = 'Skriv svaret här. Alla i laget ser det direkt.'; bt.innerHTML = ''; return }
      const act = active(), ok = act.filter(m => a.approved_by.includes(m.id))
      st.textContent = `${a.updated_by ? `Senast skrivet av ${a.updated_by === me.member_id ? 'dig' : nameOf(a.updated_by)} · ` : ''}Godkänt av ${ok.length} av ${act.length}${ok.length ? ': ' + ok.map(m => m.name).join(', ') : ''}`
      bt.innerHTML = (a.approved_by.includes(me.member_id)
        ? `<button class="sec" disabled>Du har godkänt</button>`
        : `<button class="pri" data-act="ok" data-q="${q.id}">Godkänn</button>`)
        + (isCap ? `<button class="veto" data-act="veto" data-q="${q.id}">Veto: lås som det står</button>` : '')
      return
    }
    // Flerval
    const res = mcResult(q)
    const mine = res.vs.find(v => v.member_id === me.member_id)?.choice
    $(`o-${q.id}`).innerHTML = q.options.map((o, i) => {
      const who = res.vs.filter(v => v.choice === o).map(v => esc(nameOf(v.member_id)))
      return `<button class="opt${mine === o ? ' sel' : ''}" data-act="vote" data-q="${q.id}" data-i="${i}">${esc(o)}<span>${who.length ? who.join(', ') : '&nbsp;'}</span></button>`
    }).join('')
    const cap = esc(nameOf(captainId()))
    if (!res.ans) { st.textContent = 'Alla markerar det de tror på. Majoriteten vinner.'; bt.innerHTML = ''; return }
    if (!res.tied) { st.innerHTML = `<span class="ok">Lagets svar just nu: ${esc(res.ans)} (majoritet)</span>`; bt.innerHTML = ''; return }
    st.innerHTML = res.open
      ? `<span class="msg">Ni står lika mellan ${res.tied.map(esc).join(' och ')}. ${isCap ? 'Du är kapten och avgör:' : `Kaptenen ${cap} avgör.`}</span>`
      : `<span class="ok">Lagets svar: ${esc(res.ans)} (lika röster, kaptenen valde)</span>`
    bt.innerHTML = isCap ? res.tied.map(o => `<button class="${res.ans === o && !res.open ? 'veto' : 'sec'}" data-act="pick" data-q="${q.id}" data-i="${q.options.indexOf(o)}">Välj ${esc(o)}</button>`).join('') : ''
  }

  // --- Skriva i det delade svaret ---
  app.addEventListener('input', e => {
    const el = e.target, qid = el.dataset.q
    if (!qid) return
    const k = +el.dataset.k, key = `${qid}:${k}`
    const a = S.answers[qid] ??= { question_id: qid, vals: [], approved_by: [], locked_at: null }
    a.vals[k] = el.value; a.approved_by = []
    pending[key] = true
    updateCard(S.questions.find(q => q.id === qid))
    sendTyping(qid, k, el.value)
    clearTimeout(timers[key])
    timers[key] = setTimeout(async () => {
      try { await call('set_answer_field', { p_question: qid, p_index: k, p_value: el.value }) } catch {}
      delete pending[key]
    }, 300)
  })

  // Berätta för lagkamraterna direkt vad jag skriver (snabbare än att vänta på databasen)
  let lastSend = 0, trail
  function sendTyping(q, k, v) {
    const go = () => { lastSend = Date.now(); S.ch?.send({ type: 'broadcast', event: 'typing', payload: { m: me.member_id, q, k, v } }) }
    clearTimeout(trail)
    if (Date.now() - lastSend > 150) go(); else trail = setTimeout(go, 150)
  }
  function onTyping(p) {
    if (!p || p.m === me.member_id) return
    const key = `${p.q}:${p.k}`
    const a = S.answers[p.q] ??= { question_id: p.q, vals: [], approved_by: [], locked_at: null }
    if (a.locked_at) return
    a.vals[p.k] = p.v; a.approved_by = []; a.updated_by = p.m
    clearTimeout(typing[key]?.t)
    typing[key] = { m: p.m, t: setTimeout(() => { delete typing[key]; showTyping(p.q, p.k) }, 2500) }
    const q = S.questions.find(x => x.id === p.q); if (q) updateCard(q)
    showTyping(p.q, p.k)
  }
  function showTyping(q, k) {
    const key = `${q}:${k}`, el = $(`f-${q}-${k}`), tag = $(`t-${q}-${k}`)
    if (!el || !tag) return
    const who = typing[key]
    el.classList.toggle('live', !!who)
    tag.innerHTML = who ? `<span class="pen">✏️</span> ${esc(nameOf(who.m))} skriver${document.activeElement === el ? ' här också' : ''}…` : ''
  }

  // --- Knappar ---
  app.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]')
    if (!b) return
    const qid = b.dataset.q, q = S.questions.find(x => x.id === qid)
    b.disabled = true
    try {
      if (b.dataset.act === 'ok') await call('approve_answer', { p_question: qid })
      if (b.dataset.act === 'veto') await call('veto_answer', { p_question: qid })
      if (b.dataset.act === 'vote') {
        const choice = q.options[+b.dataset.i]
        S.votes = S.votes.filter(v => !(v.question_id === qid && v.member_id === me.member_id))
        S.votes.push({ question_id: qid, member_id: me.member_id, choice, voted_at: new Date().toISOString() })
        updateCard(q)
        await call('cast_vote', { p_question: qid, p_choice: choice })
      }
      if (b.dataset.act === 'pick') await call('captain_pick', { p_question: qid, p_choice: q.options[+b.dataset.i] })
    } catch {}
    b.disabled = false
  })

  $('reset').onclick = async () => { await sb.auth.signOut(); location.href = location.pathname }

  // --- Live-uppdateringar ---
  async function refreshAll() {
    await Promise.all([loadMembers(), loadRounds(), loadDisplay()])
    await loadPlay()
    drawHeader(); drawPlay()
  }

  async function startLive() {
    await loadTeam()
    QRCode.toDataURL(`${location.origin}/?lag=${S.team.join_code}`, { margin: 1, width: 280 }).then(u => { $('qr').src = u })
    await refreshAll()

    const ch = sb.channel(`lag-${me.team_id}`, { config: { presence: { key: me.member_id } } })
    S.ch = ch
    ch.on('broadcast', { event: 'typing' }, ({ payload }) => onTyping(payload))
      .on('presence', { event: 'sync' }, () => { S.online = new Set(Object.keys(ch.presenceState())); S.synced = true; drawHeader(); updateAll() })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'members', filter: `team_id=eq.${me.team_id}` }, async () => { await loadMembers(); drawHeader(); updateAll() })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rounds', filter: `quiz_id=eq.${S.team.quiz_id}` }, async () => { await loadRounds(); await loadPlay(); drawPlay() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'answers', filter: `team_id=eq.${me.team_id}` }, p => {
        const row = p.new; if (!row?.question_id) return
        S.answers[row.question_id] = row
        const q = S.questions.find(x => x.id === row.question_id); if (q) { updateCard(q); updateAll() }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'votes', filter: `team_id=eq.${me.team_id}` }, p => {
        const row = p.new?.question_id ? p.new : p.old
        S.votes = S.votes.filter(v => !(v.question_id === row.question_id && v.member_id === row.member_id))
        if (p.eventType !== 'DELETE') S.votes.push(p.new)
        updateAll()
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'quizzes', filter: `id=eq.${S.team.quiz_id}` }, async () => { await loadDisplay(); updateAll() })
      .subscribe(status => { if (status === 'SUBSCRIBED') { ch.track({ at: Date.now() }); refreshAll() } })

    // "Jag är här" till databasen var 15:e sekund, och direkt när telefonen vaknar
    const beat = () => sb.rpc('heartbeat', { p_team: me.team_id })
    beat(); setInterval(beat, 15000)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { beat(); refreshAll() } })
  }

  startLive().catch(e => toast(nice(e)))
}
