// unplugin-ata: build-time schema compilation for Vite, Webpack, Rollup,
// Rolldown, esbuild and Rspack, through unplugin. The work happens in
// src/core.js; this file maps it onto the hooks every bundler shares
// (buildStart, watchChange) and the two Vite has on top (configResolved for
// the root, the logger and resolve.alias; handleHotUpdate for dev).
//
// esbuild has no watch hook in unplugin, so under `esbuild --watch` schemas
// compile on each build start but a schema edit alone does not trigger one.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createUnplugin } from 'unplugin'
import { markPure, schemaExports } from './zod-pure.js'
import { kindOf, readsForPage } from './zod-reads.js'
import { envForPage, mayHoldEnv } from './zod-env.js'
import { createSession, normalizeAlias, compile, __internal } from './core.js'
import { moduleParts, usedOf, zodReach, nameNeedsZod, loadsNothing, withoutEffects, packageFiles } from './zod-reach.js'
import { nextPages, formsByPage, packageBringsZod, isKnown } from './page-loads.js'
import { splitModule, redirectImports, fixedExport, CLEAN } from './zod-split.js'
import { compileAway, runtimeImports, sharedSavings, sharedPays, tableForms, tableFormsPay, nodesForms, nodesFormsPay, ownNodesForms, ownNodesPay, clearSizes, mayCallParse, asksInCatch } from './compile-away.js'
import { importsOf, resolverFor, aliasesFor, firstLoads, perLoad, htmlScripts, zodThrough } from './first-load.js'
import { featureCoreFor, ataMismatch, idnaFor } from './feature-core.js'
import { webEntryFor } from './web-entry.js'
import { workspaceResolve, relativeResolve, appPaths } from './workspace-resolve.js'

const SOURCE = /\.[cm]?[jt]sx?$/

