// The nodes form with a kernel of the file's own (`prefer: 'bytes'`): the file
// carries the checks its schemas use and no other, and a validator only asked
// for its verdict carries no errors. It answers as the runtime does on the
// fields the code reads, takes the form only where the page gets smaller, and
// no build that did not ask for bytes changes.
// Like test/nodes-form.test.js this needs ATA_V2_TEST, a checkout of
// ata-validator whose nodeModule takes `only`; without it only the folding of
// the kernel's text is tested.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { compileAway } from '../src/compile-away.js'
import { __internal, runVerify } from '../src/index.js'
import { foldFlags } from '../src/nodes-kernel.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const V2 = process.env.ATA_V2_TEST || null
const skip = V2 && fs.existsSync(path.join(V2, 'lib/ir/nodes.mjs')) ? false : 'set ATA_V2_TEST to an ata-validator checkout with lib/ir/nodes.mjs'

let dir
let ata
let n = 0
before(async () => {
  if (skip) return
  dir = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-own-'))
  const dest = path.join(dir, 'node_modules', 'ata-validator')
  fs.mkdirSync(dest, { recursive: true })
  for (const e of fs.readdirSync(V2, { withFileTypes: true })) {
    if (e.isDirectory() ? !['lib', 'bin', 'features'].includes(e.name) : !/^(package\.json|.*\.(m?js|cjs|d\.ts))$/.test(e.name)) continue
    fs.cpSync(path.join(V2, e.name), path.join(dest, e.name), { recursive: true })
  }
  const req = createRequire(path.join(dest, 'x.js'))
  const build = req('./build.js')
  ata = {
    ...(await __internal.loadAta()),
    ir: await import(pathToFileURL(path.join(dest, 'lib/ir/index.mjs')).href),
    kernelsUrl: pathToFileURL(path.join(dest, 'lib/kernels/index.mjs')).href,
    nodesUrl: pathToFileURL(path.join(dest, 'lib/kernels/nodes.mjs')).href,
    compiledOptions: build.compiledOptions,
    compiledBuildOptions: build.compiledBuildOptions,
    compiledModuleFor: build.compiledModuleFor,
    compiledSchemaFor: build.compiledSchemaFor,
    defaultsSource: build.defaultsSource,
    verify: build.verify,
  }
})
after(async () => { if (dir) await fsp.rm(dir, { recursive: true, force: true }) })

async function load (code, options = {}) {
  const file = path.join(dir, `entry-${n++}.mjs`)
  await fsp.writeFile(file, code)
  const kept = []
  const verifying = new Map()
  const out = compileAway(code, file, ata, { ir: true, kept, verifying, ...options })
  const original = await import(pathToFileURL(file).href)
  let rewritten = null
  if (out) { const f = path.join(dir, `out-${n++}.mjs`); await fsp.writeFile(f, out.code); rewritten = await import(pathToFileURL(f).href) }
  return { out, kept, original, rewritten, verifying, file }
}

const s = (o = {}) => ({ type: 'string', ...o })
const obj = (properties, more = {}) => ({ type: 'object', properties, required: Object.keys(properties), ...more })
const SCHEMAS = {
  login: obj({ email: s({ minLength: 1, format: 'email' }), password: s({ minLength: 8 }) }),
  order: obj({ id: { type: 'integer', minimum: 1 }, note: { anyOf: [s({ maxLength: 4 }), { type: 'null' }] }, lines: { type: 'array', items: obj({ sku: s({ pattern: '^[A-Z]{3}$' }), site: s({ format: 'url' }) }) } }),
  closed: obj({ a: { enum: ['x', 'y'] }, b: { type: 'boolean' } }, { additionalProperties: false }),
}
// More fields than a sign-in form: where a kernel of its own is smaller.
const image = obj({ id: { type: 'number' }, title: s({ minLength: 1, maxLength: 100 }), type: { enum: ['jpg', 'png'] }, url: s({ format: 'url' }) })
const PRODUCT = obj({ id: { type: 'number' }, title: s({ minLength: 1, maxLength: 100 }), brand: s({ minLength: 1, maxLength: 30 }), price: { type: 'number', minimum: 1, maximum: 10000 }, discount: { anyOf: [{ type: 'number', minimum: 1, maximum: 100 }, { type: 'null' }] }, quantity: { type: 'number', minimum: 0, maximum: 10 }, tags: { type: 'array', items: s({ minLength: 1, maxLength: 30 }) }, images: { type: 'array', items: image }, ratings: { type: 'array', items: obj({ id: { type: 'number' }, stars: { type: 'number', minimum: 1, maximum: 5 }, text: s({ minLength: 1, maxLength: 1000 }), images: { type: 'array', items: image } }) } })
const hole = { id: 1, note: null, lines: [] }; hole.lines.length = 1
const DOCS = [null, 1, [], {}, { email: 'a@b.co', password: 'correct horse' }, { email: 'a@b.co', password: 'short' }, { email: '', password: 1 }, { id: 1, note: null, lines: [{ sku: 'ABC', site: 'https://a.b/c' }] }, { id: 1, note: '\u{1F600}'.repeat(4), lines: [] }, { id: 1, note: '\u{1F600}'.repeat(5), lines: [{ sku: 'abc', site: 'no' }] }, { id: 0, note: 'a', lines: {} }, hole, Object.create({ a: 'x', b: true }), Object.assign(Object.create(null), { a: 'x', b: true }), { a: 'x', b: true }, { a: 'x', b: true, c: 1 }, { a: 'x', b: undefined }]
const names = Object.keys(SCHEMAS)
const declare = names.map((k) => `const ${k} = new Validator(${JSON.stringify(SCHEMAS[k])})\n`).join('')
const VERDICT = `import { Validator } from 'ata-validator'\n${declare}export const run = { ${names.map((k) => `${k}: (d) => ${k}.isValidObject(d)`).join(', ')} }\n`
const VALID = `import { Validator } from 'ata-validator'\n${declare}export const run = { ${names.map((k) => `${k}: (d) => ${k}.validate(d).valid`).join(', ')} }\n`
const ERRORS = `import { Validator } from 'ata-validator'\n${declare}export const run = { ${names.map((k) => `${k}: (d) => { const r = ${k}.validate(d); return r.valid ? true : r.errors.map((e) => e.instancePath + ' ' + e.message) }`).join(', ')} }\n`
const MIXED = `import { Validator } from 'ata-validator'\n${declare}export const run = { login: (d) => login.isValidObject(d), order: (d) => { const r = order.validate(d); return r.valid ? true : r.errors.map((e) => e.message) }, closed: (d) => closed.validate(d).valid }\n`

