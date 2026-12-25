// Quizahoy. Adresserna:
//   /                 -> skapa ett lag i testquizet
//   /?quiz=KOD        -> skapa ett lag i quizet med den koden
//   /?lag=KOD         -> gå med i ett lag (dit lagets QR-kod pekar). Lagets medlemmar har alltid den här adressen.
//   /?quiz=KOD&be=LAG -> be om att få gå med i laget (från listan över lagen)
//   /?vard            -> värdvyn för Marcus och Simon
//   /?storbild        -> storbilden som publiken ser
//   /?fjarr=KOD       -> koppla en platta eller mobil så att den kan styra Kör quiz (värdarna)
//   /?kamera=KOD      -> en telefon skickar sin kamerabild till storbilden
//   /?uppgifter       -> vad vi sparar om deltagarna, och hur länge
//   /?app             -> hemskärmsikonen: laget ikväll, annars kvällens quiz, skanna QR eller skriv kod
import { configured } from './supabase.js'
import { esc, nice } from './ui.js'
import './install.js'   // fångar Androids "lägg till på hemskärmen" tidigt
import './style.css'

// iPhone visar tryckeffekten (:active) på knappar först när sidan lyssnar på pekningar
document.addEventListener('touchstart', () => {}, { passive: true })

const app = document.getElementById('app')
const params = new URLSearchParams(location.search)
// Utan kod i adressen (t.ex. appen på hemskärmen): använd kvällens lag som telefonen kommer ihåg
let saved = null
try { const s = JSON.parse(localStorage.getItem('quizahoy-lag')); if (s && Date.now() - s.at < 12 * 3600e3) saved = s } catch {}
const plain = !['quiz', 'lag', 'vard', 'storbild', 'kamera', 'fjarr', 'uppgifter'].some(k => params.has(k))
const quizCode = params.get('quiz') || (plain && saved?.quiz) || 'test'
const teamCode = params.get('lag') || (plain && saved?.lag) || null

async function start() {
  if (params.has('uppgifter')) {
    const { privacyPage } = await import('./uppgifter.js')
    return privacyPage(app)
  }
  if (!configured) {
    app.innerHTML = `<h1>Nästan klart</h1><p>Appen hittar inte Supabase. Lägg in <b>VITE_SUPABASE_URL</b> och <b>VITE_SUPABASE_KEY</b> i Vercel och publicera igen.</p>`
    return
  }
  try {
    if (params.has('kamera')) {
      const { cameraPage } = await import('./camera.js')
      await cameraPage(app, quizCode, params.get('kamera'))
    } else if (params.has('fjarr')) {
      const { pairPage } = await import('./control.js')
      await pairPage(app, params.get('fjarr'))
    } else if (params.has('storbild')) {
      const { bigScreen } = await import('./storbild.js')
      await bigScreen(app, quizCode)
    } else if (params.has('vard')) {
      document.body.classList.add('wide')
      const { hostApp } = await import('./host.js')
      await hostApp(app, quizCode)
    } else if (params.has('app') && !saved) {
      // En kopplad platta med ikonen på hemskärmen går direkt till Kör quiz
      let f = null
      try { f = JSON.parse(localStorage.getItem('quizahoy-fjarr')) } catch {}
      if (f?.until > Date.now()) { location.replace(`/?vard&quiz=${encodeURIComponent(f.quiz)}`); return }
      const { startPage } = await import('./start.js')
      await startPage(app)
    } else {
      const { teamApp } = await import('./team.js')
      await teamApp(app, quizCode, teamCode)
    }
  } catch (e) {
    console.error(e)
    app.innerHTML = `<h1>Hoppsan</h1><p class="err">${esc(nice(e))}</p><p>Ladda om sidan och försök igen.</p>`
  }
}

start()
