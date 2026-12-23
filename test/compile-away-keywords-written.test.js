// `withKeywords(new Validator(schema))` called only through validate() and
// isValidObject(): the keywords' check is written into the page from the text
// @ata-project/keywords runs, and neither package's runtime stays. The page is
// held to withKeywords(new Validator()) on every document, errors included.

import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

import unplugin from '../src/index.js'
import { compileAway } from '../src/compile-away.js'

const require = createRequire(import.meta.url)
const { Validator } = require('ata-validator')
const { withKeywords } = require('@ata-project/keywords')
let written = true
try { require.resolve('@ata-project/keywords/build') } catch { written = false }

const here = path.dirname(fileURLToPath(import.meta.url))
const HEAD = "import { Validator } from 'ata-validator'\nimport { withKeywords } from '@ata-project/keywords'\n"
// Text of either runtime that a page without them does not have.
const KEYWORDS = /_extendChecks|new Function\(/
const RUNTIME = /class Validator|LazyRejection/

const image = { type: 'object', properties: { created: { type: 'object', instanceof: 'Date' }, title: { type: 'string', minLength: 1 } }, required: ['created', 'title'] }
const Product = {
  type: 'object',
  properties: {
    id: { type: 'number' },
    created: { type: 'object', instanceof: 'Date' },
    tag: { typeof: ['string', 'bigint'] },
    either: { instanceof: ['RegExp', 'Map'] },
    images: { type: 'array', items: image },
    pair: { type: 'array', prefixItems: [{}, { instanceof: 'Set' }] },
  },
  required: ['id', 'created'],
}
const ok = () => ({ id: 1, created: new Date(0) })
const docs = [
  ok,
  () => ({ ...ok(), created: {} }),
  () => ({ ...ok(), created: 'x' }),
  () => ({ ...ok(), created: undefined }),
  () => ({ id: 'x', created: {} }),
  () => ({ created: {} }),
  () => ({ ...ok(), tag: 5 }),
  () => ({ ...ok(), tag: true }),
  () => ({ ...ok(), tag: 5n }),
  () => ({ ...ok(), either: /x/ }),
  () => ({ ...ok(), either: new Map() }),
  () => ({ ...ok(), either: new Set() }),
  () => ({ ...ok(), images: [{ created: new Date(1), title: 'a' }] }),
  () => ({ ...ok(), images: [{ created: new Date(1), title: 'a' }, { created: {}, title: '' }, { created: [], title: 'b' }] }),
  () => ({ ...ok(), pair: [1, new Set()] }),
  () => ({ ...ok(), pair: [1, 2] }),
  () => ({ ...ok(), pair: [1] }),
  () => Object.assign(Object.create({ created: {} }), { id: 1 }),
  () => Object.assign(Object.create({ tag: 5 }), ok()),
  () => Object.assign([], ok(), { created: {} }),
  () => Object.create(null),
  () => null, () => [], () => 5, () => undefined, () => new Date(0),
]
const text = (v) => JSON.stringify(v, (k, x) => typeof x === 'bigint' ? `${x}n` : x)
// The plain fields of each error: what both shapes have.
const plain = (errors) => errors.map(({ keyword, instancePath, schemaPath, params, message }) => ({ keyword, instancePath, schemaPath, params, message }))

const dirs = []
after(async () => { for (const d of dirs) await fs.rm(d, { recursive: true, force: true }) })
async function build (code, options = {}) {
  const esbuild = await import('esbuild')
  const dir = await fs.mkdtemp(path.join(here, 'tmp-kw-'))
  dirs.push(dir)
  await fs.writeFile(path.join(dir, 'page.js'), code)
  const out = path.join(dir, 'out.mjs')
  await esbuild.build({ entryPoints: [path.join(dir, 'page.js')], absWorkingDir: dir, bundle: true, format: 'esm', platform: 'node', outfile: out, plugins: [unplugin.esbuild({ schemas: 'none/*.json', ...options })], logLevel: 'silent' })
  return { text: await fs.readFile(out, 'utf8'), mod: await import(pathToFileURL(out).href) }
}
const schemaText = JSON.stringify(Product)
const runtime = (options) => withKeywords(new Validator(Product, options))

describe('withKeywords written into the page', { skip: !written && 'this @ata-project/keywords has no build entry' }, () => {
  it('validate() with its errors', async () => {
    const { text: out, mod } = await build(`${HEAD}const v = withKeywords(new Validator(${schemaText}))\nexport const f = (d) => { const r = v.validate(d); return { valid: r.valid, errors: r.errors } }\nexport const g = (d) => v.isValidObject(d)\n`)
    assert.doesNotMatch(out, KEYWORDS)
    assert.doesNotMatch(out, RUNTIME)
    const v = runtime()
    let refused = 0; let byKeyword = 0
    const bare = new Validator(Product)
    for (const make of docs) {
      const a = v.validate(make()); const b = mod.f(make())
      assert.equal(b.valid, a.valid, text(make()))
      assert.equal(text(b.errors), text(a.errors), text(make()))
      assert.equal(mod.g(make()), a.valid)
      if (!a.valid) { refused++; if (bare.validate(make()).valid) byKeyword++ }
    }
    assert.ok(refused > 10 && byKeyword >= 6, `${refused} refused, ${byKeyword} by a keyword alone`)
  })

  it('the verdict alone', async () => {
    for (const use of ['v.isValidObject(d)', 'v.validate(d).valid']) {
      const { text: out, mod } = await build(`${HEAD}const v = withKeywords(new Validator(${schemaText}))\nexport const f = (d) => ${use}\n`)
      assert.doesNotMatch(out, KEYWORDS)
      assert.doesNotMatch(out, /expected instanceof/, 'no error text where none is read')
      const v = runtime()
      for (const make of docs) assert.equal(mod.f(make()), v.isValidObject(make()), `${use} ${text(make())}`)
    }
  })

  it('plain errors, asked for or found from what the page reads', async () => {
    for (const [arg, read] of [[', { richErrors: false }', 'v.validate(d).errors'], ['', '(v.validate(d).errors || []).map((e) => ({ instancePath: e.instancePath, message: e.message }))']]) {
      const { mod } = await build(`${HEAD}const v = withKeywords(new Validator(${schemaText}${arg}))\nexport const f = (d) => ${read}\n`)
      const v = runtime({ richErrors: false })
      for (const make of docs) {
        const want = plain(v.validate(make()).errors)
        assert.equal(text(mod.f(make())), text(arg ? want : want.map(({ instancePath, message }) => ({ instancePath, message }))), text(make()))
      }
    }
  })

  it('defaults are filled before the keywords look', async () => {
    const schema = { type: 'object', properties: { a: { default: 'x', typeof: 'number' }, b: { typeof: 'string' } } }
    const { mod } = await build(`${HEAD}const v = withKeywords(new Validator(${JSON.stringify(schema)}, { useDefaults: true }))\nexport const f = (d) => { const r = v.validate(d); return { valid: r.valid, errors: r.errors, d } }\n`)
    const v = withKeywords(new Validator(schema, { useDefaults: true }))
    for (const make of [() => ({}), () => ({ a: 1 }), () => ({ a: 1, b: 2 })]) {
      const d = make(); const r = v.validate(d)
      assert.equal(text(mod.f(make())), text({ valid: r.valid, errors: r.errors, d }))
    }
  })

  it('a schema with no custom keyword leaves neither package', async () => {
    const { text: out, mod } = await build(`${HEAD}const v = withKeywords(new Validator({ type: 'object', required: ['a'] }))\nexport const f = (d) => v.isValidObject(d)\n`)
    assert.doesNotMatch(out, KEYWORDS)
    assert.deepEqual([mod.f({ a: 1 }), mod.f({})], [true, false])
  })

  it('keeps withKeywords where the text would not answer as it does', async () => {
    const S = "{ type: 'object', properties: { at: { instanceof: 'Date' } } }"
    const use = '\nexport const f = (d) => v.validate(d).valid\n'
    const kept = {
      'a constructor a browser does not have': `${HEAD}const v = withKeywords(new Validator({ type: 'object', properties: { at: { instanceof: 'Buffer' } } }))${use}`,
      'a constructor of the application': `${HEAD}import { CONSTRUCTORS } from '@ata-project/keywords'\nCONSTRUCTORS.Mine = class {}\nconst v = withKeywords(new Validator({ type: 'object', properties: { at: { instanceof: 'Mine' } } }))${use}`,
      'a file that takes CONSTRUCTORS': `${HEAD}import { CONSTRUCTORS } from '@ata-project/keywords'\nCONSTRUCTORS.Date = Map\nconst v = withKeywords(new Validator(${S}))${use}`,
      'a file with its own Date': `${HEAD}class Date {}\nexport const mine = new Date()\nconst v = withKeywords(new Validator(${S}))${use}`,
      'text read by the page': `${HEAD}const v = withKeywords(new Validator(${S}))\nexport const f = (d) => v.validate(d).valid\nexport const j = (t) => v.isValidJSON(t)\n`,
      'a validator handed on': `${HEAD}const v = withKeywords(new Validator(${S}))\nexport const take = (g) => g(v)${use}`,
    }
    for (const [why, code] of Object.entries(kept)) {
      const { text: out, mod } = await build(code)
      assert.match(out, KEYWORDS, why)
      if (why === 'a file that takes CONSTRUCTORS') assert.deepEqual([mod.f({ at: new Map() }), mod.f({ at: new Date() })], [true, false])
      else if (why !== 'a constructor a browser does not have' && why !== 'a constructor of the application') assert.deepEqual([mod.f({ at: new Date() }), mod.f({ at: {} })], [true, false], why)
    }
  })

  it('a keyword behind a $ref, in allOf, on other keys, in a tree', async () => {
    const schema = { type: 'object', allOf: [{ properties: { at: { $ref: '#/$defs/date' } } }], properties: { tree: { $ref: '#/$defs/node' }, at: {} }, additionalProperties: { typeof: 'string' }, $defs: { date: { instanceof: 'Date' }, node: { properties: { when: { $ref: '#/$defs/date' }, kids: { items: { $ref: '#/$defs/node' } } } } } }
    const { text: out, mod } = await build(`${HEAD}const v = withKeywords(new Validator(${JSON.stringify(schema)}))\nexport const f = (d) => { const r = v.validate(d); return { valid: r.valid, errors: r.errors } }\n`)
    assert.doesNotMatch(out, KEYWORDS)
    const v = withKeywords(new Validator(schema))
    const at = new Date(0)
    let refused = 0
    for (const d of [{}, { at }, { at: {} }, { 'x/y': 1 }, { x: 'a' }, { tree: { when: at, kids: [{ when: at }, { kids: [{ when: 1 }, {}] }] } }, { tree: { kids: [{ when: at }] } }, 5]) {
      const a = v.validate(d); const b = mod.f(d)
      assert.equal(b.valid, a.valid)
      assert.equal(text(b.errors), text(a.errors))
      if (!a.valid) refused++
    }
    assert.equal(refused, 4)
  })

  it('a keyword the package refuses throws in the page as at run time', async () => {
    const { mod } = await build(`${HEAD}const v = withKeywords(new Validator({ anyOf: [{ instanceof: 'Date' }, { type: 'object' }] }))\nexport const f = (d) => v.isValidObject(d)\n`)
    for (let i = 0; i < 2; i++) assert.throws(() => mod.f({}), /not checked under "anyOf"/)
  })

  it('a schema the IR does not write keeps withKeywords, whatever the page reads', async () => {
    const schema = { $schema: 'https://json-schema.org/v1', type: 'object', properties: { at: { instanceof: 'Date' }, t: { type: 'string', format: 'time' } } }
    const v = withKeywords(new Validator(schema))
    for (const use of ['v.isValidObject(d)', 'v.validate(d).valid', 'v.validate(d).errors.length === 0', 'v.validate(d).errors.map((e) => e.message).length === 0']) {
      const { text: out, mod } = await build(`${HEAD}const v = withKeywords(new Validator(${JSON.stringify(schema)}))\nexport const f = (d) => ${use}\n`)
      assert.match(out, KEYWORDS, 'the IR refuses the schema, or nothing was tested')
      for (const make of [() => ({ at: new Date() }), () => ({ at: {} }), () => ({ t: 'x' }), () => ({ t: '10:00:00Z' }), () => 5]) assert.equal(mod.f(make()), v.isValidObject(make()), `${use} ${text(make())}`)
    }
  })

  it('a schema only the IR refuses gets the wrapper that takes the check', () => {
    const ata = { ...require('ata-validator/build'), compiledExtendChecks: true, compiledVerdict: true, compiledPlain: true, compiledBare: true, compiledObject: true }
    const code = (use) => `${HEAD}const v = withKeywords(new Validator({ type: 'object', properties: { at: { instanceof: 'Date' } } }))\nexport const f = (d) => ${use}\n`
    const refuses = { specialize () { throw new Error('ir: refused') } }
    for (const use of ['v.isValidObject(d)', 'v.validate(d).valid', 'v.validate(d).errors.length']) {
      const out = compileAway(code(use), path.join(here, 'k.js'), { ...ata, ir: refuses }, { ir: true })
      assert.match(out.code, /withKeywords\(__ataFromCompiled(Object)?\(/, use)
    }
  })

  it('a second use of withKeywords keeps its import', async () => {
    const { mod } = await build(`${HEAD}const v = withKeywords(new Validator({ type: 'object', properties: { at: { instanceof: 'Date' } } }))\nexport const f = (d) => v.isValidObject(d)\nexport const wrap = (x) => withKeywords(x)\n`)
    assert.equal(mod.f({ at: {} }), false)
    assert.equal(typeof mod.wrap, 'function')
  })
})
