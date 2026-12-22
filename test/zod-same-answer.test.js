// Cases where a compiled schema once answered other than zod without a word:
// how long a text is, constants changed after they are declared, names of the
// platform the page file gives another meaning, an error read in another
// file. Each is a small page built with and without the plugin.
// ZOD_AT names a file that finds another copy of zod.
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
const loader = createRequire(import.meta.url)('../src/turbopack.cjs')
const from = process.env.ZOD_AT || fileURLToPath(import.meta.url)
let top
before(async () => { top = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-same-')) })
after(async () => { await fs.rm(top, { recursive: true, force: true }) })

const Z = "import { z } from 'zod'\n"
const HEAD = "'use client'\nimport { s } from '../schema'\n"
const SAFE = HEAD + 'export const f = (v: unknown) => { const r = s.safeParse(v); return r.success ? r.data : r.error.issues.map((i) => [i.code, i.path, i.message]) }\n'
const PARSE = HEAD + 'export const f = (v: unknown) => s.parse(v)\n'
const FORM = "'use client'\nimport { zodResolver } from '@hookform/resolvers/zod'\nimport { s } from '../schema'\nconst r = zodResolver(s)\nexport const f = (v: any) => r(v, undefined, { fields: {} } as any)\n"

let n = 0
async function same (files, docs, { compiled }) {
  const root = path.join(top, String(n++))
  files = { 'app/page.tsx': "import * as all from './use'\nexport default () => all\n", ...files }
  for (const [k, t] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(root, k)), { recursive: true }); await fs.writeFile(path.join(root, k), t) }
  await fs.mkdir(path.join(root, 'node_modules'))
  for (const dep of ['zod', '@hookform', 'react-hook-form']) await fs.symlink(path.join(packages(from, dep), dep), path.join(root, 'node_modules', dep))
  await fs.symlink(path.join(packages(process.env.ATA_AT || here + '/x', 'ata-validator'), 'ata-validator'), path.join(root, 'node_modules', 'ata-validator'))
  const load = (file, query, text) => new Promise((resolve, reject) => loader.call({ async: () => (e, c) => e ? reject(e) : resolve(c), getOptions: () => ({ report: false, verify: false, ataDir: root, ataPage: true }), resourcePath: file, resourceQuery: query, rootContext: root, target: 'web', mode: 'production', addDependency () {} }, text))
  const plugin = { name: 'ata', setup (b) {
    b.onResolve({ filter: /\?ata-clean$/ }, (a) => ({ path: path.resolve(a.resolveDir, a.path.replace('?ata-clean', '')), suffix: '?ata-clean' }))
    b.onLoad({ filter: /\.tsx?$/ }, async (a) => a.path.includes('node_modules') ? undefined : { contents: await load(a.path, a.suffix, await fs.readFile(a.path, 'utf8')), loader: 'tsx' })
  } }
  const make = async (out, plugins) => {
    const r = await build({ entryPoints: [path.join(root, 'app/use.tsx')], bundle: true, format: 'esm', platform: 'node', outfile: path.join(root, out), plugins, metafile: true, logLevel: 'silent', banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } })
    return { f: (await import(pathToFileURL(path.join(root, out)).href)).f, zod: Object.entries(Object.values(r.metafile.outputs)[0].inputs).some(([k, v]) => /[\\/]zod[\\/]/.test(k) && v.bytesInOutput > 50) }
  }
  const zod = await make('zod.mjs', []); const ata = await make('ata.mjs', [plugin])
  const says = async (m, d) => { try { return ['gave', await m.f(d)] } catch (e) { return ['threw', e.name, e.message] } }
  assert.equal(ata.zod, !compiled, compiled ? 'the page is compiled' : 'the page keeps zod')
  for (const d of docs) assert.deepEqual(await says(ata, d), await says(zod, d), JSON.stringify(d))
}
function packages (file, dep) { for (let d = path.dirname(file); ; d = path.dirname(d)) { const at = path.join(d, 'node_modules'); if (createRequire(import.meta.url)('node:fs').existsSync(path.join(at, dep))) return at; if (d === path.dirname(d)) throw new Error(`${dep} was not found from ${file}`) } }

const LONG = ['', 'a', 'ab', 'abcd', 'abcde', '😀', '😀😀', '😀😀😀', '😀😀😀😀😀', 'ab👋👋', '\ud83d', 'a\ude00b'].map((q) => ({ q }))
const schema = (text) => ({ 'schema.ts': Z + `export const s = z.object({ ${text} })\n` })

describe('a text is as long as this zod says', () => {
  it('in a form', () => same({ 'app/use.tsx': FORM, ...schema('q: z.string().min(2).max(4)') }, LONG, { compiled: true }))
  it('under trim and optional', () => same({ 'app/use.tsx': FORM, ...schema('q: z.string().trim().min(1).max(5).optional()') }, LONG, { compiled: true }))
  it('with length()', () => same({ 'app/use.tsx': SAFE, ...schema('q: z.string().length(2)') }, LONG, { compiled: true }))
  it('in a union', () => same({ 'app/use.tsx': FORM, ...schema('q: z.union([z.string().min(2).max(4), z.number()])') }, LONG, { compiled: true }))
  it('in parse()', () => same({ 'app/use.tsx': PARSE, ...schema("q: z.string().min(2).max(4).catch('none')") }, LONG, { compiled: true }))
  it('where an array was asked for', () => same({ 'app/use.tsx': SAFE, ...schema('q: z.array(z.string()).min(2).max(3)') }, LONG, { compiled: true }))
})

