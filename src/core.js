// unplugin-ata core: build-time schema compilation, independent of any
// bundler. src/index.js wraps this in an unplugin; ata-vite delegates here.
//
// Schemas may be authored as .json (read as text), .js (native import), or
// .ts (loaded through jiti). For each schema matched by `schemas`, emit:
//   - <base>.validator.mjs      (self-contained validator)
//   - <base>.validator.d.mts    (TypeScript declarations, opt-in)
// or, for the `<name>.schema.json` convention, `<name>.schema.js` and
// `<name>.schema.d.ts` with the validate function as the default export.
//
// Output is written to disk, never served as virtual modules, so every
// bundler sees the same files and so does TypeScript.

import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import * as fsSync from 'node:fs'
import { createRequire } from 'node:module'
import { AsyncLocalStorage } from 'node:async_hooks'

// Whether every file @hookform/resolvers' export map gives for ./ata-validator
// has `name`. `entry` is the file `require` resolved to; the package root is
// the nearest folder above it whose package.json is @hookform/resolvers.
function resolverExportsAll (entry, name) {
  try {
    let dir = path.dirname(entry)
    let pkg
    for (;;) {
      try { pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch { pkg = undefined }
      if (pkg && pkg.name === '@hookform/resolvers') break
      const up = path.dirname(dir)
      if (up === dir) return false
      dir = up
    }
    const targets = []
    const collect = (node) => {
      if (typeof node === 'string') { if (node.endsWith('.js') || node.endsWith('.mjs') || node.endsWith('.cjs')) targets.push(node) }
      else if (node && typeof node === 'object') for (const v of Object.values(node)) collect(v)
    }
    collect(pkg.exports && pkg.exports['./ata-validator'])
    if (targets.length === 0) targets.push(entry)
    return targets.every((t) => readFileSync(t === entry ? t : path.join(dir, t), 'utf8').includes(name))
  } catch {
    return false
  }
}

// `schemaOf<T>()`: the JSON Schema of a TypeScript type, read by the
// TypeScript checker through ts-json-schema-generator, both optional
// dependencies of this plugin. One generator per file that calls it, over
// that file and what it imports, with the compiler options of the nearest
// tsconfig.json above it (a program over the whole tsconfig would see every
// type of the project, and two types of one name in different files would
// be read as one); kept for the build, reset at build start so a type edited
// in watch mode is read again.
// JSDoc tags on the properties carry what a type cannot say (@format,
// @minimum, @pattern, @minLength, @maxItems, @asType integer). A type is a
// closed object unless the options say otherwise.
function createTypeSchemas (options = {}) {
  const generators = new Map()
  let mod = null
  let missing = null
  // The generator is loaded once, before the first transform that needs it
  // (the transform awaits ready()); schemaFor itself is synchronous, as the
  // compile-away pass is.
  const ready = async () => {
    if (mod || missing) return
    try { mod = await import('ts-json-schema-generator') } catch (e) { missing = e }
  }
  const tsconfigFor = (file) => {
    if (options.tsconfig) return path.resolve(options.tsconfig)
    let dir = path.dirname(path.resolve(file))
    for (;;) {
      const c = path.join(dir, 'tsconfig.json')
      try { if (fsSync.statSync(c).isFile()) return c } catch {}
      const up = path.dirname(dir)
      if (up === dir) return null
      dir = up
    }
  }
  const cache = new Map()
  return {
    ready,
    reset () { generators.clear(); cache.clear() },
    schemaFor (file, typeName) {
      if (!mod && !missing) throw new Error('schemaOf: the type-to-schema generator was not loaded before the transform (ready() was not awaited)')
      if (missing) {
        const err = new Error(`schemaOf<${typeName}>() in ${file} needs ts-json-schema-generator and typescript, which @ata-project/unplugin lists as optional: npm install -D ts-json-schema-generator typescript`)
        err.cause = missing
        throw err
      }
      const key = file + '\0' + typeName
      if (cache.has(key)) return cache.get(key)
      const tsconfig = tsconfigFor(file)
      const gkey = path.resolve(file)
      let gen = generators.get(gkey)
      if (!gen) {
        gen = mod.createGenerator({ path: gkey, tsconfig: tsconfig || undefined, type: '*', expose: 'none', topRef: false, skipTypeCheck: true, additionalProperties: options.additionalProperties === true, jsDoc: 'extended', ...(options.generator || {}) })
        generators.set(gkey, gen)
      }
      let schema
      try { schema = gen.createSchema(typeName) } catch (e) {
        const err = new Error(`schemaOf<${typeName}>() in ${file}: ${e.message.split('\n')[0]}`)
        err.cause = e
        throw err
      }
      // One document, as ata reads it: the generator's draft-07 by default.
      delete schema.$ref
      if (schema.definitions && Object.keys(schema.definitions).length === 0) delete schema.definitions
      cache.set(key, schema)
      return schema
    },
  }
}

function pascal(str) {
  const cleaned = String(str)
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[0-9]/, '_$&')
  if (!cleaned) return 'Schema'
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
}

function deriveTypeName(schema, file, options) {
  if (schema && typeof schema.title === 'string' && schema.title.trim()) {
    return pascal(schema.title)
  }
  if (schema && typeof schema.$id === 'string' && schema.$id.trim()) {
    const base = path.basename(schema.$id).replace(/\.[^.]+$/, '')
    if (base) return pascal(base)
  }
  return options.nameFromFile(file)
}

