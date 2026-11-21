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
    // The per-name format features each group holds, from the group's own
    // checks and ata's name for each (lib/groups.js featureOf), and the
    // sizes featuresFor() decides with (features/format-sizes.mjs).
    const covers = new Map()
    let sizes = null
    try {
      const { featureOf } = createRequire(path.join(dir, 'package.json'))('./lib/groups.js')
      for (const g of ['formats', 'uri']) if (features.has(g) && features.get(g).checks) covers.set(g, new Set(Object.keys(features.get(g).checks).map(featureOf).filter((n) => files.has(n))))
      sizes = await import(pathToFileURL(path.join(dir, 'features', 'format-sizes.mjs')).href)
    } catch { sizes = null }
    const join = (names) => joinFormats(names, covers, sizes)
    return { dir, featuresFor: F.featuresFor, check, files, join, covers, specifier: CORE_SPECIFIER }
  })()
  copies.set(dir, p)
  return p
}

// The features of several validators on one page, joined. featuresFor()
// answers each schema with the per-name format features or the formats and
// uri groups, whichever adds fewer bytes; a page registering a group and a
// name it holds would carry that check twice. So a group in the union drops
// the names it holds, and the choice is made again for the joined set, by
// the same sizes and the same rule as ata's (features/index.mjs smaller):
// with no group in the union, the names against the groups of the domains
// they fall in; with one group in it, the names left in the other domain
// against adding that group. Either choice registers every check the
// validators read. Without the sizes, only the duplicates are dropped.
export function joinFormats(names, covers, sizes) {
  let out = new Set(names)
  for (const [g, held] of covers) if (out.has(g)) for (const n of held) out.delete(n)
  if (!sizes || !sizes.OWN) return [...out].sort()
  const { OWN, PART, PARTS, GROUP, SHARE } = sizes
  const uriHeld = covers.get('uri') || new Set()
  const fm = [...out].filter((n) => Object.hasOwn(OWN, n))
  if (fm.length === 0) return [...out].sort()
  // What the per-name features add together, as ata counts it.
  const parts = new Set()
  let one = 0
  for (const n of fm) { one += OWN[n]; for (const p of PARTS[n] || []) parts.add(p) }
  for (const p of parts) one += PART[p] || 0
  one -= SHARE * (fm.length + parts.size - 1)
  const u = fm.some((n) => uriHeld.has(n))
  const f = fm.some((n) => !uriHeld.has(n))
  const has = { formats: out.has('formats'), uri: out.has('uri') }
  let group
  if (!has.formats && !has.uri) group = GROUP[u && f ? 'both' : u ? 'uri' : 'formats']
  // One group is in already: the other domain's names against its group,
  // what registering both costs over the one alone.
  else group = GROUP.both - GROUP[has.formats ? 'formats' : 'uri']
  if (group >= one) return [...out].sort()
  for (const n of fm) out.delete(n)
  if (u) out.add('uri')
  if (f) out.add('formats')
  return [...out].sort()
}

// The import of feature `name`: its own export, `ata-validator/features/<name>`.
export function featureImport(core, name) {
  return core.files.has(name) ? { spec: `ata-validator/features/${name}`, name } : null
}
