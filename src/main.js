// Quizappen. Adresserna:
//   /                 -> skapa ett lag i testquizet
//   /?quiz=KOD        -> skapa ett lag i quizet med den koden
//   /?lag=KOD         -> gå med i ett lag (dit lagets QR-kod pekar)
//   /?vard            -> värdvyn för Marcus och Simon
//   /?storbild        -> storbilden som publiken ser
//   /?kamera=KOD      -> en telefon skickar sin kamerabild till storbilden
import { configured } from './supabase.js'
import { esc, nice } from './ui.js'
import './style.css'

const app = document.getElementById('app')
const params = new URLSearchParams(location.search)
const quizCode = params.get('quiz') || 'test'

async function start() {
  if (!configured) {
    app.innerHTML = `<h1>Nästan klart</h1><p>Appen hittar inte Supabase. Lägg in <b>VITE_SUPABASE_URL</b> och <b>VITE_SUPABASE_KEY</b> i Vercel och publicera igen.</p>`
    return
  }
  try {
    if (params.has('kamera')) {
      const { cameraPage } = await import('./camera.js')
      await cameraPage(app, quizCode, params.get('kamera'))
    } else if (params.has('storbild')) {
      const { bigScreen } = await import('./storbild.js')
      await bigScreen(app, quizCode)
    } else if (params.has('vard')) {
      document.body.classList.add('wide')
      const { hostApp } = await import('./host.js')
      await hostApp(app, quizCode)
    } else {
      const { teamApp } = await import('./team.js')
      await teamApp(app, quizCode, params.get('lag'))
    }
  } catch (e) {
    console.error(e)
    app.innerHTML = `<h1>Hoppsan</h1><p class="err">${esc(nice(e))}</p><p>Ladda om sidan och försök igen.</p>`
  }
}

start()
