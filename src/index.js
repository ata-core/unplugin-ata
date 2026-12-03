// unplugin-ata: build-time schema compilation for Vite, Webpack, Rollup,
// Rolldown, esbuild and Rspack, through unplugin. The work happens in
// src/core.js; this file maps it onto the hooks every bundler shares
// (buildStart, watchChange) and the two Vite has on top (configResolved for
// the root, the logger and resolve.alias; handleHotUpdate for dev).
//
// esbuild has no watch hook in unplugin, so under `esbuild --watch` schemas
// compile on each build start but a schema edit alone does not trigger one.

import fs from 'node:fs'
import path from 'node:path'
import { createUnplugin } from 'unplugin'
import { createSession, normalizeAlias, compile, __internal } from './core.js'
import { compileAway, sharedSavings, sharedPays, tableForms, tableFormsPay, clearSizes } from './compile-away.js'
import { importsOf, resolverFor, aliasesFor, firstLoads, perLoad, htmlScripts } from './first-load.js'
import { featureCoreFor, ataMismatch, idnaFor } from './feature-core.js'
import { webEntryFor } from './web-entry.js'

const SOURCE = /\.[cm]?[jt]sx?$/

// Source files the application may import, for the sharedErrors scan: what
// the transform would see, without node_modules, build output, tests and
// dot-directories. Only files that mention ata-validator are kept as
// sources; every file's imports are kept, component files included, for the
// loads of src/first-load.js.
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', '.git', '.next', '.nuxt', '.output', '.svelte-kit', '.turbo', '.cache'])
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/
const COMPONENT = /\.(?:vue|svelte|astro)$/
const REGISTERS = /\bValidator\s*\.\s*use\s*\(|\.\s*use\s*\(\s*(?:[\w$]+\s*\.\s*)?(?:formats|uri|draft7|defaults|uniqueItems|branchCollapse|richErrors|verbose|errorMessages|metaschemas|coerceTypes|removeAdditional|codegen)\b/
const ZOD_CONFIGURED = /\.config\s*\(\s*[^)\s]|\bsetErrorMap\b|zod\/(?:v4\/)?locales|\blocales\s*\.\s*[a-zA-Z]+\s*\(/
function scanSources(root) {
  const out = []
  const imports = new Map()
  const walk = (dir, depth) => {
    if (depth > 12) return
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'test' && e.name !== 'tests') walk(p, depth + 1); continue }
      const source = SOURCE.test(e.name)
      if (!e.isFile() || !(source || COMPONENT.test(e.name)) || TEST_FILE.test(e.name)) continue
      let code
      try { if (fs.statSync(p).size > 1 << 20) continue; code = fs.readFileSync(p, 'utf8') } catch { continue }
      imports.set(path.resolve(p), importsOf(code))
      // zod's messages changed for the whole application (a locale, a global
      // error map): what the build learns from zod is then not what the page
      // would say, so no zodResolver call is replaced (src/zod-resolver.js).
      if (!out.zodConfigured && code.includes('zod') && ZOD_CONFIGURED.test(code)) out.zodConfigured = true
      // A feature registered by the application's own code goes to the
      // Validator it imported: a module the build moves to the 2.0 core no
      // longer has it (coreFilesFor).
      if (!out.registersFeatures && code.includes('use') && REGISTERS.test(code)) out.registersFeatures = true
      if (source && code.includes('ata-validator')) out.push([code, p])
    }
  }
  walk(root, 0)
  out.imports = imports
  return out
}

// The scan of a build, made once: the sources, their paths, and what each
// page loads together.
function scanOnce(session) {
  if (session.scannedSources) return session.scannedSources
  const root = session.root || process.cwd()
  const sources = scanSources(root)
  session.scanned = new Set(sources.map(([, id]) => path.resolve(id)))
  session.scannedSources = sources
  const resolve = resolverFor(new Set(sources.imports.keys()), root, aliasesFor(root, session.options && session.options.alias))
  session.resolveImport = resolve
  session.loads = firstLoads(sources.imports, resolve, entryFiles(session.entries, session.entryBase || root, root, resolve))
  return sources
}

