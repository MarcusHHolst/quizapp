// Kameran: en telefon (Android eller iPhone) skannar en QR-kod och skickar sin kamerabild
// direkt till storbildsfönstret med WebRTC, samma teknik som i videosamtal. Inget ljud.
// Supabase Realtime används bara för att telefonen och storbilden ska hitta varandra.
// Koden i QR:en (token) finns bara hos värddatorn, så ingen annan kan skicka bild till storbilden.
import { sb } from './supabase.js'
import { keepAwake } from './screen.js'

const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] }
const rid = () => Math.random().toString(36).slice(2, 10)

// Värddatorns hemliga kod för kameran i ett quiz (storbilden i samma webbläsare läser samma)
export function camToken(quizId) {
  const k = `kamera-${quizId}`
  let t = localStorage.getItem(k)
  if (!t) { t = rid() + rid(); localStorage.setItem(k, t) }
  return t
}

function signal(quizId, token, onMsg) {
  const ch = sb.channel(`kamera-${quizId}`, { config: { broadcast: { self: false } } })
  let ready = false; const queue = []
  ch.on('broadcast', { event: 'cam' }, ({ payload }) => { if (payload?.token === token) onMsg(payload) })
  ch.subscribe(s => { if (s === 'SUBSCRIBED') { ready = true; queue.splice(0).forEach(send); onMsg({ type: '_joined' }) } })
  const send = m => ready ? ch.send({ type: 'broadcast', event: 'cam', payload: { ...m, token } }) : queue.push(m)
  return { send, close: () => { try { sb.removeChannel?.(ch) } catch {} } }
}

// ---------- Storbilden tar emot ----------
export function cameraReceiver(quizId, video, onStatus = () => {}) {
  const token = camToken(quizId)
  let pc = null, phone = null, pending = []
  const status = () => sig.send({ type: 'status', connected: pc?.connectionState === 'connected', from: 'screen' })
  const sig = signal(quizId, token, async m => {
    if (m.type === '_joined') { sig.send({ type: 'ready-all' }); return }
    if (m.type === 'ask') return status()
    if (m.type === 'hello') { sig.send({ type: 'ready', to: m.from }); return }
    if (m.type === 'offer') {
      // En ny telefon tar över från den förra
      try { pc?.close() } catch {}
      phone = m.from; pending = []
      pc = new RTCPeerConnection(ICE)
      pc.ontrack = e => { video.srcObject = e.streams[0] || new MediaStream([e.track]); video.play().catch(() => {}) }
      pc.onicecandidate = e => e.candidate && sig.send({ type: 'ice', to: phone, cand: e.candidate.toJSON() })
      pc.onconnectionstatechange = () => { onStatus(pc.connectionState); status() }
      await pc.setRemoteDescription(m.sdp)
      const ans = await pc.createAnswer(); await pc.setLocalDescription(ans)
      sig.send({ type: 'answer', to: phone, sdp: pc.localDescription.toJSON() })
      for (const c of pending.splice(0)) await pc.addIceCandidate(c).catch(() => {})
      return
    }
    if (m.type === 'ice' && m.from === phone && m.to === 'screen') {
      if (pc?.remoteDescription) await pc.addIceCandidate(m.cand).catch(() => {}); else pending.push(m.cand)
    }
    if (m.type === 'bye' && m.from === phone) { try { pc?.close() } catch {}; pc = null; video.srcObject = null; onStatus('closed'); status() }
  })
  return { get connected() { return pc?.connectionState === 'connected' } }
}

// ---------- Värdvyn: är en telefon ansluten? ----------
export function cameraWatch(quizId, onStatus) {
  const sig = signal(quizId, camToken(quizId), m => {
    if (m.type === '_joined') sig.send({ type: 'ask' })
    if (m.type === 'status' && m.from === 'screen') onStatus(!!m.connected)
  })
  return sig
}
export const cameraUrl = (quizId, code) => `${location.origin}/?kamera=${camToken(quizId)}${code && code !== 'test' ? '&quiz=' + encodeURIComponent(code) : ''}`

