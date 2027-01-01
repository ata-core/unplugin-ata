// The server form (`prefer: 'speed'`, ata-validator/build serverModuleFor): a
// validator in a build that is not for a browser is written as the runtime's
// own verdict and error programs. The page is held to the runtime on every
// document, errors and Standard Schema issues included, with the keywords of
// @ata-project/keywords in its walk and with eval refused.

import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { __internal } from '../src/core.js'
import unplugin from '../src/index.js'

const require = createRequire(import.meta.url)
const { Validator } = require('ata-validator')
const { withKeywords } = require('@ata-project/keywords')
const ata = await __internal.loadAta()
const places = (() => { try { return typeof require('@ata-project/keywords/build').keywordPlaces === 'function' } catch { return false } })()
const can = !!(ata && ata.serverModuleFor) && places

const here = path.dirname(fileURLToPath(import.meta.url))
const HEAD = "import { Validator } from 'ata-validator'\nimport { withKeywords } from '@ata-project/keywords'\n"
// esbuild names each file it takes in.
const FORM = /ServerRejection/
const RUNTIME = /\/lib\/validator(-core)?\.js\n/

const dirs = []
after(async () => { for (const d of dirs) await fs.rm(d, { recursive: true, force: true }) })
async function build (code, options = {}, platform = 'node') {
  const esbuild = await import('esbuild')
  const dir = await fs.mkdtemp(path.join(here, 'tmp-srv-'))
  dirs.push(dir)
  await fs.writeFile(path.join(dir, 'page.js'), code)
  const out = path.join(dir, 'out.mjs')
  await esbuild.build({ entryPoints: [path.join(dir, 'page.js')], absWorkingDir: dir, bundle: true, format: 'esm', platform, outfile: out, plugins: [unplugin.esbuild({ schemas: 'none/*.json', prefer: 'speed', ...options })], logLevel: 'silent' })
  return { out, text: await fs.readFile(out, 'utf8'), mod: await import(pathToFileURL(out).href) }
}
const show = (v) => JSON.stringify(v, (k, x) => k === 'created' || k === 'later' || k === 'constructor' ? typeof x : typeof x === 'bigint' ? `${x}n` : x === undefined ? '~' : x)
const date = { type: 'object', instanceof: 'Date' }
const Product = {
  type: 'object',
  properties: {
    id: { type: 'number' }, created: date, later: date, title: { type: 'string', minLength: 1 },
    tag: { typeof: ['string', 'bigint'] },
    images: { type: 'array', items: { type: 'object', properties: { created: date, title: { type: 'string' } }, required: ['created'] } },
  },
  required: ['id', 'created', 'images'],
}
const at = () => new Date(0)
const ok = () => ({ id: 1, created: at(), images: [] })
const docs = [
  ok, () => ({ ...ok(), created: {} }), () => ({ ...ok(), created: 'x' }), () => ({ ...ok(), created: undefined }), () => ({ created: {} }),
  () => ({ ...ok(), later: at() }), () => ({ ...ok(), later: {} }), () => ({ ...ok(), later: undefined }),
  () => ({ ...ok(), tag: 5 }), () => ({ ...ok(), tag: 5n }), () => ({ ...ok(), title: '' }),
  () => ({ ...ok(), images: [{ created: at() }, { created: {} }, { title: 1 }] }), () => ({ ...ok(), images: [{ created: at(), title: 'a' }] }),
  // A name the object only inherits, a hidden one, one of Object.prototype.
  () => Object.assign(Object.create({ created: at() }), { id: 1, images: [] }), () => Object.assign(Object.create({ later: {} }), ok()),
  () => Object.defineProperty({ id: 1, images: [] }, 'created', { value: at(), enumerable: false }), () => Object.defineProperty({ id: 1, images: [] }, 'created', { value: {}, enumerable: false }),
  () => Object.defineProperty(ok(), 'later', { value: {}, enumerable: false }),
  () => ({ ...ok(), constructor: at() }), () => ({ ...ok(), constructor: {} }),
  () => Object.assign(Object.create(null), ok()), () => Object.assign(Object.create(null), { id: 1, created: {}, images: [] }),
  // A Date of another realm is not this one's.
  () => ({ id: 1, images: [], created: vm.runInNewContext('new Date(0)') }), () => ({ id: 1, images: [], created: Object.create(Date.prototype) }),
  () => null, () => [], () => 5, () => undefined, () => at(),
]

