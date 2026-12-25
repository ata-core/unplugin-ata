// Builds a Next.js application twice, with withAta doing nothing and then as
// it is configured, and compares what each page sends to a browser. withAta
// reads the switch from the environment (src/next.js), so no file of the
// project is edited; what Next.js itself writes to tsconfig.json and
// next-env.d.ts for another output folder is put back.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'

const list = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }) } catch { return [] } }
const walk = (dir, out = []) => { for (const e of list(dir)) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else out.push(p) } return out }

// Names zod's own code keeps through a minifier: 4 and 4 mini, then 3.
const ZOD = /\$ZodType|\b_zod\b|["'`]ZodString["'`]/

// What the pages of a build load, from the manifests Next.js leaves:
// { '/route': { gzip, zod } }. They are its internals, so anything not in the
// form known here throws and no figure is made from it.
export function readBuild (dist) {
  const unknown = (what) => new Error(`${what} is not in the form this version knows`)
  const files = new Map()
  const file = (name) => {
    let f = files.get(name)
    if (f === undefined) {
      const at = path.resolve(dist, decodeURIComponent(name))
      if (!at.startsWith(path.resolve(dist) + path.sep) || !fs.existsSync(at)) throw unknown(`the chunk ${name}`)
      const body = fs.readFileSync(at)
      files.set(name, f = { gzip: zlib.gzipSync(body).length, zod: ZOD.test(body.toString()) })
    }
    return f
  }
  const sum = (names) => { let gzip = 0, zod = false; for (const n of names) { const f = file(n); gzip += f.gzip; zod = zod || f.zod } return { gzip, zod } }
  const js = (names) => { if (!Array.isArray(names) || names.some((n) => typeof n !== 'string')) throw unknown('a list of chunks'); return names.filter((n) => n.endsWith('.js')) }

  const manifest = JSON.parse(fs.readFileSync(path.join(dist, 'build-manifest.json'), 'utf8'))
  if (!manifest.pages || typeof manifest.pages !== 'object') throw unknown('build-manifest.json')
  const out = {}
  for (const [route, own] of Object.entries(manifest.pages)) {
    if (/^\/_(?:app|document|error)$/.test(route)) continue
    out[route] = sum(new Set([...js(manifest.pages['/_app'] || []), ...js(own)]))
  }
  const root = js(manifest.rootMainFiles || [])
  for (const f of walk(path.join(dist, 'server', 'app'))) {
    if (!f.endsWith('page_client-reference-manifest.js')) continue
    // `globalThis.__RSC_MANIFEST["/route/page"] = {...}`, read, not run.
    const text = fs.readFileSync(f, 'utf8')
    const m = /__RSC_MANIFEST\[("(?:[^"\\]|\\.)*")\]\s*=\s*(\{[\s\S]*\})\s*;?\s*$/.exec(text)
    if (!m) throw unknown(path.relative(dist, f))
    const { entryJSFiles, clientModules } = JSON.parse(m[2])
    if (!entryJSFiles || !clientModules) throw unknown(path.relative(dist, f))
    const names = new Set(root)
    for (const l of Object.values(entryJSFiles)) for (const c of js(l)) names.add(c)
    // webpack lists a chunk's id before its file.
    for (const x of Object.values(clientModules)) for (const c of x.chunks || []) if (typeof c === 'string' && c.endsWith('.js')) names.add(c.replace(/^.*\/_next\//, ''))
    out[JSON.parse(m[1]).replace(/\/page$/, '') || '/'] = sum(names)
  }
  if (!Object.keys(out).length) throw unknown('the list of pages')
  return out
}

export function compare (before, after) {
  const names = Object.keys(before)
  const missing = [...names.filter((n) => !after[n]), ...Object.keys(after).filter((n) => !before[n])]
  if (missing.length) throw new Error(`the two builds do not have the same pages (${missing.slice(0, 3).join(', ')})`)
  const mean = (b) => Math.round(names.reduce((s, n) => s + b[n].gzip, 0) / names.length)
  const rows = names.map((page) => ({ page, before: before[page].gzip, after: after[page].gzip, zodBefore: before[page].zod, zodAfter: after[page].zod }))
  rows.sort((a, b) => (a.after - a.before) - (b.after - b.before) || (a.page < b.page ? -1 : 1))
  return { pages: names.length, zod: [rows.filter((r) => r.zodBefore).length, rows.filter((r) => r.zodAfter).length], mean: [mean(before), mean(after)], grew: rows.filter((r) => r.after > r.before + 100).length, rows }
}

const num = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',')
export function render (r, scan) {
  const out = []
  if (r.zod[0]) out.push(`Pages that load zod: ${r.zod[0]} without the plugin, ${r.zod[1]} with it, of ${r.pages}.`)
  else out.push(`No page of the ${r.pages} was found to load zod without the plugin.`)
  out.push(`JavaScript of a page, mean, gzipped: ${num(r.mean[0])} B without, ${num(r.mean[1])} B with.`)
  out.push(r.grew ? `${r.grew} page${r.grew === 1 ? '' : 's'} grew by more than 100 B.` : 'No page grew by more than 100 B.')
  const line = (x) => `  ${x.page}  ${num(x.before)} to ${num(x.after)} B${x.zodBefore && !x.zodAfter ? ', zod gone' : x.zodAfter ? ', zod stays' : ''}`
  const less = r.rows.filter((x) => x.after < x.before - 100)
  if (less.length) { out.push('', 'The pages that lost most:', ...less.slice(0, 10).map(line)); if (less.length > 10) out.push(`  and ${less.length - 10} more`) }
  const more = r.rows.filter((x) => x.after > x.before + 100).reverse()
  if (more.length) { out.push('', 'The pages that grew:', ...more.slice(0, 10).map(line)); if (more.length > 10) out.push(`  and ${more.length - 10} more`) }
  const kept = scan ? scan.zod.kept : []
  if (kept.length) out.push('', 'Forms left to zod, and why:', ...kept.map((k) => `  ${k.file}:${k.line}  ${k.reason}`))
  // Most of these run on the server, where they add nothing to a page.
  const parse = scan ? scan.parse.kept.length : 0
  if (parse) out.push('', `${parse} safeParse() call${parse === 1 ? ' is' : 's are'} left to zod too; \`unplugin-ata scan\` lists them.`)
  return out.join('\n')
}

const CONFIG = ['next.config.ts', 'next.config.mts', 'next.config.mjs', 'next.config.js', 'next.config.cjs']
const configOf = (root) => CONFIG.map((n) => path.join(root, n)).find((f) => fs.existsSync(f))

export async function tryProject (root, { command, keep = false, log = () => {} } = {}) {
  root = path.resolve(root)
  const config = configOf(root)
  if (!config) return { refused: 'no next.config file here: this command builds Next.js applications only. `unplugin-ata scan` reads any project.' }
  if (!fs.readFileSync(config, 'utf8').includes('@ata-project/unplugin/next')) {
    return { refused: `${path.basename(config)} does not use the plugin yet. Add it and run this again:\n\n  import withAta from '@ata-project/unplugin/next'\n  export default withAta(nextConfig)\n\n\`unplugin-ata scan\` says what it would compile without a build.` }
  }
  if (!command) {
    try { command = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts.build } catch {}
    if (typeof command !== 'string' || !command) return { refused: 'package.json has no build script; give the command after --, as in `unplugin-ata try -- next build`' }
  }
  // Under .next, which a project ignores already, in a folder of its own.
  const own = path.join('.next', 'ata-try-' + randomBytes(4).toString('hex'))
  const base = path.join(root, own)
  const hadNext = fs.existsSync(path.join(root, '.next'))
  fs.mkdirSync(base, { recursive: true })
  const saved = list(root).filter((e) => e.isFile() && (/^tsconfig.*\.json$/.test(e.name) || e.name === 'next-env.d.ts')).map((e) => [path.join(root, e.name), fs.readFileSync(path.join(root, e.name))])
  const hadEnv = saved.some(([f]) => f.endsWith('next-env.d.ts'))
  const restore = () => {
    for (const [f, b] of saved) if (!fs.existsSync(f) || !fs.readFileSync(f).equals(b)) fs.writeFileSync(f, b)
    if (!hadEnv) fs.rmSync(path.join(root, 'next-env.d.ts'), { force: true })
  }
  const clean = () => { fs.rmSync(base, { recursive: true, force: true }); if (!hadNext) try { fs.rmdirSync(path.join(root, '.next')) } catch {} }
  const bins = []
  for (let d = root; ; d = path.dirname(d)) { bins.push(path.join(d, 'node_modules', '.bin')); if (d === path.dirname(d)) break }
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') || 'PATH'
  let child = null, stopped = false
  const stop = () => { stopped = true; if (child) child.kill('SIGTERM') }
  process.on('SIGINT', stop); process.on('SIGTERM', stop)
  const build = (mode) => new Promise((resolve) => {
    const name = path.join(base, mode + '.log'), fd = fs.openSync(name, 'a'), t = Date.now()
    child = spawn(command, { cwd: root, shell: true, stdio: ['ignore', fd, fd], env: { ...process.env, [key]: [...bins, process.env[key]].join(path.delimiter), ATA_TRY: mode, ATA_TRY_DIST: path.join(own, mode) } })
    const end = (code) => { child = null; fs.closeSync(fd); resolve({ code, name, seconds: Math.round((Date.now() - t) / 1000) }) }
    child.on('error', () => end(-1)); child.on('close', (code) => end(code === null ? -1 : code))
  })
  let failed = true
  try {
    const got = {}
    for (const mode of ['off', 'on']) {
      log(`Building ${mode === 'off' ? 'without' : 'with'} the plugin: ${command}`)
      let b = await build(mode)
      // Next.js 16 ends a build a coding agent runs, once for each output
      // folder, to recommend an upgrade, and goes on when it is run again. It
      // leaves this folder; no other failure is tried again.
      if (b.code !== 0 && !stopped && fs.existsSync(path.join(base, mode, 'cache', 'next-agentic-upgrade-retries'))) {
        log(`  Next.js stopped the build to recommend an upgrade, which is in ${path.relative(process.cwd(), b.name)}; building again`)
        const first = b.seconds
        b = await build(mode)
        b.seconds += first
      }
      restore()
      if (stopped) { failed = false; return { refused: 'stopped; nothing was measured' } }
      if (b.code !== 0) return { error: `the build ${mode === 'off' ? 'without' : 'with'} the plugin failed (exit ${b.code}); its output is in ${path.relative(process.cwd(), b.name)}` }
      log(`  done in ${b.seconds} s`)
      const dist = path.join(base, mode)
      if (!fs.existsSync(path.join(dist, 'build-manifest.json'))) return { error: `not measured: the build did not write to ${path.join(own, mode)}. withAta has to be the config Next.js reads, with no distDir set after it; the output is in ${path.relative(process.cwd(), b.name)}` }
      try { got[mode] = readBuild(dist) } catch (e) { return { error: `not measured: ${e.message}` } }
    }
    failed = false
    try { return { result: compare(got.off, got.on) } } catch (e) { return { error: `not measured: ${e.message}` } }
  } finally {
    process.off('SIGINT', stop); process.off('SIGTERM', stop)
    restore()
    if (!failed && !keep) clean()
  }
}
