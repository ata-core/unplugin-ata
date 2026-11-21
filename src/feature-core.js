// The 2.0 plugin core of ata-validator (`ata-validator/v2/plugin-core`): the
// Validator with none of the schema-decided groups registered (formats, uri,
// draft7, defaults, uniqueItems, branchCollapse). A module whose validators
// the build can read entirely, but which compile-away keeps on the runtime,
// imports that core instead of the full entry and registers, with
// Validator.use(), the union of what ata's own featuresFor() names for each
// of its validators (src/compile-away.js coreRewrite).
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

// The features by the name featuresFor() gives them: the file of each and
// the property of its module.exports, read from the module that defines
// featuresFor (`import x from './lib/features/<file>'`, then
// `export const <name> = x.<prop>`). A name this does not find is not
// rewritten to.
function featureFiles(dir, src) {
  const imports = new Map()
  for (const m of src.matchAll(/^import\s+(\w+)\s+from\s+'(\.\/lib\/features\/[\w.-]+\.js)';?$/gm)) imports.set(m[1], m[2])
  const out = new Map()
  for (const m of src.matchAll(/^export\s+const\s+(\w+)\s*=\s*(\w+)\.(\w+);?$/gm)) {
    const rel = imports.get(m[2])
    if (rel) out.set(m[1], { file: path.join(dir, rel), prop: m[3] })
  }
  return out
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
    const featuresFile = path.join(dir, 'index.v2.features.mjs')
    let src
    try { src = fs.readFileSync(featuresFile, 'utf8') } catch { return null }
    let F, C
    try {
      F = await import(pathToFileURL(featuresFile).href)
      C = await import(pathToFileURL(path.join(dir, target)).href)
    } catch { return null }
    if (typeof F.featuresFor !== 'function' || !C.Validator || typeof C.Validator.use !== 'function') return null
    const files = featureFiles(dir, src)
    // The check: the core in this process with every feature registered, so
    // that a schema the core refuses for something no feature gives (a
    // keyword its engine does not build, an option it does not know) keeps
    // the module on the full entry. featuresFor() stops before the engine is
    // built and does not see those.
    const all = [...files.keys()].map((n) => F[n]).filter((f) => f && typeof f === 'object')
    try { C.Validator.use(...all) } catch { return null }
    const check = (schema, options, schemas) => {
      const v = new C.Validator(schema, options)
      if (schemas) for (const s of schemas) v.addSchema(s)
      if (typeof v._build === 'function') v._build()
      else v.isValidObject(null)
    }
    return { dir, featuresFor: F.featuresFor, check, files, specifier: CORE_SPECIFIER }
  })()
  copies.set(dir, p)
  return p
}

// Import specifiers for the features `names` from the copy at `core`,
// written as paths: the package exports only the core, not the files of its
// features. Forward slashes, so the specifier is the same on Windows.
export function featureImport(core, name) {
  const f = core.files.get(name)
  return f ? { spec: f.file.split(path.sep).join('/'), prop: f.prop } : null
}
