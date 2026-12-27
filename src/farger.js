// Storbildens färger: skärmarna utanför presentationen (QR och lag, rundstatus, facit, ställning, prispall).
// Värdarna väljer bakgrund och framhävning, resten räknas ut här så att texten alltid går att läsa.
// Färgerna och de sparade temana är gemensamma för värdarna och alla quiz (supabase/migrations/051_storbildens_farger.sql).
// CSS:en använder variablerna --s… som står överst i style.css. Där ligger också Quizahoys egna färger.
import { sb } from './supabase.js'
import { esc, nice, toast } from './ui.js'
import { flagSVG } from './flag.js'

export const THEMES = [
  { name: 'Quizahoy', bg: '#6e0a1d', ac: '#ffcf33' }, { name: 'Neonrosa', bg: '#1b0b2e', ac: '#ff4fa3' },
  { name: 'Havsblå', bg: '#0b2a4a', ac: '#4fd1e0' }, { name: 'Ljus', bg: '#fff4e6', ac: '#c2185b' }]
const DARK = '#1a0d10', WHITE = '#ffffff'
const isHex = c => /^#[0-9a-f]{6}$/.test(c || '')
const same = (a, b) => a.bg === b.bg && a.ac === b.ac

const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
const lum = h => rgb(h).map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
// Kontrasten mellan två färger, 1–21. Stor text på storbilden behöver minst 3.
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const mix = (a, b, k) => '#' + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * k).toString(16).padStart(2, '0')).join('')
const inkOn = c => contrast(c, WHITE) >= contrast(c, DARK) ? WHITE : DARK
export const weak = c => contrast(c.ac, c.bg) < 3
export function clearer({ bg, ac }) {
  const to = inkOn(bg); let c = ac
  for (let k = 0.05; contrast(c, bg) < 3 && k <= 1; k += 0.05) c = mix(ac, to, k)
  return { bg, ac: c }
}

// Alla färger som storbilden behöver. Quizahoys egna står i style.css och ger null här.
export function palette({ bg, ac }) {
  if (same({ bg, ac }, THEMES[0])) return null
  const tx = inkOn(bg), light = tx === DARK
  return {
    '--sbg': bg, '--stx': tx, '--smut': mix(tx, bg, 0.18), '--sln': tx + '30', '--srow': tx + '14', '--srow2': tx + '10', '--sfade': tx + '22', '--sedge': tx + '99',
    '--sac': ac, '--son': inkOn(ac), '--sat': contrast(ac, bg) >= 3 ? ac : tx,   // framhävd text blir vanlig text om den inte syns
    '--sad': contrast(ac, DARK) >= 5 ? ac : WHITE,                               // framhävd text i de svarta, halvt genomskinliga rutorna ovanpå slajden
    '--sbet': WHITE,                                                             // insatsen i Satsa står på rader som blir gröna eller röda
    '--sfree': ac, '--sfreet': inkOn(ac), '--sshade': light ? '#0000' : '#0008',
    '--sentry': bg + 'd9', '--sentry2': mix(bg, light ? WHITE : '#000000', 0.4) + 'f2', '--sbonus': mix(bg, light ? WHITE : '#000000', 0.4) + 'f7'
  }
}
const css = c => Object.entries(palette(c) || {}).map(([k, v]) => `${k}:${v}`).join(';')
const VARS = Object.keys(palette(THEMES[1]))
export function paint(c) {
  const p = palette(c), st = document.documentElement.style
  for (const k of VARS) if (p) st.setProperty(k, p[k]); else st.removeProperty(k)
  document.body.classList.toggle('sljus', inkOn(c.bg) === DARK)
}

export async function fetchColors() {
  const { data, error } = await sb.from('screen_colors').select('bg, ac, themes').maybeSingle()
  return error || !data || !isHex(data.bg) || !isHex(data.ac) ? null : { ...data, themes: (data.themes || []).filter(t => isHex(t.bg) && isHex(t.ac)) }
}

