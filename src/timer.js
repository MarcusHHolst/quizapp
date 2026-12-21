// Timern per fråga. Databasen bestämmer när tiden är slut; skärmarna räknar ner med databasens klocka
// så att storbilden, värdvyn och mobilerna visar samma sekund.
import { sb } from './supabase.js'

// Hämtar timrarna i quizets öppna rundor. Anropet låser också frågor vars tid redan har gått ut.
export async function fetchTimers(quizId) {
  const { data, error } = await sb.rpc('quiz_timers', { p_quiz: quizId })
  if (error || !data) return null
  return { list: data.list || [], off: Date.parse(data.now) - Date.now() }
}

// Läget för en timer: 'run' (går), 'pause', 'done' (tiden är ute) eller null (ingen timer)
export const timerState = t => !t ? null : t.done ? 'done' : t.ends ? 'run' : t.left != null ? 'pause' : null

// Sekunder kvar (med decimaler)
export function secsLeft(t, off = 0) {
  if (!t) return 0
  if (t.done) return 0
  if (t.ends) return Math.max(0, (Date.parse(t.ends) - (Date.now() + off)) / 1000)
  return Number(t.left || 0)
}

// 75 -> "1:15", 9 -> "0:09"
export function fmtSecs(s) {
  const n = Math.ceil(s)
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`
}

// Skeppsklockan: två slag, som en vaktklocka ombord. Ljudet räknas fram i webbläsaren, ingen fil behövs.
let ctx = null
export function unlockAudio() {
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)()
    if (ctx.state === 'suspended') ctx.resume()
  } catch {}
}
export function shipBell() {
  unlockAudio()
  if (!ctx) return false
  const strike = at => {
    // En klocka har deltoner som inte ligger jämnt, det är det som gör att den låter som metall
    const base = 784, parts = [[0.5, 0.25, 2.2], [1, 0.5, 1.8], [1.19, 0.22, 1.2], [1.5, 0.18, 1], [2, 0.3, 0.9], [2.51, 0.12, 0.6], [3.01, 0.08, 0.45]]
    const out = ctx.createGain(); out.gain.value = 0.35; out.connect(ctx.destination)
    for (const [ratio, vol, decay] of parts) {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.type = 'sine'; o.frequency.value = base * ratio
      g.gain.setValueAtTime(0, at)
      g.gain.linearRampToValueAtTime(vol, at + 0.004)
      g.gain.exponentialRampToValueAtTime(0.0001, at + decay)
      o.connect(g); g.connect(out); o.start(at); o.stop(at + decay + 0.05)
    }
  }
  const t = ctx.currentTime + 0.05
  strike(t); strike(t + 0.42)
  return ctx.state === 'running'
}

// Fanfar när ett lag tar jackpot på Kasta in: ta-ta-ta-taaa i mässing. Också den räknas fram i webbläsaren.
export function fanfare() {
  unlockAudio()
  if (!ctx) return false
  const out = ctx.createGain(); out.gain.value = 0.22; out.connect(ctx.destination)
  const note = (f, at, len) => {
    for (const det of [-6, 6]) {
      const o = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter()
      o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det
      lp.type = 'lowpass'; lp.frequency.setValueAtTime(900, at); lp.frequency.linearRampToValueAtTime(2600, at + 0.06)
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.5, at + 0.03)
      g.gain.setValueAtTime(0.5, at + len - 0.08); g.gain.exponentialRampToValueAtTime(0.0001, at + len + 0.25)
      o.connect(lp); lp.connect(g); g.connect(out); o.start(at); o.stop(at + len + 0.3)
    }
  }
  const t = ctx.currentTime + 0.05, G4 = 392, C5 = 523.25, E5 = 659.25, G5 = 783.99, C6 = 1046.5
  note(G4, t, 0.14); note(C5, t + 0.16, 0.14); note(E5, t + 0.32, 0.14); note(G5, t + 0.48, 0.34); note(E5, t + 0.86, 0.14); note(G5, t + 1.02, 0.14)
  note(C6, t + 1.18, 1.1); note(G5, t + 1.18, 1.1); note(E5, t + 1.18, 1.1)
  return ctx.state === 'running'
}
