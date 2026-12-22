// Räkna på det man drar i redigeraren: flytta, ändra storlek, rotera, snäppa och beskära.
// Bara matematik, inget ritas här. Allt räknas i slajdmått (1600 × 900), eftersom procent är
// olika långa på bredden och höjden och därför inte går att rotera.
import { SW, SH } from './shapes.js'

const round = v => Math.round(v * 100) / 100
export const rad = d => (Number(d) || 0) * Math.PI / 180
export const toBox = it => ({ x: it.x * SW / 100, y: it.y * SH / 100, w: it.w * SW / 100, h: it.h * SH / 100 })
export const fromBox = b => ({ x: round(b.x / SW * 100), y: round(b.y / SH * 100), w: round(b.w / SW * 100), h: round(b.h / SH * 100) })
export const turn = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]
// Håll vinkeln mellan -180 och 180
export const normDeg = d => { const v = ((d + 180) % 360 + 360) % 360 - 180; return round(v === -180 ? 180 : v) }

// Den raka rutan runt en eller flera saker, även roterade
export function bounds(items) {
  let l = Infinity, t = Infinity, rr = -Infinity, b = -Infinity
  for (const it of items) {
    const q = toBox(it), a = rad(it.rot), c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a))
    const hw = (q.w * c + q.h * s) / 2, hh = (q.w * s + q.h * c) / 2, cx = q.x + q.w / 2, cy = q.y + q.h / 2
    l = Math.min(l, cx - hw); rr = Math.max(rr, cx + hw); t = Math.min(t, cy - hh); b = Math.max(b, cy + hh)
  }
  return { x: l, y: t, w: rr - l, h: b - t }
}

// ---------- Hjälplinjer ----------
// Linjerna man kan snäppa mot: slajdens kanter och mitt, och kanterna och mitten på allt annat
export function snapTargets(others) {
  const xs = [0, SW / 2, SW], ys = [0, SH / 2, SH]
  for (const o of others) { const b = bounds([o]); xs.push(b.x, b.x + b.w / 2, b.x + b.w); ys.push(b.y, b.y + b.h / 2, b.y + b.h) }
  return { xs, ys }
}
// Hur långt ska det flyttas för att hamna exakt på närmaste linje? 0 om ingen är nära nog.
export function nearest(values, targets, limit) {
  let best = 0, dist = limit
  for (const v of values) for (const t of targets) if (Math.abs(t - v) < dist) { dist = Math.abs(t - v); best = t - v }
  return best
}
export const onLines = (values, targets) => [...new Set(targets.filter(t => values.some(v => Math.abs(t - v) < 0.3)).map(round))]

// ---------- Ändra storlek ----------
// hx och hy säger vilket handtag man drar i (-1, 0 eller 1). Motsatt sida ligger still, även när saken är roterad.
export function resize(start, hx, hy, dx, dy, keep, min = 16) {
  const b = toBox(start), a = rad(start.rot), [lx, ly] = turn(dx, dy, -a)
  let w = Math.max(min, b.w + hx * lx), h = Math.max(min, b.h + hy * ly)
  if (keep && hx && hy) {
    const sw = w / b.w, sh = h / b.h, s = Math.max(Math.abs(sw - 1) >= Math.abs(sh - 1) ? sw : sh, min / Math.min(b.w, b.h))
    w = b.w * s; h = b.h * s
  }
  const [mx, my] = turn(hx * (w - b.w) / 2, hy * (h - b.h) / 2, a)
  return fromBox({ x: b.x + b.w / 2 + mx - w / 2, y: b.y + b.h / 2 + my - h / 2, w, h })
}

// En linje ritas mellan två punkter
export function lineEnds(it) {
  const b = toBox(it), [dx, dy] = turn(b.w / 2, 0, rad(it.rot)), cx = b.x + b.w / 2, cy = b.y + b.h / 2
  return [[cx - dx, cy - dy], [cx + dx, cy + dy]]
}
export function lineFrom([x0, y0], [x1, y1], h) {
  const len = Math.max(16, Math.hypot(x1 - x0, y1 - y0)), H = h * SH / 100
  return { ...fromBox({ x: (x0 + x1) / 2 - len / 2, y: (y0 + y1) / 2 - H / 2, w: len, h: H }), h, rot: normDeg(Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI) }
}

// ---------- Beskära ----------
// crop = { x, y, z }: z är inzoomningen (1 = bilden täcker rutan precis) och x, y vilken del som syns (0–100).
// Originalbilden ändras aldrig. ratio är bildens bredd delat med höjden.
export const CROP0 = { x: 50, y: 50, z: 1 }
// Var ligger hela bilden i förhållande till rutans övre vänstra hörn?
export function cropRect(b, crop, ratio) {
  const w = Math.max(b.w, b.h * ratio) * crop.z, h = w / ratio
  return { x: (b.w - w) * crop.x / 100, y: (b.h - h) * crop.y / 100, w, h }
}
export function cropFrom(b, q, ratio) {
  const pos = (box, img, at) => Math.abs(box - img) < 0.5 ? 50 : round(Math.min(100, Math.max(0, at / (box - img) * 100)))
  return { x: pos(b.w, q.w, q.x), y: pos(b.h, q.h, q.y), z: Math.max(1, Math.round(q.w / Math.max(b.w, b.h * ratio) * 1000) / 1000) }
}
// Dra i ramen medan bilden ligger still. Ramen stannar innanför bilden.
export function cropFrame(start, hx, hy, dx, dy, ratio, min = 40) {
  const b = toBox(start), a = rad(start.rot), q = cropRect(b, start.crop || CROP0, ratio), [lx, ly] = turn(dx, dy, -a)
  let l = 0, t = 0, r = b.w, o = b.h
  if (hx < 0) l = Math.min(r - min, Math.max(q.x, lx)); if (hx > 0) r = Math.max(l + min, Math.min(q.x + q.w, b.w + lx))
  if (hy < 0) t = Math.min(o - min, Math.max(q.y, ly)); if (hy > 0) o = Math.max(t + min, Math.min(q.y + q.h, b.h + ly))
  const w = r - l, h = o - t, [mx, my] = turn((l + r) / 2 - b.w / 2, (t + o) / 2 - b.h / 2, a)
  return { ...fromBox({ x: b.x + b.w / 2 + mx - w / 2, y: b.y + b.h / 2 + my - h / 2, w, h }), crop: cropFrom({ w, h }, { x: q.x - l, y: q.y - t, w: q.w, h: q.h }, ratio) }
}
// Rutan som bara innehåller den synliga bilden, när hela bilden visas (contain)
export function fitBox(it, ratio) {
  const b = toBox(it), w = Math.min(b.w, b.h * ratio), h = w / ratio
  return fromBox({ x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h })
}
// En lika bred som hög ruta med samma mitt (för runda bilder)
export function squareBox(it) {
  const b = toBox(it), s = Math.min(b.w, b.h)
  return fromBox({ x: b.x + (b.w - s) / 2, y: b.y + (b.h - s) / 2, w: s, h: s })
}
