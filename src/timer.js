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

// Lagens egna ljud när kaptenen drar i spaken (snabbhetsfrågan). Också de räknas fram i webbläsaren.
// Ordningen är densamma som SOUND_NAMES i buzz.js.
export function teamSound(i) {
  unlockAudio()
  if (!ctx) return false
  const out = ctx.createGain(); out.gain.value = 0.4; out.connect(ctx.destination)
  const t = ctx.currentTime + 0.03
  const noise = len => {
    const b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * len), ctx.sampleRate), d = b.getChannelData(0)
    for (let k = 0; k < d.length; k++) d[k] = Math.random() * 2 - 1
    const s = ctx.createBufferSource(); s.buffer = b; return s
  }
  const tone = (type, f, at, len, vol = 0.5, f2 = null) => {
    const o = ctx.createOscillator(), g = ctx.createGain()
    o.type = type; o.frequency.setValueAtTime(f, at); if (f2) o.frequency.exponentialRampToValueAtTime(f2, at + len)
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.02)
    g.gain.setValueAtTime(vol, at + Math.max(0.02, len - 0.1)); g.gain.exponentialRampToValueAtTime(0.0001, at + len + 0.15)
    o.connect(g); g.connect(out); o.start(at); o.stop(at + len + 0.2)
    return o
  }
  switch (((i % 8) + 8) % 8) {
    case 0: {   // Kanonskott: ett dovt brak och ett mullrande eko
      const n = noise(1.6), lp = ctx.createBiquadFilter(), g = ctx.createGain()
      lp.type = 'lowpass'; lp.frequency.setValueAtTime(1400, t); lp.frequency.exponentialRampToValueAtTime(90, t + 1.2)
      g.gain.setValueAtTime(1.4, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5)
      n.connect(lp); lp.connect(g); g.connect(out); n.start(t)
      tone('sine', 120, t, 0.5, 0.9, 38)
      break
    }
    case 1:     // Mistlur: två djupa, långa tutor
      for (const [at, f] of [[0, 110], [0.9, 98]]) { tone('sawtooth', f, t + at, 0.75, 0.35); tone('square', f / 2, t + at, 0.75, 0.15) }
      break
    case 2: {   // Skeppsklocka: tre snabba slag
      const strike = at => [[1, 0.5, 1.4], [2, 0.3, 0.8], [2.51, 0.15, 0.5], [3.01, 0.1, 0.35]].forEach(([r, v, d]) => {
        const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.value = 880 * r
        g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(v, at + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, at + d)
        o.connect(g); g.connect(out); o.start(at); o.stop(at + d + 0.05) })
      strike(t); strike(t + 0.22); strike(t + 0.44)
      break
    }
    case 3:     // Båtsmanspipa: en vissling som stiger, håller och faller
      { const o = tone('sine', 1500, t, 1.1, 0.35); o.frequency.linearRampToValueAtTime(2600, t + 0.25); o.frequency.setValueAtTime(2600, t + 0.8); o.frequency.linearRampToValueAtTime(1700, t + 1.1)
        const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 14; lg.gain.value = 40; lfo.connect(lg); lg.connect(o.frequency); lfo.start(t); lfo.stop(t + 1.3) }
      break
    case 4:     // Gonggong: en stor metallisk klang
      for (const [r, v] of [[1, 0.5], [1.48, 0.3], [2.03, 0.2], [2.71, 0.12]]) {
        const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(140 * r, t); o.frequency.linearRampToValueAtTime(134 * r, t + 2)
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4)
        o.connect(g); g.connect(out); o.start(t); o.stop(t + 2.5)
      }
      break
    case 5:     // Trumpetstöt: ta-da-daaa
      for (const [at, f, len] of [[0, 523.25, 0.12], [0.14, 659.25, 0.12], [0.28, 783.99, 0.6]]) { tone('sawtooth', f, t + at, len, 0.25); tone('sawtooth', f * 1.004, t + at, len, 0.2) }
      break
    case 6: {   // Ångvissla: ett gällt tjut med fräs
      tone('triangle', 740, t, 0.9, 0.3); tone('triangle', 932, t, 0.9, 0.25)
      const n = noise(1), bp = ctx.createBiquadFilter(), g = ctx.createGain()
      bp.type = 'bandpass'; bp.frequency.value = 3000; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 1)
      n.connect(bp); bp.connect(g); g.connect(out); n.start(t)
      break
    }
    default:    // Trumma: tre snabba slag på en stor trumma
      for (const at of [0, 0.16, 0.32]) tone('sine', 160, t + at, 0.18, 0.9, 50)
  }
  return ctx.state === 'running'
}

// Snurrhjulet: ett kort knäpp när en av rattens handtag passerar pilen. I början går det så fort att bara vissa hörs.
let clickAt = 0
export function wheelTick() {
  unlockAudio()
  if (!ctx) return false
  const t = ctx.currentTime; if (t - clickAt < 0.038 && t >= clickAt) return ctx.state === 'running'
  clickAt = t
  for (const [type, f, len, vol] of [['square', 1500, 0.035, 0.16], ['triangle', 420, 0.05, 0.22]]) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.value = f
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + len)
    o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + len)
  }
  return ctx.state === 'running'
}

// Fel svar på snabbhetsfrågan: en kort, dov surr-ton
export function wrongBuzz() {
  unlockAudio()
  if (!ctx) return false
  const out = ctx.createGain(); out.gain.value = 0.25; out.connect(ctx.destination)
  const t = ctx.currentTime + 0.03
  for (const [at, f] of [[0, 196], [0.22, 147]]) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'square'; o.frequency.value = f
    g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(0.5, t + at + 0.02); g.gain.setValueAtTime(0.5, t + at + 0.18); g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.3)
    o.connect(g); g.connect(out); o.start(t + at); o.stop(t + at + 0.35)
  }
  return ctx.state === 'running'
}
