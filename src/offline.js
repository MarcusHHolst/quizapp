// Ljud och video laddas ner till datorn i förväg, så att quizet inte hänger på lokalens wifi.
// Filerna sparas i webbläsarens egen lagring (Cache Storage). De ligger kvar när sidan laddas om eller datorn
// stängs av, och delas av Kör quiz och storbilden så länge båda är öppna i samma webbläsare.
import { esc } from './ui.js'
import { preload } from './slides.js'

const STORE = 'quizahoy-media', USED = 'nedladdat'   // USED: när varje fil användes senast, i localStorage
const KEEP = 60 * 24 * 3600e3   // filer som inte har använts på två månader städas bort
const STALL = 30000             // kommer inget på så här länge räknas hämtningen som avbruten
const PAUSES = [1000, 4000]     // väntan mellan försöken

const open = () => 'caches' in window ? caches.open(STORE).catch(() => null) : null
const readUsed = () => { try { return JSON.parse(localStorage.getItem(USED)) || {} } catch { return {} } }
const touch = urls => { try { const u = readUsed(); urls.forEach(x => { u[x] = Date.now() }); localStorage.setItem(USED, JSON.stringify(u)) } catch {} }

// Filen som redan ligger på datorn, eller null
export async function savedFile(url) {
  try { const r = await (await open())?.match(url); return r ? await r.blob() : null } catch { return null }
}

// Hur långt varje hämtning har kommit. Skickas mellan fönstren, eftersom bara ett av dem hämtar en fil.
const watchers = new Set(), wire = 'BroadcastChannel' in window ? new BroadcastChannel('quizahoy-hamtar') : null
const tell = m => watchers.forEach(f => f(m))
if (wire) wire.onmessage = e => tell(e.data)
let told = 0
function report(url, got, total) {
  if (Date.now() - told < 200) return
  told = Date.now(); const m = { url, got, total }; tell(m); wire?.postMessage(m)
}

async function download(url) {
  const stop = new AbortController(); let t
  const alive = () => { clearTimeout(t); t = setTimeout(() => stop.abort(), STALL) }
  alive()
  try {
    const r = await fetch(url, { signal: stop.signal, cache: 'no-store' })
    if (!r.ok) throw Object.assign(new Error(`Svar ${r.status}`), { gone: r.status === 404 })
    const total = Number(r.headers.get('content-length')) || 0, type = r.headers.get('content-type') || '', parts = [], reader = r.body.getReader()
    let got = 0
    for (;;) {
      const { done, value } = await reader.read(); if (done) break
      parts.push(value); got += value.length; alive(); report(url, got, total)
    }
    if (total && got !== total) throw new Error('Filen kom inte hel')
    return new Blob(parts, { type })
  } finally { clearTimeout(t) }
}

async function save(url, blob) {
  const c = await open(); if (!c) return
  const put = () => c.put(url, new Response(blob, { headers: { 'content-type': blob.type, 'content-length': String(blob.size) } }))
  try { await put() } catch {
    // Fullt: ta bort det som inte hör till kvällens quiz och försök en gång till
    try { await tidy(0); await put() } catch {}
  }
}
// Ta bort filer som inte har använts på länge. Kvällens filer rörs aldrig.
let tonight = new Set()
async function tidy(keep = KEEP) {
  const c = await open(); if (!c) return
  const used = readUsed()
  for (const r of await c.keys()) if (!tonight.has(r.url) && Date.now() - (used[r.url] || 0) > keep) { await c.delete(r); delete used[r.url] }
  try { localStorage.setItem(USED, JSON.stringify(used)) } catch {}
}

// Högst två filer åt gången, i den ordning de efterfrågades
let running = 0
const line = [], busy = new Map()
async function turn(f) {
  if (running >= 2) await new Promise(ok => line.push(ok)); else running++
  try { return await f() } finally { const next = line.shift(); if (next) next(); else running-- }
}

// Filen som blob: från datorn om den finns där, annars hämtas och sparas den. Kastar ett fel om det inte går.
export async function getFile(url) {
  const have = await savedFile(url); if (have) return have
  if (!busy.has(url)) busy.set(url, turn(async () => {
    const work = async () => {
      for (let i = 0; ; i++) {
        const have = await savedFile(url); if (have) return have   // det andra fönstret hann före
        try { const b = await download(url); await save(url, b); return b }
        catch (e) { if (e.gone || i >= PAUSES.length) throw e; await new Promise(ok => setTimeout(ok, PAUSES[i])) }
      }
    }
    return navigator.locks ? navigator.locks.request(`hamta:${url}`, work) : work()
  }).finally(() => busy.delete(url)))
  return busy.get(url)
}

