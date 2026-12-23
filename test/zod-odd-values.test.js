// Values that are not plain JSON (test/zod-odd-values.mjs): inherited fields,
// getters, proxies, holes in what an object owns, texts of every kind. Each
// schema is built twice as a page, with and without the plugin, and the two
// must answer alike: the verdict, the data with its key order and prototypes,
// and each issue in order.
// ZOD_AT names a file that finds another copy of zod.
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import nodeFs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { values, texts } from './zod-odd-values.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const loader = createRequire(import.meta.url)('../src/turbopack.cjs')
let top
before(async () => { top = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-odd-')) })
after(async () => { await fs.rm(top, { recursive: true, force: true }) })

const U = "'use client'\nimport { z } from 'zod'\nconst s = SCHEMA\n"
const USE = {
  form: "'use client'\nimport { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\nconst s = SCHEMA\nconst r = zodResolver(s)\nexport const f = (v: any) => r(v, undefined, { fields: {} } as any)\n",
  safe: U + 'export const f = (v: unknown) => { const r = s.safeParse(v); return r.success ? { data: r.data } : r.error.issues.map((i) => [i.code, i.path, i.message]) }\n',
  flat: U + 'export const f = (v: unknown) => { const r = s.safeParse(v); return r.success ? { data: r.data } : r.error.flatten() }\n',
  success: U + 'export const f = (v: unknown) => s.safeParse(v).success\n',
  // A file with a schema that rewrites carries the lines for it, and its other schemas run them too.
  mixed: U + 'const t = z.object({ q: z.string().trim() })\nexport const g = (v: unknown) => t.safeParse(v).success\nexport const f = (v: unknown) => { const r = s.safeParse(v); return r.success ? { data: r.data } : r.error.issues.map((i) => [i.code, i.path, i.message]) }\n',
}
const B = { a: 'abc', b: 2 }
const S = {
  object: ['z.object({ a: z.string().min(2).max(4), b: z.number().min(1) })', B],
  messages: ["z.object({ a: z.string('A?').min(2, 'short').max(4, 'long'), b: z.number('B?').min(1, 'low') })", B],
  trim: ['z.object({ a: z.string().trim().min(2).max(4), b: z.number() })', B],
  lower: ['z.object({ a: z.string().toLowerCase().min(2), b: z.number() })', B],
  upper: ['z.object({ a: z.string().toUpperCase().max(4), b: z.number() })', B],
  optional: ['z.object({ a: z.string().min(2).optional(), b: z.number().nullable() })', B],
  default: ["z.object({ a: z.string().default('dd'), b: z.number() })", B],
  coerce: ['z.object({ a: z.string(), b: z.coerce.number() })', B],
  strict: ['z.strictObject({ a: z.string(), b: z.number() })', B],
  loose: ['z.looseObject({ a: z.string(), b: z.number() })', B],
  refine: ["z.object({ a: z.string(), b: z.string() }).refine((d) => d.a === d.b, { message: 'same', path: ['b'] })", { a: 'x', b: 'x' }],
  nested: ['z.object({ a: z.object({ c: z.string() }), b: z.array(z.object({ d: z.number() })) })', { a: { c: 'x' }, b: [{ d: 1 }] }],
  list: ['z.object({ a: z.array(z.string()).min(1).max(3), b: z.number() })', { a: ['x'], b: 1 }],
  union: ['z.object({ a: z.union([z.string(), z.number()]), b: z.number() })', B],
  enum: ["z.object({ a: z.enum(['abc', 'x']), b: z.literal(2) })", B],
  names: ["z.object({ '': z.string(), '😀': z.string(), 'e\\u0301': z.string(), 'a/b': z.string(), 'c~d': z.string(), '1': z.string(), 'x.y': z.string() })", { '': 'a', '😀': 'a', 'e\u0301': 'a', 'a/b': 'a', 'c~d': 'a', 1: 'a', 'x.y': 'a' }],
  lone: ["z.object({ '\\ud83d': z.string(), b: z.number() })", { '\ud83d': 'a', b: 1 }],
  order: ['z.object({ z: z.string(), a: z.string(), 2: z.string(), 1: z.string(), m: z.object({ y: z.string(), x: z.string() }) })', { z: 'a', a: 'a', 1: 'a', 2: 'a', m: { y: 'a', x: 'a' } }],
  error: ['z.object({ name: z.string(), message: z.string(), code: z.number().optional() })', { name: 'AbortError', message: 'gone', code: 20 }],
  scalar: ['z.string().min(2)', B],
  rows: ['z.array(z.object({ a: z.string().optional(), b: z.number() }))', B],
  catch: ["z.object({ a: z.enum(['abc', 'x']).catch('x'), b: z.coerce.number().default(1) })", B],
  search: ["z.object({ a: z.string().optional().default('q'), b: z.coerce.number().optional().catch(1) })", B],
}
const dep = (d) => { for (let at = path.dirname(d === 'zod' && process.env.ZOD_AT || here + '/x'); ; at = path.dirname(at)) { const f = path.join(at, 'node_modules', d); if (nodeFs.existsSync(f)) return f } }
let n = 0
const make = async (surface, schema) => {
  const root = path.join(top, String(n++)); const files = { 'app/page.tsx': "import * as all from './use'\nexport default () => all\n", 'app/use.tsx': USE[surface].replace('SCHEMA', () => schema) }
  for (const [k, t] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(root, k)), { recursive: true }); await fs.writeFile(path.join(root, k), t) }
  await fs.mkdir(root + '/node_modules'); for (const d of ['zod', '@hookform', 'react-hook-form', 'ata-validator']) await fs.symlink(dep(d), path.join(root, 'node_modules', d))
  const load = (file, query, text) => new Promise((resolve, reject) => loader.call({ async: () => (e, c) => e ? reject(e) : resolve(c), getOptions: () => ({ report: false, verify: false, ataDir: root, ataPage: true }), resourcePath: file, resourceQuery: query, rootContext: root, mode: 'production', target: 'web', context: path.dirname(file), addDependency () {}, addContextDependency () {}, addMissingDependency () {}, emitWarning () {}, emitError () {}, cacheable () {} }, text))
  const plugin = { name: 'ata', setup (b) { b.onResolve({ filter: /\?ata-clean$/ }, (a) => ({ path: path.resolve(a.resolveDir, a.path.replace('?ata-clean', '')), suffix: '?ata-clean' })); b.onLoad({ filter: /\.tsx?$/ }, async (a) => a.path.includes('node_modules') ? undefined : { contents: await load(a.path, a.suffix, await fs.readFile(a.path, 'utf8')), loader: 'tsx' }) } }
  // Outside the application: the build reads its files, and a bundle with zod in it sets zod's messages.
  const one = async (out, plugins) => { const r = await build({ entryPoints: [root + '/app/use.tsx'], bundle: true, format: 'esm', platform: 'node', outfile: path.join(root + '-out', out), plugins, metafile: true, logLevel: 'silent', absWorkingDir: root, banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } }); return { f: (await import(pathToFileURL(path.join(root + '-out', out)).href)).f, zod: Object.entries(Object.values(r.metafile.outputs)[0].inputs).some(([k, v]) => /[\\/]zod[\\/]/.test(k) && v.bytesInOutput > 50) } }
  return [await one('zod.mjs', []), await one('ata.mjs', [plugin])]
}
// What a caller can see: keys in order, prototypes, undefined, -0.
const show = (x, d = 0) => { if (d > 6) return '…'; if (typeof x === 'string') return JSON.stringify(x); if (Object.is(x, -0)) return '-0'; if (x === null || typeof x !== 'object') return typeof x === 'function' ? 'fn' : String(x); try { const p = Object.getPrototypeOf(x); return (Array.isArray(x) ? 'A' : p === Object.prototype ? '' : p === null ? 'null:' : 'proto ' + (p.constructor && p.constructor.name) + ':') + '{' + Reflect.ownKeys(x).filter((k) => !(Array.isArray(x) && k === 'length')).map((k) => String(k) + '=' + show(x[k], d + 1)).join(',') + '}' } catch (e) { return 'unshowable ' + e.message } }
const says = async (f, d) => { try { return 'gave ' + show(await f(d)) } catch (e) { return 'threw ' + (e && e.name) + ' ' + (e && e.message) + (e && e.issues ? show(e.issues) : '') } }

