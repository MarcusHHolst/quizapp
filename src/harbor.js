// Hamnen på storbilden: lagens hissade flaggor guppar i bakgrunden medan lagen ansluter.
// När ett lag hissar sin flagga sveper den in stort mitt på skärmen med lagnamnet,
// och glider sedan ut till sin plats i hamnen.
import { esc } from './ui.js'
import { flagSVG } from './flag.js'

export function createHarbor() {
  const box = document.createElement('div'); box.id = 'harbor'; box.hidden = true
  document.body.append(box)
  const items = new Map()        // lagnamn -> element i hamnen
  const seen = new Set()         // lag som redan har gjort sin entré
  const queue = []
  let first = true, playing = false, shown = false

  // teams: [{ name, flag, ready }] i den ordning lagen skapades. on = storbilden visar lobbyn.
  function update(teams, on) {
    shown = on; box.hidden = !on
    const ready = teams.filter(t => t.ready)
    // Ta bort lag som inte längre är redo (värden låste upp) eller som har tagits bort
    for (const [name, el] of items) if (!ready.some(t => t.name === name)) { el.remove(); items.delete(name); seen.delete(name) }
    for (const t of ready) {
      let el = items.get(t.name)
      const svg = flagSVG(t.flag, t.name, 'fharbor wave')
      if (!el) {
        el = document.createElement('div'); el.className = 'hflag'
        el.style.setProperty('--dl', `${-Math.random() * 6}s`); el.style.setProperty('--du', `${6 + Math.random() * 3}s`)
        el.innerHTML = `<div class="hfi">${svg}</div><b>${esc(t.name)}</b>`
        el.dataset.svg = svg
        box.append(el); items.set(t.name, el)
        // Första gången storbilden laddas har flaggorna redan gjort sin entré
        if (!first && !seen.has(t.name)) { el.classList.add('waiting'); queue.push(t) }
        seen.add(t.name)
      } else if (el.dataset.svg !== svg) { el.dataset.svg = svg; el.querySelector('.hfi').innerHTML = svg }
    }
    // Ordningen i hamnen följer ordningen lagen skapades i
    ready.forEach(t => box.append(items.get(t.name)))
    layout()
    first = false
    if (on) next()
  }

  // Lagen sprids ut i nedre delen av skärmen, till vänster om QR-koden
  function layout() {
    const els = [...items.values()], n = els.length; if (!n) return
    const cols = n <= 4 ? n : Math.ceil(n / 2), rows = Math.ceil(n / cols)
    const W = 60, H = 42, x0 = 4, y0 = 52                 // procent av skärmen
    const w = Math.min(17, (W / cols) * 0.78)             // flaggans bredd i vw
    box.style.setProperty('--fw', `${w}vw`)
    els.forEach((el, i) => {
      const r = Math.floor(i / cols), c = i % cols, inRow = Math.min(cols, n - r * cols)
      const cw = W / inRow
      el.style.left = `${x0 + c * cw + cw / 2}vw`
      el.style.top = `${y0 + (r + 0.5) * (H / rows) - (rows > 1 ? 0 : 4)}vh`
    })
  }

  // Entrén: en flagga i taget
  function next() {
    if (playing || !queue.length || !shown) return
    const t = queue.shift(), slot = items.get(t.name)
    if (!slot) return next()
    playing = true
    const ov = document.createElement('div'); ov.className = 'fentry'
    ov.innerHTML = `<div class="fefl">${flagSVG(t.flag, t.name, 'fentryflag wave')}</div><p class="fetxt"><b>${esc(t.name)}</b> har hissat flaggan!</p>`
    document.body.append(ov)
    const fl = ov.querySelector('.fefl')
    setTimeout(() => {
      // Glid ut till platsen i hamnen
      const a = fl.getBoundingClientRect(), b = slot.querySelector('.hfi').getBoundingClientRect()
      ov.classList.add('leave')
      fl.style.transform = `translate(${b.left + b.width / 2 - (a.left + a.width / 2)}px, ${b.top + b.height / 2 - (a.top + a.height / 2)}px) scale(${b.width / a.width})`
      setTimeout(() => { slot.classList.remove('waiting'); ov.remove(); playing = false; next() }, 1000)
    }, 3600)
  }
  addEventListener('resize', layout)
  return { update }
}
