// Värdvyn för Marcus och Simon: logga in, öppna och stäng rundor, följ lagen live.
import QRCode from 'qrcode'
import { sb } from './supabase.js'
import { esc, nice, toast, call } from './ui.js'

export async function hostApp(app, quizCode) {
  const { data: { session } } = await sb.auth.getSession()
  if (!session || session.user.is_anonymous) return loginView(app)
  if (!(await call('am_i_host'))) {
    app.innerHTML = `<h1>Inte värd</h1><p>Kontot ${esc(session.user.email)} är inte inlagt som värd.</p><button class="link" id="out">Logga ut</button>`
    document.getElementById('out').onclick = logout
    return
  }
  hostView(app, quizCode, session.user)
}

async function logout() { await sb.auth.signOut(); location.reload() }

// ---------- Inloggning med länk i mejlen ----------
function loginView(app) {
  app.innerHTML = `
    <p class="kick">Värdvy</p>
    <h1>Logga in som värd</h1>
    <form id="f">
      <label for="email">Din e-post</label>
      <input id="email" type="email" autocomplete="email" required>
      <button class="pri" id="go">Skicka inloggningslänk</button>
    </form>
    <div id="msg"></div>`
  document.getElementById('f').addEventListener('submit', async e => {
    e.preventDefault()
    const go = document.getElementById('go'); go.disabled = true
    const { error } = await sb.auth.signInWithOtp({
      email: document.getElementById('email').value.trim(),
      options: { emailRedirectTo: `${location.origin}/?vard` }
    })
    document.getElementById('msg').innerHTML = error
      ? `<p class="err">${esc(nice(error))}</p>`
      : `<p class="ok">Kolla din mejl och klicka på länken. Den öppnar värdvyn inloggad.</p>`
    go.disabled = false
  })
}