// ---------- Telefonen skickar ----------
export async function cameraPage(app, quizCode, token) {
  document.body.classList.add('campage')
  app.innerHTML = '<p class="mut">Startar…</p>'
  const { data } = await sb.rpc('public_display', { p_quiz_code: quizCode })
  if (!data?.quiz_id) { app.innerHTML = '<h1>Hittar inte quizet</h1><p>Skanna QR-koden i Kör quiz igen.</p>'; return }
  const quizId = data.quiz_id, me = rid()
  let facing = 'environment', stream = null, pc = null, sender = null, pending = [], live = false
  app.innerHTML = `<div class="camwrap">
      <video id="pv" playsinline muted autoplay></video>
      <div class="camui"><p id="cst" class="camst">Tryck på Starta så visas kameran på storbilden</p>
        <div class="row"><button class="pri" id="go">▶ Starta</button><button class="sec" id="flip">🔄 Byt kamera</button></div>
        <p class="mut">Inget ljud skickas. Håll skärmen tänd medan du filmar.</p></div></div>`
  const $ = id => document.getElementById(id), st = t => { $('cst').innerHTML = t }
  // Många Android-telefoner kan inte ha två kameror öppna samtidigt. Därför stängs den gamla
  // kameran först, och sedan provas den nya på flera sätt: exakt riktning, sedan nästa kamera i listan.
  const base = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
  const open = video => navigator.mediaDevices.getUserMedia({ audio: false, video: { ...base, ...video } })
  const idOf = s => s?.getVideoTracks()[0]?.getSettings().deviceId
  async function getCam(flip = false) {
    const oldId = idOf(stream)
    stream?.getTracks().forEach(t => t.stop())
    let s = null
    const tries = flip ? [{ facingMode: { exact: facing } }, 'next', { facingMode: facing }] : [{ facingMode: { ideal: facing } }]
    for (const t of tries) {
      try {
        if (t === 'next') {
          const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && d.deviceId)
          if (cams.length < 2) continue
          const i = cams.findIndex(d => d.deviceId === oldId)
          s = await open({ deviceId: { exact: cams[(i + 1) % cams.length].deviceId } })
        } else s = await open(t)
        if (!flip || !oldId || idOf(s) !== oldId) break
        s.getTracks().forEach(x => x.stop()); s = null   // samma kamera som förut: prova nästa sätt
      } catch { s = null }
    }
    if (!s) s = await open(oldId ? { deviceId: { exact: oldId } } : { facingMode: { ideal: facing } })   // tillbaka till den gamla
    stream = s; $('pv').srcObject = s
    const fm = s.getVideoTracks()[0].getSettings().facingMode
    if (fm) facing = fm === 'user' ? 'user' : 'environment'
    $('pv').style.transform = facing === 'user' ? 'scaleX(-1)' : ''   // selfie visas spegelvänd bara på telefonen
    if (sender) await sender.replaceTrack(s.getVideoTracks()[0])
    return !oldId || idOf(s) !== oldId
  }
  const sig = signal(quizId, token, async m => {
    // Storbilden har (om)startat: den gamla anslutningen är död, koppla upp på nytt direkt
    if (m.type === 'ready-all' && live) offer()
    if (m.type === '_joined' && live && pc?.connectionState !== 'connected') sig.send({ type: 'hello', from: me })
    if (m.type === 'ready' && m.to === me && live) offer()
    if (m.type === 'answer' && m.to === me && pc) {
      await pc.setRemoteDescription(m.sdp)
      for (const c of pending.splice(0)) await pc.addIceCandidate(c).catch(() => {})
    }
    if (m.type === 'ice' && m.to === me && pc) { if (pc.remoteDescription) await pc.addIceCandidate(m.cand).catch(() => {}); else pending.push(m.cand) }
  })
  async function offer() {
    try { pc?.close() } catch {}
    pending = []
    pc = new RTCPeerConnection(ICE)
    sender = pc.addTrack(stream.getVideoTracks()[0], stream)
    pc.onicecandidate = e => e.candidate && sig.send({ type: 'ice', from: me, to: 'screen', cand: e.candidate.toJSON() })
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState
      if (s === 'connected') st('<b>✓ Skickar till storbilden</b>')
      else if (s === 'failed' || s === 'disconnected') { st('Tappade kontakten, försöker igen…'); setTimeout(() => live && sig.send({ type: 'hello', from: me }), 2000) }
      else st('Ansluter till storbilden…')
    }
    const o = await pc.createOffer(); await pc.setLocalDescription(o)
    sig.send({ type: 'offer', from: me, sdp: pc.localDescription.toJSON() })
  }
  $('go').onclick = async () => {
    if (live) { live = false; sig.send({ type: 'bye', from: me }); try { pc?.close() } catch {}; pc = null; sender = null; $('go').textContent = '▶ Starta'; st('Stoppad'); return }
    try { await getCam() } catch { st('<span class="err">Fick inte använda kameran. Tillåt kameran för den här sidan i webbläsarens inställningar.</span>'); return }
    live = true; $('go').textContent = '■ Stoppa'; st('Letar efter storbilden…'); keepAwake()
    sig.send({ type: 'hello', from: me })
    // Svarar inte storbilden: visa varför
    setTimeout(() => { if (live && pc?.connectionState !== 'connected') st('Hittar inte storbilden än. Är storbildsfönstret öppet på värddatorn?') }, 8000)
  }
  $('flip').onclick = async () => {
    facing = facing === 'environment' ? 'user' : 'environment'
    if (!stream) return
    const b = $('flip'); b.disabled = true
    try { if (!(await getCam(true))) st('Hittade ingen annan kamera på telefonen') }
    catch { st('<span class="err">Kunde inte byta kamera. Tryck på Stoppa och sedan Starta.</span>') }
    b.disabled = false
  }
  addEventListener('pagehide', () => live && sig.send({ type: 'bye', from: me }))
}
