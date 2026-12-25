// Samarbete i redigeraren: vilka som är inne, var de är, vad de har markerat och var muspekaren är.
// Allt går via Supabase Realtime på en privat kanal per quiz, som bara värdarna kommer in på.
// Ändringar skickas direkt till den andra värden och sparas samtidigt i databasen.
import { sb, joinPrivate } from './supabase.js'

const COLORS = ['#e8553e', '#2a9df4', '#2fb36b', '#b05cf0', '#f0a020', '#e84393', '#14b8a6']
const hash = s => [...(s || '')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)
// "marcus@…" blir Marcus, "simon.svensson@…" blir Simon
export const nameOf = email => { const n = (email || 'Värd').split('@')[0].split(/[._\-+]/)[0]; return n.charAt(0).toUpperCase() + n.slice(1) }

export function createCollab({ quizId, user, onOps, onPeers, onCursor, onReconnect }) {
  const tab = Math.random().toString(36).slice(2, 10)
  const me = { tab, name: nameOf(user?.email), color: COLORS[hash(user?.email || tab) % COLORS.length], slide: null, sel: null }
  let joined = false, lost = false, lastTrack = '', trackT, curT, curNext = null, curLast = 0
  const ch = sb.channel(`redigera-${quizId}`, { config: { private: true, presence: { key: tab }, broadcast: { self: false } } })

  ch.on('broadcast', { event: 'ops' }, ({ payload }) => payload?.from !== tab && onOps(payload.ops, payload))
    .on('broadcast', { event: 'cursor' }, ({ payload }) => payload?.tab !== tab && onCursor(payload))
    .on('presence', { event: 'sync' }, () => onPeers(peers()))
  joinPrivate(ch, status => {
    if (status === 'SUBSCRIBED') {
      const again = joined && lost
      joined = true; lost = false; lastTrack = ''; track()
      if (again) onReconnect()
    }
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') lost = true
  })

  // Alla andra flikar som är inne i samma quiz (även du själv i en annan flik)
  function peers() {
    const st = ch.presenceState?.() || {}
    return Object.values(st).flat().filter(p => p && p.tab && p.tab !== tab)
  }
  function track() {
    if (!joined) return
    const s = JSON.stringify(me); if (s === lastTrack) return
    lastTrack = s; ch.track({ ...me })
  }
  return {
    me,
    peers,
    // Var jag är och vad jag har markerat. Skickas högst ett par gånger i sekunden.
    setState(part) { Object.assign(me, part); clearTimeout(trackT); trackT = setTimeout(track, 120) },
    sendOps(ops) { if (ops.length) ch.send({ type: 'broadcast', event: 'ops', payload: { from: tab, name: me.name, ops } }) },
    // Muspekaren: högst 20 gånger i sekunden
    sendCursor(c) {
      curNext = { ...c, tab, name: me.name, color: me.color }
      const wait = 50 - (Date.now() - curLast)
      if (wait <= 0) { curLast = Date.now(); ch.send({ type: 'broadcast', event: 'cursor', payload: curNext }); curNext = null }
      else if (!curT) curT = setTimeout(() => { curT = null; if (curNext) { curLast = Date.now(); ch.send({ type: 'broadcast', event: 'cursor', payload: curNext }); curNext = null } }, wait)
    },
    get online() { return joined && !lost },
    leave() { try { sb.removeChannel?.(ch) } catch {} }
  }
}
