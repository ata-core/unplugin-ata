// `schema.parse(value)` on an enum or a literal, compiled away in Next.js's
// production build for a page (src/compile-away.js, planThrow in
// src/zod-resolver.js). The error is thrown to code the build does not see,
// so all of it that a catch can read is compared with zod's own.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { transform } from 'esbuild'
import { z } from 'zod'

import { planThrow, ZOD_THROWS } from '../src/zod-resolver.js'
import { mayCallParse } from '../src/compile-away.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const loader = createRequire(import.meta.url)('../src/turbopack.cjs')
const caught = (f) => { try { return { value: f() } } catch (e) { return { error: e instanceof Error, name: e.name, made: e.constructor.name, message: e.message, issues: e.issues, text: String(e), json: JSON.stringify(e), keys: Object.keys(e), head: String(e.stack).split('\n    at ')[0] } } }
const VALUES = ['a', 'b', 'A', '', ' a', 1, '1', 0, -0, NaN, true, 'true', null, undefined, {}, [], ['a'], Object('a'), 'constructor', '__proto__']

describe('parse() against zod', () => {
  it('gives the value or an error that reads as zod\'s', () => {
    const make = new Function(ZOD_THROWS + '\nreturn __ataZThrower')()
    for (const schema of [z.enum(['a', 'b']), z.enum(['a'], 'pick one'), z.enum(['a', 'b'], { error: 'no' }), z.enum({ A: 0, B: 1, 0: 'A', 1: 'B' }), z.literal('a'), z.literal(['a', 1, true]), z.literal(0), z.enum(['a', 'b']).describe('x'), z.enum(['a', 'b', 'c']).exclude(['c']), z.enum(['a"\n', '\u2028'])]) {
      const { values, issue, read } = planThrow(schema)
      const mine = make(values, () => structuredClone(issue), read)
      for (const v of [...VALUES, ...values]) assert.deepEqual(caught(() => mine.parse(v)), caught(() => schema.parse(v)))
    }
  })

  it('refuses a schema whose error it does not carry whole', () => {
    for (const [schema, why] of [[z.object({}), /for an enum or a literal/], [z.string(), /for an enum or a literal/], [z.enum(['a']).optional(), /for an enum or a literal/], [z.enum(['a']).refine(() => true), /a check on an enum/], [z.enum(['a'], { error: (i) => `no ${i.input}` }), /depends on the value/], [z.literal(null), /not a string, number or boolean/]]) assert.throws(() => planThrow(schema), why)
  })

  it('looks at a file only for a name it binds', () => {
    for (const [code, want] of [['JSON.parse(x)', false], ['const s = 1; s.parse(1)', true], ["import { a,\n  s } from 'x'; s.parse(1)", true], ["import * as s from 'x'; s.parse(1)", true], ['const s = 1; o.s.parse(1)', false], ['s.parse(1)', false], ['const JSON5 = 1; JSON.parse(1)', false], ['const $s = 1; $s\n  .parse(1)', true]]) assert.equal(mayCallParse(code), want, code)
  })
})

