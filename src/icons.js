// Ikonerna i redigeraren. Alla är ritade i en ruta på 24 × 24 och får färgen från knappen de sitter i.
const PATHS = {
  addtext: '<path d="M5 5h14M12 5v14"/>',
  addimg: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-9 9"/>',
  gif: '<rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M9.5 10.2A2.2 2.2 0 006 12a2.2 2.2 0 003.5 1.800V12.300H8M12.500 9.700v4.600M18.500 9.700H15.500v4.600M15.500 12h2.500" stroke-width="1.600"/>',
  addshape: '<circle cx="9" cy="9" r="6"/><path d="M12 12h9v9h-9z"/>',
  sound: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3z"/>',
  fill: '<path d="M4 12l8-8 8 8-8 8zM4 12h16M10 2l2 2"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18.5h2"/>',
  smaller: '<path d="M3 18L8 6l5 12M4.7 14h6.6M16 12h6"/>',
  bigger: '<path d="M3 18L8 6l5 12M4.7 14h6.6M16 12h6M19 9v6"/>',
  bold: '<path d="M7 5h6a3.5 3.5 0 010 7H7zM7 12h7a3.5 3.5 0 010 7H7z" stroke-width="3"/>',
  italic: '<path d="M10 5h7M7 19h7M14 5l-4 14"/>',
  underline: '<path d="M7 4v7a5 5 0 0010 0V4M6 20h12"/>',
  left: '<path d="M4 6h16M4 12h10M4 18h13"/>',
  center: '<path d="M4 6h16M7 12h10M4 18h16"/>',
  right: '<path d="M4 6h16M10 12h10M7 18h13"/>',
  lh: '<path d="M11 6h10M11 12h10M11 18h10M5 5v14M3 7l2-2 2 2M3 17l2 2 2-2"/>',
  list: '<path d="M9 6h12M9 12h12M9 18h12M4 6v.01M4 12v.01M4 18v.01" stroke-width="2.5"/>',
  swap: '<path d="M4 9h14l-4-4M20 15H6l4 4"/>',
  crop: '<path d="M7 2v15h15M2 7h15v15"/>',
  mask: '<path d="M12 4l2.3 5 5.7.6-4.2 3.7 1.2 5.5-5-2.900-5 2.900 1.2-5.5L4 9.6 9.7 9z"/><path d="M2 5V2h3M19 2h3v3M22 19v3h-3M5 22H2v-3"/>',
  group: '<path d="M3 3h18v18H3z" stroke-dasharray="3 3"/><rect x="6.5" y="6.5" width="6" height="6"/><rect x="11.5" y="11.5" width="6" height="6"/>',
  front: '<rect x="3" y="3" width="12" height="12" rx="1" fill="currentColor"/><path d="M18 9h3v12H9v-3"/>',
  back: '<path d="M3 3h12v12H3z"/><path d="M18 9h3v12H9v-3" /><path d="M18 9h3v12H9v-3h9z" fill="currentColor"/>',
  middleon: '<path d="M12 2v20M2 12h20"/><rect x="7" y="8" width="10" height="8" fill="var(--bg)"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>',
  up: '<path d="M12 20V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 4v15M6 13l6 6 6-6"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  undo: '<path d="M9 6L4 11l5 5M4 11h10a5 5 0 010 10h-3"/>',
  redo: '<path d="M15 6l5 5-5 5M20 11H10a5 5 0 000 10h3"/>',
  prev: '<path d="M15 5l-7 7 7 7"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  ok: '<path d="M5 13l4 4L19 7"/>',
  clock: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>',
  text: '<path d="M4 20l1-4L16 5l3 3L8 19z"/>',
  mc: '<path d="M3 6l2 2 3-4M11 6h10M3 13l2 2 3-4M11 13h10M11 20h10M4 20h3"/>',
  tf: '<path d="M3 12l4 4 6-8M15 9l6 7M21 9l-6 7"/>',
  seg: '<path d="M4 4h16v16H4zM4 9.5h16M4 15h16M12 4v16"/>',
  pair: '<circle cx="5" cy="6" r="2.5"/><circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="6" r="2.5"/><circle cx="19" cy="18" r="2.5"/><path d="M7.5 6c6 0 3 12 9 12M7.5 18c6 0 3-12 9-12"/>',
  ord: '<path d="M7 4v16M3 16l4 4 4-4M14 6h7M14 12h5M14 18h3"/>',
  sld: '<path d="M3 12h18"/><circle cx="14" cy="12" r="4" fill="currentColor"/>',
  pin: '<path d="M12 21s7-6.5 7-11.5A7 7 0 005 9.5C5 14.5 12 21 12 21z"/><circle cx="12" cy="9.5" r="2"/>',
  brain: '<path d="M9 18h6M10 21h4M8 14a6 6 0 118 0c-1 1-1 2-1 4H9c0-2 0-3-1-4z"/>',
  bet: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.700 3.100 3 7 3s7-1.300 7-3V6M5 12v6c0 1.700 3.100 3 7 3s7-1.300 7-3v-6"/>',
  buzz: '<path d="M13 2L5 14h6l-1 8 9-13h-7z"/>',
  trap: '<path d="M3 5h5v5h5v5h5v5h3"/><path d="M14 5h6v6M20 5l-5 5"/>',
  live: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v4"/>',
  strike: '<path d="M4 12h16M16.5 7.5C15.7 5.6 14 5 12 5 9.5 5 7.5 6.2 7.5 8.3M7.5 16c.6 2 2.3 3 4.7 3 2.7 0 4.5-1.3 4.5-3.5"/>',
  top: '<path d="M4 3h16M8 7h8v6H8z"/>',
  middle: '<path d="M4 12h4M16 12h4M8 8h8v8H8z"/>',
  bottom: '<path d="M4 21h16M8 11h8v6H8z"/>',
  bgimg: '<path d="M3 16V5a2 2 0 012-2h14a2 2 0 012 2v11M3 16l5-5 5 5 3-3 5 5M3 21h18"/><circle cx="15.5" cy="8" r="1.5"/>',
  bgoff: '<path d="M3 7v12a2 2 0 002 2h12M7 3h12a2 2 0 012 2v12M3 3l18 18M9 15l3-3"/>',
  whole: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 12h10M9 9l-3 3 3 3M15 9l3 3-3 3"/>',
  ungroup: '<path d="M3 3h11v11H3zM10 10h11v11H10z" stroke-dasharray="3 3"/>',
  tip: '<path d="M3 12h17M14 6l6 6-6 6"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 017.7-1.5"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 115 0c0 1.7-2.5 2-2.5 3.7M12 17v.01"/>',
  folder: '<path d="M3 6a2 2 0 012-2h4l2 3h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>',
  more: '<path d="M5 12v.01M12 12v.01M19 12v.01" stroke-width="3.5"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  note: '<path d="M5 3h14v18H5zM8 8h8M8 12h8M8 16h5"/>',
  border: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-width="3"/>',
  // Animationerna och tidslinjen (e_ = hur rörelsen går till nästa keyframe)
  ani: '<path d="M14 5l7 7-7 7-7-7z"/><path d="M7 7l-5 5 5 5" />',
  keyf: '<path d="M12 4l8 8-8 8-8-8zM12 9v6M9 12h6"/>',
  flag: '<path d="M6 21V4h12l-3 4 3 4H6"/>',
  watch: '<circle cx="12" cy="14" r="7.500"/><path d="M12 14V9.500M9.500 2.500h5M12 2.500v4M18.500 6.500l1.500 1.500"/>',
  loop: '<path d="M17 2l4 4-4 4M3 11V9a3 3 0 013-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 01-3 3H3"/>',
  graph: '<path d="M4 4v16h16"/><path d="M7 16C13 16 12 7 19 7"/>',
  e_egen: '<path d="M3 20C9 20 7 4 21 4"/><path d="M3 20h7M21 4h-9" stroke-dasharray="2 2"/>',
  home: '<path d="M6 5v14M19 5l-9 7 9 7z"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="4"/>',
  minus: '<path d="M5 12h14"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  cut: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M8 7.5L20 17M8 16.5L20 7"/>',
  paste: '<path d="M9 5H6v16h12V5h-3"/><rect x="9" y="3" width="6" height="4" rx="1"/>',
  up1: '<path d="M5 16l7-7 7 7"/>',
  down1: '<path d="M5 9l7 7 7-7"/>',
  arr: '<path d="M4 12h16M14 6l6 6-6 6"/>',
  arl: '<path d="M20 12H4M10 6l-6 6 6 6"/>',
  e_mjuk: '<path d="M3 20C12 20 12 4 21 4"/>',
  e_jamn: '<path d="M3 20L21 4"/>',
  e_studs: '<path d="M3 20C8 20 9 1 14 3s3 4 7 3"/>',
  e_direkt: '<path d="M3 20h12V4h6"/>',
  tona: '<circle cx="8" cy="12" r="5" stroke-dasharray="1.500 3"/><circle cx="15" cy="12" r="6"/>',
  glid: '<path d="M2 8h5M2 12h7M2 16h5"/><rect x="12" y="6" width="10" height="12" rx="2"/>',
  poppa: '<circle cx="12" cy="12" r="4.500"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  snurrain: '<path d="M20 12a8 8 0 11-3-6.200M20 3v5h-5"/><circle cx="12" cy="12" r="2"/>',
  puls: '<path d="M2 12h5l3-7 4 14 3-7h5"/>',
  skaka: '<path d="M8 6h8v12H8zM4 8l-2 4 2 4M20 8l2 4-2 4"/>',
  varv: '<path d="M4 12a8 8 0 0114-5.300L20 9M20 4v5h-5M20 12a8 8 0 01-14 5.300L4 15M4 20v-5h5"/>',
  ut: '<circle cx="9" cy="12" r="6"/><circle cx="16" cy="12" r="5" stroke-dasharray="1.500 3"/>'
}
export const ic = (name, style = '') => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"${style ? ` style="${style}"` : ''}>${PATHS[name]}</svg>`