describe('the server form', { skip: can ? false : 'ata-validator or @ata-project/keywords without it is installed' }, () => {
  const S = JSON.stringify(Product)
  const calls = '\nexport const all = (d) => { const r = v.validate(d); return { valid: r.valid, errors: r.errors } }\nexport const is = (d) => v.isValidObject(d)\n'

  it('answers as the runtime, keywords in its walk', async () => {
    for (const arg of ['', ', { richErrors: false }']) {
      const { text, mod } = await build(`${HEAD}const v = withKeywords(new Validator(${S}${arg}))${calls}`)
      assert.match(text, FORM)
      assert.doesNotMatch(text, RUNTIME)
      const v = withKeywords(new Validator(Product, arg ? { richErrors: false } : undefined))
      let refused = 0; let accepted = 0
      for (let round = 0; round < 3; round++) {
        for (const make of docs) {
          const want = v.validate(make())
          assert.equal(show(mod.all(make())), show({ valid: want.valid, errors: want.errors }), String(make))
          assert.equal(mod.is(make()), want.valid, String(make))
          if (want.valid) accepted++; else refused++
        }
      }
      assert.ok(refused > 40 && accepted > 20, `${refused} refused, ${accepted} accepted`)
    }
  })

  it('the verdict alone imports nothing', async () => {
    for (const use of ['v.isValidObject(d)', 'v.validate(d).valid']) {
      const { text, mod } = await build(`${HEAD}const v = withKeywords(new Validator(${S}))\nexport const f = (d) => ${use}\n`)
      assert.doesNotMatch(text, FORM)
      assert.doesNotMatch(text, RUNTIME)
      assert.doesNotMatch(text, /expected instanceof/)
      const v = withKeywords(new Validator(Product))
      for (const make of docs) assert.equal(mod.f(make()), v.isValidObject(make()), String(make))
    }
  })

  it('a validator handed on gives the issues of ~standard', async () => {
    const { text, mod } = await build(`${HEAD}const v = withKeywords(new Validator(${S}))\nexport const take = (g) => g(v)\n`)
    assert.match(text, FORM)
    const v = withKeywords(new Validator(Product))
    const given = mod.take((x) => x)
    assert.deepEqual(given['~standard'].jsonSchema.input({ target: 'draft-2020-12' }), v['~standard'].jsonSchema.input({ target: 'draft-2020-12' }))
    for (const make of docs) assert.equal(show(given['~standard'].validate(make()).issues), show(v['~standard'].validate(make()).issues), String(make))
  })

  it('a schema it cannot write still refuses what the keyword refuses, also without eval', async () => {
    const schemas = {
      ref: { type: 'object', $defs: { d: date }, properties: { at: { $ref: '#/$defs/d' } }, required: ['at'] },
      allOf: { type: 'object', allOf: [{ properties: { at: date } }], required: ['at'] },
      // A list that may be absent: its items are not followed into the walk.
      list: { type: 'object', properties: { l: { type: 'array', items: date }, at: date } },
      name: { type: 'object', properties: { constructor: date, at: date }, required: ['at'] },
      optional: { type: 'object', properties: { a: { type: 'object', properties: { at: date } }, at: date } },
    }
    for (const [name, schema] of Object.entries(schemas)) {
      const { out, mod } = await build(`${HEAD}const v = withKeywords(new Validator(${JSON.stringify(schema)}))${calls}`)
      const v = withKeywords(new Validator(schema))
      for (const d of [{ at: at(), constructor: at() }, { at: at(), constructor: {} }, { l: [{}] }, { l: [at()] }, { at: at() }, { at: {} }, {}, { a: { at: {} } }, { a: { at: at() }, at: at() }]) {
        const want = v.validate(d)
        assert.equal(show(mod.all(d)), show({ valid: want.valid, errors: want.errors }), name)
      }
      const script = `import(${JSON.stringify(pathToFileURL(out).href)}).then((m) => console.log(m.is({ at: new Date(0) }), m.is({ at: {} }), m.all({ at: {} }).errors.length > 0))`
      assert.equal(execFileSync(process.execPath, ['--disallow-code-generation-from-strings', '-e', script]).toString().trim(), `${v.isValidObject({ at: at() })} false true`, name)
    }
  })

  it('runs with eval refused', async () => {
    const { out } = await build(`${HEAD}const v = withKeywords(new Validator(${S}))${calls}`)
    const script = `import(${JSON.stringify(pathToFileURL(out).href)}).then((m) => console.log(m.is({ id: 1, created: new Date(0), images: [] }), m.all({ id: 'x', created: {}, images: [] }).errors.map((e) => e.keyword).join()))`
    assert.equal(execFileSync(process.execPath, ['--disallow-code-generation-from-strings', '-e', script]).toString().trim(), 'true type,instanceof')
  })

  it('is not taken for a browser, nor without the option', async () => {
    const code = `import { Validator } from 'ata-validator'\nconst v = new Validator({ type: 'object', properties: { a: { type: 'string' } }, required: ['a'] })${calls}`
    assert.match((await build(code)).text, FORM)
    assert.doesNotMatch((await build(code, {}, 'browser')).text, FORM)
    for (const prefer of ['auto', 'bytes', undefined]) assert.doesNotMatch((await build(code, { prefer })).text, FORM)
  })

  it('verify holds it against the runtime', async () => {
    const { text } = await build(`${HEAD}const v = withKeywords(new Validator(${S}))\nconst w = new Validator({ type: 'object', properties: { a: { type: 'string', format: 'email' } }, required: ['a'] }, { richErrors: false })${calls}export const e = (d) => w.validate(d).errors\n`, { verify: 20 })
    assert.match(text, FORM)
  })

  it('a file with its own Date, and defaults, stay on what they took before', async () => {
    const own = await build(`${HEAD}class Date {}\nexport const mine = new Date()\nconst v = withKeywords(new Validator(${S}))${calls}`)
    assert.doesNotMatch(own.text, FORM)
    const filled = await build(`import { Validator } from 'ata-validator'\nconst v = new Validator({ type: 'object', properties: { a: { default: 1 } } }, { useDefaults: true })\nexport const f = (d) => { v.validate(d); return d }\nexport const e = (d) => v.validate(d).errors\n`)
    assert.doesNotMatch(filled.text, FORM)
    assert.deepEqual(filled.mod.f({}), { a: 1 })
  })
})
