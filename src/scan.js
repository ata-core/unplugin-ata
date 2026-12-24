// What the build would do with a project, without building it: every
// `zodResolver(...)`, `new Validator(...)` and @rjsf/validator-ata use under a directory, whether
// the plugin compiles it away, and where it does not, why. It runs the
// plugin's own transform on each source file and throws the output away, so
// it says what a build says. Nothing is written.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { unpluginFactory } from './index.js'
import { nextPages } from './page-loads.js'

const SOURCE = /\.[cm]?[jt]sx?$/
// No build reads a test.
const TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/
const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', '.git', '.next', '.nuxt', '.output', '.svelte-kit', '.turbo', '.cache'])

function isNext (root) {
  if (!nextPages(root).length) return false
  try { createRequire(path.join(root, 'next.config.js')).resolve('next/package.json'); return true } catch { return false }
}

function sources (root) {
  const out = []
  const walk = (dir, depth) => {
    if (depth > 12) return
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP.has(e.name)) continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { walk(p, depth + 1); continue }
      if (!e.isFile() || !SOURCE.test(e.name) || TEST.test(e.name)) continue
      let code
      try { if (fs.statSync(p).size > 1 << 20) continue; code = fs.readFileSync(p, 'utf8') } catch { continue }
      if (code.includes('@hookform/resolvers/zod') || code.includes('ata-validator') || code.includes('@rjsf/validator-ata') || code.includes('.safeParse(') || code.includes('@t3-oss/env-')) out.push([p, code])
    }
  }
  walk(root, 0)
  return out
}

// { files, zod: { compiled, kept: [{ file, line, reason }] }, parse: { compiled, kept }, validators: { compiled, kept }, zodStays: [file], failed: [{ file, error }] }
export async function scanProject (root, options = {}) {
  root = path.resolve(root)
  const lines = []
  const logger = { info: (m) => lines.push(['info', m]), warn: (m) => lines.push(['warn', m]) }
  // A Next.js application is read as its production build under Turbopack reads
  // it: what lies on a page as the browser gets it, with the values of zod
  // constants written in place, and the rest as the server does.
  const next = isNext(root)
  const hooks = unpluginFactory({ scan: true, ...(next ? { ataDir: root } : {}), ...options, root, verify: false, report: true, logger })
  await hooks.buildStart.call({})
  const pages = next ? await hooks.pageFiles() : null
  const asBuilt = (file) => pages && { target: pages.has(file) ? 'web' : 'node', page: pages.has(file), production: true }
  const files = sources(root)
  const failed = []
  for (const [file, code] of files) {
    if (!hooks.transformInclude(file)) continue
    try { await hooks.transform.call({}, code, file, asBuilt(file) || undefined) } catch (e) { failed.push({ file: path.relative(root, file), error: String(e && e.message).split('\n')[0] }) }
  }
  await hooks.buildEnd.call({})
  const out = { files: files.length, zod: { compiled: 0, kept: [] }, parse: { compiled: 0, kept: [] }, validators: { compiled: 0, kept: [] }, zodStays: [], failed }
  for (const [, m] of lines) {
    let x
    if ((x = /zodResolver: (\d+) of \d+ calls? compiled/.exec(m))) out.zod.compiled = Number(x[1])
    else if ((x = /safeParse: (\d+) of \d+ zod schemas? compiled/.exec(m))) out.parse.compiled = Number(x[1])
    else if ((x = /^\[unplugin-ata\] left as written: (.*?):(\d+|\?) ([\w$]+\.safeParse\(\): .*)$/.exec(m))) out.parse.kept.push({ file: x[1], line: x[2], reason: x[3] })
    else if ((x = /compileAway: (\d+) validators? compiled/.exec(m))) out.validators.compiled = Number(x[1])
    else if ((x = /^\[unplugin-ata\] left as written: (.*?):(\d+|\?) (zodResolver\([^)]*\): .*)$/.exec(m))) out.zod.kept.push({ file: x[1], line: x[2], reason: x[3] })
    else if ((x = /^\[unplugin-ata\] kept on the runtime: (.*?):(\d+|\?) (.*)$/.exec(m))) out.validators.kept.push({ file: x[1], line: x[2], reason: x[3] })
    else if ((x = /^\[unplugin-ata\] zod stays in (.*): a compiled refine there calls zod$/.exec(m))) out.zodStays.push(x[1])
  }
  return out
}

export function render (r) {
  const out = []
  const z = r.zod.compiled + r.zod.kept.length
  if (z) {
    out.push(`zodResolver: ${r.zod.compiled} of ${z} call${z === 1 ? '' : 's'} would be compiled at build time; zod leaves the files where every call is.`)
    for (const k of r.zod.kept) out.push(`  ${k.file}:${k.line}  ${k.reason}`)
  } else out.push('zodResolver: no call found.')
  const p = r.parse.compiled + r.parse.kept.length
  if (p) {
    out.push(`safeParse: ${r.parse.compiled} of ${p} zod schema${p === 1 ? '' : 's'} would be compiled at build time; zod leaves the files where every schema is.`)
    for (const k of r.parse.kept) out.push(`  ${k.file}:${k.line}  ${k.reason}`)
  }
  const v = r.validators.compiled + r.validators.kept.length
  if (v) {
    out.push(`new Validator / ataResolver / rjsf validator: ${r.validators.compiled} of ${v} would be compiled at build time.`)
    for (const k of r.validators.kept) out.push(`  ${k.file}:${k.line}  ${k.reason}`)
  }
  for (const f of r.zodStays || []) out.push(`  zod stays in ${f}: a compiled refine there calls zod.`)
  for (const f of r.failed) out.push(`  ${f.file}  could not be read: ${f.error}`)
  out.push(`${r.files} file${r.files === 1 ? '' : 's'} read. Nothing was written.`)
  return out.join('\n')
}