const DEFAULT_OPTIONS = {
  schemas: '**/*.schema.json',
  outDir: null, // default: alongside each input
  format: 'esm',
  abortEarly: false,
  types: true,
  compileAway: true,
  nameFromFile: (file) => {
    const base = path.basename(file, path.extname(file)).replace(/\.schema$/i, '')
    return pascal(base)
  },
}

const IR_DEFAULT_MIN = '1.63.1'
// The first ata-validator whose compiled modules take the build options
// (`formats` as calls to the caller's functions, `schemas`, `assertFormat`;
// build.compiledBuildOptions). TODO: set this to the 2.0 release number once
// it is published, and raise the ata-validator range in package.json with it.
const BUILD_OPTIONS_MIN = '2.0.0'
const BUILD_OPTIONS = ['assertFormat', 'formats', 'schemas']
// The build-time warning for an ata-validator whose compiled modules do not
// take the build options, or null. A call that passes one of them stays on
// the runtime there, and without this line the only trace is the report.
function buildOptionsWarning (api) {
  if (!api || typeof api.compiledModuleFor !== 'function') return null
  const can = Array.isArray(api.compiledBuildOptions) ? api.compiledBuildOptions : []
  const missing = BUILD_OPTIONS.filter((k) => !can.includes(k))
  if (missing.length === 0) return null
  return `[unplugin-ata] ata-validator ${api.ataVersion || '(version unknown)'} at ${api.ataDir || '(path unknown)'} cannot write ${missing.join(', ')} into a compiled module, so a validator that passes ${missing.length === 1 ? 'it' : 'them'} stays on the runtime. That needs ata-validator ${BUILD_OPTIONS_MIN} or later.`
}
// Whether version `v` (a.b.c, a prerelease tag ignored) is at least `min`.
function atLeast (v, min) {
  if (typeof v !== 'string') return false
  const a = v.split('-')[0].split('.').map(Number), b = min.split('.').map(Number)
  for (let i = 0; i < 3; i++) { if ((a[i] || 0) > b[i]) return true; if ((a[i] || 0) < b[i]) return false }
  return true
}

