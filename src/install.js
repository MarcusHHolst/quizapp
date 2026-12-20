// "Lägg Quizahoy på hemskärmen": bara för lagen, och aldrig när appen redan körs från ikonen.
// Android (Chrome, Samsung Internet, Edge) har en egen installationsruta som en knapp kan öppna.
// iPhone låter inte en webbsida göra det, så där visar vi en guide med en pil mot Dela-knappen.
let deferred = null
const listeners = new Set()
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; listeners.forEach(f => f()) })
addEventListener('appinstalled', () => { deferred = null; mark(); listeners.forEach(f => f()) })

const SHOWN = 'quizahoy-hemskarm-visad'
const mark = () => { try { localStorage.setItem(SHOWN, '1') } catch {} }
const shownBefore = () => { try { return !!localStorage.getItem(SHOWN) } catch { return true } }

const ua = navigator.userAgent
export const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
const ios = () => /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const ipad = () => /ipad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const android = () => /android/i.test(ua)
// Inbyggda webbläsare i Instagram, Facebook, Messenger m.fl. kan inte lägga till på hemskärmen
const inApp = () => /instagram|fban|fbav|fb_iab|messenger|line\/|snapchat|tiktok/i.test(ua)
const iosOther = () => /crios|fxios|edgios/i.test(ua)

// Kan den här telefonen få Quizahoy på hemskärmen?
export const canInstall = () => !standalone() && (!!deferred || ios() || android())

// Knappen: Android får telefonens egen ruta, alla andra får guiden
export async function openInstall() {
  if (deferred) {
    const d = deferred; deferred = null
    d.prompt()
    const r = await d.userChoice.catch(() => null)
    if (r?.outcome === 'accepted') mark()
    listeners.forEach(f => f())
    return
  }
  guide()
}

function guide() {
  document.getElementById('instguide')?.remove()
  const el = document.createElement('div')
  el.id = 'instguide'
  let arrow = '', steps
  if (inApp()) {
    steps = `<li>Den här appen visar sidan i sin egen webbläsare. Tryck på <b>⋯</b> eller <b>⋮</b> och välj <b>Öppna i ${ios() ? 'Safari' : 'Chrome'}</b>.</li>
      <li>Tryck sedan på knappen <b>📲 Lägg Quizahoy på hemskärmen</b> igen.</li>`
  } else if (ios() && !iosOther()) {
    arrow = ipad() ? 'up' : 'down'
    steps = `<li>Tryck på <b>Dela</b> <span class="ishare">⬆︎</span> ${ipad() ? 'uppe till höger' : 'längst ner'} i Safari. Syns den inte, tryck först på <b>⋯</b>.</li>
      <li>Välj <b>Lägg till på hemskärmen</b>. Scrolla ner i listan om den inte syns.</li>
      <li>Tryck <b>Lägg till</b>. Öppna Quizahoy från hemskärmen och tryck på ditt namn, så är du tillbaka i laget.</li>`
  } else if (ios()) {
    arrow = 'upright'
    steps = `<li>Tryck på <b>Dela</b> <span class="ishare">⬆︎</span> vid adressfältet (eller i menyn <b>⋯</b>).</li>
      <li>Välj <b>Lägg till på hemskärmen</b>.</li>
      <li>Öppna Quizahoy från hemskärmen och tryck på ditt namn, så är du tillbaka i laget.</li>`
  } else {
    arrow = 'upright'
    steps = `<li>Tryck på menyn <b>⋮</b> uppe till höger.</li>
      <li>Välj <b>Installera app</b> eller <b>Lägg till på startskärmen</b>.</li>
      <li>Öppna Quizahoy från hemskärmen och tryck på ditt namn, så är du tillbaka i laget.</li>`
  }
  el.innerHTML = `<div class="igback" data-close></div>
    ${arrow ? `<div class="igarrow ${arrow}" aria-hidden="true">${arrow === 'down' ? '⬇' : '⬆'}</div>` : ''}
    <div class="igsheet ${arrow === 'down' ? 'bottom' : ''}" role="dialog" aria-label="Lägg Quizahoy på hemskärmen">
      <div class="ighead"><img src="/icon-192.png" alt="" width="40" height="40"><b>Lägg Quizahoy på hemskärmen</b></div>
      <ol class="installsteps">${steps}</ol>
      <button class="pri" data-close>Okej</button></div>`
  el.addEventListener('click', e => { if (e.target.closest('[data-close]')) { mark(); el.remove() } })
  document.body.append(el)
}

// Kortet som föreslår hemskärmen. Visas en gång per telefon, och bara när ok() säger att det passar
// (inte mitt i en öppen runda eller när timern går). Returnerar en funktion som ritar om kortet.
export function installCard(box, ok) {
  let showing = false
  const draw = () => {
    if (!box?.isConnected) return
    if (showing && (!ok() || standalone())) { box.innerHTML = ''; showing = false; return }
    if (showing || shownBefore() || !canInstall() || !ok()) return
    showing = true; mark()
    box.innerHTML = `<div class="card installcard" id="installcard"><img src="/icon-192.png" alt="" width="44" height="44">
      <div><b>Vill du ha Quizahoy som app?</b><p class="mut">Lägg den på hemskärmen, så öppnas quizet i helskärm och är svårare att råka stänga.</p>
      <button class="pri" data-go>📲 Lägg Quizahoy på hemskärmen</button><button class="link" data-x>Inte nu</button></div></div>`
    box.querySelector('[data-x]').onclick = () => { box.innerHTML = '' }
    box.querySelector('[data-go]').onclick = () => { box.innerHTML = ''; openInstall() }
  }
  listeners.add(draw)
  draw()
  return draw
}

// En liten knapp längst ner som alltid finns kvar för den som sa "Inte nu"
export function installLink(el) {
  if (!el) return
  const draw = () => { el.hidden = !canInstall() }
  el.onclick = openInstall
  listeners.add(draw); draw()
}