// ---------- Rutan i Kör quiz ----------
// set([{ url, name }], antal videor från nätet, adresser till GIF:ar) hämtar allt som saknas och visar hur långt det har kommit.
export function createDownloads() {
  const panel = document.createElement('div'), items = new Map()   // url -> { name, state: 'load'|'ready'|'error', part }
  panel.className = 'kdown'
  let embeds = 0, asked = false, gifs = [], gifsOk = 0
  async function warm() {
    const mine = gifs, all = await Promise.all(preload(mine))
    if (mine === gifs) { gifsOk = all.filter(Boolean).length; draw() }
  }
  async function get(url, it) {
    it.state = 'load'; it.part = 0; draw()
    try { await getFile(url); it.state = 'ready' } catch { it.state = 'error' }
    draw()
  }
  function set(list, links = 0, gifList = []) {
    embeds = links
    if (gifList.join() !== gifs.join()) { gifs = gifList; gifsOk = 0 }
    if (gifsOk < gifs.length) warm()
    const urls = new Set(list.map(x => x.url))
    for (const u of items.keys()) if (!urls.has(u)) items.delete(u)
    tonight = urls; touch(urls)
    for (const { url, name } of list) {
      const old = items.get(url)
      if (old) { old.name = name; if (old.state === 'error') get(url, old) } else { const it = { name }; items.set(url, it); get(url, it) }
    }
    if (!asked && urls.size) { asked = true; navigator.storage?.persist?.().catch(() => {}); tidy().catch(() => {}) }   // be webbläsaren att inte städa bort filerna
    draw()
  }
  const retry = () => { items.forEach((it, url) => { if (it.state === 'error') get(url, it) }); if (gifsOk < gifs.length) warm() }
  function draw() {
    const all = [...items.values()], n = all.length, done = all.filter(x => x.state === 'ready').length, bad = all.filter(x => x.state === 'error'), now = all.filter(x => x.state === 'load')
    const net = (embeds ? `<p class="mut">${embeds === 1 ? 'En video från YouTube eller Vimeo spelas' : `${embeds} videor från YouTube eller Vimeo spelas`} från nätet och behöver wifi.</p>` : '')
      + (!gifs.length ? '' : gifsOk < gifs.length ? `<p class="mut">${gifsOk} av ${gifs.length} GIF:ar är laddade.</p>`
        : `<p class="mut">✓ ${gifs.length === 1 ? 'GIF:en är laddad' : `Alla ${gifs.length} GIF:ar är laddade`}. Ladda inte om sidan utan wifi, för GIF:ar får inte sparas på datorn.</p>`)
    const at = now.find(x => x.part) || now[0]
    panel.innerHTML = !n ? net
      : now.length ? `<p><b>Laddar ner ljud och video till datorn</b></p><progress max="${n}" value="${done + now.reduce((s, x) => s + (x.part || 0), 0)}" aria-label="Nedladdat"></progress>
        <p class="mut">${done} av ${n} klara. ${esc(at.name)}${at.part ? ` ${Math.round(at.part * 100)} %` : ''}</p><p class="mut">Vänta gärna med att börja tills allt är klart.</p>`
      : bad.length ? `<p class="kbad"><b>${bad.length === 1 ? 'En fil' : `${bad.length} filer`} gick inte att ladda ner</b></p><p class="mut">${bad.map(x => esc(x.name)).join(', ')}. Spelas från nätet om det går.</p><button class="sec small" data-dl="retry">Försök igen</button>`
      : `<p class="kok"><b>✓ ${n === 1 ? 'Ljud- eller videofilen är nedladdad' : `Alla ${n} ljud- och videofiler är nedladdade`}</b></p><p class="mut">De spelas från datorn, även om wifit krånglar.</p>`
    if (n) panel.innerHTML += net
  }
  watchers.add(m => { const it = items.get(m.url); if (it?.state === 'load' && m.total) { it.part = m.got / m.total; draw() } })
  panel.addEventListener('click', e => { if (e.target.closest('[data-dl]')) retry() })
  addEventListener('online', retry)
  return { panel, set }
}