// ---------- Värdvyn ----------
async function hostView(app, quizCode, user) {
  const S = { quiz: null, rounds: [], teams: [], members: [], questions: [], answers: [], votes: [], grades: [] }
  const armed = {}   // "Säker?"-läge på stäng-knappen

  const { data: quiz } = await sb.from('quizzes').select('id, title, join_code').eq('join_code', quizCode).maybeSingle()
  if (!quiz) { app.innerHTML = `<h1>Hittar inget quiz med koden ${esc(quizCode)}</h1>`; return }
  S.quiz = quiz

  async function load() {
    const [r, t] = await Promise.all([
      sb.from('rounds').select('id, position, title, status').eq('quiz_id', quiz.id).order('position'),
      sb.from('teams').select('id, name, created_at').eq('quiz_id', quiz.id).order('created_at')
    ])
    S.rounds = r.data || []; S.teams = t.data || []
    const rids = S.rounds.map(x => x.id), tids = S.teams.map(x => x.id)
    const q = rids.length ? await sb.from('questions').select('id, round_id, position, kind, label, fields, options').in('round_id', rids).order('position') : { data: [] }
    S.questions = q.data || []
    const qids = S.questions.map(x => x.id)
    const [m, a, v, g] = await Promise.all([
      tids.length ? sb.from('members').select('id, team_id, name').in('team_id', tids) : { data: [] },
      qids.length ? sb.from('answers').select('team_id, question_id, vals, locked_at').in('question_id', qids) : { data: [] },
      qids.length ? sb.from('votes').select('team_id, question_id, member_id').in('question_id', qids) : { data: [] },
      qids.length ? sb.from('grades').select('team_id, question_id, final').in('question_id', qids) : { data: [] }
    ])
    S.members = m.data || []; S.answers = a.data || []; S.votes = v.data || []; S.grades = g.data || []
  }

  function cell(r, q, t) {
    if (r.status === 'closed') {
      const f = S.grades.find(x => x.team_id === t.id && x.question_id === q.id)?.final
      if (f == null) return '<td class="mut">Blankt</td>'
      return `<td>${esc(Array.isArray(f) ? f.filter(Boolean).join(' · ') : f)}</td>`
    }
    if (q.kind === 'text') {
      const a = S.answers.find(x => x.team_id === t.id && x.question_id === q.id)
      if (a?.locked_at) return '<td class="s-L">Låst</td>'
      if (a?.vals?.some(v => v.trim())) return '<td>Utkast</td>'
      return '<td class="mut">–</td>'
    }
    const n = S.votes.filter(x => x.team_id === t.id && x.question_id === q.id).length
    return n ? `<td>${n} ${n === 1 ? 'röst' : 'röster'}</td>` : '<td class="mut">–</td>'
  }

  function render() {
    const status = { draft: 'Inte öppnad', open: 'Öppen', closed: 'Stängd' }
    app.innerHTML = `
      <div class="hosthead"><div><p class="kick">Värdvy</p><h1>${esc(quiz.title)}</h1></div>
        <p class="mut">Inloggad som ${esc(user.email)} · <button class="link" id="out">Logga ut</button></p></div>
      <section class="box">
        <h2>Lag (${S.teams.length})</h2>
        <div class="tchips">${S.teams.map(t => `<span>${esc(t.name)} <small>${S.members.filter(m => m.team_id === t.id).length} pers</small></span>`).join('') || '<span class="mut">Inga lag än</span>'}</div>
        <details class="qrd"><summary>Visa QR-kod för att gå med i quizet</summary>
          <div class="qr"><img id="qq" alt="QR-kod till quizet"><p>${esc(location.origin)}/?quiz=${esc(quiz.join_code)}</p></div></details>
      </section>
      ${S.rounds.map(r => {
        const qs = S.questions.filter(q => q.round_id === r.id)
        const btn = r.status === 'draft' ? `<button class="pri small" data-act="open" data-r="${r.id}">Öppna rundan</button>`
          : r.status === 'open' ? `<button class="${armed[r.id] ? 'veto' : 'pri'} small" data-act="close" data-r="${r.id}">${armed[r.id] ? 'Säker? Tryck igen för att stänga' : 'Stäng rundan'}</button>`
          : `<button class="link" data-act="open" data-r="${r.id}">Öppna igen</button>`
        return `<section class="box">
          <div class="rhead"><h2>${esc(r.title)} <span class="badge b-${r.status}">${status[r.status]}</span></h2>${btn}</div>
          <p class="mut">${qs.map((q, i) => `F${i + 1}: ${esc(q.label.replace(/^Fråga \d+ · /, ''))}`).join(' · ')}</p>
          ${r.status === 'draft' ? '' : `
          <div class="scroll"><table><thead><tr><th>Lag</th>${qs.map((q, i) => `<th>F${i + 1}</th>`).join('')}</tr></thead>
          <tbody>${S.teams.map(t => `<tr><td>${esc(t.name)}</td>${qs.map(q => cell(r, q, t)).join('')}</tr>`).join('')}</tbody></table></div>
          <p class="mut">${r.status === 'open' ? 'Svaren är dolda tills rundan stängs.' : 'Slutliga svar enligt reglerna. Rättningen kommer i nästa steg.'}</p>`}
        </section>`
      }).join('')}`
    document.getElementById('out').onclick = logout
    QRCode.toDataURL(`${location.origin}/?quiz=${quiz.join_code}`, { margin: 1, width: 280 }).then(u => { const i = document.getElementById('qq'); if (i) i.src = u })
  }

  app.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return
    const id = b.dataset.r
    if (b.dataset.act === 'close' && !armed[id]) {
      armed[id] = true; render()
      setTimeout(() => { armed[id] = false; render() }, 4000)
      return
    }
    armed[id] = false
    b.disabled = true
    try {
      await call('set_round_status', { p_round: id, p_status: b.dataset.act === 'open' ? 'open' : 'closed' })
      toast(b.dataset.act === 'open' ? 'Rundan är öppen' : 'Rundan är stängd')
    } catch {}
    await load(); render()
  })

  // Live: ladda om när något händer, men högst några gånger i sekunden
  let t
  const soon = () => { clearTimeout(t); t = setTimeout(async () => { await load(); render() }, 250) }
  sb.channel('vard')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'teams', filter: `quiz_id=eq.${quiz.id}` }, soon)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'members' }, soon)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rounds', filter: `quiz_id=eq.${quiz.id}` }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'answers' }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'votes' }, soon)
    .subscribe()

  await load(); render()
}
