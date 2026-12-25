// Säkerhetskopian av quizen: frågor, facit, slajder och anteckningar, men inga lag, namn eller svar.
// Kopian tas av värdens webbläsare och läggs i samma privata lager hos Cloudflare som ljud och video
// (cloudflare/media-worker.js). Quizen ändras bara när en värd är inne, så det räcker att kopiera då, och
// ingen hemlig nyckel behöver ligga någonstans. En kopia per dag: dagens byts ut när något har ändrats.
import { sb } from './supabase.js'
import { r2 } from './media.js'

const LAST = 'quizahoy-kopia'   // { day, sum, at } i localStorage: vad den här webbläsaren sparade senast
const pad = n => String(n).padStart(2, '0')
const dayOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data }
const sumOf = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('')
const last = () => { try { return JSON.parse(localStorage.getItem(LAST)) || {} } catch { return {} } }

// Spara en kopia om något har ändrats. Ger { at } eller { error }, och kastar aldrig: kopian får inte störa arbetet.
let running = null
export function backup() {
  return running ||= (async () => {
    try {
      const all = await rpc('quiz_copies'), sum = await sumOf(JSON.stringify(all.quizzes)), day = dayOf(new Date()), was = last()
      if (!all.quizzes.length) return { at: was.at }   // en tom lista ska aldrig ersätta en riktig kopia
      if (was.day === day && was.sum === sum) return { at: was.at }
      await r2('PUT', `/kopior/${day}`, all)
      const at = new Date().toISOString()
      try { localStorage.setItem(LAST, JSON.stringify({ day, sum, at })) } catch {}
      return { at }
    } catch (error) { console.warn('Säkerhetskopian sparades inte:', error); return { error } }
    finally { running = null }
  })()
}
// Medan man bygger ett quiz: en kopia var tjugonde minut, om något har ändrats
export const keepBackingUp = () => setInterval(backup, 20 * 60e3)

export const listCopies = async () => (await r2('GET', '/kopior')).copies
export const getCopy = day => r2('GET', `/kopior/${day}`)
export const restoreCopy = (copy, title) => rpc('copy_restore', { p_copy: copy, p_title: title })
export const listTrash = () => rpc('trash_list')
export const restoreTrash = id => rpc('trash_restore', { p_quiz: id })