async function loadAta() {
  // Resolve ata-validator at runtime so peer-dep works cleanly across package managers.
  // Standalone codegen comes from the ata-validator/build entry: the instance
  // method it replaced was removed in ata-validator 1.0.
  const mod = await import('ata-validator')
  const api = mod.default ?? mod
  const buildMod = await import('ata-validator/build')
  const build = buildMod.default ?? buildMod
  if (!api.Validator || !api.toTypeScript || typeof build.toStandaloneModule !== 'function') {
    throw new Error(
      'unplugin-ata requires ata-validator >= 0.19.0 with the ata-validator/build entry.',
    )
  }
  // compiledModuleFor exists from ata-validator 1.35.0; compile-away needs it
  // and is skipped with a warning when it is missing.
  const canCompileAway = typeof build.compiledModuleFor === 'function' && typeof build.compiledSchemaFor === 'function'
  // The verdict-only wrapper, from ata-validator 1.40.0: code that never reads
  // errors gets it and the error pipeline stays out of the bundle.
  let compiledVerdict = false
  if (canCompileAway) {
    try { compiledVerdict = typeof (await import('ata-validator/compiled-verdict')).fromCompiledVerdict === 'function' } catch { compiledVerdict = false }
  }
  // The wrapper without the JSON entry points, from ata-validator 1.61.1: code
  // that reads errors but never calls validateJSON() or isValidJSON() gets it,
  // and the position map those use stays out of the bundle.
  // The plain wrapper, from 1.61.1: `new Validator(schema, { richErrors: false })`
  // is compiled away too, with no error pipeline in the bundle.
  let compiledPlain = false
  if (canCompileAway) {
    try { compiledPlain = typeof (await import('ata-validator/compiled-plain')).fromCompiledPlain === 'function' } catch { compiledPlain = false }
  }
  // The bare wrappers, from 1.61.1: a validator only ever called, never handed over.
  let compiledBare = false
  if (canCompileAway) {
    try { compiledBare = typeof (await import('ata-validator/compiled-bare')).barePlain === 'function' } catch { compiledBare = false }
  }
  // The wrapper that carries `~standard` alone (ata-validator 1.61.3 on), for
  // a validator handed only to Standard Schema consumers.
  let compiledStandardWrapper = false
  if (canCompileAway) {
    try { compiledStandardWrapper = typeof (await import('ata-validator/compiled-standard')).bareStandard === 'function' } catch { compiledStandardWrapper = false }
  }
  // The module for code that stays on a server (ata-validator 2.0), and what it imports.
  let serverForm = false
  if (canCompileAway && typeof build.serverModuleFor === 'function') {
    try { serverForm = typeof (await import('ata-validator/compiled-server-object')).serverObject === 'function' } catch { serverForm = false }
  }
  let compiledBareRich = false
  if (canCompileAway) {
    try { compiledBareRich = typeof (await import('ata-validator/compiled-bare-rich')).bareRich === 'function' } catch { compiledBareRich = false }
  }
  let compiledObject = false
  if (canCompileAway) {
    try { compiledObject = typeof (await import('ata-validator/compiled-object')).fromCompiledObject === 'function' } catch { compiledObject = false }
  }
  // Whether the wrappers take a check registered with _extendChecks, as
  // withKeywords from @ata-project/keywords registers one; from 1.40.0. Asked
  // of a wrapper itself, so an ata-validator without it keeps such calls on
  // the runtime.
  // The ata-validator/t builder, run at build time on calls whose arguments
  // the build can read.
  let t = null
  if (canCompileAway) {
    try { const m = await import('ata-validator/t'); t = (m.default ?? m).t ?? m.t ?? null } catch { t = null }
  }
  let compiledExtendChecks = false
  // Whether the wrapper carries Standard Schema (`~standard`), from
  // ata-validator 1.60.0: then a validator handed to something that reads it
  // (a router's `body: v`, a form library) can be compiled away as well.
  // The compiler built on one definition per keyword (ata-validator/ir),
  // where the installed ata-validator has it: its modules import their
  // helpers from ata-validator/kernels. Used only under the `ir` option.
  let ir = null
  if (canCompileAway) {
    try { const m = await import('ata-validator/ir'); ir = typeof m.specialize === 'function' ? m : null } catch { ir = null }
  }
  // Whether `ir` is on without being asked: from the ata-validator whose
  // module writer inlines small checks and walks keys without an array
  // (IR_DEFAULT_MIN). On 1.63.0 the modules it wrote were slower than the
  // compiled ones on 129 of 438 SchemaStore schemas by a fifth or more
  // (warmed, against their samples); from 1.63.1 on 51, and faster on 216.
  // `ir: true` takes it on any ata-validator that has it.
  // Where the installed ata-validator keeps the kernels, as a URL: `verify`
  // loads a written module from a temporary directory, where the package
  // name its imports carry resolves to nothing.
  let serverUrl = null
  if (serverForm) { try { const u = import.meta.resolve('ata-validator/compiled-server'); serverUrl = typeof u === 'string' ? u : null } catch { serverUrl = null } }
  let kernelsUrl = null
  if (ir !== null) {
    try { const u = import.meta.resolve('ata-validator/kernels'); kernelsUrl = typeof u === 'string' ? u : null } catch { kernelsUrl = null }
  }
  // The kernel of the nodes form (ata-validator/nodes), where the installed
  // ata-validator writes that form: verify loads a nodes module the same way.
  let nodesUrl = null
  if (ir !== null && typeof ir.nodeModule === 'function') {
    try { const u = import.meta.resolve('ata-validator/nodes'); nodesUrl = typeof u === 'string' ? u : null } catch { nodesUrl = null }
  }
  let ataVersion = null
  try { ataVersion = typeof api.version === 'function' ? api.version() : null } catch { ataVersion = null }
  // Where it was resolved from, for the warnings that name it.
  let ataDir = null
  try { ataDir = path.dirname(createRequire(import.meta.url).resolve('ata-validator/package.json')) } catch { ataDir = null }
  if (ataVersion === null && ataDir !== null) { try { ataVersion = JSON.parse(readFileSync(path.join(ataDir, 'package.json'), 'utf8')).version || null } catch { ataVersion = null } }
  const irDefault = ir !== null && atLeast(ataVersion, IR_DEFAULT_MIN)
  // Whether a Validator fills `default` without being asked: in 1.x filling
  // was on unless `useDefaults: false`; from 2.0 a default is filled only
  // under `useDefaults: true`. Read once from the major version; a version
  // the build cannot read is taken as 2.x, where filling unasked would accept
  // a document the runtime refuses.
  const ataMajor = typeof ataVersion === 'string' && /^\d+\./.test(ataVersion) ? Number(ataVersion.split('.')[0]) : null
  const fillsUnasked = ataMajor !== null && ataMajor < 2
  let compiledStandard = false
  if (canCompileAway) {
    try {
      const c = await import('ata-validator/compiled')
      const fromCompiled = (c.default ?? c).fromCompiled ?? c.fromCompiled
      const w = fromCompiled({ validate: () => ({ valid: true, errors: [] }), isValid: () => true }, {}, { useDefaults: false })
      compiledExtendChecks = typeof w._extendChecks === 'function'
      compiledStandard = w['~standard'] !== undefined && typeof w['~standard'].validate === 'function' && w['~standard'].vendor === 'ata-validator'
    } catch { compiledExtendChecks = false; compiledStandard = false }
  }
  // Compact modules, from ata-validator 1.50.0: the verdict and the schema,
  // with errors from ata-validator/error-runtime, which the bundle then holds
  // once for every compact module in it.
  let compiledSharedErrors = false
  if (canCompileAway) {
    try { compiledSharedErrors = typeof (await import('ata-validator/error-runtime')).createErrors === 'function' } catch { compiledSharedErrors = false }
  }
  // Modules in the runtime's error order, from ata-validator 1.57.0: what
  // ataCompiledResolver needs, since it hands the module's errors to the form
  // as they come.
  let compiledOrder = false
  if (canCompileAway) {
    try { compiledOrder = (build.compiledModuleFor({ type: 'object', properties: { a: { type: 'string' } } }, { format: 'esm', order: true }) || '').includes('function _ataOrder(') } catch { compiledOrder = false }
  }
  // Whether the @hookform/resolvers a file imports has ataCompiledResolver,
  // asked of the copy that file resolves to, once per copy. Every file the
  // package's export map gives for ./ata-validator must have it: a bundler
  // takes the `import` one, `require` resolves the other, and a copy where
  // only one of them has it would build an import that does not exist.
  // Whether a file resolves what a replaced zodResolver call imports.
  const zodReady = new Map()
  const zodResolverReady = (file) => {
    const dir = path.dirname(file)
    let has = zodReady.get(dir)
    if (has === undefined) {
      try { const req = createRequire(file); req.resolve('@hookform/resolvers'); req.resolve('react-hook-form'); has = true } catch { has = false }
      zodReady.set(dir, has)
    }
    return has
  }
  const resolverCopies = new Map()
  const compiledResolver = (file) => {
    if (!compiledOrder) return false
    let entry
    try { entry = createRequire(file).resolve('@hookform/resolvers/ata-validator') } catch { return false }
    let has = resolverCopies.get(entry)
    if (has === undefined) {
      has = resolverExportsAll(entry, 'ataCompiledResolver')
      // The resolvers do not carry a compiled resolver (their pull request
      // for it was declined), so the build writes its own into the file, from
      // what the runtime resolver itself is made of: `toNestErrors` and
      // `validateFieldsNatively` of @hookform/resolvers and `appendErrors` of
      // react-hook-form, where the file resolves both.
      if (!has) {
        try { const req = createRequire(file); req.resolve('@hookform/resolvers'); req.resolve('react-hook-form'); has = 'own' } catch { has = false }
      }
      resolverCopies.set(entry, has)
    }
    return has
  }
  // rjsf's own module writer from the @rjsf/validator-ata a file resolves to,
  // once per copy, or null: from 6.11.0, which has createPrecompiledValidator
  // under lib/ (an import that leaves the runtime validator out of the bundle),
  // and only where the ata-validator it compiles with writes its errors in the
  // runtime's order (bundleStandalone `order`, ata-validator 1.59.0), which the
  // form shows in its error list, and fills defaults before the check as rjsf's
  // runtime validator does (`useDefaults: true`, the same release). The writer
  // returned asks for both.
  const rjsfCopies = new Map()
  const rjsfCompiler = (file) => {
    if (!canCompileAway) return null
    let entry
    try { entry = createRequire(file).resolve('@rjsf/validator-ata/compileSchemaValidators') } catch { return null }
    let compile = rjsfCopies.get(entry)
    if (compile === undefined) {
      compile = null
      try {
        const req = createRequire(file)
        // The import the rewrite adds, as a bundler resolves it (the `import`
        // condition: lib/, beside dist/ where this resolved).
        const lib = path.join(path.dirname(entry), '..', 'lib', 'createPrecompiledValidator.js')
        if (!readFileSync(lib, 'utf8').includes('export default')) throw new Error('no ESM createPrecompiledValidator')
        const fn = req('@rjsf/validator-ata/compileSchemaValidators').compileSchemaValidatorsCode
        // rjsf passes its own options to bundleStandalone, and before 6.12 none
        // of the caller's: `order` and `useDefaults` are added on the
        // ata-validator copy rjsf loads, for the length of the call.
        const rjsfReq = createRequire(entry)
        const { Validator: RjsfValidator } = rjsfReq('ata-validator')
        // rjsf's runtime validator is `new Validator(schema, options)` with no
        // useDefaults of its own: it fills where that ata-validator fills
        // unasked (1.x) and not from 2.0, read from the copy rjsf loads.
        let rjsfMajor = null
        try { rjsfMajor = Number(String(rjsfReq('ata-validator/package.json').version).split('.')[0]) } catch { rjsfMajor = null }
        const fills = Number.isInteger(rjsfMajor) && rjsfMajor < 2
        const ordered = (schema) => {
          const own = Object.getOwnPropertyDescriptor(RjsfValidator, 'bundleStandalone')
          const bundle = RjsfValidator.bundleStandalone
          RjsfValidator.bundleStandalone = function (schemas, opts) { return bundle.call(this, schemas, { ...opts, order: true, useDefaults: fills }) }
          try { return fn(schema) } finally {
            if (own) Object.defineProperty(RjsfValidator, 'bundleStandalone', own)
            else delete RjsfValidator.bundleStandalone
          }
        }
        const probe = typeof fn === 'function' ? ordered({ type: 'object', properties: { a: { type: 'string', minLength: 2, default: 'ab' } }, additionalProperties: false }) : ''
        if (/function _cpLen\(/.test(probe) && /function _ataOrder\(/.test(probe) && /\{applyDefaults\(d\);/.test(probe) === fills && probe.includes('module.exports')) compile = ordered
      } catch { compile = null }
      rjsfCopies.set(entry, compile)
    }
    return compile
  }
  return {
    ...api,
    compiledResolver,
    zodResolverReady,
    rjsfCompiler,
    compiledSharedErrors,
    // The Bun target and the verification, from ata-validator 1.61.0.
    bunTarget: build.bunTarget && typeof build.bunTarget.schemaToBunType === 'function' ? build.bunTarget : null,
    verify: build.verify && typeof build.verify.verifySource === 'function' ? build.verify : null,
    toStandaloneModule: build.toStandaloneModule,
    compiledModuleFor: canCompileAway ? build.compiledModuleFor : null,
    // The runtime's generated defaults pass as source (ata-validator 1.63.0),
    // which the IR's module writer takes where its own fill declines.
    defaultsSource: canCompileAway && typeof build.defaultsSource === 'function' ? build.defaultsSource : null,
    compiledSchemaFor: canCompileAway ? build.compiledSchemaFor : null,
    serverModuleFor: serverForm ? build.serverModuleFor : null,
    // The Validator options fromCompiled() reproduces, from ata-validator
    // 1.37.0; before it, only calls without options are replaced.
    compiledOptions: canCompileAway && Array.isArray(build.compiledOptions) ? build.compiledOptions : [],
    // The options a module of ata-validator/ir reproduces at build time
    // (`formats` as calls to the caller's functions, `schemas`,
    // `assertFormat`); an ata-validator without the list keeps such calls on
    // the runtime.
    compiledBuildOptions: canCompileAway && Array.isArray(build.compiledBuildOptions) ? build.compiledBuildOptions : [],
    ataVersion,
    ataMajor,
    fillsUnasked,
    ataDir,
    buildOptionsMin: BUILD_OPTIONS_MIN,
    compiledVerdict,
    compiledObject,
    compiledPlain,
    compiledBare,
    compiledBareRich,
    compiledStandardWrapper,
    compiledExtendChecks,
    compiledStandard,
    ir,
    kernelsUrl,
    serverUrl,
    nodesUrl,
    irDefault,
    t,
  }
}

function ensureArray(value) {
  return Array.isArray(value) ? value : [value]
}

async function resolveSchemaFiles(patterns, root) {
  const isVendor = (abs) =>
    path.relative(root, abs).split(path.sep).includes('node_modules')

  // Node 22+ ships fs.glob. Fall back to a recursive walk for older runtimes.
  if (typeof fs.glob === 'function') {
    const found = []
    for (const pattern of ensureArray(patterns)) {
      for await (const hit of fs.glob(pattern, { cwd: root })) {
        const abs = path.resolve(root, hit)
        if (!isVendor(abs)) found.push(abs)
      }
    }
    return [...new Set(found)]
  }

  const matched = new Set()
  for (const pattern of ensureArray(patterns)) {
    const anchor = path.resolve(root, pattern.split('*')[0] || '.')
    let stack
    try {
      const stat = await fs.stat(anchor)
      stack = stat.isDirectory() ? [anchor] : [path.dirname(anchor)]
    } catch {
      continue
    }
    const re = globToRegExp(pattern)
    while (stack.length > 0) {
      const dir = stack.pop()
      let entries
      try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch { continue }
      for (const e of entries) {
        const abs = path.join(dir, e.name)
        if (e.isDirectory()) {
          if (e.name !== 'node_modules') stack.push(abs)
          continue
        }
        const rel = path.relative(root, abs).split(path.sep).join('/')
        if (re.test(rel) && !isVendor(abs)) matched.add(abs)
      }
    }
  }
  return [...matched]
}

function globToRegExp(pattern) {
  let re = '^'
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    // `**/` matches zero or more path segments, so schemas/**/*.json
    // also picks up files that live directly in schemas/.
    if (c === '*' && pattern[i + 1] === '*') {
      if (pattern[i + 2] === '/') {
        re += '(?:.*/)?'
        i += 2
      } else {
        re += '.*'
        i++
      }
    } else if (c === '*') {
      re += '[^/]*'
    } else if (c === '?') {
      re += '[^/]'
    } else if ('.+^${}()|[]\\'.includes(c)) {
      re += '\\' + c
    } else {
      re += c
    }
  }
  return new RegExp(re + '$')
}

function isSchemaConvention(file) {
  return file.toLowerCase().endsWith('.schema.json')
}

function outputPaths(schemaFile, options, root) {
  const dir = options.outDir
    ? path.resolve(root, options.outDir, path.dirname(path.relative(root, schemaFile)))
    : path.dirname(schemaFile)
  if (isSchemaConvention(schemaFile)) {
    // user.schema.json -> base "user.schema" -> import './user.schema'
    const base = path.basename(schemaFile.replace(/\.json$/i, ''))
    const cjs = options.format === 'cjs'
    const mjs = path.join(dir, `${base}.${cjs ? 'cjs' : 'js'}`)
    const dts = path.join(dir, `${base}.${cjs ? 'd.cts' : 'd.ts'}`)
    return { dir, mjs, dts }
  }
  const base = path.basename(schemaFile, path.extname(schemaFile))
  const mjs = path.join(dir, `${base}.validator.${options.format === 'cjs' ? 'cjs' : 'mjs'}`)
  const dts = path.join(dir, `${base}.validator.${options.format === 'cjs' ? 'd.cts' : 'd.mts'}`)
  return { dir, mjs, dts }
}

async function readJson(file) {
  const text = await fs.readFile(file, 'utf8')
  return JSON.parse(text)
}

// Vite normalizes resolve.alias to an array of { find, replacement } by the time
// configResolved runs, but accept the object form too. jiti's `alias` is a
// Record<string, string>, so only string finds carry over; RegExp finds are
// dropped (they cannot be expressed as a record key).
function normalizeAlias(viteAlias) {
  if (!viteAlias) return undefined
  const entries = Array.isArray(viteAlias)
    ? viteAlias
    : Object.entries(viteAlias).map(([find, replacement]) => ({ find, replacement }))
  const out = {}
  for (const { find, replacement } of entries) {
    if (typeof find === 'string' && typeof replacement === 'string') out[find] = replacement
  }
  return Object.keys(out).length ? out : undefined
}

// jiti instances are created on first .ts schema and reused, keyed by alias map
// so different alias sets do not share an instance. fsCache keeps transpilation
// on disk; moduleCache:false re-evaluates each import so HMR picks up edits.
// tsconfigPaths:true resolves TypeScript `paths` aliases from tsconfig.
const jitiInstances = new Map()
function getJiti(alias) {
  const key = alias ? JSON.stringify(alias) : ''
  let p = jitiInstances.get(key)
  if (!p) {
    p = (async () => {
      let mod
      try {
        mod = await import('jiti')
      } catch {
        throw new Error(
          'unplugin-ata: compiling .ts/.mts schema files needs "jiti". Install it with: npm install jiti',
        )
      }
      const createJiti = mod.createJiti ?? mod.default
      return createJiti(import.meta.url, {
        fsCache: true,
        moduleCache: false,
        tsconfigPaths: true,
        ...(alias ? { alias } : {}),
      })
    })()
    jitiInstances.set(key, p)
  }
  return p
}

// A schema module exports the schema as `default` (or a named `schema`).
// For CJS loaded over the ESM interop, `default` holds module.exports.
function pickSchema(mod) {
  return mod?.default ?? mod?.schema ?? mod
}

// JSON is read as inert text. JS goes through native import. TS goes through
// jiti. `fresh` busts the native module cache on the HMR/watch path only, so
// the one-shot buildStart keeps the registry clean.
async function loadSchema(file, fresh = false, alias) {
  const ext = path.extname(file).toLowerCase()
  if (ext === '.json' || ext === '') {
    return readJson(file)
  }
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    const url = pathToFileURL(file).href + (fresh ? `?t=${Date.now()}` : '')
    return pickSchema(await import(url))
  }
  const jiti = await getJiti(alias)
  return pickSchema(await jiti.import(file))
}

// A module's whole namespace, for a source whose exports are picked by
// shape (src/zod.js): JS through native import, TS through jiti.
async function importModule(file, fresh = false, alias) {
  const ext = path.extname(file).toLowerCase()
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    const url = pathToFileURL(file).href + (fresh ? `?t=${Date.now()}` : '')
    return import(url)
  }
  const jiti = await getJiti(alias)
  return jiti.import(file)
}