describe('parse() in a build for a page', () => {
  let dir; let n = 0
  before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-parse-')) })
  after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })
  const SHARED = `import { z } from 'zod'\nexport const tier = z.enum(['hobby', 'pro'])\nexport const other = z.object({ a: z.string() })\n`
  const PAGE = `import { pick } from './pick'\nexport default () => pick\n`
  const PICK = `'use client'\nimport { tier } from '../shared'\nexport const pick = (v: string) => tier.parse(v)\n`
  const run = async (files, { mode = 'production', options = { ataPage: true }, target = 'web' } = {}) => {
    const root = path.join(dir, 'p' + n++); const all = { 'app/page.tsx': PAGE, 'shared.ts': SHARED, ...files }
    for (const [name, text] of Object.entries(all)) { await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true }); await fs.writeFile(path.join(root, name), text) }
    const file = path.join(root, 'app/pick.tsx')
    const code = await new Promise((resolve, reject) => loader.call({ async: () => (e, code) => e ? reject(e) : resolve(code), getOptions: () => ({ report: false, verify: false, ataDir: root, ...options }), resourcePath: file, resourceQuery: '', rootContext: root, target, mode, addDependency () {} }, all['app/pick.tsx']))
    return { code, root }
  }
  const load = async ({ code, root }, name) => { const out = path.join(root, 'app', name + '.mjs'); await fs.writeFile(out, (await transform(code, { loader: 'tsx', format: 'esm' })).code); return import(pathToFileURL(out).href) }
  const left = async (files, options) => assert.doesNotMatch((await run(files, options)).code, /__ataZThrow/)

  it('takes the shared module out of the file and answers as zod', async () => {
    const out = await run({ 'app/pick.tsx': PICK })
    assert.doesNotMatch(out.code, /shared|from 'zod'/)
    assert.ok(out.code.length < PICK.length + 1100, `${out.code.length} characters`)
    const { pick } = await load(out, 'pick'); const tier = z.enum(['hobby', 'pro'])
    for (const v of ['hobby', 'pro', 'PRO', '', undefined, 1]) assert.deepEqual(caught(() => pick(v)), caught(() => tier.parse(v)))
    // Each throw has issues of its own.
    const [a, b] = [0, 0].map(() => { try { pick('x') } catch (e) { return e } })
    a.issues[0].values.push('x'); assert.equal(b.issues[0].values.length, 2); assert.throws(() => pick('x'))
  })

  it('compiles parse and safeParse of one schema, and two schemas, in one file', async () => {
    const out = await run({ 'app/pick.tsx': `'use client'\nimport { tier } from '../shared'\nimport { z } from 'zod'\nconst size = z.literal(['s', 'm'])\nexport const pick = (v: any) => tier.parse(v)\nexport const ok = (v: any) => tier.safeParse(v).success\nexport const fit = (v: any) => size.parse(v)\n` })
    assert.doesNotMatch(out.code, /shared|from 'zod'/)
    const m = await load(out, 'both')
    assert.deepEqual([m.pick('pro'), m.ok('pro'), m.ok('x'), m.fit('m')], ['pro', true, false, 'm'])
    assert.equal(caught(() => m.fit('q')).message, caught(() => z.literal(['s', 'm']).parse('q')).message)
  })

  it('leaves the call where the error is asked for what only zod gives, or the schema is used otherwise', async () => {
    await left({ 'app/pick.tsx': PICK.replace('tier.parse(v)', '{ try { return tier.parse(v) } catch (e: any) { return e.flatten() } }') })
    await left({ 'app/pick.tsx': PICK.replace('tier.parse(v)', '[tier.parse(v), tier.options, tier]') })
    await left({ 'app/pick.tsx': PICK.replace('tier.parse(v)', '[v].map(tier.parse)') })
    await left({ 'app/pick.tsx': PICK.replace(/tier/g, 'other'), 'shared.ts': SHARED.replace('a: z.string()', 'a: z.string().min(1)') })
  })

  it('leaves the call where another module of the page has zod, one that names its class included', async () => {
    await left({ 'app/pick.tsx': PICK, 'app/layout.tsx': `import './watch'\nexport default (p: any) => p.children\n`, 'app/watch.tsx': `'use client'\nimport { ZodError } from 'zod'\nexport const isZod = (e: unknown) => e instanceof ZodError\nconsole.log(isZod(1))\n` })
  })

  it('compiles it where zod leaves one of its pages, unless one of them names zod\'s class', async () => {
    const other = { 'app/b/page.tsx': `import { pick } from '../pick'\nimport { form } from './form'\nexport default () => [pick, form]\n`, 'app/b/form.tsx': `'use client'\nimport { other } from '../../shared'\nexport const form = other.shape\n` }
    assert.match((await run({ 'app/pick.tsx': PICK, ...other })).code, /__ataZThrower/)
    await left({ 'app/pick.tsx': PICK, ...other, 'app/b/form.tsx': other['app/b/form.tsx'] + `export const isZod = (e: any) => e.constructor.name === 'ZodError'\n` })
    // Where zod leaves none of them, it stays as written.
    await left({ 'app/pick.tsx': PICK, ...other, 'app/page.tsx': `import { form } from './b/form'\n${PAGE}export const f = form\n` })
    // A form of its own weight is still held to every page.
    await left({ 'app/pick.tsx': PICK + `import { other } from '../shared'\nexport const read = (v: any) => other.safeParse(v).success\n`, ...other })
  })

  it('under webpack asks who runs it: withAta, not folders that look like Next.js', async () => {
    const webpack = (await import('webpack')).default; const plugin = (await import('../src/webpack.js')).default
    const root = path.join(dir, 'w'); await fs.mkdir(path.join(root, 'src/pages'), { recursive: true })
    const files = { 'shared.js': SHARED, 'src/pages/index.js': `import { tier } from '../../shared.js'\nexport default (v) => tier.parse(v)\n`, 'main.js': `import page from './src/pages/index.js'\nimport { ZodError } from 'zod'\ntry { page(globalThis.v) } catch (e) { globalThis.out = e instanceof ZodError }\n`, 'only.js': `import page from './src/pages/index.js'\nglobalThis.out = page\n` }
    for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(root, name), text)
    const build = async (entry, options) => {
      await new Promise((resolve, reject) => webpack({ target: 'web', mode: 'production', context: root, entry, output: { path: path.join(root, 'dist'), filename: 'o.js' }, optimization: { minimize: false }, plugins: [plugin({ report: false, verify: false, ...options })] }, (e, s) => e || s.hasErrors() ? reject(e || new Error(s.toString())) : resolve()))
      return /__ataZThrower/.test(await fs.readFile(path.join(root, 'dist/o.js'), 'utf8'))
    }
    assert.equal(await build('./main.js', {}), false)
    assert.equal(await build('./only.js', {}), false)
    assert.equal(await build('./only.js', { ataDir: root }), true)
  })

  it('leaves the call in development, on the server, at the edge, outside Next.js and where the option is off', async () => {
    const files = { 'app/pick.tsx': PICK }
    await left(files, { mode: 'development' }); await left(files, { target: 'node' }); await left(files, { options: {} }); await left(files, { options: { ataPage: true, ataDir: undefined } }); await left(files, { options: { ataPage: true, zodSafeParse: false } })
    await left({ ...files, 'app/page.tsx': 'export default 1\n' })
    await left({ ...files, 'app/locale.ts': `import { z } from 'zod'\nz.config({ customError: () => 'x' })\n` })
  })
})
