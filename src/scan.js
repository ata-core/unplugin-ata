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
import { aliasesFor } from './first-load.js'
import { repositoryPaths } from './workspace-resolve.js'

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
  out.manifests = []
  const walk = (dir, depth) => {
    if (depth > 12) return
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP.has(e.name)) continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { walk(p, depth + 1); continue }
      if (e.name === 'package.json') out.manifests.push(p)
      if (!e.isFile() || !SOURCE.test(e.name) || TEST.test(e.name)) continue
      let code
      try { if (fs.statSync(p).size > 1 << 20) continue; code = fs.readFileSync(p, 'utf8') } catch { continue }
      if (code.includes('@hookform/resolvers/zod') || code.includes('ata-validator') || code.includes('@rjsf/validator-ata') || code.includes('.safeParse(') || code.includes('@t3-oss/env-')) out.push([p, code])
    }
  }
  walk(root, 0)
  return out
}

// Which of the packages a form is built on the project names and Node cannot
// find from there.
const ASKED = ['zod', '@hookform/resolvers', 'react-hook-form', 'next', '@t3-oss/env-nextjs', '@t3-oss/env-core']
function notInstalled (manifests) {
  const out = new Set()
  for (const file of manifests) {
    let pkg
    try { pkg = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { continue }
    const wants = { ...pkg.dependencies, ...pkg.devDependencies }
    for (const name of ASKED) if (name in wants && !above(path.dirname(file), name)) out.add(name)
  }
  return [...out].sort()
}
const above = (dir, name) => {
  for (; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'node_modules', name, 'package.json'))) return true
    if (dir === path.dirname(dir)) return false
  }
}

// { files, zod: { compiled, kept: [{ file, line, reason }] }, parse: { compiled, kept }, validators: { compiled, kept }, zodStays: [file], envs: [{ file, line, reason }], failed: [{ file, error }], missing: [package] }
export async function scanProject (root, options = {}) {
  root = path.resolve(root)
  const lines = []
  const logger = { info: (m) => lines.push(['info', m]), warn: (m) => lines.push(['warn', m]) }
  // A Next.js application is read as its production build under Turbopack reads
  // it: what lies on a page as the browser gets it, with the values of zod
  // constants written in place, and the rest as the server does.
  const next = isNext(root)
  const files = sources(root)
  // Each file by the paths of the application it is in: a repository's own
  // folder has none, or another application's.
  const scanPaths = repositoryPaths(root, aliasesFor, () => files.manifests)
  const hooks = unpluginFactory({ scan: true, scanPaths, ...(next ? { ataDir: root } : {}), ...options, root, verify: false, report: true, logger })
  await hooks.buildStart.call({})
  const pages = next ? await hooks.pageFiles() : null
  const asBuilt = (file) => pages && { target: pages.has(file) ? 'web' : 'node', page: pages.has(file), production: true }
  const failed = []
  for (const [file, code] of files) {
    if (!hooks.transformInclude(file)) continue
    try { await hooks.transform.call({}, code, file, asBuilt(file) || undefined) } catch (e) { failed.push({ file: path.relative(root, file), error: String(e && e.message).split('\n')[0] }) }
  }
  await hooks.buildEnd.call({})
  const out = { files: files.length, zod: { compiled: 0, kept: [] }, parse: { compiled: 0, kept: [] }, validators: { compiled: 0, kept: [] }, zodStays: [], envs: [], failed, missing: notInstalled(files.manifests) }
  for (const [, m] of lines) {
    let x
    if ((x = /zodResolver: (\d+) of \d+ calls? compiled/.exec(m))) out.zod.compiled = Number(x[1])
    else if ((x = /safeParse: (\d+) of \d+ zod schemas? compiled/.exec(m))) out.parse.compiled = Number(x[1])
    else if ((x = /^\[unplugin-ata\] left as written: (.*?):(\d+|\?) ([\w$]+\.safeParse\(\): .*)$/.exec(m))) out.parse.kept.push({ file: x[1], line: x[2], reason: x[3] })
    else if ((x = /compileAway: (\d+) validators? compiled/.exec(m))) out.validators.compiled = Number(x[1])
    else if ((x = /^\[unplugin-ata\] left as written: (.*?):(\d+|\?) (zodResolver\([^)]*\): .*)$/.exec(m))) out.zod.kept.push({ file: x[1], line: x[2], reason: x[3] })
    else if ((x = /^\[unplugin-ata\] left as written: (.*?):(\d+|\?) (createEnv\(\): .*)$/.exec(m))) out.envs.push({ file: x[1], line: x[2], reason: x[3] })
    else if ((x = /^\[unplugin-ata\] kept on the runtime: (.*?):(\d+|\?) (.*)$/.exec(m))) out.validators.kept.push({ file: x[1], line: x[2], reason: x[3] })
    else if ((x = /^\[unplugin-ata\] zod stays in (.*): a compiled refine there calls zod$/.exec(m))) out.zodStays.push(x[1])
  }
  return out
}

export function render (r) {
  const out = []
  if (r.failed.length) out.push(`${r.failed.length} file${r.failed.length === 1 ? '' : 's'} could not be read, so the counts below leave ${r.failed.length === 1 ? 'it' : 'them'} out. The reason is at the end.`)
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
  // The environment a page reads through createEnv() keeps zod on every page
  // that loads it, so its reason stands behind many of those above.
  for (const k of r.envs || []) out.push(`  ${k.file}:${k.line}  ${k.reason}`)
  for (const f of r.zodStays || []) out.push(`  zod stays in ${f}: a compiled refine there calls zod.`)
  // One cause often stands behind many files (two versions of ata-validator):
  // it is said once, with the files under it.
  const causes = new Map()
  for (const f of r.failed) { const why = f.error.split(f.file).join('the file'); if (!causes.has(why)) causes.set(why, []); causes.get(why).push(f.file) }
  for (const [why, files] of causes) {
    out.push(`  ${files.length} file${files.length === 1 ? '' : 's'} could not be read: ${why}`)
    for (const f of files.slice(0, 5)) out.push(`    ${f}`)
    if (files.length > 5) out.push(`    and ${files.length - 5} more`)
  }
  if (r.missing && r.missing.length) out.push(`Not installed here: ${r.missing.join(', ')}. What they load is not known, so the build itself may compile more or fewer calls than this. Install the project's dependencies and run it again.`)
  out.push(`${r.files} file${r.files === 1 ? '' : 's'} read. Nothing was written.`)
  return out.join('\n')
}