describe('the kernel text, folded', () => {
  it('decides conditions on true and false, and keeps every other', () => {
    const f = (t) => foldFlags(t).replace(/\s+/g, ' ').trim()
    assert.equal(f('x = true && a || b'), 'x = a || b')
    assert.equal(f('x = (false || a) && b'), 'x = (a) && b')
    assert.equal(f('x = !(false && a) ? b : c'), 'x = b')
    assert.equal(f('x = a && false'), 'x = a && false')
    assert.equal(f('x = (true || a()) && b'), 'x = b')
    assert.equal(f('if (false && a) b(); else if (true) c()'), 'c()')
    assert.equal(f('if (a) { if (false) b() }'), 'if (a) { ; }')
    assert.equal(f('const { a, b: [c] } = d'), 'const { a, b: [c] } = d')
    assert.equal(f('x = `a${true ? b : c}d`'), 'x = `a${b}d`')
    assert.equal(f('x = (true ? a : b) + 1'), 'x = (a) + 1')
  })
})

describe('a kernel of the file\'s own', { skip }, () => {
  for (const [name, code] of Object.entries({ 'isValidObject alone': VERDICT, 'validate read through valid': VALID, 'errors read': ERRORS, 'both in one file': MIXED })) {
    it(`${name}: answers as the runtime, on the page and under verify`, async () => {
      const { out, kept, original, rewritten, verifying } = await load(code, { nodes: 'own' })
      assert.deepEqual(kept, [])
      assert.ok(out.small && !/new Validator\(/.test(out.code))
      const quiet = code === VERDICT || code === VALID
      assert.equal(/must be|instancePath/.test(out.code), !quiet, 'errors only where they are read')
      for (const k of names) for (const d of DOCS) assert.deepEqual(rewritten.run[k](d), original.run[k](d), `${k}: ${JSON.stringify(d)}`)
      assert.equal(verifying.size, names.length)
      await runVerify(new Map(verifying), ata, 60, null)
      if (!quiet) return
      const [key, entry] = [...verifying][0]
      const src = entry.src.replace(/return \{ isValid \};\n\}\)\(\);/, 'return { isValid: () => true };\n})();')
      assert.notEqual(src, entry.src)
      await assert.rejects(runVerify(new Map([[key, { ...entry, src }]]), ata, 60, null), /disagree with the runtime/)
    })
  }

  it('defaults are filled before the verdict', async () => {
    const code = `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify({ type: 'object', properties: { n: { type: 'integer', default: 3 } }, required: ['n'] })}, { useDefaults: true })\nexport const run = (d) => v.isValidObject(d)\n`
    const { out, original, rewritten, verifying } = await load(code, { nodes: 'own' })
    assert.ok(out.small)
    for (const d of [{}, { n: 'x' }, { n: undefined }]) { const a = { ...d }; const b = { ...d }; assert.equal(rewritten.run(a), original.run(b)); assert.deepEqual(a, b) }
    await runVerify(new Map(verifying), ata, 60, null)
  })

  it('a schema the form refuses is written as before, beside one it takes', async () => {
    const code = `import { Validator } from 'ata-validator'\nconst a = new Validator(${JSON.stringify(SCHEMAS.login)})\nconst b = new Validator({ type: 'array', contains: { type: 'string' } })\nexport const run = (d) => [a.isValidObject(d), b.isValidObject(d)]\n`
    const { out, original, rewritten } = await load(code, { nodes: 'own' })
    assert.ok(out.small && !/new Validator\(/.test(out.code))
    for (const d of [...DOCS, ['a'], [1]]) assert.deepEqual(rewritten.run(d), original.run(d))
  })

  it('withKeywords: the schema\'s errors, then the keywords\', as at run time', async () => {
    const image = obj({ created: { type: 'object', instanceof: 'Date' }, title: s({ minLength: 1 }) })
    const schema = { type: 'object', properties: { id: { type: 'number' }, created: { type: 'object', instanceof: 'Date' }, tag: { typeof: ['string', 'bigint'] }, either: { instanceof: ['RegExp', 'Map'] }, images: { type: 'array', items: image } }, required: ['id', 'created'] }
    const code = (use) => `import { Validator } from 'ata-validator'\nimport { withKeywords } from '@ata-project/keywords'\nconst v = withKeywords(new Validator(${JSON.stringify(schema)}))\nexport const run = (d) => { ${use} }\n`
    const base = () => ({ id: 1, created: new Date(0) })
    const docs = [base(), {}, null, 5, [], undefined, new Date(0), Object.create(null), Object.assign([], base(), { created: {} }), Object.assign(Object.create({ created: {} }), { id: 1 }), Object.assign(Object.create({ tag: 5 }), base()), new Proxy(base(), {}), new Proxy({ ...base(), created: {} }, {})]
    for (const more of [{ created: {} }, { created: 'x' }, { created: undefined }, { id: 'x', created: {} }, { tag: 5 }, { tag: 5n }, { either: /x/ }, { either: new Set() }, { images: [{ created: new Date(1), title: 'a' }, { created: {}, title: '' }, { created: [], title: 'b' }] }, { images: [, { created: {} }] }]) docs.push({ ...base(), ...more })
    for (const use of ['return v.isValidObject(d)', 'return v.validate(d).valid', 'const r = v.validate(d); return r.valid ? true : r.errors.map((e) => e.instancePath + " " + e.message)', 'const r = v.validate(d); return [v.isValidObject(d), r.valid ? true : r.errors.map((e) => e.message)]']) {
      const { out, original, rewritten } = await load(code(use), { nodes: 'own' })
      assert.ok(out.small && !/@ata-project\/keywords|new Validator\(/.test(out.code), use)
      for (const d of docs) assert.deepEqual(rewritten.run(d), original.run(d), use)
    }
  })

  it('a page takes it under prefer: bytes where it is smaller, and by default only in place of table plans', async () => {
    const { build } = await import('esbuild')
    const plugin = (await import('../src/esbuild.js')).default
    const page = async (code, options) => {
      const root = await fsp.mkdtemp(path.join(dir, 'page-'))
      await fsp.writeFile(path.join(root, 'page.mjs'), code)
      const r = await build({ entryPoints: [path.join(root, 'page.mjs')], bundle: true, minify: true, format: 'esm', platform: 'browser', write: false, logLevel: 'silent', absWorkingDir: root, plugins: [plugin({ verify: false, types: false, report: false, ...options })] })
      return r.outputFiles[0].text
    }
    const one = (k, use) => `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(k === 'product' ? PRODUCT : SCHEMAS[k])})\n${use}\n`
    const gz = (t) => zlib.gzipSync(t, { level: 9 }).length
    const rows = []; let planned = 0
    for (const k of [...names, 'product']) for (const use of ['console.log(v.isValidObject(globalThis.x))', 'const r = v.validate(globalThis.x); console.log(r.errors.map((e) => e.instancePath + e.message))']) {
      const auto = await page(one(k, use), {}); const speed = await page(one(k, use), { prefer: 'speed' }); const bytes = await page(one(k, use), { prefer: 'bytes' })
      // Where the default differs from 'speed' the page had table plans.
      if (auto !== speed) { assert.ok(use.includes('errors') && gz(auto) < gz(speed) * 0.75, `${k}: ${gz(auto)} against ${gz(speed)}`); planned++ }
      assert.ok(gz(bytes) <= gz(auto), `${k}: ${gz(bytes)} against ${gz(auto)}`)
      rows.push([k, use.includes('errors') ? 'errors' : 'verdict', gz(speed), gz(auto), gz(bytes)])
    }
    console.log(JSON.stringify(rows))
    assert.ok(planned > 0, 'a page had table plans')
    assert.ok(planned < rows.length, 'and others kept their written module')
    for (const r of rows) assert.ok(r[4] <= r[2] && r[4] <= r[3], JSON.stringify(rows))
    assert.ok(rows.some((r) => r[1] === 'verdict' && r[4] < r[3] * 0.75), JSON.stringify(rows))
  })
})
