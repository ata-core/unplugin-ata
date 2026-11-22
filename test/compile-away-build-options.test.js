// Options a module of ata-validator/ir reproduces at build time (ata's
// compiledBuildOptions): `formats` written as functions, `schemas` and
// `assertFormat`. A call with them is compiled into an IR module or kept on
// the runtime with a reason; it never takes the standalone module, which is
// written without them. A format function stays where it is written and is
// handed to the module there, so the module calls the caller's own function.
// The ata-validator with compiledBuildOptions is not published yet:
// ATA_V2_TEST names a checkout of it, which is copied into the fixture's
// node_modules. Without it these tests are skipped.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { compileAway } from '../src/compile-away.js'
import { __internal, runVerify } from '../src/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const V2 = process.env.ATA_V2_TEST || null
const skip = V2 && fs.existsSync(path.join(V2, 'lib/compiled-common.js')) && require0(V2).compiledBuildOptions ? false : 'set ATA_V2_TEST to an ata-validator checkout with compiledBuildOptions'
function require0 (root) { try { return createRequire(path.join(root, 'x.js'))('./build.js') } catch { return {} } }

let dir
let ata
let n = 0
before(async () => {
  if (skip) return
  dir = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-build-options-'))
  const dest = path.join(dir, 'node_modules', 'ata-validator')
  fs.mkdirSync(dest, { recursive: true })
  for (const e of fs.readdirSync(V2, { withFileTypes: true })) {
    if (e.isDirectory() ? !['lib', 'bin', 'features'].includes(e.name) : !/^(package\.json|.*\.(m?js|cjs|d\.ts))$/.test(e.name)) continue
    fs.cpSync(path.join(V2, e.name), path.join(dest, e.name), { recursive: true })
  }
  // The plugin's api as loadAta() reads it, with what compile-away takes from
  // ata-validator read from the copy.
  const req = createRequire(path.join(dest, 'x.js'))
  const build = req('./build.js')
  ata = {
    ...(await __internal.loadAta()),
    ir: await import(pathToFileURL(path.join(dest, 'lib/ir/index.mjs')).href),
    kernelsUrl: pathToFileURL(path.join(dest, 'lib/kernels/index.mjs')).href,
    compiledOptions: build.compiledOptions,
    compiledBuildOptions: build.compiledBuildOptions,
    compiledModuleFor: build.compiledModuleFor,
    compiledSchemaFor: build.compiledSchemaFor,
    defaultsSource: build.defaultsSource,
    verify: build.verify,
  }
})
after(async () => { if (dir) await fsp.rm(dir, { recursive: true, force: true }) })

async function load (code, options = {}, api = ata) {
  const file = path.join(dir, `entry-${n++}.mjs`)
  await fsp.writeFile(file, code)
  const kept = []
  const verifying = new Map()
  const out = compileAway(code, file, api, { ir: true, kept, verifying, ...options })
  // A schema the runtime refuses at construction throws on import; such a
  // file is only checked for what the build did with it.
  let original = null
  try { original = await import(pathToFileURL(file).href) } catch (e) { original = { threw: e } }
  let rewritten = null
  if (out) { const f = path.join(dir, `out-${n++}.mjs`); await fsp.writeFile(f, out.code); rewritten = await import(pathToFileURL(f).href) }
  return { out, kept, original, rewritten, verifying, file }
}
const answer = (r) => JSON.stringify([r.valid, (r.errors || []).map((e) => [e.keyword, e.instancePath, e.schemaPath, e.message])])