// The bundler's entries as scanned files, or null where one of them is not
// a file of the project (a framework's own entry, a package, a virtual
// module): then the loads are read from the imports alone. An HTML entry
// stands for the module scripts it names.
function entryFiles(entries, base, root, resolve) {
  if (!Array.isArray(entries) || entries.length === 0) return null
  const out = []
  for (const e of entries) {
    if (typeof e !== 'string') return null
    const abs = path.resolve(base, e.split('?')[0])
    if (/\.html?$/.test(abs)) {
      let html
      try { html = fs.readFileSync(abs, 'utf8') } catch { return null }
      for (const src of htmlScripts(html)) {
        if (/^(?:[a-z]+:)?\/\//i.test(src)) continue
        const hit = resolve(src.startsWith('/') || src.startsWith('.') ? src : './' + src, abs)
        if (!hit) return null
        out.push(hit)
      }
      continue
    }
    const hit = resolve('./' + path.basename(abs), abs)
    if (!hit) return null
    out.push(hit)
  }
  return out.length ? out : null
}

// A bundler's `input` or `entry` in its string, list or record form.
function entryList(input) {
  if (typeof input === 'string') return [input]
  if (Array.isArray(input)) return input.flatMap((x) => typeof x === 'string' ? [x] : x && typeof x === 'object' ? entryList(x.in !== undefined ? x.in : x.import) || [null] : [null])
  if (input && typeof input === 'object') return Object.values(input).flatMap((x) => entryList(x && typeof x === 'object' && !Array.isArray(x) ? (x.import !== undefined ? x.import : x.in) : x) || [null])
  return null
}

// Whether an import keeps ata-validator's full entry in the bundle: the entry
// itself, its compat entry, or a package that loads it (a form library's
// adapter, a resolver), named by ata in its name.
const ATA_PACKAGE = /(?:^|[/@-])ata(?:[/-]|$)|ata-validator/
const keepsFull = (spec) => spec === 'ata-validator' || spec === 'ata-validator/compat' || (ATA_PACKAGE.test(spec) && !spec.startsWith('ata-validator/'))

// The files whose validators go to the 2.0 core (src/compile-away.js
// planCore), decided for what loads together: a page that loads the full
// entry anyway, through a file the build keeps on it or a package that loads
// it, would carry the core beside it, so no file of that page moves. A file
// that stays takes the pages it is on with it, so the loads are read again
// until none changes. Nothing moves where the application registers a
// feature itself, or where the code does not go to a browser.
async function coreFilesFor(session, api, browser, userOptions) {
  const sources = scanOnce(session)
  const out = new Set()
  if (!browser || sources.registersFeatures) return out
  const full = new Set()
  const files = new Map(sources.map(([code, id]) => [path.resolve(id), code]))
  // Files that import a package that loads ata-validator without naming it.
  for (const [id, { s }] of sources.imports) {
    if (files.has(id) || !s.some(keepsFull)) continue
    try { files.set(id, fs.readFileSync(id, 'utf8')) } catch { full.add(id) }
  }
  // The copy each file resolves; with none that has the core (every 1.x
  // release), nothing is read further.
  const cores = new Map()
  // A copy with the 2.0 browser entry takes the pieces there instead
  // (src/web-entry.js), file by file, and moves nothing.
  for (const id of files.keys()) { let c = null; try { c = webEntryFor(id) ? null : await featureCoreFor(id) } catch { c = null } cores.set(id, c) }
  if (![...cores.values()].some(Boolean)) return out
  // The features each file that moves needs, by itself.
  const names = new Map()
  const ir = userOptions.ir === true || (userOptions.ir !== false && api.irDefault === true)
  const ata = cachedApi(session, api)
  for (const [id, code] of files) {
    const core = cores.get(id)
    const coreOut = {}
    let written = code
    try {
      if (code.includes('schemaOf')) await session.typeSchemas.ready()
      const r = compileAway(code, id, ata, { zodResolver: false, resolveImport: session.resolveImport, table: false, sharedErrors: false, errorFields: userOptions.errorFields, typeSchema: session.typeSchemas.schemaFor, standardConsumers: userOptions.standardConsumers, ir, featureCore: core, coreOut })
      if (r) written = r.code
    } catch { full.add(id); continue }
    if (coreOut.names) { out.add(id); names.set(id, coreOut.names) }
    else if (importsOf(written).s.some(keepsFull)) full.add(id)
  }
  // A load reached by import() from a load that holds the full entry finds
  // it loaded already: the core there would come on top of it.
  const parents = new Map()
  for (const [root, reach] of session.loads) {
    for (const f of reach) {
      const imp = sources.imports.get(f)
      if (!imp) continue
      for (const spec of imp.d) {
        const t = session.resolveImport(spec, f)
        if (!t || t === root || !session.loads.has(t)) continue
        if (!parents.has(t)) parents.set(t, new Set())
        parents.get(t).add(root)
      }
    }
  }
  const shared = new Set()
  for (let changed = true; changed;) {
    changed = false
    for (const [root, reach] of session.loads) {
      if (!shared.has(root)) {
        let has = [...(parents.get(root) || [])].some((p) => shared.has(p))
        if (!has) for (const f of reach) if (full.has(f)) { has = true; break }
        if (!has) continue
        shared.add(root)
        changed = true
      }
      for (const f of reach) if (out.has(f)) { out.delete(f); full.add(f); changed = true }
    }
  }
  // The features of a page are joined across its files (ata's joinFeatures()): a file that registers the formats group and another that
  // registers formatEmail would carry that check twice, and two files whose
  // format names each stay below the group's size can be above it together.
  // Each file registers what its pages need; a file on several pages takes
  // them all, joined again.
  // A file on two pages can take a group one of them chose, which the other
  // page's files then follow: asked again until no file's set changes.
  const pages = []
  for (const reach of session.loads.values()) {
    const files = [...reach].filter((f) => out.has(f))
    const core = files.length > 1 ? cores.get(files[0]) : null
    if (core && typeof core.join === 'function' && files.every((f) => cores.get(f) === core)) pages.push({ files, core })
  }
  const sets = new Map([...names].map(([f, n]) => [f, [...n].sort()]))
  for (let round = 0, changed = true; changed && round < 16; round++) {
    changed = false
    const next = new Map()
    for (const { files, core } of pages) {
      const joined = core.join(...files.map((f) => sets.get(f)))
      for (const f of files) { if (!next.has(f)) next.set(f, new Set()); for (const n of joined) next.get(f).add(n) }
    }
    for (const [f, set] of next) {
      const joined = cores.get(f).join([...set])
      if (joined.join() !== sets.get(f).join()) { sets.set(f, joined); changed = true }
    }
  }
  out.names = new Map([...sets].filter(([f, n]) => n.join() !== [...names.get(f)].sort().join()))
  return out
}

// The scan and the transform compile the same schemas: one compile each.
function cachedApi(session, api) {
  if (session.cachedApi && session.cachedApiFor === api) return session.cachedApi
  const memo = new Map()
  const compiledModuleFor = (schema, opts) => {
    // Inside an executable compiled ahead of time the module answers
    // rejections with ata's one-pass error function (3.6x cheaper on a
    // rejection, 20% larger gzipped, which an executable does not pay for).
    const o = session.onePass ? { ...(opts || {}), onePass: true } : opts
    const key = JSON.stringify(schema) + '\u0000' + JSON.stringify(o || {})
    if (!memo.has(key)) memo.set(key, api.compiledModuleFor(schema, o))
    return memo.get(key)
  }
  session.cachedApi = { ...api, compiledModuleFor }
  session.cachedApiFor = api
  return session.cachedApi
}

export const unpluginFactory = (userOptions = {}) => {
  const session = createSession(userOptions)

  // Whether what a transform writes goes to a browser, for `smallFormats`
  // 'auto': a form checks an address once a submit, so the smaller check is
  // the better one there, and a server keeps the faster scanner. Known under
  // webpack and Rspack (the compiler's target), Vite (the ssr flag), esbuild
  // (the platform) and Turbopack (the loader's target); elsewhere the
  // scanner stays.
  const forBrowser = (hook) => typeof userOptions.smallFormats === 'boolean' ? userOptions.smallFormats : targetsBrowser(hook)
  // The target alone, whatever smallFormats says: the 2.0 core is for a
  // browser build (coreFilesFor).
  const targetsBrowser = (hook) => {
    if (hook && typeof hook.target === 'string') return hook.target === 'web'
    if (session.compiler) {
      const o = session.compiler.options || {}
      if (o.externalsPresets && typeof o.externalsPresets.web === 'boolean') return o.externalsPresets.web
      return [].concat(o.target === undefined ? 'web' : o.target).some((t) => typeof t === 'string' && t.startsWith('web'))
    }
    if (session.vite) return !session.viteSsr && !(hook && hook.ssr)
    if (session.esbuildPlatform !== undefined) return session.esbuildPlatform === 'browser'
    return false
  }
  // Whether the build is known to take ata-validator's Node entry, which has
  // IDNA2008 without `import 'ata-validator/idna'` (src/compile-away.js writes
  // it for the validators left on the runtime): esbuild's node platform, a
  // webpack or Rspack compiler with the node externals preset, a loader
  // whose target is node. Everything else may resolve the browser entry, a
  // Worker through its conditions under any platform, and gets the import.
  const targetsNode = (hook) => {
    if (hook && typeof hook.target === 'string') return hook.target === 'node'
    if (session.compiler) { const o = session.compiler.options || {}; return !!(o.externalsPresets && o.externalsPresets.node === true) }
    if (session.esbuildPlatform !== undefined) return session.esbuildPlatform === 'node'
    return false
  }

  const hooks = {
    name: 'unplugin-ata',
    enforce: 'pre',

    async buildStart() {
      // Outside a bundler (src/scan.js) the caller passes the logger.
      if (!session.logger && userOptions.logger) session.logger = userOptions.logger
      // Rollup and Rolldown hand a plugin no logger of its own, only the
      // plugin context's info() and warn(), which follow the build's logLevel.
      // Without this the report at the end of the build was never printed
      // there. The context is taken again at every build start, since a
      // watch build makes a new one.
      if ((!session.logger || session.logger.ofContext) && this && typeof this.warn === 'function' && typeof this.info === 'function') session.logger = { ofContext: true, info: (m) => this.info(m), warn: (m) => this.warn(m) }
      // Once per session: an ata-validator whose compiled modules do not take
      // the build options keeps every call that passes them on the runtime.
      if (userOptions.compileAway !== false && !session.buildOptionsProbed) {
        session.buildOptionsProbed = true
        const warning = __internal.buildOptionsWarning(await session.api())
        if (warning) session.logger?.warn?.(warning)
      }
      const { files, results } = await session.compileAll()
      const changed = results.filter((r) => r.changed).length
      session.logger?.info?.(`[unplugin-ata] compiled ${files.length} schema(s), ${changed} file(s) written`)
      // sharedErrors 'auto' decides for what loads together, not file by file
      // and not for the project: the sources are scanned once here, and a
      // file takes the runtime where every page that loads it saves more by
      // the runtime than the runtime costs (src/first-load.js).
      session.sharedDecision = undefined
      session.sharedFiles = null
      session.tableFiles = null
      clearSizes()
      session.typeSchemas.reset()
      session.scanned = null
      session.scannedSources = null
      session.loads = null
      const resolved = (ids) => ids.map((id) => path.resolve(id))
      if (userOptions.compileAway !== false && (userOptions.sharedErrors === undefined || userOptions.sharedErrors === 'auto')) {
        const api = await session.api()
        if (api.compiledModuleFor && api.compiledSharedErrors) {
          const sources = scanOnce(session)
          const byId = new Map(sources.map(([, id]) => [path.resolve(id), id]))
          const savings = await sharedSavings(sources, cachedApi(session, api), userOptions.errorFields)
          const kept = await perLoad(session.loads, new Set(resolved([...savings.keys()])), async (files) => sharedPays(savings, files.map((f) => byId.get(f))).pays)
          // A file where the runtime does not pay skips the compact attempt.
          // A file the scan did not see (outside the root) decides alone, by
          // the per-module rule, which never makes a bundle bigger either.
          session.sharedFiles = kept
          session.sharedDecision = kept.size > 0 ? 'smaller' : false
          const all = sharedPays(savings)
          if (all.calls > 0) session.logger?.info?.(`[unplugin-ata] ${all.calls} validator(s) can share one error runtime: ${kept.size ? `shared in ${kept.size} of ${savings.size} file(s), where what loads together saves more than its cost` : 'kept self-contained'}`)
        }
      }
      // `table` 'auto' decides the same way: the IR's validators go out as
      // plans for one shared interpreter where that makes what a page loads
      // smaller (src/compile-away.js tableFormsPay), compiled code otherwise.
      // A file the scan did not see keeps compiled code.
      session.zodConfigured = userOptions.compileAway !== false && (userOptions.zodResolver !== false || userOptions.zodSafeParse !== false) ? scanOnce(session).zodConfigured === true : false
      // The 2.0 core for the validators left on the runtime, where the
      // installed ata-validator has it (src/feature-core.js); `features:
      // false` keeps the full entry.
      session.coreFiles = null
      if (userOptions.compileAway !== false && userOptions.features !== false) {
        const api = await session.api()
        if (api.compiledModuleFor) session.coreFiles = await coreFilesFor(session, api, targetsBrowser(null) && !session.viteServe, userOptions)
      }
    session.tableDecision = false
      const apiForTable = userOptions.compileAway !== false && userOptions.ir !== false ? await session.api() : null
      if (apiForTable !== null && (userOptions.ir === true || apiForTable.irDefault) && (userOptions.table === undefined || userOptions.table === 'auto')) {
        const api = apiForTable
        if (api.ir && typeof api.ir.tableModule === 'function' && api.compiledModuleFor) {
          const sources = scanOnce(session)
          const byId = new Map(sources.map(([, id]) => [path.resolve(id), id]))
          const forms = tableForms(sources, cachedApi(session, api), userOptions.errorFields, forBrowser(null))
          const kept = await perLoad(session.loads, new Set(resolved([...forms.keys()])), async (files) => (await tableFormsPay(forms, files.map((f) => byId.get(f)))).pays)
          session.tableFiles = kept
          session.tableDecision = kept.size > 0
          let calls = 0
          for (const f of forms.values()) calls += f.calls
          if (calls > 0) session.logger?.info?.(`[unplugin-ata] ${calls} validator(s) could be table plans: ${kept.size ? `plans in ${kept.size} of ${forms.size} file(s), where what loads together outweighs the interpreter` : 'compiled code'}`)
        }
      }
    },

    async watchChange(id) {
      await session.compileIfMatching(id)
    },

    // compileAway: `new Validator(schema)` with a schema the build can read
    // becomes a validator compiled here, and the runtime compiler leaves the
    // bundle. See src/compile-away.js for what is replaced and what is not.
    // On unless the caller turned it off. It replaces a call only where the
    // compiled validator answers exactly as the runtime would, so being on by
    // default can cost a saving but not change a result.
    transformInclude(id) {
      if (userOptions.compileAway === false) return false
      const file = id.split('?')[0]
      return SOURCE.test(file) && !file.split(/[\\/]/).includes('node_modules')
    },

    async transform(code, id, hook) {
      const mayParse = userOptions.zodSafeParse !== false && code.includes('.safeParse(')
      if (!code.includes('ata-validator') && !code.includes('@rjsf/validator-ata') && !code.includes('@hookform/resolvers/zod') && !mayParse) return null
      if (session.ready) await session.ready
      // A module a schema's parts were read from is a dependency of this
      // file the bundler no longer sees once the import has left it: it is
      // named to the bundler, so a change to it rebuilds this file in a
      // watch or dev build.
      const watchFile = this && typeof this.addWatchFile === 'function' ? (f) => { try { this.addWatchFile(f) } catch {} } : undefined
      // Known only once the build's scan for a zod locale has run.
      const parseOn = mayParse && session.zodConfigured === false
      const api = await session.api()
      if (!api.compiledModuleFor) {
        // Only a caller who asked for it hears that it could not happen; on
        // by default, an older ata-validator just keeps the runtime.
        if (userOptions.compileAway === true && !session.warnedCompileAway) {
          session.warnedCompileAway = true
          session.logger?.warn?.('[unplugin-ata] compileAway needs ata-validator 1.36.0 or later; nothing was replaced')
        }
        return null
      }
      const file = id.split('?')[0]
      const scanned = session.sharedDecision !== undefined && session.scanned && session.scanned.has(path.resolve(file))
      // `schemaOf<T>()` needs the TypeScript checker, loaded once here; the
      // generator is only looked for in a file that names the call.
      if (code.includes('schemaOf')) await session.typeSchemas.ready()
      const kept = []
      // Under the ahead-of-time compile the compiled modules are virtual .js
      // modules (see compile-away.js, `virtual`), served by load() below.
      const virtual = session.onePass ? (src) => { const id = `ata-compiled:${session.virtual.size}.js`; session.virtual.set(id, src); return id } : undefined
      const coreOut = {}
      // The ata-validator copy this file resolves, where the build is for a
      // browser and that copy has the 2.0 entries: asked which options its
      // Validator refuses, for the report.
      let pageAta = null
      if (targetsBrowser(hook)) { try { pageAta = await featureCoreFor(file) } catch { pageAta = null } }
      // The 2.0 browser and worker entry, where the copy the file resolves
      // has it: the pieces the file's validators need are registered there,
      // in every build but one known to be for Node (as IDNA2008 below; on
      // the Node entry the imports are harmless), and under the Vite dev
      // server too, whose dependency optimizer hands the CommonJS pieces to
      // the page through its interop, beside the entry they register on.
      let webEntry = null
      if (!targetsNode(hook) && userOptions.features !== false) { try { webEntry = webEntryFor(file) } catch { webEntry = null } }
      const featureCore = !webEntry && session.coreFiles instanceof Set && session.coreFiles.has(path.resolve(file)) && targetsBrowser(hook) && !session.viteServe ? await featureCoreFor(file) : null
      const pageFeatures = featureCore && session.coreFiles.names ? session.coreFiles.names.get(path.resolve(file)) : undefined
      const tableOn = userOptions.table === true || ((userOptions.table === undefined || userOptions.table === 'auto') && session.tableFiles instanceof Set && session.tableFiles.has(path.resolve(file)))
      const out = compileAway(code, file, cachedApi(session, api), { zodResolver: userOptions.zodResolver !== false && session.zodConfigured === false, zodSafeParse: parseOn, watch: watchFile, resolveImport: session.resolveImport, table: tableOn, smallFormats: forBrowser(hook), errorFields: userOptions.errorFields, sharedErrors: scanned ? (session.sharedFiles && session.sharedFiles.has(path.resolve(file)) ? 'smaller' : false) : userOptions.sharedErrors, typeSchema: session.typeSchemas.schemaFor, kept, bunTarget: session.bunAot && api.bunTarget ? api.bunTarget : null, verifying: session.verifying, virtual, standardConsumers: userOptions.standardConsumers, ir: userOptions.ir === true || (userOptions.ir !== false && api.irDefault === true), featureCore, pageFeatures, webEntry, coreOut, pageAta, idna: targetsNode(hook) ? null : idnaFor(file) })
      // A file the build rewrote runs what the plugin's ata-validator wrote on
      // the ata-validator the file resolves: the build stops where their
      // versions differ (src/feature-core.js ataMismatch).
      if (out) { const differs = ataMismatch(file, api); if (differs !== null) throw new Error(differs) }
      const unread = webEntry && coreOut.unread ? coreOut.unread : []
      const refused = webEntry && coreOut.refused ? coreOut.refused : []
      if (out || kept.length || unread.length || refused.length) session.report.set(path.resolve(file), { replaced: out ? out.replaced - (out.zod || 0) : 0, kinds: out ? out.kinds : null, kept, zod: out ? out.zod || 0 : 0, zodParse: out ? out.zodParse || 0 : 0, zodBound: !!(out && out.zodBound), core: out && out.core ? out.core : null, web: !!coreOut.web, unread, refused })
      return out ? { code: out.code, map: out.map } : null
    },

    // The compiled modules of an ahead-of-time build, by their virtual ids.
    // `loadInclude` keeps the hook to those ids: without it Rspack and
    // webpack put every module of the build through the load rule, which
    // types what it loads as JavaScript, so an application's own JSON import
    // or inline SVG failed to parse.
    loadInclude(id) {
      return id.startsWith('ata-compiled:')
    },

    load(id) {
      const src = session.virtual.get(id)
      return src === undefined ? null : { code: src, map: null }
    },

    // The report: how many validators the build compiled away, and every
    // `new Validator(...)` it had to keep on the runtime, with the file, the
    // line and the reason. A kept call is the one thing that puts the runtime
    // compiler back in the bundle, so it is said out loud, once per build.
    // `report: false` turns it off.
    async buildEnd() {
      // `verify`: every schema compiled away is held against the runtime on
      // documents made from it, as `ata verify` does, and a disagreement fails
      // the build. `verify: true` checks 50 documents a schema, a number that
      // many; off by default, since it costs a build a few hundred ms a schema.
      // `verify` defaults to 'ci': the proof runs where it is cheap to wait
      // for, under CI (the CI environment variable), and not on every local
      // build. `true` or a number runs it everywhere, `false` never.
      const verify = userOptions.verify === undefined || userOptions.verify === 'ci' ? (process.env.CI ? true : false) : userOptions.verify
      if (verify && userOptions.compileAway !== false) {
        const api = await session.api()
        if (api.verify) await runVerify(session.verifying, api, verify, session.logger)
        else if (userOptions.verify !== undefined && userOptions.verify !== 'ci') throw new Error('[unplugin-ata] verify needs ata-validator 1.61.0 or later')
      }
      session.verifying.clear()
      if (userOptions.report === false || userOptions.compileAway === false) return
      let replaced = 0
      const kinds = { standard: 0, verdict: 0, plain: 0, errors: 0 }
      const kept = []
      // zodResolver calls are counted apart: a call left as written keeps zod
      // on that page, not ata-validator's runtime.
      let zod = 0
      const zodKept = []
      let core = 0
      let web = 0
      const unread = []
      const refused = []
      // Schemas whose safeParse the build answers, counted apart again.
      let parsed = 0
      const parseKept = []
      // Files that keep zod for a compiled refine that calls it.
      const zodStays = []
      for (const [file, r] of session.report) {
        if (r.core) { if (r.web) web++; else core++ }
        for (const u of r.unread || []) unread.push(`${path.relative(session.root || process.cwd(), file)}:${u.line ?? '?'} ${u.reason}`)
        for (const u of r.refused || []) refused.push(`${path.relative(session.root || process.cwd(), file)}:${u.line ?? '?'} ${u.reason}`)
        replaced += r.replaced
        zod += r.zod || 0
        parsed += r.zodParse || 0
        if (r.zodBound) zodStays.push(path.relative(session.root || process.cwd(), file))
        if (r.kinds) for (const k of Object.keys(kinds)) kinds[k] += r.kinds[k] || 0
        for (const k of r.kept) (k.parse ? parseKept : k.zod ? zodKept : kept).push(`${path.relative(session.root || process.cwd(), file)}:${k.line ?? '?'} ${k.reason}`)
      }
      session.report.clear()
      if (zod + zodKept.length > 0) {
        session.logger?.info?.(`[unplugin-ata] zodResolver: ${zod} of ${zod + zodKept.length} call${zod + zodKept.length === 1 ? '' : 's'} compiled at build time${zodKept.length ? `, ${zodKept.length} left as written with zod` : zodStays.length ? '' : ', zod is out of those files'}`)
        for (const line of zodKept) session.logger?.info?.(`[unplugin-ata] left as written: ${line}`)
      }
      if (core > 0) session.logger?.info?.(`[unplugin-ata] ${core} file${core === 1 ? '' : 's'} with validators left on the runtime load ata-validator's 2.0 core with only the features those validators need`)
      if (web > 0) session.logger?.info?.(`[unplugin-ata] ${web} file${web === 1 ? '' : 's'} register the ata-validator pieces their validators need (Validator.use)`)
      // A validator whose schema the build cannot read gets no pieces: on a
      // browser build its first call is refused if the schema needs one.
      for (const line of unread) session.logger?.warn?.(`[unplugin-ata] pieces not known: ${line}; register them with Validator.use(), or build the validator with load() from ata-validator/load`)
      // A validator the entry refuses for something no piece gives, or one it
      // could not be asked about (its thread failed): nothing is registered
      // for it, and on a browser build its first call may be refused.
      for (const line of refused) session.logger?.warn?.(`[unplugin-ata] pieces not registered: ${line}; register them with Validator.use(), or build the validator with load() from ata-validator/load`)
      if (parsed + parseKept.length > 0) {
        const n = parsed + parseKept.length
        session.logger?.info?.(`[unplugin-ata] safeParse: ${parsed} of ${n} zod schema${n === 1 ? '' : 's'} compiled at build time${parseKept.length ? `, ${parseKept.length} left as written with zod` : ''}`)
        for (const line of parseKept) session.logger?.info?.(`[unplugin-ata] left as written: ${line}`)
      }
      for (const file of zodStays) session.logger?.info?.(`[unplugin-ata] zod stays in ${file}: a compiled refine there calls zod`)
      if (replaced === 0 && kept.length === 0) return
      // What each compiled validator carries, so a reader can tell whether the
      // bundle holds an error pipeline and for which calls.
      const parts = [[kinds.standard, 'through ~standard alone'], [kinds.verdict, 'the verdict alone'], [kinds.plain, 'plain errors'], [kinds.errors, "ata's errors"]].filter(([n]) => n > 0).map(([n, what]) => `${n} ${what}`)
      const breakdown = parts.length > 1 ? ` (${parts.join(', ')})` : ''
      session.logger?.info?.(`[unplugin-ata] compileAway: ${replaced} validator${replaced === 1 ? '' : 's'} compiled at build time${breakdown}${kept.length ? `, ${kept.length} kept on the runtime` : ', the runtime compiler is out of the bundle'}`)
      for (const line of kept) session.logger?.warn?.(`[unplugin-ata] kept on the runtime: ${line}`)
    },

    // Where `schemas` globs resolve from. Vite says so in configResolved,
    // Webpack and Rspack in compiler.context, esbuild in absWorkingDir; Rollup
    // has no notion of a project root, so it takes the `root` option or the
    // working directory. `root` given explicitly wins everywhere.
    webpack(compiler) {
      if (!userOptions.root && compiler.context) session.root = compiler.context
      session.compiler = compiler
      session.entries = entryList(compiler.options && compiler.options.entry)
      session.entryBase = compiler.context
      session.logger = compiler.getInfrastructureLogger?.('unplugin-ata') ?? null
    },

    rspack(compiler) {
      if (!userOptions.root && compiler.context) session.root = compiler.context
      session.compiler = compiler
      session.entries = entryList(compiler.options && compiler.options.entry)
      session.entryBase = compiler.context
      session.logger = compiler.getInfrastructureLogger?.('unplugin-ata') ?? null
    },

    esbuild: {
      setup(build) {
        const cwd = build.initialOptions && build.initialOptions.absWorkingDir
        if (!userOptions.root && cwd) session.root = cwd
        session.entries = entryList(build.initialOptions && build.initialOptions.entryPoints)
        session.esbuildPlatform = (build.initialOptions && build.initialOptions.platform) || 'browser'
        session.entryBase = cwd || process.cwd()
        // esbuild gives a plugin no logger either. The report goes to the
        // console as esbuild's own lines do, by the build's logLevel
        // ('warning' where none is set): warnings from 'warning' up, the
        // rest from 'info' up.
        if (!session.logger && !userOptions.logger) {
          const level = ['silent', 'error', 'warning', 'info', 'debug', 'verbose'].indexOf((build.initialOptions && build.initialOptions.logLevel) || 'warning')
          session.logger = { info: level >= 3 ? (m) => console.log(m) : undefined, warn: level >= 2 ? (m) => console.warn(m) : undefined }
        }
      },
    },

    // Bun.build: the `root` of its config when given, else the working
    // directory. The same plugin runs under `bun build --compile` through
    // Bun.build({ compile }), where the compiled validators replace the
    // runtime in the executable.
    bun: {
      async setup(build) {
        const root = build.config && build.config.root
        if (!userOptions.root && root) session.root = root
        // `Bun.build({ compile: { aot: true } })`: the executable is compiled
        // ahead of time, and each module compiled from the `schemas` globs
        // gets a `.bun.ts` beside it (the Bun target): the schema as a type,
        // the module's functions with the type on them, and a typed
        // parse(text). `bunTarget: false` leaves it out; `bunTarget: true`
        // writes it without the aot flag.
        const compile = build.config && build.config.compile
        session.bunAot = userOptions.bunTarget === true || (userOptions.bunTarget !== false && !!(compile && typeof compile === 'object' && compile.aot === true))
        // The glob compile writes the Bun target beside each module.
        session.options.bunTarget = session.bunAot
        // Every module the build writes then takes the form made for the
        // compiler (ata-validator's 'jsc-aot' target: a closed object's keys
        // read once and compared in order), which costs a few ns on the JIT,
        // where it is not used. The form follows the executable, not the
        // bunTarget option: a module in an aot executable takes it either
        // way, and so does the one-pass error function.
        const aot = !!(compile && typeof compile === 'object' && compile.aot === true)
        if (session.bunAot || aot) {
          const api = await session.api()
          if (api.bunTarget && typeof api.bunTarget.setTargetEngine === 'function') api.bunTarget.setTargetEngine('jsc-aot')
          session.onePass = true
          session.options.onePass = true
        }
      },
    },

    // Under a Bun build compiled ahead of time, an import of a module the
    // plugin compiled from a schema goes to the `.bun.ts` written beside it,
    // which exports the same names (validate, isValid, the default) with the
    // schema's type on them, the type itself, and parse(). A project can do
    // the same without the plugin with an "aot" condition in its package.json
    // `imports`, which Bun's compiler reads and nothing else does.
    resolveId(id, importer) {
      if (id.startsWith('ata-compiled:')) return { id }
      if (!session.bunAot || !importer || !id.startsWith('.')) return null
      // The .bun.ts imports the module beside it by that name; sending that
      // import back to itself would make it its own fallback.
      if (/\.bun\.ts$/.test(importer.split('?')[0])) return null
      const abs = path.resolve(path.dirname(importer.split('?')[0]), id)
      for (const f of [abs, abs + '.js', abs + '.mjs', abs + '.cjs']) {
        if (!/\.(m?js|cjs)$/.test(f) || !fs.existsSync(f)) continue
        const bun = f.replace(/\.(m?js|cjs)$/, '.bun.ts')
        if (fs.existsSync(bun)) return { id: bun }
        return null
      }
      return null
    },

    // The entries of the build, for the loads of src/first-load.js. Each
    // bundler hands them over in its own hook; where none does, or an entry
    // is a function, the loads are read from the imports alone.
    rollup: { options(o) { session.entries = entryList(o && o.input) } },
    rolldown: { options(o) { session.entries = entryList(o && o.input) } },

    vite: {
      configResolved(config) {
        if (!userOptions.root) session.root = config.root || session.root
        session.vite = true
        session.viteSsr = !!(config.build && config.build.ssr)
        session.viteServe = config.command === 'serve'
        const b = config.build || {}
        const lib = b.lib && b.lib.entry
        const input = (b.rollupOptions && b.rollupOptions.input) || (b.rolldownOptions && b.rolldownOptions.input) || lib
        session.entries = input ? entryList(input) : ['index.html']
        session.entryBase = config.root || session.root
        session.logger = config.logger
        // Carry Vite's resolve.alias into the .ts loader so aliased imports in
        // schema files resolve. tsconfig `paths` are handled by jiti directly.
        session.options.alias = normalizeAlias(config.resolve && config.resolve.alias)
      },

      async handleHotUpdate(ctx) {
        const result = await session.compileIfMatching(ctx.file)
        // An OpenAPI document gives a list, one entry per document.
        if (result && (Array.isArray(result) ? result.some((r) => r.changed) : result.changed)) {
          session.logger?.info?.(`[unplugin-ata] recompiled ${path.relative(session.root, ctx.file)}`)
        }
        return undefined
      },
    },
  }
  // webpack and Rspack run buildStart beside the build of the entries
  // (unplugin taps `make`, a parallel hook), so a file can reach transform()
  // while the choices are still being made. buildStart keeps its promise, and
  // transform() waits on it.
  const start = hooks.buildStart
  hooks.buildStart = function () { session.ready = start.call(this); return session.ready }
  return hooks
}

const unplugin = /* #__PURE__ */ createUnplugin(unpluginFactory)

// The verify step: every schema compiled away in the build, held against the
// runtime through ata-validator's verifySource; a disagreement throws, which
// fails the build in every bundler. `count` is `true` for 50 documents a
// schema or a number.
async function runVerify (entries, api, count, logger) {
  if (!api.verify) throw new Error('[unplugin-ata] verify needs ata-validator 1.61.0 or later')
  const n = typeof count === 'number' ? count : 50
  const failed = []
  let checked = 0
  for (const [key, { schema, src, options }] of entries) {
    checked++
    // A runtime that throws on a generated document has not answered as the
    // module does either, and is named with the validator it happened on.
    let r
    // `options`: a module written with build options (formats, schemas,
    // assertFormat) is held against a runtime built with the same ones.
    try { r = await api.verify.verifySource(schema, src, { generate: n, name: key, ...(options ? { options } : {}) }) } catch (e) { failed.push(`${key}: could not be held against the runtime: ${e && e.message ? e.message : e}`); continue }
    if (!api.verify.ok(r)) failed.push(api.verify.renderReport([r]))
  }
  entries.clear()
  if (failed.length) throw new Error(`[unplugin-ata] verify: ${failed.length} compiled validator(s) disagree with the runtime\n${failed.join('\n')}`)
  if (checked) logger?.info?.(`[unplugin-ata] verify: ${checked} compiled validator(s) answer as the runtime does on ${n} generated documents each`)
}

export default unplugin
export { compile, __internal, runVerify }