// compile({ check: true }) runs under this store: a file that would be
// written is listed and left as it is.
const dryRun = new AsyncLocalStorage()

async function writeIfChanged(file, contents) {
  try {
    const existing = await fs.readFile(file, 'utf8')
    if (existing === contents) return false
  } catch { /* file missing, write fresh */ }
  const dry = dryRun.getStore()
  if (dry) { dry.push(file); return true }
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, contents)
  return true
}

async function compileOne(schemaFile, options, root, api, logger, fresh = false) {
  let schema
  try {
    schema = await loadSchema(schemaFile, fresh, options.alias)
  } catch (err) {
    logger?.warn?.(`[unplugin-ata] cannot load ${path.relative(root, schemaFile)}: ${err.message}`)
    return { changed: false, typeName: null, paths: null }
  }
  if (!schema || typeof schema !== 'object') {
    logger?.warn?.(`[unplugin-ata] ${path.relative(root, schemaFile)} did not export a schema object`)
    return { changed: false, typeName: null, paths: null }
  }

  const v = new api.Validator(schema)
  // options.onePass: the Bun entry sets it for an executable compiled ahead
  // of time, where the one-pass error function's size costs nothing.
  const validatorSrc = api.toStandaloneModule(v, { format: options.format, abortEarly: options.abortEarly, onePass: options.onePass ? true : undefined, source: options.onePass ? false : undefined })
  if (!validatorSrc) {
    logger?.warn?.(`[unplugin-ata] schema ${path.relative(root, schemaFile)} is too complex for standalone compilation`)
    return { changed: false, typeName: null, paths: null }
  }

  const typeName = deriveTypeName(schema, schemaFile, options)
  const paths = outputPaths(schemaFile, options, root)
  let outSrc = validatorSrc
  let defaultRewritten = false
  if (isSchemaConvention(schemaFile) && options.format !== 'cjs') {
    // toStandaloneModule emits `export default { validate, isValid, schemaHash };`
    // (schemaHash since ata-validator 1.25.0; earlier versions emit fewer names).
    // For the .schema convention we make the default the validate function so
    // `import validate from './x.schema'` works. Named exports stay intact, so
    // anything else in that object list is still importable by name.
    const replaced = outSrc.replace(
      /^export default \{\s*validate(?:\s*,\s*[A-Za-z_$][A-Za-z0-9_$]*)*\s*,?\s*\};?\s*$/m,
      'export default validate;',
    )
    if (replaced !== outSrc) {
      outSrc = replaced
      defaultRewritten = true
    } else {
      // ata's standalone output format changed: do NOT rewrite the .d.ts default
      // either, or the type would claim a callable default the module does not have.
      logger?.warn?.(`[unplugin-ata] could not set default export to validate for ${path.relative(root, schemaFile)} (ata output format changed); keeping the { validate, isValid } default`)
    }
  }
  const mjsChanged = await writeIfChanged(paths.mjs, outSrc)

  // The Bun target beside the module, for a build compiled ahead of time
  // (options.bunTarget, set by the Bun entry when the build has compile.aot):
  // the schema as a TypeScript type, the module's functions with the type on
  // them, and a typed parse(text); every check is this module's. An import of
  // the module is sent to the .bun.ts by the plugin's resolveId.
  let bunChanged = false
  if (options.bunTarget && api.bunTarget) {
    const written = await writeBunTargetBeside(schema, paths.mjs, typeName, options.format, api, defaultRewritten)
    bunChanged = written.changed
    paths.bun = written.bun
  }

  let dtsChanged = false
  if (options.types) {
    let dtsSrc = api.toTypeScript(schema, { name: typeName })
    // Bun's type checker reads this file for the import, not what the
    // plugin resolves it to; under the ahead-of-time build the import is the
    // .bun.ts beside the module, which also exports parse().
    if (paths.bun) dtsSrc += `\n// In a Bun build compiled ahead of time this import is the .bun.ts beside the module, which exports parse() as well.\nexport declare function parse(text: string): ${typeName} | null;\n`
    // Only rewrite the .d.ts default when the .js default was actually rewritten,
    // so the declared default and the runtime default can never disagree.
    if (defaultRewritten) {
      dtsSrc = dtsSrc.replace(
        /^declare const _default:[^\n]*\nexport default _default;?\s*$/m,
        'export { validate as default };',
      )
    }
    dtsChanged = await writeIfChanged(paths.dts, dtsSrc)
  }

  return { changed: mjsChanged || dtsChanged || bunChanged, typeName, paths }
}

