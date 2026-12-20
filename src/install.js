// "Lägg till Quizahoy på hemskärmen": bara för lagen, och bara i webbläsaren (inte när appen redan är installerad).
// Android (Chrome m.fl.) har en egen installationsruta som vi kan visa med en knapp.
// iPhone saknar en sådan, så där visar vi hur man gör via Dela-knappen.
let deferred = null
let onReady = () => {}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; onReady() })
addEventListener('appinstalled', () => { deferred = null; document.getElementById('installcard')?.remove() })

const KEY = 'quizahoy-installera-inte'
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const iosSafari = () => ios() && !/crios|fxios|edgios|instagram|fban|fbav/i.test(navigator.userAgent)

export function installCard(box) {
  if (!box || standalone()) return
  try { if (localStorage.getItem(KEY)) return } catch {}
  const close = `<button class="link installx" data-x aria-label="Stäng">Inte nu</button>`
  const draw = () => {
    if (deferred) {
      box.innerHTML = `<div class="card installcard" id="installcard"><img src="/icon-192.png" alt="" width="44" height="44">
        <div><b>Lägg Quizahoy på hemskärmen</b><p class="mut">Då öppnas quizet som en app, i helskärm och svårare att råka stänga.</p>
        <button class="pri" data-go>📲 Lägg till</button>${close}</div></div>`
    } else if (iosSafari()) {
      box.innerHTML = `<div class="card installcard" id="installcard"><img src="/icon-192.png" alt="" width="44" height="44">
        <div><b>Lägg Quizahoy på hemskärmen</b><p class="mut">Då öppnas quizet som en app, i helskärm och svårare att råka stänga.</p>
        <ol class="installsteps"><li>Tryck på <b>Dela</b> <span class="ishare" aria-hidden="true">⬆︎</span> i Safari</li>
        <li>Välj <b>Lägg till på hemskärmen</b></li>
        <li>Öppna Quizahoy från hemskärmen och tryck på ditt namn, så är du tillbaka i laget</li></ol>${close}</div></div>`
    } else { box.innerHTML = ''; return }
    box.querySelector('[data-x]').onclick = () => { try { localStorage.setItem(KEY, '1') } catch {} ; box.innerHTML = '' }
    const go = box.querySelector('[data-go]')
    if (go) go.onclick = async () => { const d = deferred; deferred = null; d.prompt(); await d.userChoice.catch(() => {}); draw() }
  }
  onReady = draw
  draw()
}
