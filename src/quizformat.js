// Quizet som vanlig text, så det går att skriva lika snabbt som en lista i Anteckningar.
//
//   # Runda 1: Musikintro
//   Låt och artist? = [Låt] Dancing Queen | [Artist] ABBA
//   Vilken serie kommer ljudet från? = [Serie] Twin Peaks
//   Vem sjöng Euphoria? = Loreen
//   Vilket år vann Loreen? = 2010 / *2012 / 2014 / 2023
//
// "#" börjar en runda. Varje fråga är en rad: frågan, "=", sedan svaret.
// Flera svarsfält skiljs med "|", fältets namn står inom [ ] (annars heter det "Svar").
// Flerval: alternativen skiljs med "/" och det rätta har en * framför.
// Tomma rader och rader som börjar med // hoppas över.

import { stripNo, isSolo, soloTitle } from './numbers.js'
import { MC_MAX } from './mc.js'

export const EXAMPLE = `# Runda 1: Musikintro
Låt och artist? = [Låt] Dancing Queen | [Artist] ABBA
Vem sjöng Euphoria? = Loreen
Vilket år vann Loreen Eurovision med Euphoria? = 2010 / *2012 / 2014 / 2023

# Runda 2: Film och tv
Vilken serie kommer ljudet från? = [Serie] Twin Peaks
`

export function parse(text) {
  const rounds = [], errors = []
  let cur = null
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim(), ln = i + 1
    if (!line || line.startsWith('//')) return
    if (line.startsWith('#')) {
      const title = line.replace(/^#+/, '').trim()
      if (!title) { errors.push({ line: ln, msg: 'Rundan saknar namn' }); return }
      cur = { title, questions: [] }; rounds.push(cur); return
    }
    if (!cur) { errors.push({ line: ln, msg: 'Börja med en runda, till exempel "# Runda 1"' }); return }
    const eq = line.indexOf('=')
    if (eq < 0) { errors.push({ line: ln, msg: 'Saknar "=" mellan fråga och svar' }); return }
    const label = line.slice(0, eq).trim(), ans = line.slice(eq + 1).trim()
    if (!label) { errors.push({ line: ln, msg: 'Frågetexten saknas' }); return }
    if (!ans) { errors.push({ line: ln, msg: 'Svaret saknas efter "="' }); return }

    // Flerval: alternativ skilda med " / " (AC/DC utan mellanslag räknas som vanligt svar)
    if (/\s\/\s/.test(ans) || (ans.includes('*') && ans.includes('/'))) {
      const opts = ans.split('/').map(s => s.trim()).filter(Boolean)
      const right = opts.filter(o => o.startsWith('*'))
      const options = opts.map(o => o.replace(/^\*\s*/, ''))
      if (right.length !== 1) { errors.push({ line: ln, msg: 'Flerval: markera exakt ett rätt alternativ med *' }); return }
      if (options.length < 2 || options.length > MC_MAX) { errors.push({ line: ln, msg: `Flerval behöver 2–${MC_MAX} alternativ` }); return }
      if (new Set(options.map(o => o.toLowerCase())).size !== options.length) { errors.push({ line: ln, msg: 'Två alternativ är likadana' }); return }
      cur.questions.push({ kind: 'mc', label, fields: [], options, facit: right[0].replace(/^\*\s*/, ''), line: ln })
      return
    }

    const parts = ans.split('|').map(s => s.trim())
    const fields = [], facit = []
    for (const p of parts) {
      const m = p.match(/^\[([^\]]*)\]\s*(.*)$/)
      const name = m ? m[1].trim() : (parts.length > 1 ? `Svar ${fields.length + 1}` : 'Svar')
      const val = m ? m[2].trim() : p
      if (!name) { errors.push({ line: ln, msg: 'Ett fält har tomma [ ]' }); return }
      if (!val) { errors.push({ line: ln, msg: `Facit saknas för "${name}"` }); return }
      fields.push(name); facit.push(val)
    }
    if (fields.length > 4) { errors.push({ line: ln, msg: 'Max 4 svarsfält per fråga' }); return }
    cur.questions.push({ kind: 'text', label, fields, options: [], facit, line: ln })
  })
  rounds.forEach(r => { if (!r.questions.length) errors.push({ line: null, msg: `"${r.title}" har inga frågor än` }) })
  return { rounds, errors }
}

// Från databasen tillbaka till text, så man kan redigera ett sparat quiz
export function toText(rounds) {
  return rounds.map(r => `# ${r.title}\n` + r.questions.map(q => {
    const label = stripNo(q.label)
    if (q.kind === 'mc') return `${label} = ${q.options.map(o => ([q.facit].flat().includes(o) ? '*' : '') + o).join(' / ')}`
    const one = q.fields.length === 1 && q.fields[0] === 'Svar'
    return `${label} = ${q.fields.map((f, k) => one ? q.facit[k] : `[${f}] ${q.facit[k]}`).join(' | ')}`
  }).join('\n')).join('\n\n') + '\n'
}

// Det som skickas till databasen
// En ensam fråga är sin egen runda och heter som sitt nummer i quizet
export function toSave(rounds) {
  let n = 0
  return rounds.map(r => {
    const title = isSolo(r.title, r.questions.length) ? soloTitle(n + 1) : r.title
    n += r.questions.length
    return { title, questions: r.questions.map(({ kind, label, fields, options, facit, layout, live, bet }) => live ? { kind: 'text', label, fields: ['Svar'], options: [], facit: [''], live: { bonus: Number(live.bonus) || 0 } }
      : { kind, label, fields, options, facit, ...(layout ? { layout } : {}), ...(bet ? { bet: { cat: bet.cat, max: bet.max } } : {}) }) }
  })
}