// A page keeps zod for these: the build says why, and there is nothing to compare.
const KEPT = { form: ['catch', 'search', 'scalar', 'rows'], safe: ['union', 'catch', 'search', 'scalar', 'rows'], flat: ['union', 'catch', 'search', 'scalar', 'rows'], success: ['union', 'catch', 'search', 'scalar', 'rows'], mixed: ['union', 'catch', 'search', 'scalar', 'rows'] }
// A Proxy that answers a read and has no `has` trap holds, for the page, no
// such field: a required one is refused, as zod refuses it (in other words),
// and an optional one, which zod reads, is absent. A revoked one is never
// taken; zod throws of it, and the page throws or refuses.
const refused = (text) => /^threw|errors=\{\w|"invalid_|Errors=/.test(text) || text === 'gave false'
const alike = (k, want, got) => want === got || (/answering proxy\]?$/.test(k) && (refused(got) || !refused(want))) || (/revoked/.test(k) && refused(want) && refused(got))

describe('odd values are answered as zod answers them', () => {
  for (const surface of Object.keys(USE)) {
    it(surface, async () => {
      const kept = []; const wrong = []; let answers = 0
      await Promise.all(Object.entries(S).map(async ([name, [text, ok]]) => {
        if (surface === 'form' && KEPT.form.includes(name)) return
        const [zod, ata] = await make(surface, text)
        if (ata.zod) { kept.push(name); return }
        const all = values(ok)
        if (typeof ok.a === 'string') for (const t of texts) all['text ' + JSON.stringify(t)] = () => ({ ...ok, a: t })
        for (const [k, mk] of Object.entries(values(ok))) all['[' + k + ']'] = () => [ok, mk()]
        all['an abort'] = () => new DOMException('gone', 'AbortError')
        all['an own error'] = () => new TypeError('t')
        for (const [k, mk] of Object.entries(all)) {
          const want = await says(zod.f, mk()); const got = await says(ata.f, mk()); answers++
          if (!alike(k, want, got)) wrong.push(`${name} | ${k}\n  zod  ${want.slice(0, 300)}\n  page ${got.slice(0, 300)}`)
        }
      }))
      assert.equal(wrong.length, 0, `${wrong.length} of ${answers} answers differ\n${wrong.slice(0, 8).join('\n')}`)
      // Another zod may have more schemas the build leaves to it.
      if (KEPT[surface] && surface !== 'form' && !process.env.ZOD_AT) assert.deepEqual(kept.sort(), KEPT[surface].slice().sort())
      assert.ok(answers > 100, `${answers} answers`)
    })
  }
})
