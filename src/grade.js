// Appens rättningsförslag. Tål stavfel, men värdarna har alltid sista ordet.

// Gör om till små bokstäver utan accenter, skiljetecken och inledande "the"
export function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^the /, '')
}

// Hur många bokstäver som måste ändras för att gå från a till b
export function lev(a, b) {
  let p = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const c = [i]
    for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    p = c
  }
  return p[b.length]
}

// Ungefär ett stavfel per fem bokstäver räknas som rätt
export function close(answer, facit) {
  const a = norm(answer), b = norm(facit)
  if (!a || !b) return { ok: false, exact: false }
  const d = lev(a, b)
  return { ok: d <= Math.max(1, Math.floor(b.length / 5)), exact: d === 0 }
}

// Förslag för ett lags slutliga svar: { points, note }
export function suggest(q, final, facit) {
  if (final == null) return { points: 0, note: 'Blankt' }
  if (q.kind === 'mc') return { points: final === facit ? 1 : 0, note: '' }
  let points = 0
  const typos = []
  q.fields.forEach((f, k) => {
    const r = close(final[k], facit?.[k])
    if (r.ok) { points++; if (!r.exact) typos.push(final[k]) }
  })
  return { points, note: typos.length ? `Stavfel godkänt: ${typos.join(', ')}` : '' }
}

// 1.5 -> "1½"
export const fx = x => (x % 1 ? (Math.floor(x) || '') + '½' : String(x))

// Visa ett slutligt svar som text
export function show(q, final) {
  if (final == null) return 'Blankt'
  if (q.kind === 'mc') return String(final)
  return q.fields.map((f, k) => `${f}: ${final[k] || '–'}`).join(' · ')
}