describe('a constant is read as it is when the page runs', () => {
  const list = 'export const s = z.object({ a: z.enum(L as [string]) })\n'
  it('a list filled after it is declared', () => same({ 'app/use.tsx': FORM, 'schema.ts': Z + "const L = ['other']\n;['tr', 'de'].forEach((k) => L.push(k))\n" + list }, [{ a: 'tr' }, { a: 'other' }], { compiled: false }))
  it('a member written to', () => same({ 'app/use.tsx': SAFE, 'schema.ts': Z + 'const M = { max: 10 }; M.max = 20\nexport const s = z.object({ a: z.number().max(M.max) })\n' }, [{ a: 15 }], { compiled: false }))
  it('a list another module fills', () => same({ 'app/use.tsx': "import '../third'\n" + SAFE.replace("'use client'\n", ''), 'third.ts': "import { L } from './lists'\nL.push('de')\n", 'lists.ts': "export const L = ['other', 'tr']\n", 'schema.ts': Z + "import { L } from './lists'\n" + list }, [{ a: 'de' }], { compiled: false }))
  it('a list and limits nothing changes', () => same({ 'app/use.tsx': SAFE, 'lists.ts': "export const L = ['other', 'tr']\n", 'schema.ts': Z + "import { L } from './lists'\nexport const LIMITS = { max: 10 }\nexport const s = z.object({ a: z.enum(L as [string]), n: z.number().max(LIMITS.max) })\n" }, [{ a: 'tr', n: 1 }, { a: 'x', n: 11 }], { compiled: true }))
})

describe('the platform names the page file takes', () => {
  const url = { 'schema.ts': Z + 'export const s = z.object({ n: z.url() })\n' }
  it('URL at the top', () => same({ 'app/use.tsx': SAFE.replace('export const f', "const URL = '/api'\nexport const u = URL\nexport const f"), ...url }, [{ n: 'https://a.co' }], { compiled: false }))
  it('Error, where parse() throws', () => same({ 'app/use.tsx': PARSE.replace('export const f', 'export const Error = () => null\nexport const f'), 'schema.ts': Z + "export const s = z.object({ q: z.string().catch('a') })\n" }, [{ q: 1 }, 1], { compiled: false }))
})

it('what parse() throws is read by another file', () => same({ 'run.ts': 'export const run = (g: any) => { try { return g() } catch (e: any) { return e.flatten().fieldErrors } }\n', 'app/use.tsx': "'use client'\nimport { s } from '../schema'\nimport { run } from '../run'\nexport const f = (v: unknown) => run(() => s.parse(v))\n", ...schema('q: z.string()') }, [{ q: 1 }, { q: 'a' }], { compiled: false }))
it('a date written beside a catch is no such file', () => same({ 'when.ts': 'export const when = (d: any) => { try { d.check() } catch { return null } return d.format() }\n', 'app/use.tsx': "'use client'\nimport { s } from '../schema'\nimport { when } from '../when'\nexport const g = when\nexport const f = (v: unknown) => s.parse(v)\n", ...schema('q: z.string()') }, [{ q: 1 }, { q: 'a' }], { compiled: true }))
it('neither is a superRefine that reports from a catch, nor the error of safeParse()', () => same({ 'more.ts': "import { z } from 'zod'\nexport const more = (v: any) => { const r = z.string().superRefine((t, ctx) => { try { JSON.parse(t) } catch { ctx.addIssue({ code: 'custom', message: 'no' }) } }).safeParse(v); return r.success ? null : r.error?.flatten() }\n", 'app/other/page.tsx': "'use client'\nimport { s } from '../../schema'\nimport { more } from '../../more'\nexport default () => [more, s.parse({ q: 'a' })]\n", 'app/use.tsx': PARSE, ...schema('q: z.string()') }, [{ q: 1 }, { q: 'a' }], { compiled: true }))
it('an enum of an object with numbers', () => same({ 'app/use.tsx': SAFE, ...schema("a: z.enum({ count: 2, 2: 'two' } as any)") }, [{ a: 'two' }, { a: 2 }], { compiled: true }))
it('a number read and asked for a method', () => same({ 'app/use.tsx': "'use client'\nimport { c } from '../schema'\nexport const f = (_: any) => c.n.toFixed(2)\n", 'schema.ts': Z + 'export const c = { n: 1, s: z.string() }\n' }, [1], { compiled: true }))
it('messages changed through config imported by name', () => same({ 'app/use.tsx': SAFE, 'other.ts': "import { config } from 'zod'\nconfig({ customError: () => 'no' })\n", ...schema('q: z.string()') }, [{ q: 'a' }], { compiled: false }))