const WIDGETS = "{ type: 'object', properties: { name: { type: 'string', minLength: 1 }, tint: { type: 'string', format: 'color' }, file: { type: 'string', format: 'data-url' }, mail: { type: 'string', format: 'email' } }, additionalProperties: false }"
const FORMATS = "{ color: (s) => /^#[0-9a-f]{6}$/i.test(s), 'data-url': function (s) { return /^data:/.test(s) } }"
// Documents that fail only a custom format, then others.
const ONLY_FORMAT = [{ tint: 'red' }, { file: 'http://x' }, { tint: '#12345' }, { name: 'a', tint: '#00ff00', file: 'x' }]
const OTHERS = [{ tint: '#00ff00', file: 'data:,a', mail: 'a@b.co' }, { mail: 'nope' }, { name: '' }, { extra: 1 }, {}, 'x', null]

describe('compile-away with build options', { skip }, () => {
  it('formats: each function is a call in the module, and documents that fail only the custom format are rejected', async () => {
    const code = `import { Validator } from 'ata-validator'\nconst v = new Validator(${WIDGETS}, { formats: ${FORMATS} })\nexport const run = (d) => v.validate(d)\nexport const ok = (d) => v.isValidObject(d)\n`
    const { out, kept, original, rewritten } = await load(code)
    assert.deepEqual(kept, [])
    assert.ok(out && !out.code.includes('new Validator('), 'the call is replaced')
    assert.doesNotMatch(out.code, /from 'ata-validator'/, 'the runtime is out of the file')
    assert.match(out.code, /__ataCompiled0\(\{ color: \(s\) => /, 'the formats literal is handed to the module where it is written')
    for (const d of ONLY_FORMAT) {
      assert.equal(original.ok(structuredClone(d)), false)
      assert.equal(rewritten.ok(structuredClone(d)), false, `rejects ${JSON.stringify(d)}`)
    }
    for (const d of [...ONLY_FORMAT, ...OTHERS]) {
      assert.equal(answer(rewritten.run(structuredClone(d))), answer(original.run(structuredClone(d))), JSON.stringify(d))
      assert.equal(rewritten.ok(structuredClone(d)), original.ok(structuredClone(d)))
    }
  })

  it('formats with validate() read through valid alone: the module without error functions still takes the caller\'s formats', async () => {
    const code = `import { Validator } from 'ata-validator'\nconst v = new Validator(${WIDGETS}, { formats: ${FORMATS} })\nexport const run = (d) => v.validate(d).valid\n`
    const { out, kept, original, rewritten } = await load(code)
    assert.deepEqual(kept, [])
    assert.ok(out && !out.code.includes('new Validator('), 'the call is replaced')
    assert.match(out.code, /__ataCompiled0 = \(F\) => \{/, 'a module of the formats object')
    assert.match(out.code, /validate: \(d\) => \(\{ valid: isValid\(d\) \}\)/, 'validate() answers with the verdict alone')
    assert.match(out.code, /__ataCompiled0\(\{ color: \(s\) => /, 'the formats literal is handed to the module where it is written')
    for (const d of ONLY_FORMAT) assert.equal(rewritten.run(structuredClone(d)), false, `rejects ${JSON.stringify(d)}`)
    for (const d of [...ONLY_FORMAT, ...OTHERS]) assert.equal(rewritten.run(structuredClone(d)), original.run(structuredClone(d)), JSON.stringify(d))
  })

  it('a hole taken out of the module is caught by the same comparison', async () => {
    const code = `import { Validator } from 'ata-validator'\nconst v = new Validator(${WIDGETS}, { formats: ${FORMATS} })\nexport const ok = (d) => v.isValidObject(d)\n`
    const { out, original } = await load(code)
    const cut = out.code.replace(/\bUF\d+\(([^()]*)\)/g, 'true')
    assert.notEqual(cut, out.code, 'the module calls its holes')
    const f = path.join(dir, `cut-${n++}.mjs`); await fsp.writeFile(f, cut)
    const mutated = await import(pathToFileURL(f).href)
    assert.ok(ONLY_FORMAT.some((d) => mutated.ok(structuredClone(d)) !== original.ok(structuredClone(d))), 'the mutation is seen')
  })

  it('a format function keeps the names it closes over, module state and function scope alike', async () => {
    const code = `import { Validator } from 'ata-validator'
let allowed = new Set(['red'])
export function allow (x) { allowed.add(x) }
export function make (prefix) {
  const v = new Validator({ type: 'string', format: 'tag' }, { formats: { tag (s) { return allowed.has(s) || s.startsWith(prefix) } } })
  return (d) => v.isValidObject(d)
}
`
    const { out, kept, original, rewritten } = await load(code)
    assert.deepEqual(kept, [])
    assert.ok(out)
    const a = original.make('x-'); const b = rewritten.make('x-')
    for (const d of ['red', 'blue', 'x-blue', 5]) assert.equal(b(d), a(d), d)
    original.allow('blue'); rewritten.allow('blue')
    assert.equal(b('blue'), true); assert.equal(a('blue'), true)
  })

  it('schemas: registered documents are resolved at build time, with defaults behind the reference', async () => {
    const D7 = 'http://json-schema.org/draft-07/schema#'
    const code = `import { Validator } from 'ata-validator'
const common = { $id: 'https://example.com/mcp/common.json', $schema: '${D7}', definitions: { url: { type: 'string', format: 'uri' }, when: { type: 'string', format: 'date-time' }, limit: { type: 'integer', default: 10 } } }
const search = new Validator({ $schema: '${D7}', type: 'object', properties: { query: { type: 'string', minLength: 1 }, limit: { $ref: 'https://example.com/mcp/common.json#/definitions/limit' }, since: { $ref: 'https://example.com/mcp/common.json#/definitions/when' } }, required: ['query'], additionalProperties: false }, { schemas: [common] })
const fetchTool = new Validator({ $schema: '${D7}', type: 'object', properties: { url: { $ref: 'https://example.com/mcp/common.json#/definitions/url' } }, required: ['url'] }, { schemas: [common] })
export const run = (d) => [search.validate(d), d]
export const fetchOk = (d) => fetchTool.validate(d).valid
`
    const { out, kept, original, rewritten } = await load(code)
    assert.deepEqual(kept, [])
    assert.ok(out && !/from 'ata-validator'/.test(out.code))
    for (const d of [{ query: 'x', since: '2026-11-21T10:00:00Z' }, { query: '', since: 'yesterday' }, { query: 'q' }, { query: 'q', limit: 'x' }, {}]) {
      const [ra, da] = original.run(structuredClone(d)); const [rb, db] = rewritten.run(structuredClone(d))
      assert.equal(answer(rb), answer(ra), JSON.stringify(d))
      assert.deepEqual(db, da, 'the document after defaults')
    }
    for (const d of [{ url: 'https://e.com' }, { url: 'not a uri' }, {}]) assert.equal(rewritten.fetchOk(structuredClone(d)), original.fetchOk(structuredClone(d)))
  })

  it('assertFormat: false is read as the runtime reads it', async () => {
    const code = `import { Validator } from 'ata-validator'\nconst v = new Validator({ definitions: { h: { url: { type: 'string', format: 'uri' } } }, properties: { u: { $ref: '#/definitions/h/url' }, v: { type: 'string', format: 'uri' } } }, { assertFormat: false })\nexport const ok = (d) => v.isValidObject(d)\n`
    const { out, kept, original, rewritten } = await load(code)
    assert.deepEqual(kept, []); assert.ok(out)
    for (const d of [{ u: 'a b' }, { v: 'a b' }, { u: 'https://e.com' }]) assert.equal(rewritten.ok(d), original.ok(d), JSON.stringify(d))
  })

  it('verify holds a module with holes against a runtime with the same options', async () => {
    const code = `import { Validator } from 'ata-validator'\nconst v = new Validator(${WIDGETS}, { formats: ${FORMATS} })\nexport const ok = (d) => v.isValidObject(d)\n`
    const { verifying } = await load(code)
    assert.equal(verifying.size, 1)
    const [entry] = verifying.values()
    assert.deepEqual(Object.keys(entry.options.formats).sort(), ['color', 'data-url'])
    await runVerify(new Map(verifying), ata, 30, null)
    // The same entry with the hole calls taken out fails the build.
    const broken = new Map([...verifying].map(([k, e]) => [k, { ...e, src: e.src.replace(/\bUF\d+\(([^()]*)\)/g, 'true') }]))
    await assert.rejects(runVerify(broken, ata, 30, null), /disagree with the runtime/)
  })

  const keeps = {
    'formats named, not written': ["const f = { color: (s) => s === 'x' }\n", "{ formats: f }", /formats option is not an object literal/],
    'a format that is a regular expression': ['', "{ formats: { color: /^#/ } }", /format "color" is not a function written in the options/],
    'a getter in formats': ['', "{ formats: { get color () { return () => true } } }", /getter or setter/],
    'a spread in formats': ["const more = {}\n", "{ formats: { ...more, color: () => true } }", /formats option is not an object literal/],
    'a reference that resolves to nothing': ['', "{ schemas: [{ $id: 'https://e.com/a.json', properties: { p: { $ref: 'missing.json' } } }] }", /ata-validator\/ir declines/, "{ $ref: 'https://e.com/a.json' }"],
    'a document in a list without $id': ['', "{ schemas: [{ type: 'string' }] }", /has no \$id/],
    'assertFormat that is not a literal': ['const a = Math.random() > 2\n', '{ assertFormat: a }', /assertFormat is not true or false/],
  }
  for (const [name, [pre, opts, reason, schema = "{ type: 'string', format: 'color' }"]] of Object.entries(keeps)) {
    it(`keeps the runtime: ${name}`, async () => {
      const code = `import { Validator } from 'ata-validator'\n${pre}const v = new Validator(${schema}, ${opts})\nexport const ok = (d) => v.isValidObject(d)\n`
      const { out, kept } = await load(code)
      assert.ok(!out || out.code.includes('new Validator('), 'not replaced')
      assert.equal(kept.length, 1)
      assert.match(kept[0].reason, reason)
    })
  }

  it('keeps the runtime where only the standalone module could take the call', async () => {
    const cases = [
      ['validateJSON()', `const v = new Validator(${WIDGETS}, { formats: ${FORMATS} })\nexport const run = (t) => v.validateJSON(t)\n`, {}],
      ['handed over', `export const v = new Validator(${WIDGETS}, { formats: ${FORMATS} })\n`, {}],
      ['ir: false', `const v = new Validator(${WIDGETS}, { formats: ${FORMATS} })\nexport const run = (d) => v.validate(d)\n`, { ir: false }],
    ]
    for (const [name, body, options] of cases) {
      const { out, kept } = await load(`import { Validator } from 'ata-validator'\n${body}`, options)
      assert.ok(!out || out.code.includes('new Validator('), `${name}: not replaced`)
      assert.ok(kept.length >= 1, `${name}: reported`)
      assert.doesNotMatch(out ? out.code : '', /fromCompiled|__ataBare/, `${name}: no standalone module`)
    }
  })

  it('keeps the runtime with an ata-validator that writes no build options', async () => {
    const code = `import { Validator } from 'ata-validator'\nconst v = new Validator(${WIDGETS}, { formats: ${FORMATS} })\nexport const run = (d) => v.validate(d)\n`
    const { out, kept } = await load(code, {}, { ...ata, compiledBuildOptions: [] })
    assert.ok(!out || out.code.includes('new Validator('))
    assert.match(kept[0].reason, /the formats option is written into a compiled module only from ata-validator /)
  })

  it('a format function that names the validator keeps the runtime', async () => {
    const code = `import { Validator } from 'ata-validator'\nconst v = new Validator({ type: 'string', format: 'x' }, { formats: { x: (s) => Validator.name === s } })\nexport const ok = (d) => v.isValidObject(d)\n`
    const { kept } = await load(code)
    assert.match(kept[0].reason, /names the validator or the resolver/)
  })
})
