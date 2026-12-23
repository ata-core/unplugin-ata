// What the build asks of the 2.0 ata-validator a file resolves: whether its
// Validator refuses an option by name (featureCoreFor, through the plugin
// core `ata-validator/v2/plugin-core`), whether a schema asks for IDNA2008
// and the specifier that brings it, and whether the file and the plugin run
// the same version. The pieces a validator needs are asked of the 2.0
// browser entry (src/web-entry.js).
//
// Everything here is asked of the ata-validator copy the module itself
// resolves to, never of the one the plugin loaded: that is the copy the
// bundle will carry. A copy without the `./v2/plugin-core` export (every 1.x
// release) gives null, and the module is left as it is.

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const CORE_SPECIFIER = 'ata-validator/v2/plugin-core'
export const IDNA_SPECIFIER = 'ata-validator/idna'

// Whether a 2.0 Validator built from `schema` with `options`, and given
// `docs` through addSchema(), asks for IDNA2008. A browser or worker build
// has none unless the page imports ata-validator/idna, and without it the
// Validator refuses a schema that asserts `idn-hostname` or `idn-email`
// ("ata2: format idn-hostname, import 'ata-validator/idna'"). featuresFor()
// does not say: it names the check (formatIdnHostname), and where the
// `formats` group is the smaller answer, only the group.
//
// Asked the way ata asks (lib/validator-small.js): the name as the value of
// a "format" key anywhere in the JSON text, which also takes a format behind
// a `$ref`. ata reads only the schema's own text on the first call and
// refuses a registered document when a value reaches it; here the documents
// of addSchema() and of the `schemas` option are read too, since the page
// would be refused then. Not asked where the format is not ata's check:
// `assertFormat: false`, or a function of the caller's for the name. Text
// that only looks like the keyword (a `const` holding it) counts, as it does
// for ata: that costs the import, never an answer.
const IDN_FORMATS = ['idn-hostname', 'idn-email']
export function needsIdna(schema, options, docs) {
  return idnFormats(schema, options, docs).length > 0
}

// The idn formats needsIdna() finds, by name. Both where the schema cannot be
// written as JSON text, so that the page gets the import.
export function idnFormats(schema, options, docs) {
  if (options && options.assertFormat === false) return []
  let text
  try { text = JSON.stringify([schema, docs, options && options.schemas]) || '' } catch { return IDN_FORMATS.slice() }
  if (!text.includes('"format":"idn-')) return []
  const own = options && options.formats
  return IDN_FORMATS.filter((n) => text.includes('"format":"' + n + '"') && !(own && typeof own === 'object' && Object.hasOwn(own, n) && typeof own[n] === 'function'))
}

const copies = new Map()

// The package folder of the ata-validator `file` resolves to, or null.
function packageDir(file) {
  try { return path.dirname(createRequire(file).resolve('ata-validator/package.json')) } catch { return null }
}

// The ata-validator `file` resolves to: its folder and the version its
// package.json states. Null where the file resolves none.
const versions = new Map()
export function resolvedAta(file) {
  const dir = packageDir(file)
  if (dir === null) return null
  if (!versions.has(dir)) {
    let version = null
    try { version = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version || null } catch { version = null }
    versions.set(dir, version)
  }
  return { dir, version: versions.get(dir) }
}

// How a file names what the build imports into it. A linked package of the
// repository may use zod and not depend on ata-validator, and then finds
// none: with pnpm a package sees its own dependencies alone, and the build
// stopped at the import. There the plugin's copy is named by its path.
export function ataSpecifier(spec, file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || packageDir(file) !== null || !fs.existsSync(file)) return spec
  let at
  try { at = fileURLToPath(import.meta.resolve(spec)) } catch { return spec }
  const rel = path.relative(path.dirname(file), at).split(path.sep).join('/')
  // Another drive has no relative path.
  return path.isAbsolute(rel) ? spec : rel[0] === '.' ? rel : './' + rel
}

// A module the build writes is written by the ata-validator the plugin
// loaded, and what it imports at run time (the kernels, the plan runtime,
// the core and its features) is the copy the file itself resolves, the one
// the bundler puts on the page. Two versions there would run one version's
// module on another's runtime with nothing to say so. The message that stops
// the build, or null where the two agree or the file resolves none.
export function ataMismatch(file, api) {
  const mine = resolvedAta(file)
  if (mine === null || mine.version === null || !api || typeof api.ataVersion !== 'string' || mine.version === api.ataVersion) return null
  return `[unplugin-ata] ${file} resolves ata-validator ${mine.version} at ${mine.dir}, and the plugin compiles with ata-validator ${api.ataVersion} at ${api.ataDir || '(path unknown)'}. A module compiled by one version would run on the runtime of the other. Install one version of ata-validator for both.`
}

// The file a package export target names under the `import` condition.
function importTarget(target) {
  if (typeof target === 'string') return target
  if (target && typeof target === 'object') {
    for (const k of ['import', 'browser', 'default']) if (k in target) { const t = importTarget(target[k]); if (t) return t }
  }
  return null
}

// The file ata-validator ships as its 2.0 browser entry, the one every
// schema-decided group is wired into (index.v2.core.mjs names it as the
// entry the core stands in for).
const V2_BROWSER_ENTRY = 'index.v2.browser.mjs'

