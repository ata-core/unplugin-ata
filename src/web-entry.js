// ata-validator's 2.0 browser and worker entry (lib/core/entry.mjs), the
// Validator a browser, workerd or edge-light build resolves `ata-validator`
// to. It holds the engine alone: a schema that names a format (email, uri
// and date-time included), a default under `useDefaults: true`, uniqueItems, a
// pattern for the linear engine, an older dialect's spelling to fill
// defaults in, or a meta-schema is refused on its first call ("ata2: ...")
// until the page registers the piece with Validator.use(). Here the build
// asks that entry, in the copy the file itself resolves, what each schema
// it can read needs, and the file gets those pieces' imports and one
// Validator.use() (src/compile-away.js planWeb). The file's own import of
// the Validator is left as written.
//
// A schema the build cannot read is not asked: such a page registers its
// pieces itself, or builds its validator with `load()` from
// `ata-validator/load`, which fetches them.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads'

const ENTRY = 'lib/core/entry.mjs'
const V2_BROWSER_ENTRY = 'index.v2.browser.mjs'

function packageDir(file) {
  try { return path.dirname(createRequire(file).resolve('ata-validator/package.json')) } catch { return null }
}

function importTarget(target) {
  if (typeof target === 'string') return target
  if (target && typeof target === 'object') {
    for (const k of ['import', 'browser', 'default']) if (k in target) { const t = importTarget(target[k]); if (t) return t }
  }
  return null
}

// Whether the root export, under the browser and import conditions a browser
// build resolves, is the 2.0 browser entry.
function rootIsV2(root) {
  const pick = (node) => {
    if (typeof node === 'string') return node
    if (!node || typeof node !== 'object') return null
    if ('browser' in node) return pick(node.browser)
    if ('import' in node) return pick(node.import)
    if ('default' in node) return pick(node.default)
    return null
  }
  const t = pick(root)
  return typeof t === 'string' && path.posix.normalize(t.replace(/^\.\//, '')) === V2_BROWSER_ENTRY
}

// The pieces of a copy: every file of the folder behind `./features/*`, by
// the name the page imports it under (`ata-validator/features/<name>`).
function piecesOf(dir, pkg) {
  const pattern = importTarget(pkg.exports['./features/*'])
  if (!pattern || pattern.split('*').length !== 2) return null
  const [pre, post] = pattern.split('*')
  const folder = path.join(dir, pre.slice(0, pre.lastIndexOf('/') + 1))
  const lead = pre.slice(pre.lastIndexOf('/') + 1)
  try {
    return fs.readdirSync(folder).filter((f) => f.startsWith(lead) && f.endsWith(post)).map((f) => {
      const name = f.slice(lead.length, f.length - post.length)
      return [name, path.join(dir, pre + name + post)]
    })
  } catch { return null }
}

const copies = new Map()

// The web entry of the copy `file` resolves: { dir, version, files, needs }.
// Null where that copy has none (every 1.x release, and a 2.0 copy whose
// root a browser build takes is not the 2.0 browser entry).
export function webEntryFor(file) {
  const dir = packageDir(file)
  if (dir === null) return null
  if (copies.has(dir)) return copies.get(dir)
  let out = null
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    const entry = path.join(dir, ENTRY)
    const ex = pkg && pkg.exports && typeof pkg.exports === 'object' ? pkg.exports : null
    const pieces = ex && rootIsV2(ex['.']) && fs.existsSync(entry) ? piecesOf(dir, pkg) : null
    if (pieces) out = { dir, version: pkg.version || null, files: new Set(pieces.map(([n]) => n)), needs: asker(entry, pieces), sameAta }
  } catch { out = null }
  copies.set(dir, out)
  return out
}

// needs(schema, options, docs): { names, idna } where `names` are the pieces
// a Validator of the entry built from `schema` with `options`, and given
// `docs` through addSchema(), needs registered, and `idna` the formats it
// asks IDNA2008 for; or { refused: message } where the entry refuses the
// schema for something no piece gives. Synchronous: the entry is asked in a
// thread of its own (src/web-entry-worker.js), and this thread waits for the
// answer.
//
// A thread that cannot start, throws or does not answer within WAIT_MS fails
// the copy: every later question to it is refused at once, with the same
// reason, rather than waited for again. The file keeps its validators as
// written and the build reports them (src/index.js).
const WAIT_MS = 10000
const WORKER = new URL('./web-entry-worker.js', import.meta.url)
function asker(entry, pieces, script = WORKER, wait = WAIT_MS) {
  let worker = null
  let port = null
  let failed = null
  const drop = () => { if (worker !== null) { worker.terminate(); port.close() } worker = null; port = null }
  return (schema, options, docs) => {
    if (failed !== null) return { refused: failed }
    if (worker === null) {
      const ch = new MessageChannel()
      // execArgv: none of the build's own flags (a loader, --inspect) for a
      // thread that only imports the entry and its pieces.
      try { worker = new Worker(script, { workerData: { entry, features: pieces, port: ch.port2 }, transferList: [ch.port2], execArgv: [] }) } catch (e) {
        ch.port1.close()
        failed = 'the entry could not be asked: ' + String(e && e.message)
        return { refused: failed }
      }
      port = ch.port1
      // An error in the thread is its own: the build's process goes on, and
      // the question waiting on it ends as not answered.
      worker.on('error', () => {})
      worker.unref()
      port.unref()
    }
    // A function in the options is a check of the caller's for a format: the
    // entry is told the name, with a stand-in.
    const formats = []
    let o = options
    if (o && typeof o === 'object' && o.formats && typeof o.formats === 'object') {
      for (const [k, f] of Object.entries(o.formats)) if (typeof f === 'function') formats.push(k)
      o = { ...o }
      delete o.formats
    }
    const flag = new Int32Array(new SharedArrayBuffer(4))
    try { worker.postMessage({ flag, question: { schema, options: o, formats, docs: docs || [] } }) } catch (e) { return { refused: String(e && e.message) } }
    const got = Atomics.wait(flag, 0, 0, wait) === 'timed-out' ? null : receiveMessageOnPort(port)
    if (got) {
      // Where every query of the entry is one module (Bun), the thread holds
      // what this question registered: the next question gets a new one.
      if (got.message.shared) drop()
      return got.message.answer
    }
    // A thread that did not answer is let go, with its port: a late answer
    // must not be read as the next question's.
    drop()
    failed = 'the entry did not answer'
    return { refused: failed }
  }
}

export const __internal = { asker }

// Whether `spec`, resolved from `file`, resolves the same ata-validator as
// `file`: then a piece the file registers reaches the Validator that
// package builds.
export function sameAta(file, spec) {
  const mine = packageDir(file)
  let theirs = null
  try { theirs = packageDir(createRequire(file).resolve(spec)) } catch { theirs = null }
  return mine !== null && mine === theirs
}