// En knapp med bara en ikon. Namnet syns som en liten förklaring när musen vilar på knappen, och läses upp av skärmläsare.
//   v: värdet i data-v.  on: true eller false om knappen kan vara intryckt.  attr: fler attribut
export const ib = (a, icon, name, { v = '', on = null, off = false, attr = '' } = {}) =>
  `<button class="ic" data-a="${a}"${v === '' ? '' : ` data-v="${v}"`} title="${name}" aria-label="${name}"${on == null ? '' : ` aria-pressed="${!!on}"`}${off ? ' disabled' : ''}${attr ? ` ${attr}` : ''}>${ic(icon)}</button>`

// Förklaringen som kommer fram efter en stund. Den ersätter webbläsarens egen, som är liten och kommer sent.
export function tooltips(ms = 500) {
  const el = document.createElement('div'); el.id = 'tt'; el.setAttribute('role', 'tooltip'); el.hidden = true; document.body.append(el)
  let t = null
  const hide = () => { clearTimeout(t); el.hidden = true }
  const show = (b, wait) => {
    hide()
    if (b.title) { b.dataset.tt = b.title; b.removeAttribute('title') }
    if (!b.dataset.tt) return
    t = setTimeout(() => {
      if (!b.isConnected) return
      el.textContent = b.dataset.tt; el.hidden = false
      const r = b.getBoundingClientRect(), y = r.bottom + 6
      el.style.left = `${Math.max(6, Math.min(r.left + r.width / 2 - el.offsetWidth / 2, innerWidth - el.offsetWidth - 6))}px`
      el.style.top = `${y + el.offsetHeight > innerHeight ? r.top - el.offsetHeight - 6 : y}px`
    }, wait)
  }
  document.addEventListener('pointerover', e => { const b = e.target.closest?.('[title],[data-tt]'); if (b && e.pointerType !== 'touch') show(b, ms); else hide() })
  document.addEventListener('focusin', e => { if (e.target.matches?.(':focus-visible[title],:focus-visible[data-tt]')) show(e.target, ms / 2) })
  document.addEventListener('pointerdown', hide, true)
  document.addEventListener('keydown', hide, true)
}