// `<module>.bun.ts`, written beside a compiled module. Returns the path
// written, or `bun: null` when no type can be written for the schema (the
// module stands alone, as everywhere else).
async function writeBunTargetBeside (schema, modulePath, typeName, format, api, defaultIsValidate) {
  let mapped
  try { mapped = api.bunTarget.schemaToBunType(schema, { name: typeName }) } catch { return { changed: false, bun: null } }
  const ext = path.extname(modulePath)
  const bunPath = `${modulePath.slice(0, modulePath.length - ext.length)}.bun.ts`
  let text = api.bunTarget.toBunModule({
    schemaFile: path.basename(modulePath),
    moduleImport: './' + path.basename(modulePath),
    typeName: mapped.name,
    typeSource: mapped.type,
    aliases: mapped.aliases,
  })
  // The same default export as the module beside it.
  text += defaultIsValidate ? 'export default validate\n' : 'export default { validate, isValid }\n'
  const changed = await writeIfChanged(bunPath, text)
  return { changed, bun: bunPath }
}

// Programmatic entry for custom build scripts.
export async function compile(options = {}) {
  // `check: true`: nothing is written. The files a compile would write or
  // change come back in `stale`, for a CI step that fails when the generated
  // files were not regenerated after a schema changed.
  if (options.check === true) {
    const stale = []
    const out = await dryRun.run(stale, () => compile({ ...options, check: false }))
    return { ...out, stale: [...new Set(stale)].sort() }
  }
  const opts = { ...DEFAULT_OPTIONS, ...options }
  const root = options.root ?? process.cwd()
  const api = await loadAta()
  const files = await resolveSchemaFiles(opts.schemas, root)
  const results = await Promise.all(
    files.map((file) => compileOne(file, opts, root, api, null)),
  )
  if (opts.openapi) {
    const { compileOpenAPI } = await import('./openapi.js')
    for (const r of await compileOpenAPI(opts.openapi, root, writeIfChanged)) results.push({ changed: r.changed, typeName: null, paths: { mjs: r.module }, openapi: r })
  }
  let tableChosen = false
  if (opts.zod || opts.from) {
    const { compileZod, sourceEntries } = await import('./zod.js')
    // compile() is called by a script, with no bundler behind it to compile
    // the validators it writes: they are written compiled. `compiled: false`
    // keeps the `new Validator(schema)` form for a build that runs the plugin.
    let precompile = null
    if (options.compiled !== false && typeof api.compiledModuleFor === 'function') {
      const { compileAway, tablePays } = await import('./compile-away.js')
      const ir = options.ir === true || (options.ir !== false && api.irDefault === true)
      // Many validators in one bundle: written each as its own checks they
      // add up (seven event schemas came to 19.9 KB gzipped in one entry,
      // more than the zod they replaced), where one small interpreter and a
      // plan a schema carries them in a fraction. The choice is made for all
      // the files together, as the plugin makes it for an application:
      // plans when they save more than the interpreter costs. `table: true`
      // or `false` decides it by hand.
      let table = options.table === true
      if (ir && options.table !== true && options.table !== false) {
        const rendered = []
        await compileZod(sourceEntries(opts), root, async (file, text) => { if (file.endsWith('.validators.mjs')) rendered.push([text, file]); return false }, resolveSchemaFiles, importModule, null)
        try { table = (await tablePays(rendered, cachedBuild(api))).pays === true } catch { table = false }
      }
      const build = cachedBuild(api)
      precompile = (js, id, kept) => { const out = compileAway(js, id, build, { kept, ir, table }); return out ? out.code : null }
      tableChosen = table
    }
    const zodLog = options.logger || { warn: (m) => console.warn(m) }
    // Each file is held against the library its schemas are written in
    // before it is written (src/zod.js agreement). On unless `verify: false`.
    let verify = null
    if (options.verify !== false && api.verify && typeof api.verify.generate === 'function') verify = { generate: api.verify.generate, count: typeof options.verify === 'number' ? options.verify : 50 }
    else if (options.verify === true || typeof options.verify === 'number') throw new Error('[unplugin-ata] verify needs ata-validator 1.61.0 or later')
    for (const r of await compileZod(sourceEntries(opts), root, writeIfChanged, resolveSchemaFiles, importModule, zodLog, false, precompile, verify)) results.push({ changed: r.changed, typeName: null, paths: { mjs: r.module }, zod: r })
  }
  return { files, results, table: tableChosen, stale: [] }
}

