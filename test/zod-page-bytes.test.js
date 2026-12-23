// What a page with a compiled zod form carries: its check, zod's messages and
// the code between them, and nothing the form does not use. The form is an
// account form of five fields, built as a page with the packages it imports
// left outside, and its answers are held to zodResolver's own.
import { it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import unplugin from '../src/esbuild.js'

const here = path.dirname(fileURLToPath(import.meta.url))
// The ceiling is for an ata-validator that names a missing property. An earlier
// one writes more on the page.
const own = createRequire(import.meta.url)('ata-validator/package.json')
const { specialize } = await import('ata-validator/ir')
let NAMED = false
try { NAMED = /missingProperty:"a"/.test(specialize({ type: 'object', required: ['a'] }, { richErrors: false, fields: ['missingProperty'] })) } catch {}
const CEILING = 2878
let dir
before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-page-')) })
after(async () => { await fs.rm(dir, { recursive: true, force: true }) })

const ACCOUNT = `import { z } from 'zod'
export const account = z.object({
  name: z.string().trim().min(1, 'Enter a name'),
  email: z.email('Enter an email address such as name@example.com'),
  password: z.string().min(8, 'Use at least 8 characters'),
  plan: z.enum(['free', 'team'], 'Choose a plan'),
  note: z.string().max(200, 'Use at most 200 characters').optional(),
})
`
const FORM = (schemas) => `import { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\n${schemas}`
const one = (field) => `const s = z.object({ a: ${field}, b: z.string().min(2) })\nexport const f = [zodResolver(s)]\n`
let n = 0
const page = async (files) => {
  const root = path.join(dir, String(n++))
  await fs.mkdir(root); await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}')
  for (const [k, t] of Object.entries(files)) await fs.writeFile(path.join(root, k), t)
  const make = async (as, plugins) => {
    const outfile = path.join(root, 'dist', as + '.mjs')
    await build({ entryPoints: [path.join(root, 'form.js')], outfile, bundle: true, minify: true, format: 'esm', platform: 'browser', absWorkingDir: root, logLevel: 'silent', external: ['react-hook-form', '@hookform/resolvers', '@hookform/resolvers/*', 'zod'], plugins })
    const text = await fs.readFile(outfile, 'utf8')
    return { text, f: (await import(pathToFileURL(outfile).href)).f }
  }
  const [zod, ata] = [await make('zod', []), await make('ata', [unplugin({ report: false })])]
  assert.ok(!/["']zod["']/.test(ata.text), 'the page keeps no import of zod')
  return { text: ata.text, zod: zod.f, ata: ata.f }
}
const same = async (p, docs) => {
  let ok = 0
  for (const [i, f] of p.ata.entries()) for (const d of docs) for (const o of [{}, { criteriaMode: 'all' }]) {
    const want = await p.zod[i](structuredClone(d), undefined, { fields: {}, ...o })
    assert.deepEqual(await f(structuredClone(d), undefined, { fields: {}, ...o }), want, JSON.stringify(d))
    if (Object.keys(want.errors).length === 0) ok++
  }
  assert.ok(ok > 0, 'some document passes')
}

it('the account form', async () => {
  const p = await page({ 'account.js': ACCOUNT, 'form.js': "import { zodResolver } from '@hookform/resolvers/zod'\nimport { account } from './account.js'\nexport const f = [zodResolver(account)]\n" })
  const good = { name: ' Jules ', email: 'jules@example.com', password: '12345678', plan: 'free', note: 'hi' }
  const docs = [good, {}, null, undefined, [], 'x', { ...good, extra: 1 }]
  for (const k of Object.keys(good)) { docs.push(Object.fromEntries(Object.entries(good).filter(([q]) => q !== k))); for (const v of ['', ' ', 'x', 'FREE', 5, null, undefined, {}, 'x'.repeat(201), '\u{1f600}'.repeat(200), '\u{1f600}'.repeat(201), '\u{1f600}'.repeat(4), 'a@b..co']) docs.push({ ...good, [k]: v }, { [k]: v }) }
  await same(p, docs)
  if (NAMED) for (const gone of ['keyword:', 'params:', 'allowedValues', '.keyword']) assert.ok(!p.text.includes(gone), `the page holds ${gone}`)
  const size = zlib.gzipSync(p.text, { level: 9 }).length
  if (process.env.SHOW) { console.log(own.version, p.text.length, size, zlib.brotliCompressSync(p.text).length); await fs.writeFile(process.env.SHOW, p.text) }
  if (NAMED) assert.ok(size <= CEILING, `${size} bytes gzipped`)
})

// The run-time text reads the name of a missing field in the one way every
// check of the file gives it: a union's check and a schema compiled at two
// places carry whole errors, and the form beside them does not.
it('a missing field, in files whose checks carry different errors', async () => {
  const docs = [{ a: 'xx', b: 'xx' }, {}, { a: 'x' }, { b: 5 }, { a: 1, b: 'xx' }, null]
  for (const [name, text] of Object.entries({
    'a union beside a form': "const s = z.object({ a: z.string().min(2), b: z.string() })\nconst u = z.object({ a: z.union([z.string().min(2), z.number()]), b: z.string() })\nexport const f = [zodResolver(s), zodResolver(u)]\n",
    'a union alone': "const u = z.object({ a: z.union([z.string().min(2), z.number()]), b: z.string() })\nexport const f = [zodResolver(u)]\n",
    'two forms': "const s = z.object({ a: z.string().min(2), b: z.string() })\nconst u = z.object({ a: z.string(), b: z.string().min(1) })\nexport const f = [zodResolver(s), zodResolver(u)]\n",
    'names of every kind': "const s = z.object({ '': z.string(), 'a/b': z.string(), 'c~d': z.string().optional(), a: z.string(), b: z.string() }).partial({ '': true, 'a/b': true })\nexport const f = [zodResolver(s)]\n",
  })) { await same(await page({ 'form.js': FORM(text) }), docs).catch((e) => { e.message = `${name}: ${e.message}`; throw e }) }
})
