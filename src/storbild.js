// Storbilden: det publiken ser på skärmen när ni växlar bort från Keynote.
// Den styrs helt från värdvyn och visar bara det värdarna har valt.
import QRCode from 'qrcode'
import { sb } from './supabase.js'
import { esc } from './ui.js'
import { fx } from './grade.js'

export async function bigScreen(app, quizCode) {
  document.body.classList.add('big')
  let last = null, quizId = null, qr = '', lastQ = null

  async function refresh() {
    const { data, error } = await sb.rpc('public_display', { p_quiz_code: quizCode })
    if (error || !data) return
    const key = JSON.stringify(data)
    if (key === last) return
    last = key
    if (!quizId) { quizId = data.quiz_id; listen() }
    if (!qr) qr = await QRCode.toDataURL(`${location.origin}/${quizCode !== 'test' ? '?quiz=' + quizCode : ''}`, { margin: 1, width: 600 })
    // Animera bara när en ny fråga avslöjas, inte varje gång en poäng ändras
    const fresh = data.mode === 'reveal' && data.label !== lastQ
    lastQ = data.mode === 'reveal' ? data.label : null
    app.innerHTML = `<div class="${fresh ? 'anim' : ''}">${draw(data)}</div>`
  }

  function draw(d) {
    if (d.mode === 'lobby') return `
      <div class="bl"><div><h1>${esc(d.title)}</h1><p class="sub">Skanna koden med mobilkameran och skapa ert lag</p>
        <div class="tchips">${d.teams.map(t => `<span>${esc(t)}</span>`).join('')}</div></div>
        <img class="bqr" src="${qr}" alt="QR-kod för att gå med"></div>`
    if (d.mode === 'status') return `
      <h1>${esc(d.round || 'Rundan')} pågår</h1><p class="sub">Fylld prick betyder låst svar</p>
      ${d.rows.map(r => `<div class="brow"><span>${esc(r.team)}</span><span class="dots">${(r.states || []).map(s => `<i class="${s}"></i>`).join('')}</span></div>`).join('')}`
    if (d.mode === 'grading') return `<div class="bl"><div><h1>Värdarna rättar</h1><p class="sub">Snart avslöjas svaren</p></div></div>`
    if (d.mode === 'reveal') {
      const facit = d.kind === 'mc' ? d.facit : (d.facit || []).join(' · ')
      const ans = f => f == null ? 'Blankt' : d.kind === 'mc' ? f : f.filter(Boolean).join(' · ') || 'Blankt'
      const max = d.kind === 'mc' ? 1 : (d.fields || []).length || 1
      const cls = p => p == null ? '' : p >= max ? 'right' : p > 0 ? 'half' : 'wrong'
      return `<p class="sub">${esc(d.label.replace(/^Fråga \d+ · /, ''))}</p><div class="facit">${esc(facit)}</div>
        ${d.rows.map((r, i) => { const p = r.points == null ? null : Number(r.points)
          return `<div class="ra ${cls(p)}" style="animation-delay:${0.8 + i * 0.6}s"><b>${esc(r.team)}</b><span>${esc(ans(r.final))}</span><b>${p == null ? '' : (p >= max ? '✓ ' : '') + fx(p) + ' p'}</b></div>` }).join('')}`
    }
    if (d.mode === 'scores') {
      const mx = Math.max(1, ...d.rows.map(r => Number(r.points)))
      return `<h1>Ställning</h1>${d.rows.map((r, i) => `
        <div class="bar${i === 0 ? ' first' : ''}"><span>${esc(r.team)}</span><div style="width:${Math.max(2, Number(r.points) / mx * 100)}%"></div><b>${fx(Number(r.points))}</b></div>`).join('')}`
    }
    return ''
  }

  // Live när värdarna byter läge, plus en koll var 3:e sekund för lagens status
  function listen() {
    sb.channel('storbild').on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'quizzes', filter: `id=eq.${quizId}` }, refresh).subscribe()
  }
  await refresh()
  setInterval(refresh, 3000)
}
