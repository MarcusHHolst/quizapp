// Redigeraren: skriv eller klistra in quizet som text, se förhandsvisningen direkt, spara.
import { sb } from './supabase.js'
import { esc, toast, call } from './ui.js'
import { parse, toText, toSave, EXAMPLE } from './quizformat.js'

export async function editorView(app, quiz) {
  const src = await call('quiz_source', { p_quiz: quiz.id })
  const started = src.some(r => r.status !== 'draft')
  const back = `/?vard&quiz=${encodeURIComponent(quiz.join_code)}`
  const draftKey = `quiz-utkast-${quiz.id}`
  const saved = src.length ? toText(src) : ''
  const start = localStorage.getItem(draftKey) ?? (saved || EXAMPLE)

  app.innerHTML = `
    <div class="hosthead"><div><p class="kick">Redigera quiz</p><h1>${esc(quiz.title)}</h1></div>
      <a class="link" href="${back}">Tillbaka till värdvyn</a></div>
    <section class="box">
      <div class="row2">
        <div><label for="qt">Namn</label><input id="qt" value="${esc(quiz.title)}"></div>
        <div><label for="qd">Datum</label><input id="qd" type="date" value="${esc(quiz.quiz_date || '')}"></div>
      </div>
      <p class="mut">Kod för att gå med: <b>${esc(quiz.join_code)}</b></p>
    </section>
    ${started ? `<p class="err">Quizet har redan börjat, så frågorna är låsta. Nollställ quizet i värdvyn om du vill ändra dem.</p>` : ''}
    <div class="ed">
      <section class="box">
        <div class="rhead"><h2>Frågorna som text</h2>
          <label class="link filebtn">Läs in en textfil<input type="file" id="file" accept=".txt,text/plain" hidden></label></div>
        <details class="help"><summary>Så skriver du</summary>
          <p><code># Runda 1: Musikintro</code> börjar en ny runda.</p>
          <p>En fråga per rad: frågan, sedan <code>=</code>, sedan svaret.<br><code>Vem sjöng Euphoria? = Loreen</code></p>
          <p>Flera svarsfält skiljs med <code>|</code> och fältets namn står inom hakparentes.<br><code>Låt och artist? = [Låt] Dancing Queen | [Artist] ABBA</code></p>
          <p>Flerval: alternativen skiljs med <code>/</code> och det rätta får en stjärna.<br><code>Vilket år? = 2010 / *2012 / 2014</code></p>
          <p>Tomma rader och rader som börjar med <code>//</code> räknas inte. Tips: skriv frågorna i Anteckningar eller Pages medan du gör Keynoten och klistra in här.</p>
        </details>
        <textarea id="src" spellcheck="false" ${started ? 'disabled' : ''}>${esc(start)}</textarea>
        <p class="mut" id="dirty"></p>
      </section>
      <section class="box"><h2>Så här blir det</h2><div id="prev"></div></section>
    </div>
    <div class="row gfoot">
      <button class="pri" id="save">Spara</button>
      <button class="sec" id="revert" ${saved ? '' : 'hidden'}>Ångra ändringar</button>
      <button class="link danger" id="del">Ta bort hela quizet</button>
    </div>`

  const ta = document.getElementById('src'), prev = document.getElementById('prev'), saveBtn = document.getElementById('save')
  let parsed

  function draw() {
    parsed = parse(ta.value)
    const nq = parsed.rounds.reduce((s, r) => s + r.questions.length, 0)
    const errs = parsed.errors.map(e => `<li>${e.line ? `Rad ${e.line}: ` : ''}${esc(e.msg)}</li>`).join('')
    prev.innerHTML = (errs ? `<ul class="errs">${errs}</ul>` : '') +
      (parsed.rounds.length ? parsed.rounds.map(r => `<div class="pr"><h3>${esc(r.title)} <small class="mut">${r.questions.length} frågor</small></h3><ol>${r.questions.map(q => `
        <li><b>${esc(q.label)}</b><br>${q.kind === 'mc'
          ? `<span class="mut">Flerval:</span> ${q.options.map(o => o === q.facit ? `<span class="right">${esc(o)}</span>` : esc(o)).join(' · ')}`
          : q.fields.map((f, k) => `<span class="mut">${esc(f)}:</span> <span class="right">${esc(q.facit[k])}</span>`).join(' &nbsp; ')}</li>`).join('')}</ol></div>`).join('')
        : '<p class="mut">Inga rundor än.</p>') +
      `<p class="mut">${parsed.rounds.length} rundor, ${nq} frågor.</p>`
    const changed = ta.value !== saved
    document.getElementById('dirty').textContent = changed && saved ? 'Ändringar som inte är sparade.' : changed ? 'Inte sparat än.' : 'Sparat.'
    saveBtn.disabled = started || parsed.errors.length > 0 || !parsed.rounds.length
    if (changed) localStorage.setItem(draftKey, ta.value); else localStorage.removeItem(draftKey)
  }

  ta.addEventListener('input', draw)
  document.getElementById('file').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return
    ta.value = await f.text(); draw(); toast('Filen är inläst. Kolla förhandsvisningen och spara.')
  })
  document.getElementById('revert').onclick = () => { ta.value = saved; draw() }

  saveBtn.onclick = async () => {
    saveBtn.disabled = true
    try {
      const title = document.getElementById('qt').value, date = document.getElementById('qd').value || null
      await call('update_quiz', { p_quiz: quiz.id, p_title: title, p_date: date })
      if (!started) {
        const n = await call('save_quiz', { p_quiz: quiz.id, p_rounds: toSave(parsed.rounds) })
        localStorage.removeItem(draftKey)
        toast(`Sparat: ${n} frågor`)
      }
      location.href = back
    } catch { draw() }
  }

  let armed = false
  document.getElementById('del').onclick = async e => {
    if (!armed) {
      armed = true; e.target.textContent = 'Säker? Allt i quizet försvinner. Tryck igen.'
      setTimeout(() => { armed = false; e.target.textContent = 'Ta bort hela quizet' }, 4000)
      return
    }
    try { await call('delete_quiz', { p_quiz: quiz.id }); localStorage.removeItem(draftKey); location.href = '/?vard' } catch {}
  }

  draw()
}

// Litet formulär för ett nytt quiz
export function newQuizForm(el) {
  el.innerHTML = `<form id="nq" class="row2">
      <div><label for="nt">Namn på quizet</label><input id="nt" placeholder="Musikquiz januari" required></div>
      <div><label for="nd">Datum</label><input id="nd" type="date"></div>
      <div><button class="pri">Skapa och skriv frågor</button></div></form>`
  el.querySelector('#nq').addEventListener('submit', async e => {
    e.preventDefault()
    try {
      const code = await call('create_quiz', { p_title: el.querySelector('#nt').value, p_date: el.querySelector('#nd').value || null })
      location.href = `/?vard&quiz=${encodeURIComponent(code)}&redigera`
    } catch {}
  })
}

export const listQuizzes = async () =>
  (await sb.from('quizzes').select('id, title, quiz_date, join_code, created_at').order('created_at', { ascending: false })).data || []
