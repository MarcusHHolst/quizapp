// Casta storbilden till en tv (Google Cast/Chromecast). Bara Chrome på datorn kan det, och det är tänkt för hemmaquiz.
//
// Chrome öppnar storbilden i en dold flik på den här datorn och skickar bilden och ljudet till tv:n.
// Den fliken är helt frånkopplad från våra andra fönster: ingen gemensam lagring och ingen som kan klicka i den.
// Den hämtar läget från databasen som vanligt. Ljudfilerna, som annars spelas från Kör quiz, får den via
// förbindelsen här (se setOut i audio.js), så att de också hörs ur tv:n.
import { getFile } from './offline.js'

export const canCast = 'PresentationRequest' in window

// ---------- Kör quiz ----------
export function createCaster({ url, key, onChange, onLost, onMessage }) {
  let req = null, conn = null, busy = false
  const saved = `cast-${key}`
  const request = () => req ||= new PresentationRequest([new URL(url, location.href).href])
  function use(c) {
    let lost = false
    const up = () => {
      if (conn === c) return
      conn = c; busy = false; sessionStorage.setItem(saved, c.id); onChange()
    }
    const down = () => {
      if (lost) return
      lost = true; busy = false
      if (conn === c) { const own = c.ending; conn = null; sessionStorage.removeItem(saved); onChange(); if (!own) onLost() } else onChange()
    }
    c.onconnect = up; c.onclose = down; c.onterminate = down
    c.onmessage = e => { try { onMessage(JSON.parse(e.data)) } catch {} }
    if (c.state === 'connected') up()
    else if (c.state !== 'connecting') down()
  }
  return {
    get on() { return !!conn }, get busy() { return busy },
    // Måste köras direkt i klicket, annars visar Chrome inte listan med tv-apparater. Ger null eller vad som gick fel.
    async start() {
      if (conn || busy) return null
      busy = true; onChange()
      try { use(await request().start()); return null }
      catch (e) {
        busy = false; onChange()
        if (e.name === 'NotFoundError') return 'Hittar ingen tv. Kolla att den är på och att datorn är på samma wifi.'
        if (e.name === 'NotAllowedError' || e.name === 'AbortError') return null   // listan stängdes utan val
        return 'Det gick inte att casta. Försök en gång till.'
      }
    },
    stop() { if (conn) { conn.ending = true; conn.terminate() } },
    send(m) { if (conn?.state === 'connected') try { conn.send(JSON.stringify(m)) } catch {} },
    // Kör quiz har laddats om medan tv:n visar storbilden: ta upp förbindelsen igen om det går
    async resume() {
      const id = canCast && sessionStorage.getItem(saved); if (!id) return
      try { use(await request().reconnect(id)) } catch { sessionStorage.removeItem(saved) }
    }
  }
}

// ---------- Storbilden på tv:n ----------
// Spelar ljudfilerna på order av Kör quiz: { cmd: 'load' | 'play' | 'pause' | 'seek' | 'vol' | 'stop', id, url, t, vol }. Varje ljud har sin egen volym.
export function castReceiver() {
  const list = navigator.presentation?.receiver?.connectionList; if (!list) return
  const clips = new Map()   // id -> { el, url, play, t, at }
  const now = c => c.t + (c.play ? (Date.now() - c.at) / 1000 : 0)
  const stop = () => clips.forEach(c => { c.t = now(c); c.play = false; c.el.pause() })
  function clip(m, fail) {
    let c = clips.get(m.id)
    if (c && c.url === m.url) return c
    c?.el.pause()
    c = { el: new Audio(), url: m.url, play: false, t: 0, at: 0, ready: false }
    clips.set(m.id, c)
    getFile(m.url).then(b => URL.createObjectURL(b), () => m.url).then(src => { c.el.src = src; c.ready = true; follow(c, m.id, fail) })
    return c
  }
  // Har ljudet hunnit starta på datorn medan filen laddades ner börjar det på samma ställe här
  function follow(c, id, fail) {
    if (!c.ready) return
    if (!c.play) { c.el.pause(); return }
    c.el.currentTime = now(c)
    c.el.play().catch(e => { if (c.play && e.name !== 'AbortError') { c.play = false; fail(id) } })
  }
  function hook(conn) {
    const fail = id => { try { conn.send(JSON.stringify({ type: 'ljudfel', id })) } catch {} }
    conn.onmessage = e => {
      let m; try { m = JSON.parse(e.data) } catch { return }
      if (m.cmd === 'vol') { const c = clips.get(m.id); if (c) c.el.volume = m.vol; return }
      if (m.cmd === 'stop') return stop()
      const c = clip(m, fail)
      if (Number.isFinite(m.vol)) c.el.volume = m.vol
      if (m.cmd === 'load') return
      c.t = m.t || 0; c.at = Date.now()
      if (m.cmd === 'play') c.play = true
      if (m.cmd === 'pause') c.play = false
      if (m.cmd === 'seek' && c.ready && !c.play) c.el.currentTime = c.t
      follow(c, m.id, fail)
    }
    conn.onclose = conn.onterminate = stop   // utan Kör quiz går ljudet inte att stoppa, så det tystnar
  }
  list.then(l => { l.connections.forEach(hook); l.onconnectionavailable = e => hook(e.connection) })
}