// Compiling one schema twice (once to choose between modules and plans, once
// to write) is the same work: answered from a map the second time.
function cachedBuild(api) {
  if (api.__memoBuild) return api.__memoBuild
  const memo = new Map()
  const wrap = (name) => typeof api[name] !== 'function' ? api[name] : (schema, o) => {
    let key
    try { key = name + '\u0000' + JSON.stringify(schema) + '\u0000' + JSON.stringify(o || {}) } catch { return api[name](schema, o) }
    if (!memo.has(key)) memo.set(key, api[name](schema, o))
    return memo.get(key)
  }
  const out = { ...api, compiledModuleFor: wrap('compiledModuleFor'), compiledSchemaFor: wrap('compiledSchemaFor') }
  Object.defineProperty(api, '__memoBuild', { value: out, enumerable: false })
  return out
}

// One compilation session: a root, a logger, a lazily loaded ata, and the
// two operations a bundler hook needs.
export function createSession(userOptions = {}) {
  const options = { ...DEFAULT_OPTIONS, ...userOptions }
  let apiPromise = null
  const session = {
    options,
    root: userOptions.root ?? process.cwd(),
    logger: null,
    // `schemaOf<T>()` resolution, one per session; reset at build start.
    typeSchemas: createTypeSchemas(userOptions.types || {}),
    // Per file, what compileAway replaced and what it kept, for the report at
    // the end of the build.
    report: new Map(),
    // createEnv calls in a build for a page: null where compiled, or why not.
    envs: new Map(),
    // Schemas compiled away in this build, with the module source, for `verify`.
    verifying: new Map(),
    // Virtual module sources of an ahead-of-time build, by id.
    virtual: new Map(),
    async compileAll() {
      const api = await (apiPromise ??= loadAta())
      const files = await resolveSchemaFiles(options.schemas, session.root)
      // Compile in parallel so reads, transpiles and writes overlap.
      const results = await Promise.all(
        files.map((file) => compileOne(file, options, session.root, api, session.logger)),
      )
      // `openapi`: validators for a document's request bodies (src/openapi.js).
      if (options.openapi) {
        const { compileOpenAPI } = await import('./openapi.js')
        for (const r of await compileOpenAPI(options.openapi, session.root, writeIfChanged)) results.push({ changed: r.changed, typeName: null, paths: { mjs: r.module }, openapi: r })
      }
      // `zod`: validators from zod schema modules (src/zod.js).
      if (options.zod || options.from) {
        const { compileZod, sourceEntries } = await import('./zod.js')
        for (const r of await compileZod(sourceEntries(options), session.root, writeIfChanged, resolveSchemaFiles, importModule, session.logger)) results.push({ changed: r.changed, typeName: null, paths: { mjs: r.module }, zod: r })
      }
      return { files, results }
    },
    // ata-validator itself, loaded once for every hook that needs it.
    api() {
      return (apiPromise ??= loadAta())
    },
    async compileIfMatching(file) {
      if (!file) return null
      if (options.openapi) {
        const docs = (Array.isArray(options.openapi) ? options.openapi : [options.openapi]).map((e) => path.resolve(session.root, typeof e === 'string' ? e : e.file))
        if (docs.includes(path.resolve(file))) { const { compileOpenAPI } = await import('./openapi.js'); return compileOpenAPI(options.openapi, session.root, writeIfChanged) }
      }
      if (options.zod || options.from) {
        const { sourceEntries, compileZod } = await import('./zod.js')
        for (const entry of sourceEntries(options)) {
          const files = await resolveSchemaFiles(entry.files, session.root)
          if (files.some((f) => path.resolve(session.root, f) === path.resolve(file))) return compileZod(entry, session.root, writeIfChanged, resolveSchemaFiles, importModule, session.logger, true)
        }
      }
      const api = await (apiPromise ??= loadAta())
      const files = await resolveSchemaFiles(options.schemas, session.root)
      if (!files.some((f) => path.resolve(f) === path.resolve(file))) return null
      // A change event: bypass the JS module cache so edits are seen.
      return compileOne(file, options, session.root, api, session.logger, true)
    },
  }
  return session
}

export { normalizeAlias, DEFAULT_OPTIONS }
export const __internal = { loadAta, atLeast, IR_DEFAULT_MIN, BUILD_OPTIONS_MIN, buildOptionsWarning, resolveSchemaFiles, compileOne, outputPaths, globToRegExp, isSchemaConvention, createTypeSchemas }
