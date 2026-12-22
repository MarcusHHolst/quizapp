// Storbilden på rätt skärm i helskärm, och en dator som inte somnar mitt i quizet.
// Skärmvalet fungerar i Chrome och Edge. I andra webbläsare öppnas storbilden i ett vanligt fönster.

let popup = null
export const bigScreenOpen = () => !!popup && !popup.closed

// Öppna storbilden i ett eget fönster på den skärm du väljer (t.ex. projektorn)
export async function openBigScreen(url, pickEl) {
  const full = url + '&helskarm'
  if (!('getScreenDetails' in window)) return place(full, null)
  let det
  try { det = await window.getScreenDetails() } catch { return place(full, null) }   // nekat: öppna som vanligt
  const screens = det.screens
  if (screens.length < 2) return place(full, null)
  const label = (s, i) => `${s.label || `Skärm ${i + 1}`}${s === det.currentScreen ? ' (den här)' : ''} · ${s.width}×${s.height}`
  // Föreslå skärmen som inte är den här, oftast projektorn
  pickEl.innerHTML = `<div class="spick"><span class="mut">Vilken skärm ska storbilden visas på?</span>
    ${screens.map((s, i) => `<button class="${s !== det.currentScreen ? 'pri' : 'sec'} small" data-scr="${i}">${label(s, i).replace(/[&<>"']/g, '')}</button>`).join('')}
    <button class="link" data-scr="x">Avbryt</button></div>`
  pickEl.onclick = e => {
    const b = e.target.closest('[data-scr]'); if (!b) return
    pickEl.innerHTML = ''; pickEl.onclick = null
    if (b.dataset.scr !== 'x') place(full, screens[+b.dataset.scr])
  }
}

function place(url, s) {
  const feat = s ? `popup,left=${s.availLeft},top=${s.availTop},width=${s.availWidth},height=${s.availHeight}` : 'popup,width=1280,height=720'
  if (popup && !popup.closed) { try { popup.close() } catch {} }
  popup = window.open(url, 'storbild', feat)
  if (!popup) window.open(url, '_blank')   // popup-spärr: öppna i en ny flik i stället
  else popup.focus()                       // så att nästa tangent du trycker på går till storbilden
}

// Håll skärmen vaken så länge sidan är öppen och syns
export function keepAwake() {
  if (!('wakeLock' in navigator)) return
  let lock = null
  const take = async () => { if (document.visibilityState === 'visible' && !lock) { try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null }) } catch {} } }
  document.addEventListener('visibilitychange', take)
  take()
}

// I storbildsfönstret: helskärm med ett klick eller en tangent, dold muspekare och bläddring
export function bigScreenChrome() {
  keepAwake()
  let ask = new URLSearchParams(location.search).has('helskarm')
  // Liten knapp i hörnet, och en stor ruta när fönstret just har öppnats
  const hint = document.createElement('button')
  hint.className = 'fshint'; hint.textContent = '⛶ Helskärm'; hint.title = 'Esc stänger helskärmen'
  const askEl = document.createElement('div')
  askEl.className = 'fsask'
  askEl.innerHTML = `<p><b>Klicka var som helst eller tryck på en tangent</b><br>så fyller storbilden hela skärmen</p>
    <button class="sec" data-win>🪟 Visa i ett vanligt fönster i stället</button>
    <p class="fsnote">Bra om du bara har en skärm. Du kan dra och ändra storlek på fönstret, och gå till helskärm senare med knappen i hörnet.</p>`
  document.body.append(hint, askEl)
  const isFull = () => !!document.fullscreenElement
  let asking = false
  const goFull = () => {
    if (isFull() || asking || !document.documentElement.requestFullscreen) return
    asking = true
    document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {}).finally(() => { asking = false })
  }
  const update = () => {
    askEl.hidden = !ask || isFull()
    hint.hidden = ask || isFull()
  }
  hint.addEventListener('click', goFull)
  // Ett klick var som helst i fönstret räcker, utom på "vanligt fönster"
  document.addEventListener('pointerdown', e => {
    if (e.target.closest('[data-win]')) { ask = false; update(); return }
    if (ask) goFull()
  })
  // Efter helskärm och Esc: stanna i fönstret, fråga inte igen
  document.addEventListener('fullscreenchange', () => { if (!isFull()) ask = false; update() })
  update()

  document.addEventListener('keydown', e => {
    // Bläddra med piltangenterna eller klickern även när storbilden har fokus
    // Mellanslag trycker på den gula knappen i Kör quiz
    if (e.key === ' ' && window.opener && !(ask && !isFull())) { e.preventDefault(); if (!e.repeat) window.opener.postMessage({ type: 'storbild-steg' }, location.origin); return }
    const dir = ['ArrowRight', 'PageDown', ' '].includes(e.key) ? 1 : ['ArrowLeft', 'PageUp'].includes(e.key) ? -1 : 0
    if (dir && window.opener && !(ask && !isFull())) { e.preventDefault(); window.opener.postMessage({ type: 'storbild-nav', dir }, location.origin); return }
    if (ask && !isFull() && e.key === 'Escape') { ask = false; update(); return }   // Esc: visa utan helskärm
    if (ask && !isFull() && e.key !== 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); goFull() }
  })

  // Dölj muspekaren när den inte rörs
  let t
  const idle = () => { document.body.classList.remove('nocursor'); hint.classList.remove('idle'); clearTimeout(t); t = setTimeout(() => { document.body.classList.add('nocursor'); hint.classList.add('idle') }, 2000) }
  document.addEventListener('mousemove', idle)
  idle()
}
