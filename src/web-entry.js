// ata-validator's 2.0 browser and worker entry, the Validator a browser,
// workerd or edge-light build resolves `ata-validator` to (the root export's
// browser target, index.v2.browser.mjs). It holds the engine alone: a schema
// that names a format, a default under `useDefaults: true`, uniqueItems, a
// pattern, an older dialect's spelling or a meta-schema is refused on its
// first call until the page registers the piece with Validator.use(). Here
// the build asks the copy the file itself resolves what each schema it can
// read needs, and the file gets those pieces' imports and one
// Validator.use() (src/compile-away.js planWeb). The file's own import of
// the Validator is left as written.
//
// The question goes to that copy's featuresFor() (`ata-validator/features`),
// which ata documents as the pieces that entry needs registered, by the name
// `ata-validator/features/<name>` exports each under. The build never reads a
// refusal's wording: where featuresFor() throws, its message is shown to the
// user as it is, and nothing is registered for that validator. Which file a
// piece is, is read from the copy's package exports, never from a fixed path.
//
// From the first 2.0 release candidate on after rc.2 that entry has every piece
// registered (the export map then names another file for `ata-validator/v2`),
// and nothing has to be asked for a page to work. There the question makes a
// page small: a file of a browser build whose validators the build reads all
// of takes the Validator from `ata-validator/v2`, the same class with nothing
// registered, and the pieces the answer names (`whole` below).
//
// A schema the build cannot read is not asked: such a page registers its
// pieces itself, or builds its validator with `load()` from
// `ata-validator/load`, which fetches them.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads'
import { idnFormats } from './feature-core.js'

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

// The file a subpath of the package's exports names under the import
// condition, as Node resolves it: the key itself where the exports list it,
// else the pattern key whose part before the `*` is the longest that fits.
// Null where none names an existing file.
export function exportFile(dir, ex, sub) {
  let target = null
  if (Object.hasOwn(ex, sub)) target = importTarget(ex[sub])
  else {
    let best = null
    for (const k of Object.keys(ex)) {
      const star = k.indexOf('*')
      if (star < 0 || k.indexOf('*', star + 1) >= 0) continue
      const pre = k.slice(0, star)
      const post = k.slice(star + 1)
      if (sub.length > pre.length + post.length && sub.startsWith(pre) && sub.endsWith(post) && (best === null || pre.length > best.pre.length)) best = { k, pre, post }
    }
    if (best !== null) {
      const t = importTarget(ex[best.k])
      if (typeof t === 'string' && t.split('*').length === 2) target = t.replace('*', sub.slice(best.pre.length, sub.length - best.post.length))
    }
  }
  if (typeof target !== 'string') return null
  const file = path.join(dir, target)
  return fs.existsSync(file) ? file : null
}

const copies = new Map()

// The web entry of the copy `file` resolves: { dir, version, files, needs, whole, registered }.
// Null where that copy has none: every 1.x release, a 2.0 copy whose root a
// browser build takes is not the 2.0 browser entry, and one without
// `ata-validator/features`. `files.has(name)` says whether the copy exports
// `ata-validator/features/<name>`. `whole`: the root registers pieces by
// itself, and `ata-validator/v2` is the engine with none. `registered()` is
// the set of those pieces as the copy lists them, null where it has no list:
// 2.0.0-rc.4 to rc.11, whose root has every piece but patternFallback.
export function webEntryFor(file) {
  const dir = packageDir(file)
  if (dir === null) return null
  if (copies.has(dir)) return copies.get(dir)
  let out = null
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    const ex = pkg && pkg.exports && typeof pkg.exports === 'object' ? pkg.exports : null
    const index = ex && rootIsV2(ex['.']) ? exportFile(dir, ex, './features') : null
    if (index !== null) {
      const known = new Map()
      const has = (name) => {
        if (typeof name !== 'string' || !/^\w+$/.test(name)) return false
        if (!known.has(name)) known.set(name, exportFile(dir, ex, './features/' + name) !== null)
        return known.get(name)
      }
      const alone = exportFile(dir, ex, './v2')
      const whole = alone !== null && path.basename(alone) !== V2_BROWSER_ENTRY
      const needs = asker(index)
      out = { dir, version: pkg.version || null, files: { has }, needs, sameAta, whole, registered: whole ? needs.registered : () => null }
    }
  } catch { out = null }
  copies.set(dir, out)
  return out
}

// needs(schema, options, docs): { names, idna } where `names` are the pieces
// a Validator of the entry built from `schema` with `options`, and given
// `docs` through addSchema(), needs registered (the copy's featuresFor()),
// and `idna` the idn formats it asserts with no check of the caller's, which
// need IDNA2008 on the page (src/feature-core.js idnFormats); or
// { refused: message } where featuresFor() throws, the message as it is.
// Synchronous: the copy's features module is an ES module, imported in a
// thread of its own (src/web-entry-worker.js), and this thread waits for the
// answer, as compile-away runs inside a synchronous transform.
//
// A thread that cannot start, throws or does not answer within WAIT_MS fails
// the copy: every later question to it is refused at once, with the same
// reason, rather than waited for again. The file keeps its validators as
// written and the build reports them (src/index.js).
const WAIT_MS = 10000
const WORKER = new URL('./web-entry-worker.js', import.meta.url)
function asker(index, script = WORKER, wait = WAIT_MS) {
  let worker = null
  let port = null
  let failed = null
  const drop = () => { if (worker !== null) { worker.terminate(); port.close() } worker = null; port = null }
  const ask = (question) => {
    if (failed !== null) return { refused: failed }
    if (worker === null) {
      const ch = new MessageChannel()
      // execArgv: none of the build's own flags (a loader, --inspect) for a
      // thread that only imports the copy's featuresFor().
      try { worker = new Worker(script, { workerData: { index, port: ch.port2 }, transferList: [ch.port2], execArgv: [] }) } catch (e) {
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
    const flag = new Int32Array(new SharedArrayBuffer(4))
    try { worker.postMessage({ flag, question }) } catch (e) { return { refused: String(e && e.message) } }
    const got = Atomics.wait(flag, 0, 0, wait) === 'timed-out' ? null : receiveMessageOnPort(port)
    if (got) return got.message.answer || {}
    // A thread that did not answer is let go, with its port: a late answer
    // must not be read as the next question's.
    drop()
    failed = 'the entry did not answer'
    return { refused: failed }
  }
  const needs = (schema, options, docs) => {
    // A function in the options is a check of the caller's for a format: the
    // entry is told the name, with a stand-in.
    const formats = []
    let o = options
    if (o && typeof o === 'object' && o.formats && typeof o.formats === 'object') {
      for (const [k, f] of Object.entries(o.formats)) if (typeof f === 'function') formats.push(k)
      o = { ...o }
      delete o.formats
    }
    const a = ask({ schema, options: o, formats, docs: docs || [] })
    if (Array.isArray(a.names)) return { names: a.names, idna: idnFormats(schema, options, docs) }
    return { refused: typeof a.refused === 'string' ? a.refused : 'the entry gave no answer the build reads' }
  }
  // Asked once, where a file first needs it.
  let list
  needs.registered = () => {
    if (list === undefined) { const a = ask({ root: true }); list = Array.isArray(a.root) ? new Set(a.root) : null }
    return list
  }
  return needs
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
