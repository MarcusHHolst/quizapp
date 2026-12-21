// Små hjälpfunktioner som både lagets vy och värdvyn använder
import { sb } from './supabase.js'
import { stripNo } from './numbers.js'

// Gör text ofarlig innan den sätts in i sidan
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

// Plocka ut den begripliga delen av ett felmeddelande
export const nice = e => (e?.message || 'Något gick fel').replace(/^.*?ERROR:\s*/, '')

// Kort meddelande längst ner på skärmen
let timer
export function toast(text) {
  let el = document.getElementById('toast')
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.append(el) }
  el.textContent = text
  el.classList.add('show')
  clearTimeout(timer)
  timer = setTimeout(() => el.classList.remove('show'), 3500)
}

// Kör ett anrop mot databasen och visa felet om det inte gick
export async function call(fn, args) {
  const { data, error } = await sb.rpc(fn, args)
  if (error) { toast(nice(error)); throw error }
  return data
}

// Frågans rubrik med nummer, t.ex. "Fråga 2 · Vem sjöng Euphoria?"
export const qlabel = q => `Fråga ${q.nr ?? q.position} · ${stripNo(q.label)}`

// En lätt vibb när man trycker på en viktig knapp. Fungerar på Android; iPhone tillåter inte vibration från webbsidor och gör då ingenting.
let lastVibe = 0
export function vibb() {
  const now = Date.now()
  if (now - lastVibe < 400) return   // en i taget, aldrig en hel serie
  lastVibe = now
  try { navigator.vibrate?.(15) } catch {}
}
