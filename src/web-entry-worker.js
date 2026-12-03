// The thread behind src/web-entry.js needs(): asks the Validator of
// ata-validator's 2.0 browser and worker entry (lib/core/entry.mjs of the copy
// a file resolves) which pieces a schema needs, the way that entry's own
// load() finds out at run time: build, read the piece the refusal names,
// register it, build again.
//
// The entry keeps what is registered in module state, so every set of pieces
// is asked of an entry of its own, imported by file URL with the set as the
// query (entry.mjs?with=defaults,formatEmail) and kept for the next schema
// that reaches the same set. A thread of its own so the build's process never
// holds a registration, and so that IDNA2008, which ata-validator registers
// on globalThis, is only here if this thread loads it (it never does).
import { parentPort, workerData } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'

const { entry, features: files, port } = workerData
// Each piece is imported when a refusal first names it, not the folder on the
// first question: most schemas need none or a few.
const fileOf = new Map(files)
const features = new Map()
async function piece(name) {
  if (!features.has(name)) {
    let f = null
    if (fileOf.has(name)) {
      try {
        const m = await import(pathToFileURL(fileOf.get(name)).href)
        // By the export's name: a per-format piece (formatEmail) registers
        // under its group's name (formats), so its own `name` does not say
        // which it is.
        const x = m[name] !== undefined ? m[name] : m.default && m.default[name]
        if (x && typeof x === 'object' && typeof x.name === 'string') f = x
      } catch { f = null }
    }
    features.set(name, f)
  }
  return features.get(name)
}

// Whether this runtime gives each query of the entry a module of its own.
// Bun returns one module for every query of a file, so the pieces a question
// registers would stay for the next: there every question is asked in a
// thread of its own, which the answer tells src/web-entry.js.
const shared = (async () => {
  try {
    const url = pathToFileURL(entry).href
    const [a, b] = await Promise.all([import(url + '?with=%00a'), import(url + '?with=%00b')])
    return a.Validator === b.Validator
  } catch { return false }
})()

const entries = new Map()
async function entryWith(names) {
  const key = names.slice().sort().join(',')
  if (!entries.has(key)) {
    entries.set(key, (async () => {
      const m = await import(pathToFileURL(entry).href + '?with=' + encodeURIComponent(key))
      if (names.length) m.Validator.use(...names.map((n) => features.get(n)))
      return m.Validator
    })())
  }
  return entries.get(key)
}

// A format name as its piece's export: date-time gives formatDateTime.
const featureOf = (name) => ('format-' + name).replace(/-./g, (m) => m[1].toUpperCase())
// The pieces a refusal names, a closed list. The entry's message names the
// group a page would import (formats, uri), and the format itself before it;
// the piece asked for here is the format's own.
const PIECE = /^ata2: (patterns|uniqueItems|metaschemas|defaults|draft7|formatsOff|coerceTypes|removeAdditional|verbose|richErrors)(?:,|$)/
function pieceOf(message) {
  let m = /^ata2: format (\S+?)(?:,|$)/.exec(message)
  if (m) return { format: m[1], idna: message.includes("'ata-validator/idna'") }
  if (/^ata2: errorMessage(?:,|$)/.test(message)) return { name: 'errorMessages' }
  m = PIECE.exec(message)
  return m ? { name: m[1] } : null
}

async function needs({ schema, options, formats, docs }) {
  const got = []
  // idn-hostname and idn-email, once their piece is registered, are refused
  // without IDNA2008. The page gets `import 'ata-validator/idna'` for them
  // (src/feature-core.js needsIdna); here a check of the caller's own stands
  // in for the name so that the rest of the schema is still asked.
  const idn = []
  for (;;) {
    const Validator = await entryWith(got)
    let o = options ? { ...options } : undefined
    if (formats.length || idn.length) {
      const own = {}
      for (const n of formats) own[n] = () => true
      for (const n of idn) own[n] = () => true
      o = { ...(o || {}), formats: own }
    }
    try {
      const v = new Validator(structuredClone(schema), o)
      for (const d of docs) v.addSchema(structuredClone(d))
      v._build()
      return { names: got.slice().sort(), idna: idn.slice() }
    } catch (e) {
      const message = String(e && e.message)
      const p = pieceOf(message)
      if (p === null) return { refused: message }
      let name = p.name
      if (p.format !== undefined) {
        name = featureOf(p.format)
        // The piece first, IDNA2008 once the piece is there: the entry asks
        // for IDNA2008 once any format piece is registered, its own or not.
        if (p.idna && got.includes(name)) {
          if (idn.includes(p.format)) return { refused: message }
          idn.push(p.format)
          continue
        }
      }
      if (got.includes(name) || (await piece(name)) === null) return { refused: message }
      got.push(name)
    }
  }
}

parentPort.on('message', async ({ flag, question }) => {
  let answer
  try { answer = await needs(question) } catch (e) { answer = { refused: String(e && e.message) } }
  port.postMessage({ answer, shared: await shared })
  Atomics.store(flag, 0, 1)
  Atomics.notify(flag, 0)
})
