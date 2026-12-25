// Startsidan som hemskärmsikonen öppnar (/?app). Ikonen läggs till en gång och fungerar sedan varje månad:
//   1. Är telefonen med i ett lag ikväll hamnar man direkt där (det sköter main.js).
//   2. Finns ett quiz igång just nu visas det, med lagen och knappen Skapa nytt lag.
//   3. Annars, eller som reserv: skanna QR-koden med kameran här i appen, eller skriv quizkoden.
import { sb } from './supabase.js'
import { esc, toast } from './ui.js'
import { flagSVG } from './flag.js'

export async function startPage(app) {
  // Quiz där lag har skapats de senaste 12 timmarna räknas som kvällens
  const since = new Date(Date.now() - 12 * 3600e3).toISOString()
  const { data } = await sb.from('teams').select('id, name, flag, created_at, quizzes(title, join_code)')
    .gte('created_at', since).order('created_at')
  const quizzes = new Map()
  for (const t of data || []) {
    const z = t.quizzes; if (!z) continue
    if (!quizzes.has(z.join_code)) quizzes.set(z.join_code, { ...z, teams: [] })
    quizzes.get(z.join_code).teams.push(t)
  }
  const list = [...quizzes.values()]
  app.innerHTML = `
    <p class="kick">Välkommen ombord</p>
    <h1>${list.length ? 'Kvällens quiz' : 'Quizahoy'}</h1>
    ${list.length ? list.map(z => `<div class="card qcard">
        <h2>${esc(z.title)}</h2>
        <p class="mut">Tryck på ert lag och be om att få gå med, eller skapa ett nytt. Med lagets QR-kod är du med direkt.</p>
        <div class="teamlist">${z.teams.map(t => `<a href="/?quiz=${encodeURIComponent(z.join_code)}&be=${t.id}">${flagSVG(t.flag, t.name, 'fsmall')}<span>${esc(t.name)}</span></a>`).join('')}</div>
        <a class="pri btn" href="/?quiz=${encodeURIComponent(z.join_code)}">➕ Skapa nytt lag</a></div>`).join('')
      : '<p>Inget quiz har börjat än. Skanna QR-koden på storbilden eller hos ditt lag.</p>'}
    <h2>${list.length ? 'Hittar du inte quizet?' : 'Gå med'}</h2>
    <button class="pri" id="scan">📷 Skanna QR-kod</button>
    <label for="code">Eller skriv quizkoden</label>
    <form class="coderow" id="cf"><input id="code" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="sec">Gå</button></form>`
  document.getElementById('scan').onclick = scanner
  document.getElementById('cf').onsubmit = async e => {
    e.preventDefault()
    const code = document.getElementById('code').value.trim()
    if (!code) return
    const [{ data: z }, { data: t }] = await Promise.all([
      sb.from('quizzes').select('join_code').ilike('join_code', code).maybeSingle(),
      sb.rpc('team_by_code', { p_code: code.toLowerCase() })])
    if (z) location.href = `/?quiz=${encodeURIComponent(z.join_code)}`
    else if (t) location.href = `/?lag=${encodeURIComponent(t.join_code)}`
    else toast('Hittar ingen quiz med den koden')
  }
}

// Läs QR-koden med kameran här i appen. BarcodeDetector där den finns (Android), annars jsQR (iPhone).
async function scanner() {
  const el = document.createElement('div')
  el.id = 'scanner'
  el.innerHTML = `<video playsinline muted></video><div class="scanframe"></div>
    <div class="scanbar"><p id="scanmsg">Rikta kameran mot QR-koden</p><button class="sec" data-x>Avbryt</button></div>`
  document.body.append(el)
  const video = el.querySelector('video'), msg = el.querySelector('#scanmsg')
  let stream = null, stop = false
  const close = () => { stop = true; stream?.getTracks().forEach(t => t.stop()); el.remove() }
  el.querySelector('[data-x]').onclick = close
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
  } catch {
    msg.textContent = 'Kameran gick inte att starta. Tillåt kameran för Quizahoy, eller skriv quizkoden i stället.'
    return
  }
  if (stop) return close()
  video.srcObject = stream
  await video.play().catch(() => {})
  let detect
  if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats?.().catch(() => []))?.includes('qr_code')) {
    const bd = new BarcodeDetector({ formats: ['qr_code'] })
    detect = async () => (await bd.detect(video))[0]?.rawValue
  } else {
    const { default: jsQR } = await import('jsqr')
    const c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true })
    detect = async () => {
      const w = video.videoWidth, h = video.videoHeight; if (!w) return null
      const s = Math.min(1, 640 / Math.max(w, h)); c.width = w * s; c.height = h * s
      ctx.drawImage(video, 0, 0, c.width, c.height)
      return jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'dontInvert' })?.data
    }
  }
  while (!stop) {
    const text = await detect().catch(() => null)
    const to = text && target(text)
    if (to) { close(); location.href = to; return }
    if (text) msg.textContent = 'Det där är ingen Quizahoy-kod. Rikta mot QR-koden på storbilden eller hos laget.'
    await new Promise(r => setTimeout(r, 200))
  }
}

// Bara våra egna koder: ?lag=… eller ?quiz=… (eller grundadressen, som är testquizet)
function target(text) {
  let u; try { u = new URL(text) } catch { return null }
  if (!/quiz|ahoy|vercel\.app|localhost/i.test(u.host) && u.host !== location.host) return null
  const lag = u.searchParams.get('lag'), quiz = u.searchParams.get('quiz'), fjarr = u.searchParams.get('fjarr')
  if (fjarr) return `/?fjarr=${encodeURIComponent(fjarr)}`
  if (lag) return `/?lag=${encodeURIComponent(lag)}`
  if (quiz) return `/?quiz=${encodeURIComponent(quiz)}`
  if (u.pathname === '/' && !u.search) return '/?quiz=test'
  return null
}