// Whether the root export, under the browser and import conditions a browser
// build resolves, is that entry.
function rootIsV2(root) {
  if (!root || typeof root !== 'object') return false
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

// IDNA2008 for the copy with this package.json: the specifier a file imports
// for it, where the root is the 2.0 Validator, which refuses idn-hostname and
// idn-email without it, and the copy exports it. Null for any other copy: a
// 1.x Validator refuses nothing.
function idnaOf(pkg) {
  const ex = pkg && pkg.exports && typeof pkg.exports === 'object' ? pkg.exports : null
  return ex && rootIsV2(ex['.']) && importTarget(ex['./idna']) ? IDNA_SPECIFIER : null
}

// The same for the ata-validator `file` resolves, read from its package.json
// alone. Asked for every target but one known to be Node (src/index.js
// targetsNode), not only a browser's: which entry a build takes is decided by
// its conditions (workerd and edge-light name the browser entry, under any
// platform), which the plugin does not see for every bundler. Where such a
// build takes the Node entry after all, the import loads the file that entry
// already holds (lib/idna-impl.js) and changes no answer.
const idnas = new Map()
export function idnaFor(file) {
  const dir = packageDir(file)
  if (dir === null) return null
  if (!idnas.has(dir)) {
    let pkg = null
    try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch { pkg = null }
    idnas.set(dir, idnaOf(pkg))
  }
  return idnas.get(dir)
}

// The core of the copy `file` resolves to: featuresFor(), a check that a
// Validator built on the core with every feature registered takes the
// schema, and where each feature lives. Null where the copy has no core.
export async function featureCoreFor(file) {
  const dir = packageDir(file)
  if (dir === null) return null
  if (copies.has(dir)) return copies.get(dir)
  const p = (async () => {
    let pkg
    try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch { return null }
    const target = pkg && pkg.exports && typeof pkg.exports === 'object' ? importTarget(pkg.exports['./v2/plugin-core']) : null
    if (!target) return null
    // The core only stands in for the 2.0 Validator: where the root import a
    // browser build takes is still the 1.x entry, moving a file to the core
    // would change the Validator it gets.
    if (!rootIsV2(pkg.exports['.'])) return null
    // featuresFor() from `ata-validator/features`, and each feature from
    // `ata-validator/features/<name>`, the names featuresFor() gives.
    const index = importTarget(pkg.exports['./features'])
    const pattern = importTarget(pkg.exports['./features/*'])
    if (!index || !pattern || pattern.split('*').length !== 2) return null
    const [pre, post] = pattern.split('*')
    let F, C
    try {
      F = await import(pathToFileURL(path.join(dir, index)).href)
      C = await import(pathToFileURL(path.join(dir, target)).href)
    } catch { return null }
    if (typeof F.featuresFor !== 'function' || !C.Validator || typeof C.Validator.use !== 'function') return null
    // Every feature the pattern's folder holds, by its name.
    const features = new Map()
    const folder = path.join(dir, pre.slice(0, pre.lastIndexOf('/') + 1))
    const lead = pre.slice(pre.lastIndexOf('/') + 1)
    let names = []
    try { names = fs.readdirSync(folder).filter((f) => f.startsWith(lead) && f.endsWith(post)).map((f) => f.slice(lead.length, f.length - post.length)) } catch { return null }
    for (const name of names) {
      let m
      try { m = await import(pathToFileURL(path.join(dir, pre + name + post)).href) } catch { continue }
      // By the export's name: a per-format feature (formatEmail) registers
      // under its group's name (formats), so its own `name` does not say
      // which export it is.
      const f = m[name] !== undefined ? m[name] : m.default && m.default[name]
      if (f && typeof f === 'object') features.set(name, f)
    }
    // The check: the core in this process with every feature it takes
    // registered, so that a schema the core refuses for something no feature
    // gives (a keyword its engine does not build, an option it does not know)
    // keeps the module on the full entry. A feature this core does not take
    // (one for another entry) is left out, not counted as a broken copy.
    for (const f of features.values()) { try { C.Validator.use(f) } catch {} }
    const check = (schema, options, schemas) => {
      const v = new C.Validator(schema, options)
      if (schemas) for (const s of schemas) v.addSchema(s)
      if (typeof v._build === 'function') v._build()
      else v.isValidObject(null)
    }
    const files = new Set(features.keys())
    // The answers of several validators joined into one set for a page,
    // by ata's joinFeatures(): a group present drops the names it holds,
    // and names against groups are decided again on the joined set by ata's
    // own size table. An ata without it gives the plain union.
    const join = typeof F.joinFeatures === 'function'
      ? (...sets) => [...F.joinFeatures(...sets)].sort()
      : (...sets) => [...new Set(sets.flat())].sort()
    // Whether this copy's Validator refuses an option by its name alone, as
    // the 2.0 entries refuse every key they do not know. Asked of the copy's
    // featuresFor() with the option set to false, which no piece is needed
    // for: it throws only for a key the Validator does not know. Whether it
    // throws is the answer; its wording is never read.
    const refuses = (key) => {
      try { F.featuresFor(true, { [key]: false }); return false } catch { return true }
    }
    let version = null
    try { version = pkg.version || null } catch { version = null }
    const idna = idnaOf(pkg)
    return { dir, featuresFor: F.featuresFor, check, files, join, specifier: CORE_SPECIFIER, refuses, version, idna }
  })()
  copies.set(dir, p)
  return p
}