// Storbilden: måla direkt med färgerna från förra gången, och hämta sedan de som gäller nu.
// Går det inte att hämta (inget nät) ligger färgerna kvar som de är.
export function screenColors() {
  const KEY = 'storbild-farger'
  let now = ''
  const use = c => { const k = c.bg + c.ac; if (k === now) return; now = k; paint(c) }
  try { const c = JSON.parse(localStorage.getItem(KEY)); if (isHex(c?.bg) && isHex(c.ac)) use(c) } catch {}
  const refresh = async () => { try { const c = await fetchColors(); if (c) { use(c); localStorage.setItem(KEY, JSON.stringify({ bg: c.bg, ac: c.ac })) } } catch {} }
  sb.channel('farger-storbild').on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'screen_colors' }, refresh).subscribe()
  return refresh
}

// Rutan i Kör quiz, öppnas från menyn
export function createColors({ quizId, ico }) {
  let c = null, dlg = null, msg = '', armed = '', wait = null, touched = 0   // c är null tills databasen har stöd för färgerna
  let sending = Promise.resolve()

  async function load() {
    const at = touched, n = await fetchColors().catch(() => null)
    if (!n || at !== touched) return   // en ändring härifrån är nyare än det som hämtades
    c = n; paint(c)
  }
  const send = (fn, args) => {
    const at = ++touched
    return sending = sending.then(async () => {
      const { error } = await sb.rpc(fn, { p_quiz: quizId, ...args })
      if (error) throw error
      if (at === touched) say(fn === 'screen_colors_set' ? 'Storbilden är uppdaterad' : fn === 'screen_theme_save' ? 'Temat är sparat' : 'Temat är borttaget')
    }).catch(async e => { say(`Det gick inte att spara: ${nice(e)}`); if (!dlg?.open) toast(msg); if (at === touched) { await load(); if (dlg?.open) draw() } })
  }
  const say = t => { msg = t; const el = dlg?.querySelector('.scmsg'); if (el) el.textContent = t }
  // Färgväljaren skickar många värden medan man drar. Storbilden får det sista.
  const apply = (n, ms = 0) => {
    touched++; Object.assign(c, n); paint(c); clearTimeout(wait)
    const go = () => { wait = null; send('screen_colors_set', { p_bg: c.bg, p_ac: c.ac }) }
    if (ms) wait = setTimeout(go, ms); else go()
  }

  const demo = [['Rosa Pantrarna', { c1: '#ff5c7a', c2: '#111111', p: 'kors' }, 3], ['ABBAsolut', { c1: '#1d3fa8', c2: '#ffcf33', p: 'kors' }, 2], ['Vinröda Viken', { c1: '#6e0a1d', c2: '#ffffff', p: 'kors' }, 1]]
  const sample = () => `<div class="scprev" style="${css(c)}" aria-hidden="true"><h4>Rundan pågår</h4><p>Så här blir texten</p>
    ${demo.map(([n, f, k]) => `<div>${flagSVG(f, n, 'fchip')}<b>${n}</b>${[0, 1, 2].map(i => `<i class="${i < k ? 'L' : ''}"></i>`).join('')}</div>`).join('')}
    <div class="scbar"><span></span></div></div>`
  const warn = () => weak(c) ? '<p>Framhävningen syns dåligt mot bakgrunden.</p><button class="ksec" data-sc="fix">Gör den tydligare</button>' : ''
  const row = (t, own) => `<li><button class="ksec" data-sc="use" data-bg="${t.bg}" data-ac="${t.ac}" aria-pressed="${same(t, c)}"><i style="background:${t.bg}"><i style="background:${t.ac}"></i></i>${esc(t.name)}</button>
    ${own ? `<button class="${armed === t.name ? 'veto' : 'kic'}" data-sc="del" data-name="${esc(t.name)}" aria-label="Ta bort temat ${esc(t.name)}">${armed === t.name ? 'Ta bort?' : ico('x')}</button>` : ''}</li>`
  const list = () => THEMES.map(t => row(t)).join('') + c.themes.map(t => row(t, true)).join('')
  function draw() {
    const name = dlg.querySelector('#scname')?.value || '', f = document.activeElement, back = dlg.contains(f) && f.dataset.sc ? `[data-sc="${f.dataset.sc}"]${f.dataset.bg ? `[data-bg="${f.dataset.bg}"][data-ac="${f.dataset.ac}"]` : ''}` : ''
    dlg.innerHTML = `<div class="kdh"><h2>Storbildens färger</h2><button class="kic" data-sc="shut" aria-label="Stäng rutan">${ico('x')}</button></div>
      <p class="mut">Gäller QR och lag, rundstatus, facit, ställning och prispall, i alla quiz. Slajderna och lagens mobiler ändras inte.</p>
      <div id="scp">${sample()}</div>
      <ul class="scthemes">${list()}</ul>
      <label class="kline"><span>Bakgrund</span><input type="color" id="scbg" value="${c.bg}"></label>
      <label class="kline"><span>Framhävning<small>Staplar, prickar, facit och rutor</small></span><input type="color" id="scac" value="${c.ac}"></label>
      <div class="scwarn" role="status">${warn()}</div>
      <form class="scsave"><input id="scname" maxlength="24" autocomplete="off" placeholder="Till exempel SingSing" aria-label="Namn på temat" value="${esc(name)}"><button class="ksec">Spara som tema</button></form>
      <p class="scmsg mut" role="status">${esc(msg)}</p>`
    if (back) dlg.querySelector(back)?.focus()
  }
  async function open() {
    if (!dlg) {
      dlg = document.createElement('dialog'); dlg.id = 'scdlg'; document.body.append(dlg)
      dlg.addEventListener('click', onClick)
      dlg.addEventListener('submit', onSave)
      dlg.addEventListener('input', e => {
        const k = { scbg: 'bg', scac: 'ac' }[e.target.id]; if (!k || !isHex(e.target.value)) return
        apply({ [k]: e.target.value }, 300)
        // Bara det runt omkring ritas om, annars stängs färgväljaren
        dlg.querySelector('#scp').innerHTML = sample(); dlg.querySelector('.scwarn').innerHTML = warn(); dlg.querySelector('.scthemes').innerHTML = list()
      })
      dlg.addEventListener('close', () => { armed = '' })
    }
    if (!wait) { await sending; await load() }   // den andra värden kan ha ändrat något
    msg = ''; draw(); if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0
  }
  function onClick(e) {
    if (e.target === dlg) return dlg.close()
    const b = e.target.closest('[data-sc]'); if (!b) return
    const a = b.dataset.sc
    if (a === 'shut') return dlg.close()
    if (a === 'del') {
      const n = b.dataset.name
      if (armed !== n) { armed = n; draw(); setTimeout(() => { if (armed === n) { armed = ''; if (dlg.open) draw() } }, 4000); return }
      if (e.detail > 1) return   // ett dubbeltryck är inte ett ja
      armed = ''; c.themes = c.themes.filter(t => t.name !== n); send('screen_theme_delete', { p_name: n })
    }
    if (a === 'use') { armed = ''; apply({ bg: b.dataset.bg, ac: b.dataset.ac }) }
    if (a === 'fix') apply(clearer(c))
    draw()
  }
  function onSave(e) {
    e.preventDefault()
    const i = dlg.querySelector('#scname'), name = i.value.trim(), low = name.toLowerCase()
    if (!name) { say('Skriv ett namn på temat först.'); i.focus(); return }
    if (THEMES.some(t => t.name.toLowerCase() === low)) { say(`${name} finns redan. Välj ett annat namn.`); i.focus(); return }
    const t = { name, bg: c.bg, ac: c.ac }, at = c.themes.findIndex(x => x.name.toLowerCase() === low)
    if (at < 0) c.themes.push(t); else c.themes[at] = t
    i.value = ''; send('screen_theme_save', { p_name: name, p_bg: t.bg, p_ac: t.ac }); draw()
  }
  return { load, open, get ready() { return !!c } }
}
