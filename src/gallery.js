// Fliken "Mina quiz": alla quiz som små bilder. Härifrån skapar, kopierar och tar du bort quiz,
// och går in och bygger presentationen och frågorna.
import { sb } from './supabase.js'
import { esc, call, toast } from './ui.js'
import { slideHTML } from './slides.js'
import { listQuizzes } from './editor.js'
import { hostTabs } from './host.js'

export async function galleryView(app, user) {
  document.body.classList.add('wide')
  let quizzes = [], decks = {}, live = new Set()

  async function load() {
    const [q, p, r] = await Promise.all([
      listQuizzes(),
      call('quiz_gallery').catch(() => []),
      sb.from('rounds').select('quiz_id, status')
    ])
    quizzes = q
    decks = Object.fromEntries((p || []).map(x => [x.quiz_id, x]))
    live = new Set((r.data || []).filter(x => x.status === 'open').map(x => x.quiz_id))
  }

  const card = z => {
    const g = decks[z.id] || {}, count = g.slides || 0, n = g.questions || 0
    const isLive = live.has(z.id), test = z.join_code === 'test'
    return `<div class="qcard">
      <a class="qthumb" href="/?vard&quiz=${encodeURIComponent(z.join_code)}&presentation" aria-label="Öppna ${esc(z.title)}">
        ${g.first ? slideHTML(g.first) : '<div class="stage noslides"><span>Inga slajdar än</span></div>'}
        ${isLive ? '<span class="livetag">● Pågår</span>' : ''}</a>
      <div class="qmeta"><b>${esc(z.title)}</b>
        <span class="mut">${[z.quiz_date, count ? `${count} slajdar` : '', n ? `${n} frågor` : ''].filter(Boolean).map(esc).join(' · ')}</span></div>
      <div class="qacts">
        <a class="sec btnlink" href="/?vard&quiz=${encodeURIComponent(z.join_code)}">Kör</a>
        <button class="ico" data-a="dup" data-id="${z.id}">Duplicera</button>
        ${test ? '<span class="mut small" title="Startsidan använder testquizet när ingen quizkod anges">Testquizet kan inte tas bort</span>' : `<button class="ico" data-a="del" data-id="${z.id}" ${isLive ? 'disabled title="Quizet pågår just nu"' : ''}>Ta bort</button>`}
      </div></div>`
  }

  function render() {
    app.innerHTML = `${hostTabs('mina')}
      <div class="hosthead"><div><p class="kick">Värdvy</p><h1>Mina quiz</h1></div>
        <p class="mut">Inloggad som ${esc(user.email)} · <button class="link" id="out">Logga ut</button></p></div>
      <div class="qgrid">
        <form class="qcard newq" id="nq">
          <b>+ Nytt quiz</b>
          <label for="nt">Namn</label><input id="nt" placeholder="Musikquiz februari" required maxlength="80">
          <label for="nd">Datum</label><input id="nd" type="date">
          <button class="pri">Skapa och bygg</button>
        </form>
        ${quizzes.map(card).join('')}
      </div>
      <div id="modal"></div>`
    document.getElementById('out').onclick = async () => { await sb.auth.signOut(); location.reload() }
    document.getElementById('nq').addEventListener('submit', async e => {
      e.preventDefault()
      try {
        const code = await call('create_quiz', { p_title: document.getElementById('nt').value, p_date: document.getElementById('nd').value || null })
        location.href = `/?vard&quiz=${encodeURIComponent(code)}&presentation`
      } catch {}
    })
  }

  // Ta bort: en ordentlig ruta där man ser vad som försvinner
  function askDelete(z) {
    const m = document.getElementById('modal')
    m.innerHTML = `<div class="overlay"><div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dt">
      <h2 id="dt">Ta bort "${esc(z.title)}"?</h2>
      <p>Hela quizet försvinner för alltid: slajdarna, frågorna, lagen och alla svar och poäng. Det går inte att ångra.</p>
      <div class="row"><button class="sec" data-a="cancel">Avbryt</button><button class="pri danger" data-a="really" data-id="${z.id}">Ja, ta bort för alltid</button></div>
    </div></div>`
    m.querySelector('[data-a=cancel]').focus()
  }

  app.addEventListener('click', async e => {
    const b = e.target.closest('[data-a]'); if (!b) return
    const z = quizzes.find(x => x.id === b.dataset.id)
    if (b.dataset.a === 'cancel' || (e.target.classList.contains('overlay'))) { document.getElementById('modal').innerHTML = ''; return }
    if (b.dataset.a === 'del') return askDelete(z)
    b.disabled = true
    try {
      if (b.dataset.a === 'really') { await call('delete_quiz', { p_quiz: z.id }); toast(`"${z.title}" är borttaget`) }
      if (b.dataset.a === 'dup') { await call('duplicate_quiz', { p_quiz: z.id }); toast(`Kopia av "${z.title}" skapad`) }
    } catch {}
    await load(); render()
  })
  app.addEventListener('mousedown', e => { if (e.target.classList?.contains('overlay')) document.getElementById('modal').innerHTML = '' })
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { const m = document.getElementById('modal'); if (m) m.innerHTML = '' } })

  await load(); render()
}
