// GIF-sökningen i redigeraren. GIF:arna kommer från Klipy (docs.klipy.com).
//
// Klipys regler styr hur det är byggt:
//   - filerna får inte sparas eller kopieras, så slajden får en länk och inget hamnar i biblioteket
//   - sökningen och filerna hämtas direkt från webbläsaren, och länkarna får inte ändras
//   - träffarna visas i den ordning de kommer, i en egen ruta där det står "Search KLIPY"
import { esc } from './ui.js'
import { ic, ib } from './icons.js'
import { sb } from './supabase.js'

const API = 'https://api.klipy.com/api/v1'
const PAUSE = 450           // sök när man har slutat skriva, så att sökningarna räcker (100 i timmen)
const HEAVY = 6 * 1024 ** 2 // större filer än så här väljs bara om det inte finns någon mindre

let key = null
async function getKey() {
  if (key) return key
  const { data: { session } } = await sb.auth.getSession()
  const r = await fetch('/api/gifnyckel', { headers: { authorization: `Bearer ${session?.access_token}` } })
  if (r.status === 404) throw new Error('GIF-sökningen är inte påslagen än. Nyckeln från Klipy saknas i Vercel.')
  if (r.status === 401 || r.status === 403) throw new Error('Du behöver vara inloggad som värd för att söka.')
  if (!r.ok) throw new Error('GIF-sökningen svarar inte just nu. Försök igen om en stund.')
  return key = (await r.json()).key
}

// En sida träffar. Utan sökord: det som är populärt just nu.
async function fetchPage(q, page, signal) {
  const p = new URLSearchParams({ ...(q ? { q } : {}), page, per_page: 24, content_filter: 'high' })   // slajderna visas för publik
  const r = await fetch(`${API}/${encodeURIComponent(await getKey())}/gifs/${q ? 'search' : 'trending'}?${p}`, { signal })
  if (r.status === 429) throw new Error('Det blev många sökningar på kort tid. Vänta en stund och försök igen.')
  if ([401, 403, 404].includes(r.status)) { key = null; throw new Error('Klipy godkänner inte nyckeln. Kolla att KLIPY_KEY är rätt i Vercel.') }
  const d = r.ok ? (await r.json()).data : null
  if (!Array.isArray(d?.data)) throw new Error('Klipy svarar inte just nu. Försök igen om en stund.')
  return { list: d.data, more: !!d.has_next }
}

const files = (g, sizes) => sizes.flatMap(s => ['webp', 'gif'].map(f => g.file?.[s]?.[f])).filter(f => /^https:\/\//.test(f?.url || ''))
const small = g => files(g, ['sm', 'xs', 'md', 'hd'])[0]
// Den skarpaste som inte är onödigt tung, för mobilerna laddar den också
const big = g => { const a = files(g, ['hd', 'md', 'sm']); return a.find(f => !(f.size > HEAVY)) || a.at(-1) }

// dlg: rutan att rita i.  onPick({ url, ratio }, mål)
export function createGifs({ dlg, onPick }) {
  const $ = q => dlg.querySelector(q)
  let target = null, q = '', page = 0, more = false, hits = [], busy = false, error = '', stop = null, timer = null

  function open(to) {
    target = to; q = ''
    dlg.innerHTML = `<div class="ro"><h2>Lägg till GIF</h2><span class="grow"></span>${ib('x', 'x', 'Stäng', { attr: 'data-g="close"' })}</div>
      <input id="gfind" type="search" placeholder="Search KLIPY" aria-label="Sök efter GIF:ar" autocomplete="off" maxlength="80">
      <div class="mlgrid ggrid" id="ggrid"></div>
      <p class="mut mlfoot">Powered by KLIPY. Engelska sökord ger ofta fler träffar. GIF:en hämtas från nätet och hamnar inte i biblioteket.</p>`
    dlg.showModal(); $('#gfind').focus()
    search('')
  }
  function search(text) {
    clearTimeout(timer); stop?.abort()
    q = text; page = 0; hits = []; more = false; busy = false
    load()
  }
  async function load() {
    if (busy) return
    busy = true; error = ''; draw()
    const mine = stop = new AbortController()
    try {
      const r = await fetchPage(q, page + 1, mine.signal); if (mine.signal.aborted) return
      page++; more = r.more; hits.push(...r.list.filter(g => small(g) && big(g)))
    } catch (e) {
      if (mine.signal.aborted) return
      error = e instanceof TypeError ? 'Ingen kontakt med nätet. Kolla wifi och försök igen.' : e.message
    }
    busy = false; draw()
  }
  function draw() {
    if (!dlg.open) return
    const g = $('#ggrid'), had = g.querySelectorAll('.gcard').length
    if (had > hits.length || !hits.length) g.innerHTML = ''
    g.querySelector('.gend')?.remove()
    // Bara de nya läggs till, så att de som redan rör sig inte börjar om
    g.insertAdjacentHTML('beforeend', hits.slice(g.querySelectorAll('.gcard').length).map((h, k) => {
      const f = small(h), i = g.querySelectorAll('.gcard').length + k
      return `<div class="mlcard"><button class="mlpick gcard" data-g="pick" data-i="${i}" aria-label="Använd ${esc(h.title || 'GIF')}"><img src="${esc(f.url)}" loading="lazy" draggable="false" alt=""></button></div>`
    }).join('') + `<p class="gend" role="status">${busy ? 'Hämtar GIF:ar…'
      : error ? `${esc(error)} <button class="sec small" data-g="again">Försök igen</button>`
      : !hits.length ? 'Inga träffar. Prova ett annat ord, gärna på engelska.'
      : more ? `<button class="sec" data-g="more">${ic('down')} Visa fler</button>` : ''}</p>`)
  }

  dlg.addEventListener('input', e => {
    if (e.target.id !== 'gfind') return
    clearTimeout(timer)
    const text = e.target.value.trim()
    if (text !== q) timer = setTimeout(() => search(text), PAUSE)
  })
  dlg.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'gfind') { const text = e.target.value.trim(); if (text !== q) search(text) } })
  dlg.addEventListener('click', e => {
    if (e.target === dlg) return dlg.close()
    const b = e.target.closest('[data-g]'); if (!b) return
    const a = b.dataset.g
    if (a === 'close') dlg.close()
    if (a === 'more' || a === 'again') load()
    if (a === 'pick') { const f = big(hits[+b.dataset.i]); dlg.close(); onPick({ url: f.url, ratio: f.width / f.height || 1.5 }, target) }
  })
  dlg.addEventListener('close', () => { clearTimeout(timer); stop?.abort() })
  return { open, get isOpen() { return dlg.open } }
}
