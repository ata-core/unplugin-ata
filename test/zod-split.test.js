// A module written in two for Turbopack's build for a page (src/zod-split.js):
// the loader is run on every module as Turbopack runs it, by a small bundler
// step around esbuild that keeps `?ata-clean` a module of its own. Each
// project is run as written and split, and has to export the same values, in
// the same state, after the same effects in the same order.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const loader = createRequire(import.meta.url)('../src/turbopack.cjs')
const LOG = `const log = ((globalThis as any).__log ??= []);\n`

describe('a module in two parts for Turbopack', () => {
  let dir; let n = 0
  before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-split-')) })
  after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })
  const project = async (files) => {
    const root = path.join(dir, 'p' + n++)
    for (const [name, text] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true }); await fs.writeFile(path.join(root, name), text) }
    return root
  }
  const load = (root, file, query, options = {}, mode = 'production') => fs.readFile(file, 'utf8').then((source) => new Promise((resolve, reject) => loader.call({
    async: () => (e, code) => e ? reject(e) : resolve(code), getOptions: () => ({ report: false, verify: false, ataPage: true, ...options }), resourcePath: file, resourceQuery: query, rootContext: root, target: 'web', mode, addDependency () {},
  }, source)))
  // Which modules a page loads, all of each: nothing is shaken out, as
  // Turbopack keeps a loaded module's imports.
  const bundle = async (root, on = true, options = {}) => {
    const esbuild = await import('esbuild'); const loaded = []
    const r = await esbuild.build({
      absWorkingDir: root, entryPoints: [path.join(root, 'page.ts')], bundle: true, write: false, format: 'esm', treeShaking: false, logLevel: 'silent',
      plugins: [{ name: 't', setup (b) {
        b.onResolve({ filter: /^\./ }, async (a) => { if (a.pluginData || a.importer.includes('node_modules')) return; const q = a.path.indexOf('?'); const x = await b.resolve(q < 0 ? a.path : a.path.slice(0, q), { resolveDir: a.resolveDir, kind: a.kind, pluginData: 1 }); return { path: x.path, suffix: q < 0 ? '' : a.path.slice(q), errors: x.errors } })
        b.onLoad({ filter: /\.ts$/ }, async (a) => { if (a.path.includes('node_modules')) return; loaded.push(path.basename(a.path) + a.suffix); return { contents: on ? await load(root, a.path, a.suffix, options) : await fs.readFile(a.path, 'utf8'), loader: 'ts', resolveDir: path.dirname(a.path) } })
      } }],
    })
    const text = r.outputFiles[0].text
    globalThis.__log = []
    const out = await import('data:text/javascript;base64,' + Buffer.from(text + `\n//${n}${on}`).toString('base64'))
    const seen = typeof out.run === 'function' ? out.run() : undefined
    return { zod: text.includes('$ZodType'), loaded, seen: JSON.stringify([seen, globalThis.__log]) }
  }

  const LAZY = `import { z } from 'zod'\n${LOG}export const LIMIT = 7\nlog.push('m')\nlet cached: any\nexport const env = () => (cached ??= z.object({ A: z.string().max(LIMIT) }).parse({ A: 'a' }))\nexport const schema = z.object({ n: z.string().max(LIMIT) })\nexport type S = z.infer<typeof schema>\n`
  const READ = `import { LIMIT, S } from './m'\nexport const run = () => [LIMIT, (undefined as S | undefined)]\n`
  const leaves = {
    'a constant beside a lazy function and a schema': { 'page.ts': READ, 'm.ts': LAZY },
    'through a barrel of names': { 'page.ts': READ, 'm.ts': `export { LIMIT, env, schema } from './lazy'\nexport type { S } from './lazy'\n`, 'lazy.ts': LAZY },
    'through a barrel of stars': { 'page.ts': READ, 'm.ts': `export * from './other'\nexport * from './lazy'\n`, 'lazy.ts': LAZY, 'other.ts': `${LOG}log.push('other')\nexport const OTHER = 1\n` },
    'two modules down': { 'page.ts': `import { get } from './a'\nexport const run = () => get()\n`, 'a.ts': `import { LIMIT, env } from './m'\nexport const get = () => LIMIT\nexport const later = () => env()\n`, 'm.ts': LAZY },
    'state the first part owns, assigned by itself': { 'page.ts': `import { bump, count } from './m'\nexport const run = () => { bump(); bump(); return count }\n`, 'm.ts': LAZY + `export let count = 0\nexport function bump () { count++ }\n` },
    'a default export': { 'page.ts': `import limit from './m'\nexport const run = () => limit()\n`, 'm.ts': LAZY + `export default function limit () { return LIMIT }\n` },
    'a list that cannot change, here and in another module': { 'page.ts': READ, 'm.ts': LAZY + `import { MORE } from './list'\nconst OWN = ['a', 'b'] as const\nexport const e = z.enum(OWN).or(z.enum(MORE))\n`, 'list.ts': `export const MORE = ['c'] as const\n` },
    'a re-export before an import, both with effects': { 'page.ts': READ, 'm.ts': `export * from './one'\nimport './two'\n${LAZY}`, 'one.ts': `${LOG}log.push('one')\nexport const one = 1\n`, 'two.ts': `${LOG}log.push('two')\n` },
    'effects of what it imports, in their order': { 'page.ts': READ, 'm.ts': `import './one'\nimport { two } from './two'\n${LAZY}export const t = () => schema.safeParseAsync(two)\n`, 'one.ts': `${LOG}log.push('one')\n`, 'two.ts': `${LOG}log.push('two')\nexport const two = 2\n` },
  }
  for (const [name, files] of Object.entries(leaves)) {
    it(`${name}: zod leaves the page, which does the same`, async () => {
      const root = await project(files)
      const [plain, split] = [await bundle(root, false), await bundle(root)]
      assert.equal(plain.zod, true)
      assert.equal(split.zod, false, split.loaded.join(' '))
      assert.equal(split.seen, plain.seen)
    })
  }

  it('a page that reads both parts has each declaration once', async () => {
    const root = await project({
      'page.ts': `import { LIMIT, tag, same } from './m'\nimport { use } from './b'\nexport const run = () => [LIMIT, use(), same(tag)]\n`,
      'b.ts': `import { env, schema, tag, same } from './m'\nexport const use = () => [env(), schema.safeParse({ n: '12345678' }).success, same(tag)]\n`,
      // `.safeParse(` in b.ts alone: that file is the build's to rewrite.
      'm.ts': LAZY + `export const tag = {}\nexport const same = (x: unknown) => x === tag\n`,
    })
    const [plain, split] = [await bundle(root, false), await bundle(root)]
    assert.ok(split.loaded.includes('m.ts?ata-clean') && split.loaded.includes('m.ts'))
    assert.equal(split.seen, plain.seen)
  })

  const whole = {
    'a schema read when the module is loaded': LAZY + `log.push(schema.parse({ n: 'x' }).n)\n`,
    'a constant made from the schema': LAZY.replace('LIMIT = 7', 'LIMIT = Object.keys(z.object({ a: z.string() }).shape).length'),
    'a value made from a variable that is assigned later': `import { z } from 'zod'\nlet max = 3\nexport const schema = z.object({ n: z.string().max(max) })\nmax = 9\nexport const LIMIT = 7\nexport type S = 1\n`,
    'a list the module still fills': `import { z } from 'zod'\nconst list = ['a'] as [string, ...string[]]\nexport const schema = z.enum(list)\nlist.push('b')\nexport const LIMIT = 7\nexport type S = 1\n`,
    'a list a function of the module fills': `import { z } from 'zod'\nconst list = ['a'] as [string, ...string[]]\nexport const schema = z.enum(list)\nfill()\nfunction fill () { list.push('b') }\nexport const LIMIT = 7\nexport type S = 1\n`,
    'a list another module can fill': `import { z } from 'zod'\nimport { list } from './list'\nexport const schema = z.enum(list)\nexport const LIMIT = 7\nexport type S = 1\n`,
    'an import that runs something with zod': `import { made } from './made'\nexport const LIMIT = 7\nexport const get = () => made\nexport type S = 1\n`,
  }
  for (const [name, m] of Object.entries(whole)) {
    it(`left whole: ${name}`, async () => {
      const root = await project({ 'page.ts': READ, 'm.ts': m, 'list.ts': `export const list = ['a'] as [string, ...string[]]\n`, 'made.ts': `import { z } from 'zod'\n${LOG}export const made = z.string().parse('x')\nlog.push(made)\n` })
      const [plain, split] = [await bundle(root, false), await bundle(root)]
      assert.equal(split.loaded.some((l) => l.includes('?')), false, split.loaded.join(' '))
      assert.equal(split.seen, plain.seen)
    })
  }

  it('the form beside it is compiled, and left where the module cannot be divided', async () => {
    const form = `import { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\nimport { LIMIT } from './m'\nexport const limit = LIMIT\nexport const resolver = zodResolver(z.object({ name: z.string().min(2) }))\n`
    const a = await project({ 'page.ts': form, 'm.ts': LAZY }); const b = await project({ 'page.ts': form, 'm.ts': LAZY + `env()\n` })
    assert.doesNotMatch(await load(a, path.join(a, 'page.ts'), ''), /from ['"]zod['"]/)
    assert.match(await load(a, path.join(a, 'page.ts'), ''), /\.\/m\.ts\?ata-clean/)
    assert.match(await load(b, path.join(b, 'page.ts'), ''), /from ['"]zod['"]/)
  })

  it('a module under a package without side effects is skipped with what it imports, and kept otherwise', async () => {
    const files = { 'page.ts': READ, 'm.ts': `export * from './lib/unused'\nexport const LIMIT = 7\nexport type S = 1\n`, 'lib/unused.ts': `import Pkg from './runs'\nimport { z } from 'zod'\nexport const make = () => [Pkg, z.string()]\n`, 'lib/runs.ts': `${LOG}log.push('runs')\nexport default 1\n` }
    const flagged = await project({ ...files, 'lib/package.json': '{ "name": "lib", "sideEffects": false }' }); const plain = await project({ ...files, 'lib/package.json': '{ "name": "lib" }' })
    assert.equal((await bundle(flagged)).zod, false)
    const kept = await bundle(plain)
    assert.equal(kept.zod, true)
    assert.equal(kept.seen, (await bundle(plain, false)).seen)
  })

  it('nothing is divided in development, for the edge, or with zodPure: false', async () => {
    const root = await project(leaves['a constant beside a lazy function and a schema']); const page = path.join(root, 'page.ts')
    assert.match(await load(root, page, ''), /ata-clean/)
    assert.doesNotMatch(await load(root, page, '', {}, 'development'), /ata-clean/)
    assert.doesNotMatch(await load(root, page, '', { ataPage: false }), /ata-clean/)
    assert.doesNotMatch(await load(root, page, '', { zodPure: false }), /ata-clean/)
  })
})
