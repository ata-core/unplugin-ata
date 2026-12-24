// A page that only asks a compiled validator for its verdict gets a module of
// that one export (ata-validator/ir `only: 'isValid'`, 2.0 on), and where the
// build writes the code that reads the errors (the resolver it writes, the
// zod runtime) the module carries only the error fields that code reads
// (`fields`). A validator called through validate() keeps both exports: the
// one-pass `only: 'validate'` answered a valid document more slowly on a form
// schema. Each page is held to the runtime on documents that pass and fail.
// On an ata-validator whose ir has no `only`, nothing changes.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { compileAway } from '../src/compile-away.js'
import { __internal } from '../src/core.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const ata = await __internal.loadAta()
let can = false
try { can = !/function validate\(/.test(ata.ir.specialize({ type: 'string' }, { only: 'isValid' })) } catch { can = false }
const skip = !can && 'the installed ata-validator/ir has no `only`'
let dir
let n = 0
before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'tmp-ir-only-')) })
after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })

const S = "{ type: 'object', properties: { name: { type: 'string', minLength: 2 }, email: { type: 'string', format: 'email' }, plan: { type: 'string', enum: ['free', 'pro'], default: 'free' } }, required: ['name', 'email'] }"
const DOCS = [{ name: 'Ada', email: 'ada@example.com' }, { name: 'A', email: 'nope' }, {}, { name: 'Ada', email: 'a@b.co', plan: 'x' }, null, 'x']
const RO = { fields: {}, criteriaMode: 'firstError', shouldUseNativeValidation: false }
const ALL = { fields: {}, criteriaMode: 'all', shouldUseNativeValidation: false }

async function both (code) {
  const src = path.join(dir, `in-${n++}.mjs`)
  await fs.writeFile(src, code)
  const out = compileAway(code, src, ata, { ir: true, kept: [], zodResolver: true, zodSafeParse: true })
  assert.ok(out, 'rewritten')
  const dst = path.join(dir, `out-${n++}.mjs`)
  await fs.writeFile(dst, out.code)
  return { out, runtime: await import(pathToFileURL(src).href), page: await import(pathToFileURL(dst).href) }
}
async function same (runtime, page, call) {
  for (const k of Object.keys(runtime)) {
    for (const d of DOCS) {
      const a = structuredClone(d); const b = structuredClone(d)
      assert.equal(JSON.stringify([await call(page[k], b), b]), JSON.stringify([await call(runtime[k], a), a]), `${k} on ${JSON.stringify(d)}`)
    }
  }
}
// The object each inlined module returns.
const returns = (code) => [...code.matchAll(/^return (\{[^\n]*\});\n\}\)\(\);$/gm)].map((m) => m[1])

describe('one export where the page calls one method', { skip }, () => {
  it('a validator only called through validate() keeps the verdict beside it', async () => {
    const { out, runtime, page } = await both(`import { Validator } from 'ata-validator'\nconst v = new Validator(${S})\nexport const run = (d) => { const r = v.validate(d); return r.valid ? [] : r.errors.map((e) => [e.keyword, e.instancePath, e.message]) }\n`)
    assert.deepEqual(returns(out.code), ['{ validate, isValidObject: isValid }'])
    await same(runtime, page, (f, d) => f(d))
  })

  for (const [label, body, ret] of [
    ['asked only isValidObject()', 'export const ok = (d) => v.isValidObject(d)', '{ isValidObject: isValid }'],
    ['read through valid alone', 'export const valid = (d) => v.validate(d).valid', '{ validate: (d) => ({ valid: isValid(d) }) }'],
    ['read through valid alone and asked isValidObject()', 'export const valid = (d) => v.validate(d).valid === v.isValidObject(d) && v.isValidObject(d)', '{ validate: (d) => ({ valid: isValid(d) }), isValidObject: isValid }'],
  ]) {
    it(`a validator ${label}: the verdict alone`, async () => {
      const { out, runtime, page } = await both(`import { Validator } from 'ata-validator'\nconst v = new Validator(${S})\n${body}\n`)
      assert.deepEqual(returns(out.code), [ret])
      assert.doesNotMatch(out.code, /function validate\(/)
      // The verdict is the export itself, the form `only: 'isValid'` writes.
      assert.equal((out.code.match(/^const isValid = v\d+;$/gm) || []).length, 1)
      await same(runtime, page, (f, d) => f(d))
    })
  }

  // One schema compiled at several call sites of a file: the modules share
  // their text, which gzip takes almost free, so none is written for its own
  // use.
  it('a schema compiled at two call sites of one file keeps both modules whole', async () => {
    const { out, runtime, page } = await both(`import { Validator } from 'ata-validator'\nconst v = new Validator(${S})\nexport const ok = (d) => v.isValidObject(d)\nconst w = new Validator(${S})\nexport const valid = (d) => w.validate(d).valid\n`)
    assert.doesNotMatch(out.code, /^const isValid = v\d+;$/m)
    await same(runtime, page, (f, d) => f(d))
  })

  it('a validator that calls both keeps both', async () => {
    const { out } = await both(`import { Validator } from 'ata-validator'\nconst v = new Validator(${S})\nexport const both = (d) => [v.isValidObject(d), v.validate(d).errors]\n`)
    assert.deepEqual(returns(out.code), ['{ validate, isValidObject: isValid }'])
  })

  it('ataResolver: the error fields the resolver reads', async () => {
    const { out, runtime, page } = await both(`import { ataResolver } from '@hookform/resolvers/ata-validator'\nexport const fill = ataResolver(${S}, { useDefaults: true })\n`)
    assert.deepEqual(returns(out.code), ['{ validate, isValidObject: isValid }'])
    assert.doesNotMatch(out.code, /schemaPath/, 'the module writes no schemaPath, which the resolver does not read')
    for (const o of [RO, ALL]) await same(runtime, page, (f, d) => f(d, undefined, o))
  })

  it('zodResolver: without the error messages zod words itself', async () => {
    const { out, page } = await both(`import { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\nconst schema = z.object({ name: z.string().min(2), email: z.email() })\nexport const r = zodResolver(schema)\n`)
    assert.equal(out.zod, 1)
    assert.deepEqual(returns(out.code), ['{ validate }'])
    assert.doesNotMatch(out.code.slice(out.code.indexOf('const __ataCompiled0'), out.code.indexOf('})();')), /message:/, 'the module writes no message, which the zod runtime does not read')
    const { zodResolver } = await import('@hookform/resolvers/zod')
    const { z } = await import('zod')
    const runtime = { r: zodResolver(z.object({ name: z.string().min(2), email: z.email() })) }
    for (const o of [RO, ALL]) await same(runtime, page, (f, d) => f(d, undefined, o))
  })
})