// Source files the application may import, for the sharedErrors scan: what
// the transform would see, without node_modules, build output, tests and
// dot-directories. Only files that mention ata-validator are kept as
// sources; every file's imports are kept, component files included, for the
// loads of src/first-load.js.
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', '.git', '.next', '.nuxt', '.output', '.svelte-kit', '.turbo', '.cache'])
// Build output under another name, at the top of the project: dist-lib,
// dist_esm, build-prod, out.cjs, lib-dist. A bundle there carries zod's own
// code, which reads as the application configuring zod (ZOD_CONFIGURED), and
// validators the page does not load. Only at the top: further down such a
// name is as often a route (sign-out, pre-build) as output.
const OUTPUT_DIR = /^(?:dist|build|out)[-_.]|[-_.](?:dist|build|out)$/i
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/
const COMPONENT = /\.(?:vue|svelte|astro)$/
const ZOD_CONFIGURED = /\.config\s*\(\s*[^)\s]|\bsetErrorMap\b|zod\/(?:v4\/)?locales|\blocales\s*\.\s*[a-zA-Z]+\s*\(|\bimport\s*(?:[\w$]+\s*,\s*)?\{[^}]*\bconfig\b[^}]*\}\s*from\s*['"]zod(?:\/v4)?(?:\/(?:core|mini))?['"]/g
// Where a file configures zod's messages for the application: the text that
// says so, or null. zod's own modules inside a bundle (under the path
// comment a bundler writes, `// node_modules/zod/v4/locales/en.js`) are not
// the application's configuration, and a file that holds them is a bundle.
// A module that may be handed what parse() throws and asks it for what only
// zod's error has: its class, its methods, or what format() gives.
const ZOD_ERROR = /\bZodError\b|(?<!\berror\s*\??)\.\s*flatten\s*\(|\._errors\b/
// `result.error.flatten()` is of safeParse(). format() is also what dates are
// written with, so only one read in a catch counts.
const readsZodError = (code) => ZOD_ERROR.test(code) || (/\bcatch\b/.test(code) && /\.(?:format|flatten)\s*\(/.test(code) && asksInCatch(code))
function zodConfiguredIn(code) {
  if (!code.includes('zod') || /node_modules[\\/]zod[\\/]/.test(code)) return null
  ZOD_CONFIGURED.lastIndex = 0
  const m = ZOD_CONFIGURED.exec(code)
  return m ? m[0].trim() : null
}
function scanSources(root, skip = null) {
  const out = []
  const imports = new Map()
  const walk = (dir, depth) => {
    if (depth > 12) return
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'test' && e.name !== 'tests' && !(depth === 0 && OUTPUT_DIR.test(e.name)) && !(skip && skip.has(path.resolve(p)))) walk(p, depth + 1); continue }
      const source = SOURCE.test(e.name)
      if (!e.isFile() || !(source || COMPONENT.test(e.name)) || TEST_FILE.test(e.name)) continue
      let code
      try { if (fs.statSync(p).size > 1 << 20) continue; code = fs.readFileSync(p, 'utf8') } catch { continue }
      imports.set(path.resolve(p), importsOf(code))
      // zod's messages changed for the whole application (a locale, a global
      // error map): what the build learns from zod is then not what the page
      // would say, so no zodResolver call is replaced (src/zod-resolver.js).
      // The first such file, and what in it says so, for the report.
      if (!out.zodConfigured) { const hit = zodConfiguredIn(code); if (hit !== null) out.zodConfigured = { file: path.resolve(p), text: hit.slice(0, 40) } }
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
  // The bundler's own output folders, where it says them (Vite's outDir,
  // webpack's and Rspack's output.path, esbuild's outdir), whatever their name.
  const sources = scanSources(root, session.outDirs instanceof Set ? session.outDirs : null)
  session.scanned = new Set(sources.map(([, id]) => path.resolve(id)))
  session.scannedSources = sources
  const byRoot = resolverFor(new Set(sources.imports.keys()), root, aliasesFor(root, session.options && session.options.alias))
  // The scan of a repository's folder says how each file's own application
  // reads an import (src/scan.js).
  const resolve = typeof session.scanPaths === 'function' ? (spec, from) => session.scanPaths(spec, from) || byRoot(spec, from) : byRoot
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

// A bundler names a file by its real path; an entry may be given through a link.
const realFile = (f) => { try { return fs.realpathSync(f) } catch { return path.resolve(f) } }
export const unpluginFactory = (userOptions = {}) => {
  const session = createSession(userOptions)
  session.scanPaths = userOptions.scanPaths
  if (userOptions.zodSkip !== undefined && ![userOptions.zodSkip].flat().every((p) => typeof p === 'string')) throw new Error('[unplugin-ata] zodSkip takes a file or a glob, or a list of them, from the project\'s root')
  const skips = [userOptions.zodSkip ?? []].flat().map((p) => __internal.globToRegExp(p.replace(/^\.\//, '')))
  const zodSkip = skips.length === 0 ? undefined : (file) => { const at = path.relative(session.root || process.cwd(), realFile(file)).split(path.sep).join('/'); return skips.some((re) => re.test(at)) }

  // Whether what a transform writes goes to a browser, for `smallFormats`
  // 'auto': a form checks an address once a submit, so the smaller check is
  // the better one there, and a server keeps the faster scanner. Known under
  // webpack and Rspack (the compiler's target), Vite (the ssr flag), esbuild
  // (the platform) and Turbopack (the loader's target); elsewhere the
  // scanner stays.
  const forBrowser = (hook) => typeof userOptions.smallFormats === 'boolean' ? userOptions.smallFormats : targetsBrowser(hook)
  // The target alone, whatever smallFormats says: the pieces of the 2.0
  // browser entry and IDNA2008 are for a browser build, and a zod call is
  // left as written only in a file that goes to a browser (zodStaysFor).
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
  // `prefer`: 'bytes' takes the nodes form wherever it is smaller, 'auto' (the
  // default) on a browser target only, 'speed' never. 'speed' also takes the
  // server form (ata-validator/build serverModuleFor) in a build that is not
  // known to be for a browser; its bundle carries the error pipeline: on the product schema of a public benchmark it took 1 ms
  // more to load and 1.5 ms more at the first errors read.
  const prefer = userOptions.prefer === 'bytes' || userOptions.prefer === 'speed' ? userOptions.prefer : 'auto'
  const nodesWanted = (hook) => prefer === 'bytes' || (prefer === 'auto' && targetsBrowser(hook))
  const targetsNode = (hook) => {
    if (hook && typeof hook.target === 'string') return hook.target === 'node'
    if (session.compiler) { const o = session.compiler.options || {}; return !!(o.externalsPresets && o.externalsPresets.node === true) }
    if (session.esbuildPlatform !== undefined) return session.esbuildPlatform === 'node'
    return false
  }

  // Whether the target is known at all: under Rollup, Rolldown, Bun and the
  // scan it is not.
  const targetKnown = (hook) => !!((hook && typeof hook.target === 'string') || session.compiler || session.vite || session.esbuildPlatform !== undefined)

  // Table plans, and the direct form that takes their place, trade the speed
  // of a check for bytes a page loads. A build known to be for a server loads
  // none, and `prefer: 'speed'` says so by hand: both keep written modules.
  // Where the target is not known (Rollup, Rolldown) a page is assumed.
  const plansWanted = (hook) => prefer === 'bytes' || (prefer === 'auto' && (targetsBrowser(hook) || !targetKnown(hook)))

  // A zodResolver or safeParse call is left as written in a file that goes
  // to a browser where zod stays on the page through a module the file still
  // imports: the compiled check would come on top of zod, not in its place
  // (src/compile-away.js compileAway, src/first-load.js zodThrough). A file
  // built for a server is not asked: no page loads it. Where the target is
  // not known, a file that says 'use client' or imports zodResolver, which
  // is a hook's argument, is taken as one for a browser. `zodAlways: true`
  // compiles every call the build can read, as before.
  const USE_CLIENT = /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/|\s)*['"]use client['"]/
  const SITE_FILE = (code, parseOn, throwsOn = false) => (throwsOn && mayCallParse(code)) || code.includes('@hookform/resolvers/zod') || (parseOn && code.includes('.safeParse('))
  // `ataDir` is withAta's: the folder Next.js runs in.
  const ofApp = typeof userOptions.ataDir === 'string' ? appPaths(aliasesFor(userOptions.ataDir)) : () => null
  // What the compile follows a schema's import with: the build's own paths,
  // then the application's.
  const byPaths = () => session.resolveImport ? (spec, from) => session.resolveImport(spec, from) || ofApp(spec, from) : undefined
  // While the pages are read (pageForms) each import is looked for once, and
  // so it is all through Turbopack's production build, whose files stay as
  // they are: there a module is read, and asked about, once as well. Every
  // file of a page asks again for all that lies under it.
  let looked = null
  let still = false
  const stands = () => { if (!still) { still = true; looked = new Map() } }
  const resolveFrom = (spec, from) => {
    if (looked === null) return resolveNow(spec, from)
    let at = looked.get(from)
    if (at === undefined) { const dir = path.dirname(from); at = looked.get(dir + path.sep); if (at === undefined) looked.set(dir + path.sep, at = new Map()); looked.set(from, at) }
    let to = at.get(spec)
    if (to === undefined) { to = resolveNow(spec, from); if (to) to = path.resolve(to); at.set(spec, to) }
    return to
  }
  const resolveNow = (spec, from) => (session.resolveImport ? session.resolveImport(spec, from) : null) || relativeResolve(spec, from) || workspaceResolve(spec, from) || ofApp(spec, from)
  const filesOf = (r, from) => { const out = []; for (const spec of r.s) { const t = resolveFrom(spec, from); if (t && t !== from) out.push(looked === null ? path.resolve(t) : t) } return out }
  // A build that is certainly for a page: Vite's client build, and a webpack
  // or Rspack compiler for the web that is not Next's for the edge, which
  // calls itself one. esbuild's browser platform is also what a Worker is
  // built with, so there, and where the target is not known, only `zodEnv:
  // true` says so. The scan reads a project as a page would load it.
  const pageOnly = (hook) => {
    if (userOptions.zodEnv === false || userOptions.zodSafeParse === false || session.zodConfigured !== false) return false
    if (userOptions.scan === true) return true
    // Turbopack's loader is told `web` for the edge too; withAta's rule for
    // the browser says which it is.
    if (hook && typeof hook.target === 'string') return hook.target === 'web' && hook.page === true
    if (session.compiler) return targetsBrowser(hook) && !/edge|server|worker/i.test(session.compiler.name || '') && ![].concat(session.compiler.options.target).some((t) => /worker|node|edge/.test(String(t)))
    if (session.vite) return targetsBrowser(hook) && (!(hook && hook.environment) || hook.environment === 'client')
    return userOptions.zodEnv === true && (!targetKnown(hook) || targetsBrowser(hook))
  }
  // createEnv of @t3-oss/env without its zod (src/zod-env.js).
  const envFor = (code, file, api, zodOptions, watch) => {
    if (!mayHoldEnv(code)) return null
    return envForPage(code, file, {
      resolve: resolveFrom,
      watch,
      compile: (text, given) => {
        const kept = []
        const out = compileAway(text, file, api, { ...zodOptions, zodResolver: false, zodSafeParse: true, given, kept, sharedErrors: false })
        if (out && out.zodParse === 1) return out
        return { why: kept.length ? kept[0].reason.replace(/^__ataEnvSchema\.safeParse\(\): /, '') : undefined }
      },
    })
  }
  // schema.parse(value) throws its error to code no file shows: a handler or
  // an error boundary that may ask for an instance of zod's class. It is
  // compiled only where the build reads every page the file is on, which is
  // Next.js's production build (pageForms), and none of them says its name.
  const throwsOn = (hook) => {
    // `ataDir` says that withAta runs it: folders named as Next.js's prove
    // nothing under a bundler of its own, whose entry is not read.
    if (typeof userOptions.ataDir !== 'string' || userOptions.zodSafeParse === false || !pageOnly(hook) || session.zodConfigured !== false) return false
    if (hook && typeof hook.target === 'string' ? hook.production !== true : !(session.compiler && session.compiler.options.mode === 'production')) return false
    return pagesOf().length > 0
  }
  const pagesOf = () => {
    const root = userOptions.ataDir || session.root || process.cwd()
    if (!session.nextPages || session.nextPages.root !== root) session.nextPages = { root, pages: nextPages(root) }
    return session.nextPages.pages
  }
  const zodOptionsFor = (api) => ({ zodSkip, zodResolver: userOptions.zodResolver !== false && session.zodConfigured === false, zodSafeParse: userOptions.zodSafeParse !== false && session.zodConfigured === false, resolveImport: byPaths(), ir: userOptions.ir === true || (userOptions.ir !== false && api.irDefault === true) })
  const ZOD_IMPORT = /^(?:zod(?:\/.*)?|@hookform\/resolvers\/zod)$/
  // What the modules below a file are, each read once per version of it: as
  // the build leaves it, with its own calls compiled where they can be, so a
  // form under a form does not keep zod for a schema the build takes out of
  // it. A build for a page and one for the edge are read apart.
  const factsFor = (hook, api, zodOptions) => {
    if (!session.zodFacts) session.zodFacts = new Map()
    const page = pageOnly(hook); const throws = throwsOn(hook); const key = page + ' ' + throws
    if (!session.zodFacts.has(key)) session.zodFacts.set(key, new Map())
    const known = session.zodFacts.get(key)
    return (f) => {
      const had = known.get(f)
      if (still && had) return had.out
      let stat
      try { stat = fs.statSync(f) } catch { return null }
      if (had && had.mtime === stat.mtimeMs) return had.out
      let out = null
      known.set(f, { mtime: stat.mtimeMs, out })
      try {
        if (SOURCE.test(f) && stat.size <= 1 << 20) {
          const written = fs.readFileSync(f, 'utf8'); const source = (page && !f.split(/[\\/]/).includes('node_modules') && plainOf(f, written, hook)?.code) || written; let text = source
          if (page && !f.split(/[\\/]/).includes('node_modules')) { const e = envFor(text, f, api, zodOptions); if (e && e.code !== undefined) text = e.code }
          if (SITE_FILE(text, zodOptions.zodSafeParse, throws) && !f.split(/[\\/]/).includes('node_modules')) {
            try { const r = compileAway(text, f, api, { ...zodOptions, zodParse: throws, sharedErrors: false }); if (r) text = r.code } catch {}
          }
          const r = runtimeImports(text, f)
          if (r) {
            // Its parts are read only where its imports alone say zod stays.
            // Schemas are marked in a file the build does not rewrite
            // otherwise (pureOf in transform).
            const marks = text === source && userOptions.zodPure !== false && !targetsNode(hook) && hooks.transformInclude(f)
            let parts
            out = { source, text, zod: r.zod, server: r.server, s: r.s, files: filesOf(r, f), get parts () { return parts === undefined ? (parts = moduleParts(text, marks, (s, n) => isSchema(s, n, f))) : parts } }
          }
        }
      } catch { out = null }
      known.set(f, { mtime: stat.mtimeMs, out })
      return out
    }
  }
  // Whether what a module exports under a name is a zod schema that only
  // building it made (src/zod-pure.js).
  const isSchema = (spec, name, from, seen = new Set()) => {
    const to = fileOf(spec, from); const key = to + '\0' + name
    if (!to || !SOURCE.test(to) || seen.has(key) || to.split(/[\\/]/).includes('node_modules')) return false
    seen.add(key)
    if (!session.schemaFiles) session.schemaFiles = new Map()
    let had = session.schemaFiles.get(to); let stat
    if (!had || !still) try { stat = fs.statSync(to) } catch { return false }
    if (!had || (stat && had.mtime !== stat.mtimeMs)) {
      let code = ''; try { if (stat.size <= 1 << 20) code = fs.readFileSync(to, 'utf8') } catch {}
      had = { mtime: stat.mtimeMs, ...schemaExports(code, (s, n) => isSchema(s, n, to, seen)) }
      // An answer cut short by a cycle is not kept.
      if (seen.size === 1) session.schemaFiles.set(to, had)
    }
    const x = had.out.get(name)
    return x === true || (x ? isSchema(x[0], x[1], to, seen) : had.stars.some((s) => isSchema(s, name, to, seen)))
  }
  // A module as it is written, read for whether loading it does anything:
  // the same answer in every process of a build, whatever was read before.
  const asWritten = (f) => {
    if (!session.written) session.written = new Map()
    const had = session.written.get(f)
    if (still && had) return had.out
    let stat; try { stat = fs.statSync(f) } catch { return null }
    if (had && had.mtime === stat.mtimeMs) return had.out
    let out = null
    try {
      const code = SOURCE.test(f) && stat.size <= 1 << 20 ? fs.readFileSync(f, 'utf8') : null
      const r = code === null ? null : runtimeImports(code, f)
      if (r) out = { server: r.server, s: r.s, parts: moduleParts(code, true, (s, n) => isSchema(s, n, f)) }
    } catch {}
    session.written.set(f, { mtime: stat.mtimeMs, out })
    return out
  }
  // The modules of the project by what they import, from the build's scan,
  // and from there into the packages of the same workspace, which lie outside
  // the folder the build runs in. null for a module nothing led to.
  const importersOf = (to) => {
    if (!session.scannedSources) return null
    if (!session.importers) {
      session.importers = new Map(); const known = new Map()
      const all = new Map(session.scannedSources.imports)
      for (const [f, i] of all) for (const s of new Set([...i.s, ...i.d])) {
        if (ZOD_IMPORT.test(s)) continue
        const key = path.dirname(f) + '\0' + s
        if (!known.has(key)) known.set(key, fileOf(s, f))
        const t = known.get(key)
        if (!t || t.split(/[\\/]/).includes('node_modules')) continue
        // A Map gives what is added to it while it is walked.
        if (!all.has(t)) { let code = ''; try { if (SOURCE.test(t) && fs.statSync(t).size <= 1 << 20) code = fs.readFileSync(t, 'utf8') } catch {} all.set(t, importsOf(code)) }
        if (!session.importers.has(t)) session.importers.set(t, new Map())
        const m = session.importers.get(t); if (!m.has(f)) m.set(f, new Set()); m.get(f).add(s)
      }
    }
    const had = session.importers.get(to)
    return had ? [...had] : null
  }
  // The plain values a file reads of zod constants, written as they are
  // (src/zod-reads.js), in a production build for a page.
  const plainOf = (file, code, hook) => {
    if (userOptions.zodPure === false || userOptions.compileAway === false || !pageOnly(hook)) return null
    if (hook && typeof hook.target === 'string' ? hook.production !== true : session.compiler ? session.compiler.options.mode !== 'production' : session.viteServe === true) return null
    if (!session.plainReads) session.plainReads = new Map()
    const had = session.plainReads.get(file)
    if (had && had.code === code) return had.out
    let out = null
    try {
      out = readsForPage(code, file, {
        resolve: fileOf,
        text: (f) => { try { return fs.readFileSync(f, 'utf8') } catch { return null } },
        kind: (f) => {
          if (!session.kinds) session.kinds = new Map()
          if (!session.kinds.has(f)) { let k = { zod: false, hands: false }; try { k = kindOf(fs.readFileSync(f, 'utf8')) } catch {} session.kinds.set(f, k) }
          return session.kinds.get(f)
        },
        inert: (f) => loadsNothing(f, asWritten, fileOf, withoutEffects),
        importers: importersOf,
      })
    } catch { out = null }
    session.plainReads.set(file, { code, out })
    return out
  }
  // Whether transform may write a file again beyond marking its schemas; such
  // a file is never written in two as well.
  const mayRewrite = (code) => code.includes('ata-validator') || code.includes('@rjsf/validator-ata') || code.includes('@hookform/resolvers/zod') || (userOptions.zodSafeParse !== false && code.includes('.safeParse('))
  const fileOf = (s, f) => { const to = resolveFrom(s, f); return to ? looked === null ? path.resolve(to) : to : null }

  // Turbopack's build for a page, where a module that needs zod for a part of
  // itself is written in two (src/zod-split.js).
  const splitsPages = (hook) => !!hook && hook.target === 'web' && hook.page === true && userOptions.zodPure !== false && userOptions.compileAway !== false
  const pageParts = (facts) => {
    if (!session.pageSplits) session.pageSplits = new Map()
    const known = session.pageSplits
    const needed = new Map(); const told = { free: new Set(), zod: new Set() }
    const needs = (to, name) => {
      const key = to + '\0' + name
      if (!needed.has(key)) needed.set(key, nameNeedsZod(to, name, facts, fileOf, withoutEffects, told))
      return needed.get(key)
    }
    const split = (f) => {
      const x = facts(f)
      if (!x || x.server || x.text !== x.source || !hooks.transformInclude(f)) return null
      const had = known.get(f)
      if (had && had.source === x.source) return had.out
      // A module that asks for itself through a cycle stays whole.
      const entry = { source: x.source, out: null }
      known.set(f, entry)
      if (!zodThrough(null, [f], facts)) return null
      entry.out = splitText(x.source, f)
      return entry.out
    }
    // Whether what a module exports under a name can never change.
    const fixed = (s, name, f, seen = new Set()) => {
      const to = fileOf(s, f); const x = to && facts(to); const key = to + '\0' + name
      if (!x || x.server || seen.has(key)) return false
      seen.add(key)
      return fixedExport(x.source, name, (s, n) => fixed(s, n, to, seen))
    }
    const splitText = (text, f) => mayRewrite(text) ? null : splitModule(text, f, {
      schema: (s, name) => isSchema(s, name, f),
      fixed: (s, name) => fixed(s, name, f),
        needs: (s, name) => { if (ZOD_IMPORT.test(s)) return true; const to = fileOf(s, f); return to !== null && needs(to, name) },
        run: (s) => {
          if (ZOD_IMPORT.test(s)) return 'drop'
          const to = fileOf(s, f)
          if (to === null) return 'keep'
          if (loadsNothing(to, facts, fileOf, withoutEffects)) return 'drop'
          return zodThrough(null, [to], facts) ? 'zod' : 'keep'
        },
        names: (s) => { const to = fileOf(s, f); if (to === null) return null; const x = split(to); if (x) return x.names; const y = facts(to); return y && y.parts && !needs(to, '*') ? new Set(y.parts.exports.keys()) : null },
      })
    const redirect = (code, file) => redirectImports(code, file, (s) => {
      const to = ZOD_IMPORT.test(s) ? null : fileOf(s, file)
      const part = to && to !== file ? split(to) : null
      if (!part) return null
      const rel = path.relative(path.dirname(file), to).split(path.sep).join('/')
      return { names: part.names, spec: (rel[0] === '.' ? rel : './' + rel) + CLEAN }
    })
    // A module as Turbopack is given it, `<file>?ata-clean` for its first
    // part: what zodThrough walks.
    const given = (node) => {
      const clean = node.endsWith(CLEAN); const file = clean ? node.slice(0, -CLEAN.length) : node
      const x = facts(file)
      if (!x || x.server) return x
      return loads(textOf(node), file)
    }
    const textOf = (node) => {
      const clean = node.endsWith(CLEAN); const file = clean ? node.slice(0, -CLEAN.length) : node
      const part = split(file)
      const text = part ? (clean ? part.clean : part.whole).code : facts(file).text
      return redirect(text, file)?.code ?? text
    }
    const loads = (text, file) => {
      const r = runtimeImports(text, file)
      if (!r) return null
      const files = []
      for (const s of r.s) { const to = fileOf(s, file); if (to && (to !== file || s.endsWith(CLEAN))) files.push(s.endsWith(CLEAN) ? to + CLEAN : to) }
      return { zod: r.zod, server: r.server, files }
    }
    return { split, splitText, redirect, given, loads, textOf }
  }

  const zodStaysFor = (file, code, hook, api, zodOptions) => {
    if (userOptions.zodAlways === true || session.onePass) return undefined
    const forPage = targetKnown(hook) ? targetsBrowser(hook) : (USE_CLIENT.test(code.slice(0, 2000)) || code.includes('@hookform/resolvers/zod'))
    if (!forPage) return undefined
    const facts = factsFor(hook, api, zodOptions)
    const root = session.root || process.cwd()
    return (written) => {
      const r = runtimeImports(written, file)
      if (!r) return null
      const from = path.resolve(file)
      let hit = zodThrough(from, filesOf(r, file), facts)
      // The imports reach zod; whether what this file reads of them does.
      // Turbopack (its loader hands the target over) keeps a module's import
      // of zod where only unread code used it, so there it is asked of the
      // modules as they are written for it.
      if (hit && splitsPages(hook)) {
        const pages = pageParts(facts)
        const own = pages.loads(pages.redirect(written, from)?.code ?? written, from)
        if (own) { hit = zodThrough(from, own.files, pages.given); if (hit) hit = hit.replace(CLEAN, '') }
      } else if (hit && !(hook && typeof hook.target === 'string')) {
        const parts = moduleParts(written, false)
        if (parts) hit = zodReach(from, { parts, s: r.s }, facts, fileOf, withoutEffects)
      }
      if (hit) return path.relative(root, hit)
      const found = pageForms(hook, facts)
      // Its error goes to whoever loads it: only a page that was read.
      if (written.includes('__ataZThrower') && !(found && found.has(from))) return 'a page the build did not read'
      const held = found && found.get(from)
      return held ? `${path.relative(root, held.through)}, on the page ${path.relative(root, held.page)}` : null
    }
  }

  // The forms of a Next.js application by the pages they are on
  // (src/page-loads.js): read once per build, where the first form is met. In
  // development a page's size is not the question, and it is not read.
  const pageForms = (hook, facts) => {
    if (hook && typeof hook.target === 'string' && !(hook.page === true && hook.production === true)) return null
    if (session.compiler && session.compiler.options && session.compiler.options.mode === 'development') return null
    if (session.vite) return null
    const root = userOptions.ataDir || session.root || process.cwd()
    if (!session.pageForms) session.pageForms = new Map()
    if (session.pageForms.has(root)) return session.pageForms.get(root)
    session.pageForms.set(root, null)
    const pages = pagesOf()
    if (!pages.length) return null
    const split = splitsPages(hook) ? pageParts(facts) : null
    const inside = (specs, f) => { const out = []; for (const s of specs) { const to = ZOD_IMPORT.test(s) ? null : fileOf(s, f); if (to && to !== f) out.push(to) } return out }
    // The first of its imports that needs zod in the browser, or that is not
    // found: what is not known does not count as free of zod.
    const byPackage = (specs, f, server = false) => { for (const s of specs) if (!ZOD_IMPORT.test(s) && s[0] !== '.' && s[0] !== '/' && fileOf(s, f) === null && packageBringsZod(s, f, server)) return s; for (const s of specs) if (!ZOD_IMPORT.test(s) && fileOf(s, f) === null && !isKnown(s, f)) return s; return null }
    const unread = (f) => SOURCE.test(f) ? { zod: f, next: [], later: [], form: null } : null
    const formOf = (f, x) => x.text !== x.source && SITE_FILE(x.source, userOptions.zodSafeParse !== false, throwsOn(hook)) ? f : null
    // getServerSideProps and the like leave a page before it is bundled, with
    // the imports only they read.
    const asPage = new Map()
    for (const p of pages) if (p.client) { const x = facts(p.page); if (x && x.parts && /\bget(?:ServerSideProps|StaticProps|StaticPaths)\b/.test(x.source)) asPage.set(p.page, x) }
    const forBrowser = (f, x) => {
      const used = new Set()
      for (const n of [null, ...x.parts.exports.keys()]) if (n === null || !/^get(?:ServerSideProps|StaticProps|StaticPaths)$/.test(n)) for (const [s] of usedOf(x.parts, n)) used.add(s)
      const s = x.s.filter((s) => used.has(s))
      return { zod: [...used].some((s) => ZOD_IMPORT.test(s)), s }
    }
    const server = (f) => {
      const x = facts(f)
      if (!x) return SOURCE.test(f) ? { client: false, next: [], zod: f } : null
      if (USE_CLIENT.test(x.source)) return { client: true, next: [] }
      return { client: false, next: [...inside(importsOf(x.source).d, f), ...x.files], zod: byPackage(x.s, f, true) ? f : null }
    }
    const byNode = split ? (node) => {
      const f = node.endsWith(CLEAN) ? node.slice(0, -CLEAN.length) : node
      const x = facts(f)
      if (!x) return unread(f)
      if (x.server) return null
      if (asPage.has(f)) { const b = forBrowser(f, x); return { zod: b.zod ? f : byPackage(b.s, f) && f, next: inside(b.s, f), later: inside(importsOf(x.text).d, f), form: formOf(f, x) } }
      const g = split.given(node); if (!g) return unread(f)
      const text = split.textOf(node)
      return { zod: g.zod || byPackage(runtimeImports(text, f).s, f) ? f : null, next: g.files, later: inside(importsOf(text).d, f), form: formOf(f, x) }
    } : (node) => {
      const [f, name] = node.split('\0')
      if (name === '' && withoutEffects(f)) return null
      const x = facts(f)
      if (!x) return unread(f)
      if (x.server) return null
      if (!x.parts) return { zod: x.zod || byPackage(x.s, f) ? f : null, next: x.files.map((t) => t + '\0*'), later: inside(importsOf(x.text).d, f).map((t) => t + '\0*'), form: formOf(f, x) }
      const names = name === '*' && asPage.has(f) ? [...x.parts.exports.keys()].filter((n) => !/^get(?:ServerSideProps|StaticProps|StaticPaths)$/.test(n)) : [name === '' ? null : name]
      const kept = name === '*' && asPage.has(f) ? forBrowser(f, x).s : x.s
      const loaded = new Set(kept); const next = []; let zod = false; const used = new Set()
      for (const n of names) for (const [s, i] of usedOf(x.parts, n)) { if (ZOD_IMPORT.test(s)) zod = true; else if (loaded.has(s)) { used.add(s); for (const to of inside([s], f)) next.push(to + '\0' + (i ?? '')) } }
      for (const s of loaded) for (const to of inside([s], f)) next.push(to + '\0')
      return { zod: zod || byPackage(used, f) ? f : null, next, later: inside(importsOf(x.text).d, f).map((t) => t + '\0*'), form: formOf(f, x) }
    }
    const client = (node) => {
      const out = byNode(node)
      const x = out && facts(node.split('\0')[0].replace(CLEAN, ''))
      if (!x) return out
      return { ...out, light: x.text.includes('__ataZThrower') && !x.text.includes('__ataCompiled'), names: readsZodError(x.source) ? node.split('\0')[0].replace(CLEAN, '') : null }
    }
    if (!still) looked = new Map()
    let answer
    try { answer = formsByPage(pages, { server, client, start: split ? (f) => f : (f) => f + '\0*' }) } finally { if (!still) looked = null }
    const { forms, loads } = answer
    // What a form's answer was read from: a change there asks it again.
    const read = new Map()
    for (const l of loads) for (const f of [...l.forms, ...l.light]) { if (!read.has(f)) read.set(f, new Set()); for (const n of [...l.read, ...(pages.find((p) => p.page === l.page)?.files || [])]) read.get(f).add(n.split('\0')[0].replace(CLEAN, '')) }
    session.pageReads = read
    session.pageFiles = new Set(loads.flatMap((l) => l.read.map((n) => n.split('\0')[0].replace(CLEAN, ''))))
    session.pageForms.set(root, forms)
    return forms
  }

  // compileAway: false. The file's validators all stay on the runtime; where
  // it resolves the 2.0 browser entry they get the pieces it asks for, and
  // IDNA2008 where one asserts an idn format, as a kept validator does under
  // compileAway (src/compile-away.js planWeb). A validator the entry refuses,
  // or whose schema the build cannot read, is named as it is there.
  const registerOnly = async (code, id, hook) => {
    if (!code.includes('ata-validator')) return null
    if (session.ready) await session.ready
    if (targetsNode(hook)) return null
    const file = id.split('?')[0]
    let webEntry = null
    if (userOptions.features !== false) { try { webEntry = webEntryFor(file) } catch { webEntry = null } }
    const idna = idnaFor(file)
    if (!webEntry && !idna) return null
    const api = await session.api()
    const coreOut = {}
    const out = compileAway(code, file, cachedApi(session, api), { registerOnly: true, webEntry, webSmall: targetsBrowser(hook), coreOut, idna })
    const rel = path.relative(session.root || process.cwd(), file)
    for (const u of coreOut.unread || []) session.logger?.warn?.(`[unplugin-ata] pieces not known: ${rel}:${u.line ?? '?'} ${u.reason}; register them with Validator.use(), or build the validator with load() from ata-validator/load`)
    for (const u of coreOut.refused || []) session.logger?.warn?.(`[unplugin-ata] pieces not registered: ${rel}:${u.line ?? '?'} ${u.reason}; register them with Validator.use(), or build the validator with load() from ata-validator/load`)
    return out ? { code: out.code, map: out.map } : null
  }

  // A module of zod schemas, its unused ones left for the bundler to drop
  // (src/zod-pure.js); a server build has no page to keep small.
  const pureOf = (code, hook, file) => {
    if (userOptions.zodPure === false || targetsNode(hook)) return null
    const r = markPure(code, (s, n) => isSchema(s, n, file))
    return r ? { code: r.code, map: r.map } : null
  }

  // A folder the bundler writes into, which the scan leaves out.
  const outDir = (dir, base) => {
    if (typeof dir !== 'string' || dir === '') return
    const abs = path.resolve(base || process.cwd(), dir)
    // Never the project itself.
    if (abs === path.resolve(session.root || process.cwd())) return
    if (!(session.outDirs instanceof Set)) session.outDirs = new Set()
    session.outDirs.add(abs)
  }

  const packagesOf = (file) => {
    const dir = path.dirname(file)
    if (!session.packageFiles) session.packageFiles = new Map()
    if (!session.packageFiles.has(dir)) session.packageFiles.set(dir, packageFiles(file))
    return session.packageFiles.get(dir)
  }
  // For src/scan.js: the files the browser loads for some page of a Next.js
  // application, null where the project has no page.
  const pageFiles = async () => {
    if (session.ready) await session.ready
    const api = await session.api()
    if (!api.compiledModuleFor) return null
    stands()
    const hook = { target: 'web', page: true, production: true }
    pageForms(hook, factsFor(hook, cachedApi(session, api), zodOptionsFor(api)))
    return session.pageFiles || null
  }
  // For src/turbopack.cjs alone, in a build for a page: a module, or the first
  // part of one, with its imports pointed at the parts they read. null where
  // nothing of it changes. `depend` is called with each file the answer was
  // read from.
  const pagePart = async (code, file, first, depend, rewritten = false) => {
    const hook = { target: 'web', page: true, production: true }
    if (!splitsPages(hook)) return null
    if (session.ready) await session.ready
    stands()
    const facts = factsFor(hook, cachedApi(session, await session.api()), zodOptionsFor(await session.api()))
    const pages = session.pageParts || (session.pageParts = pageParts(facts))
    const at = path.resolve(file)
    const plain = rewritten ? null : plainOf(at, code, hook)
    if (plain) { code = plain.code; for (const f of plain.files) depend(f) }
    // Importers were pointed at the part by the file as it is on disk. Text
    // that comes otherwise, through another loader, has to give the same
    // names, or a declaration would be missing or be there twice.
    let part = rewritten ? null : pages.split(at)
    if (part && (facts(at) || {}).source !== code) {
      const names = part.names
      part = pages.splitText(code, at)
      if (!part || part.names.size !== names.size || ![...names].every((n) => part.names.has(n))) part = undefined
    }
    if (part === undefined || (first && !part)) throw new Error(`[unplugin-ata] ${file}: this module is written in two for a page, one part without zod, and the text another loader gives for it does not divide the same way; zodPure: false in the options of withAta turns this off`)
    const from = part ? (first ? part.clean : part.whole) : null
    const text = from ? from.code : code
    const out = pages.redirect(text, at)
    // An answer that rests on other modules is asked again when one changes,
    // a call left as written for one of them included.
    if (!out && !from && !(rewritten && zodThrough(at, filesOf(runtimeImports(code, at) || { s: [] }, at), facts))) return null
    const seen = new Set([at]); const queue = [at]
    for (let i = 0; i < queue.length; i++) for (const f of (facts(queue[i]) || { files: [] }).files) if (!seen.has(f)) { seen.add(f); queue.push(f) }
    const told = new Set()
    for (const f of queue) { if (f !== at) depend(f); for (const p of packagesOf(f)) if (!told.has(p)) { told.add(p); depend(p) } }
    return { code: out ? out.code : text, map: from ? from.map : null, split: from !== null, same: !out && !from }
  }
  // The transform, once the plain reads of a file are written.
  async function rest (code, id, hook) {
    // Vite's name for what it builds: `client`, `ssr`, or a Worker's own.
    if (this && this.environment && this.environment.name) hook = { ...hook, environment: this.environment.name }
    if (mayHoldEnv(code) && userOptions.zodEnv !== false) {
      if (session.ready) await session.ready
      const api = await session.api()
      if (api.compiledModuleFor && pageOnly(hook)) {
        const file = id.split('?')[0]
        const watch = this && typeof this.addWatchFile === 'function' ? (f) => { try { this.addWatchFile(f) } catch {} } : undefined
        const e = envFor(code, file, cachedApi(session, api), { resolveImport: byPaths(), ir: userOptions.ir === true || (userOptions.ir !== false && api.irDefault === true) }, watch)
        if (e && e.code !== undefined) { session.envs.set(path.resolve(file), null); return { code: e.code, map: e.map } }
        if (e) session.envs.set(path.resolve(file), { line: e.line, why: e.why })
      }
    }
    const mayParse = userOptions.zodSafeParse !== false && code.includes('.safeParse(')
    const mayThrow = typeof userOptions.ataDir === 'string' && mayCallParse(code)
    if (!mayRewrite(code) && !mayThrow) return pureOf(code, hook, id.split('?')[0])
    // Whether zod is configured as a whole is known once this is over.
    if (session.ready) await session.ready
    const throws = mayThrow && throwsOn(hook)
    if (!mayRewrite(code) && !throws) return pureOf(code, hook, id.split('?')[0])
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
    const nodesOn = session.nodesFiles instanceof Set && session.nodesFiles.has(path.resolve(file)) && nodesWanted(hook)
    const nodesOwn = plansWanted(hook) && session.nodesOwn instanceof Set && session.nodesOwn.has(path.resolve(file))
    const tableOn = !nodesOn && !nodesOwn && (userOptions.table === true || (plansWanted(hook) && (userOptions.table === undefined || userOptions.table === 'auto') && session.tableFiles instanceof Set && session.tableFiles.has(path.resolve(file))))
    // What a module below this file is read with (zodStaysFor): the zod
    // rewrites as the build applies them to any file.
    const zodOptions = zodOptionsFor(api)
    const zodStays = SITE_FILE(code, parseOn, throws) && (zodOptions.zodResolver || parseOn || throws) ? zodStaysFor(file, code, hook, cachedApi(session, api), zodOptions) : undefined
    const standalone = !!session.standalone && session.standalone === realFile(file)
    const out = compileAway(code, file, cachedApi(session, api), { standalone, zodStays, zodSkip, zodResolver: zodOptions.zodResolver, zodOff: userOptions.zodResolver !== false && session.zodConfigured ? session.zodConfiguredWhy : undefined, zodSafeParse: parseOn, zodParse: throws, watch: watchFile, importers: importersOf, resolveImport: byPaths(), table: tableOn, nodes: nodesOwn ? 'own' : nodesOn, server: prefer === 'speed' && !targetsBrowser(hook), smallFormats: forBrowser(hook), errorFields: userOptions.errorFields, sharedErrors: scanned ? (session.sharedFiles && session.sharedFiles.has(path.resolve(file)) ? 'smaller' : false) : userOptions.sharedErrors, typeSchema: session.typeSchemas.schemaFor, kept, bunTarget: session.bunAot && api.bunTarget ? api.bunTarget : null, verifying: session.verifying, virtual, standardConsumers: userOptions.standardConsumers, ir: zodOptions.ir, webEntry, webSmall: targetsBrowser(hook), coreOut, pageAta, idna: targetsNode(hook) ? null : idnaFor(file) })
    if (zodStays && watchFile && session.pageReads) for (const f of session.pageReads.get(path.resolve(file)) || []) watchFile(f)
    // A file the build rewrote runs what the plugin's ata-validator wrote on
    // the ata-validator the file resolves: the build stops where their
    // versions differ (src/feature-core.js ataMismatch).
    if (out) { const differs = ataMismatch(file, api); if (differs !== null) throw new Error(differs) }
    const unread = webEntry && coreOut.unread ? coreOut.unread : []
    const refused = webEntry && coreOut.refused ? coreOut.refused : []
    if (out || kept.length || unread.length || refused.length) session.report.set(path.resolve(file), { replaced: out ? out.replaced - (out.zod || 0) : 0, kinds: out ? out.kinds : null, kept, zod: out ? out.zod || 0 : 0, zodParse: out ? out.zodParse || 0 : 0, zodBound: !!(out && out.zodBound), core: out && out.core ? out.core : null, web: !!coreOut.web, unread, refused })
    return out ? { code: out.code, map: out.map } : pureOf(code, hook, file)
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
      if (userOptions.outDir) outDir(userOptions.outDir, session.root || userOptions.root)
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
      session.nodesFiles = null
      session.nodesOwn = null
      clearSizes()
      session.typeSchemas.reset()
      session.scanned = null
      session.scannedSources = null
      session.loads = null
      session.zodFacts = null
      session.pageSplits = null
      session.pageParts = null
      session.pageForms = null
      session.importers = null
      session.plainReads = null
      session.kinds = null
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
      const configured = userOptions.compileAway !== false && (userOptions.zodResolver !== false || userOptions.zodSafeParse !== false) ? scanOnce(session).zodConfigured || null : null
      session.zodConfigured = configured !== null
      // Said once, with the file: every zodResolver and safeParse call of the
      // build is left as written for it, and each is named in the report.
      if (configured) {
        session.zodConfiguredWhy = `zod's messages are configured for the application in ${path.relative(session.root || process.cwd(), configured.file)} (${configured.text}), so the page would word errors as the build's zod does not`
        session.logger?.info?.(`[unplugin-ata] zodResolver and safeParse calls are left as written: ${session.zodConfiguredWhy}`)
      }
    session.tableDecision = false
      const apiForTable = userOptions.compileAway !== false && userOptions.ir !== false ? await session.api() : null
      if (apiForTable !== null && (userOptions.ir === true || apiForTable.irDefault) && plansWanted(null) && (userOptions.table === undefined || userOptions.table === 'auto')) {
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
      // The direct form (src/direct.js): a function for each object, and the
      // checks of a text, a number and a list written once. Smaller than a
      // written module and somewhat slower, so under 'auto' only a file that
      // would have table plans takes it, whose interpreter is slower than
      // either; under 'bytes' every file where the page gets smaller.
      if (plansWanted(null) && apiForTable !== null && (userOptions.ir === true || apiForTable.irDefault) && apiForTable.ir && typeof apiForTable.ir.nodeChunk === 'function') {
        const api = apiForTable
        const plans = session.tableFiles instanceof Set ? session.tableFiles : new Set()
        const sources = scanOnce(session).filter(([, id]) => prefer === 'bytes' || plans.has(path.resolve(id)))
        if (sources.length) {
          const byId = new Map(sources.map(([, id]) => [path.resolve(id), id]))
          const own = ownNodesForms(sources, cachedApi(session, api), userOptions.errorFields, forBrowser(null), session.tableFiles)
          const forms = nodesWanted(null) ? nodesForms(sources, cachedApi(session, api), userOptions.errorFields, forBrowser(null), session.tableFiles) : new Map()
          const lastPlans = (files) => { const taken = new Set(files); return ![...session.loads.values()].some((reach) => files.some((f) => reach.has(f)) && [...reach].some((f) => plans.has(f) && !taken.has(f))) }
          session.nodesOwn = await perLoad(session.loads, new Set(resolved([...own.keys()])), (files) => ownNodesPay(own, forms, files.map((f) => byId.get(f)), lastPlans(files)))
          if (session.nodesOwn.size) session.logger?.info?.(`[unplugin-ata] ${session.nodesOwn.size} file(s) take the direct form, smaller for the page than what they had`)
        }
      }
      // The nodes form (ata-validator/ir nodeModule): each schema a line of
      // calls to one shared kernel. Slower per call than a written module,
      // so only where bytes are asked for: a browser target under `prefer:
      // 'auto'`, every target under 'bytes', never under 'speed'. Decided
      // like the table, for the files a page loads together, against what
      // they would be otherwise, and taken only where it is smaller.
      if (apiForTable !== null && (userOptions.ir === true || apiForTable.irDefault) && apiForTable.ir && typeof apiForTable.ir.nodeModule === 'function' && nodesWanted(null)) {
        const api = apiForTable
        const sources = scanOnce(session)
        const byId = new Map(sources.map(([, id]) => [path.resolve(id), id]))
        const forms = nodesForms(sources, cachedApi(session, api), userOptions.errorFields, forBrowser(null), session.tableFiles)
        const own = session.nodesOwn || new Set()
        const kept = await perLoad(session.loads, new Set(resolved([...forms.keys()]).filter((f) => !own.has(f))), async (files) => (await nodesFormsPay(forms, files.map((f) => byId.get(f)))).pays)
        session.nodesFiles = kept
        let calls = 0
        for (const f of forms.values()) calls += f.calls
        if (calls > 0) session.logger?.info?.(`[unplugin-ata] ${calls} validator(s) could be the nodes form: ${kept.size ? `in ${kept.size} of ${forms.size} file(s), where what loads together is smaller with one shared kernel` : 'kept as they were'}`)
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
    // With compileAway: false nothing is compiled, but a validator kept on the
    // 2.0 browser entry still gets the pieces it needs registered (and
    // IDNA2008), or the page is refused on its first call; `features: false`
    // turns that off too.
    transformInclude(id) {
      if (userOptions.compileAway === false && userOptions.features === false) return false
      const file = id.split('?')[0]
      return SOURCE.test(file) && !file.split(/[\\/]/).includes('node_modules')
    },

    async transform(code, id, hook) {
      if (userOptions.compileAway === false) return registerOnly(code, id, hook)
      if (code.includes('import') && userOptions.zodPure !== false) {
        const on = this && this.environment && this.environment.name ? { ...hook, environment: this.environment.name } : hook
        if (session.ready) await session.ready
        const plain = plainOf(path.resolve(id.split('?')[0]), code, on)
        if (plain) {
          if (this && typeof this.addWatchFile === 'function') for (const f of plain.files) { try { this.addWatchFile(f) } catch {} }
          return (await rest.call(this, plain.code, id, hook)) || { code: plain.code, map: plain.map }
        }
      }
      return rest.call(this, code, id, hook)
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
      for (const [file, e] of session.envs) {
        const rel = path.relative(session.root || process.cwd(), file)
        session.logger?.info?.(e ? `[unplugin-ata] left as written: ${rel}:${e.line ?? '?'} createEnv(): ${e.why}` : `[unplugin-ata] createEnv: the browser fields of ${rel} compiled at build time, zod out of that file`)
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
      outDir(compiler.options && compiler.options.output && compiler.options.output.path, compiler.context)
      session.compiler = compiler
      session.entries = entryList(compiler.options && compiler.options.entry)
      session.entryBase = compiler.context
      session.logger = compiler.getInfrastructureLogger?.('unplugin-ata') ?? null
    },

    rspack(compiler) {
      if (!userOptions.root && compiler.context) session.root = compiler.context
      outDir(compiler.options && compiler.options.output && compiler.options.output.path, compiler.context)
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
        outDir(build.initialOptions && (build.initialOptions.outdir || (build.initialOptions.outfile && path.dirname(build.initialOptions.outfile))), cwd)
        session.entryBase = cwd || process.cwd()
        // Only this entry can own a private copy of the browser registry.
        // compile-away also checks the module's imports and uses. A library,
        // an injected module or an external could share the same registry.
        const o = build.initialOptions
        session.standalone = o && o.bundle && session.esbuildPlatform === 'browser' &&
          (!o.format || o.format === 'iife') && !o.stdin && !o.inject && !o.alias &&
          !o.external && !o.packages && !o.conditions && !o.banner && !o.footer &&
          !o.tsconfig && !o.tsconfigRaw && !o.splitting && o.plugins?.length === 1 &&
          session.entries?.length === 1 && typeof session.entries[0] === 'string'
          ? realFile(path.resolve(session.entryBase, session.entries[0])) : null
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
        outDir(config.build && config.build.outDir, config.root)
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
  Object.defineProperty(hooks, 'pagePart', { value: pagePart })
  Object.defineProperty(hooks, 'pageFiles', { value: pageFiles })
  return hooks
}

const unplugin = /* #__PURE__ */ createUnplugin(unpluginFactory)

// The verify step: every schema compiled away in the build, held against the
// runtime through ata-validator's verifySource; a disagreement throws, which
// fails the build in every bundler. `count` is `true` for 50 documents a
// schema or a number.
//
// What is held is what the page runs: an entry with `fill` is a module whose
// wrapper fills defaults with the module's own pass before it checks, and
// verify does the same. The runtime is built with the options the call wrote
// (`options`), useDefaults included. Beside ata's generated documents, each
// schema with a default gets documents with each property that has one taken
// out (defaultProbes), on which the answer and the document afterwards must
// both be the runtime's: those are the documents where a page that fills
// when the runtime does not (or the other way round) answers otherwise, or
// hands back another document.
async function runVerify (entries, api, count, logger) {
  if (!api.verify) throw new Error('[unplugin-ata] verify needs ata-validator 1.61.0 or later')
  const n = typeof count === 'number' ? count : 50
  const failed = []
  let checked = 0
  let tmp = null
  const tmpFile = (name, text) => {
    if (tmp === null) tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'unplugin-ata-verify-'))
    const f = path.join(tmp, name)
    fs.writeFileSync(f, text)
    return f
  }
  let k = 0
  try {
    for (const [key, { schema, src, options, fill, fields }] of entries) {
      checked++
      // The page's form of the module: its wrapper's fill written in front of
      // validate and isValid, from a file beside it.
      let page = src
      if (fill === true && /^export \{[^}]*\bapplyDefaults\b/m.test(src)) {
        const inner = tmpFile(`m${k++}.mjs`, src)
        const url = JSON.stringify(pathToFileURL(inner).href)
        page = `import * as m from ${url};\nexport function validate(d) { m.applyDefaults(d); return m.validate(d) }\nexport function isValid(d) { m.applyDefaults(d); return m.isValid(d) }\nexport const ataVersion = m.ataVersion;\nexport const schemaHash = m.schemaHash;\n`
      }
      // A runtime that throws on a generated document has not answered as the
      // module does either, and is named with the validator it happened on.
      let r
      // `options`: a module written with build options (formats, schemas,
      // assertFormat) is held against a runtime built with the same ones.
      // ata-validator 1.x builds verify's runtime without options: a call
      // that wrote useDefaults is held here alone, on the generated
      // documents as well.
      const own = !!(options && options.useDefaults !== undefined && api.fillsUnasked === true)
      if (!own) {
        try { r = await api.verify.verifySource(schema, page, { generate: n, name: key, ...(options ? { options } : {}), ...(fields ? { fields } : {}) }) } catch (e) { failed.push(`${key}: could not be held against the runtime: ${e && e.message ? e.message : e}`); continue }
        if (!api.verify.ok(r)) { failed.push(api.verify.renderReport([r])); continue }
      }
      const differs = await defaultsDiffer(schema, page, options, api, n, tmpFile, `p${k++}.mjs`, own, fields)
      if (differs !== null) failed.push(`${key}: ${differs}`)
    }
  } finally {
    if (tmp !== null) fs.rmSync(tmp, { recursive: true, force: true })
  }
  entries.clear()
  if (failed.length) throw new Error(`[unplugin-ata] verify: ${failed.length} compiled validator(s) disagree with the runtime\n${failed.join('\n')}`)
  if (checked) logger?.info?.(`[unplugin-ata] verify: ${checked} compiled validator(s) answer as the runtime does on ${n} generated documents each`)
}

// Where a schema has a property with a default, required or not: the paths
// of the objects that hold one and the names, `*` standing for every item of
// an array. Followed through properties, items, prefixItems and the
// combinators at a place; not through $ref.
function defaultedRequired (schema) {
  const out = []
  const seen = new Set()
  const walk = (s, at, depth) => {
    if (!s || typeof s !== 'object' || Array.isArray(s) || seen.has(s) || depth > 12) return
    seen.add(s)
    const props = s.properties && typeof s.properties === 'object' ? s.properties : null
    if (props) {
      for (const [name, p] of Object.entries(props)) {
        if (p && typeof p === 'object' && Object.prototype.hasOwnProperty.call(p, 'default')) out.push({ at, name })
      }
    }
    if (props) for (const [name, p] of Object.entries(props)) walk(p, [...at, name], depth + 1)
    if (s.items && typeof s.items === 'object' && !Array.isArray(s.items)) walk(s.items, [...at, '*'], depth + 1)
    if (Array.isArray(s.prefixItems)) s.prefixItems.forEach((p, i) => walk(p, [...at, String(i)], depth + 1))
    for (const c of ['allOf', 'anyOf', 'oneOf']) if (Array.isArray(s[c])) for (const b of s[c]) walk(b, at, depth + 1)
    for (const c of ['if', 'then', 'else', 'not']) walk(s[c], at, depth + 1)
  }
  walk(schema, [], 0)
  return out
}

// The documents: ata's generated ones and `{}`, each with one defaulted
// property taken out, and with all of them taken out.
function defaultProbes (schema, api, n, generated = false) {
  const holes = defaultedRequired(schema)
  let gen = []
  if (holes.length || generated) { try { gen = api.verify.generate(schema, generated ? n : Math.min(n, 20), generated ? 1 : 7) } catch { gen = [] } }
  const extra = []
  if (generated) for (const d of gen) { let t; try { t = JSON.stringify(d) } catch { continue } if (t !== undefined) extra.push(t) }
  if (holes.length === 0) return extra
  const base = [...gen, {}]
  const drop = (doc, { at, name }) => {
    const go = (v, i) => {
      if (v === null || typeof v !== 'object') return
      if (i === at.length) { if (!Array.isArray(v)) delete v[name]; return }
      const step = at[i]
      if (step === '*') { if (Array.isArray(v)) for (const x of v) go(x, i + 1) } else if (Object.prototype.hasOwnProperty.call(v, step)) go(v[step], i + 1)
    }
    go(doc, 0)
  }
  const out = []
  const seen = new Set()
  const add = (d) => { const t = JSON.stringify(d); if (t !== undefined && !seen.has(t)) { seen.add(t); out.push(t) } }
  for (const b of base) {
    if (b === null || typeof b !== 'object' || Array.isArray(b)) continue
    let t
    try { t = JSON.stringify(b) } catch { continue }
    const all = JSON.parse(t)
    for (const h of holes) { const d = JSON.parse(t); drop(d, h); add(d); drop(all, h) }
    add(all)
  }
  for (const t of extra) add(JSON.parse(t))
  return out
}

// The first probe on which the page and the runtime differ, in the answer or
// in the document afterwards, as a line for the report; null where none does.
// `generated`: ata's generated documents are compared here too, with the
// errors' keywords and paths (verifySource could not build the runtime).
async function defaultsDiffer (schema, page, options, api, n, tmpFile, name, generated = false, fields = null) {
  const probes = defaultProbes(schema, api, n, generated)
  if (probes.length === 0) return null
  let mod; let runtime
  try {
    mod = await import(pathToFileURL(tmpFile(name, page)).href)
    if (typeof mod.setFormats === 'function') mod.setFormats(options && options.formats ? options.formats : {})
    runtime = new api.Validator(schema, options || {})
  } catch (e) { return `could not be held against the runtime on documents with a defaulted property missing: ${e && e.message ? e.message : e}` }
  for (const text of probes) {
    const a = JSON.parse(text); const b = JSON.parse(text)
    let ra; let rb
    // A nodes module is held to the fields it gives, in order (`fields`).
    const summary = (r) => r.valid ? true : r.valid === false ? 'invalid ' + (Array.isArray(r.errors) ? (fields ? r.errors.map((e) => JSON.stringify(fields.map((f) => e[f]))) : r.errors.map((e) => `${e.keyword}@${e.instancePath}`).sort()).join(' ') : '') : r
    try { ra = summary(runtime.validate(a)) } catch (e) { ra = 'threw' }
    try { rb = summary(mod.validate(b)) } catch (e) { rb = 'threw' }
    const ia = JSON.parse(text); const ib = JSON.parse(text)
    let va; let vb
    try { va = runtime.isValidObject(ia) } catch { va = 'threw' }
    try { vb = mod.isValid(ib) } catch { vb = 'threw' }
    if (ra !== rb || va !== vb || JSON.stringify(a) !== JSON.stringify(b)) {
      return `document ${text.length > 300 ? text.slice(0, 300) + '...' : text}\n      runtime  ${ra === true ? 'valid' : ra}, afterwards ${JSON.stringify(a)}\n      module   ${rb === true ? 'valid' : rb}, afterwards ${JSON.stringify(b)}`
    }
  }
  return null
}

export default unplugin
export { compile, __internal, runVerify }
