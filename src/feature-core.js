// The 2.0 plugin core of ata-validator (`ata-validator/v2/plugin-core`): the
// Validator with none of the schema-decided groups registered (formats, uri,
// draft7, defaults, uniqueItems, branchCollapse). A module whose validators
// the build can read entirely, but which compile-away keeps on the runtime,
// imports that core instead of the full entry and registers, with
// Validator.use(), the union of what ata's own featuresFor() names for each
// of its validators (src/compile-away.js planCore), imported from
// `ata-validator/features/<name>`.
//
// Everything here is asked of the ata-validator copy the module itself
// resolves to, never of the one the plugin loaded: that is the copy the
// bundle will carry. A copy without the `./v2/plugin-core` export (every 1.x
// release) gives null, and the module is left as it is.

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

export const CORE_SPECIFIER = 'ata-validator/v2/plugin-core'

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
    // The check: the core in this process with every feature registered, so
    // that a schema the core refuses for something no feature gives (a
    // keyword its engine does not build, an option it does not know) keeps
    // the module on the full entry. featuresFor() stops before the engine is
    // built and does not see those.
    try { C.Validator.use(...features.values()) } catch { return null }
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
    // Whether this copy's Validator refuses an option by its name alone,
    // as the 2.0 entries refuse every key they do not know ("ata2: option
    // <name>", thrown by the constructor). Asked of the copy, so the answer
    // is that version's.
    const refuses = (key) => {
      try { new C.Validator(true, { [key]: true }); return false } catch (e) { return typeof (e && e.message) === 'string' && e.message === 'ata2: option ' + key }
    }
    let version = null
    try { version = pkg.version || null } catch { version = null }
    return { dir, featuresFor: F.featuresFor, check, files, join, specifier: CORE_SPECIFIER, refuses, version }
  })()
  copies.set(dir, p)
  return p
}

// The import of feature `name`: its own export, `ata-validator/features/<name>`.
export function featureImport(core, name) {
  return core.files.has(name) ? { spec: `ata-validator/features/${name}`, name } : null
}
