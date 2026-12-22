// A page that reads two fields of each error is given modules that write two.
// What a file reads is followed by src/error-use.js; any use it does not know
// keeps all five, so each case here also runs the bundle and compares what the
// page computes with the runtime Validator's answer.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { build } from 'esbuild'
import { Validator } from 'ata-validator'
import ata from '../src/esbuild.js'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const schema = { type: 'object', properties: { name: { type: 'string', minLength: 2 }, age: { type: 'integer', minimum: 18 } }, required: ['name', 'age'] }
const docs = [{ name: 'Ada', age: 30 }, { name: 'A', age: 3 }, {}, { name: 1, age: 1.5 }, null]
const FIELDS = ['keyword', 'instancePath', 'schemaPath', 'params', 'message']

const bundle = async (body, validator = `const v = new Validator(${JSON.stringify(schema)})`) => {
  const dir = mkdtempSync(join(tmpdir(), 'ata-fields-'))
  try {
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'))
    writeFileSync(join(dir, 'page.js'), `import { Validator } from 'ata-validator'\n${validator}\n${body}\n`)
    const out = await build({ entryPoints: [join(dir, 'page.js')], bundle: true, format: 'iife', platform: 'browser', write: false, logLevel: 'silent', plugins: [ata()] })
    return out.outputFiles[0].text
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
const written = (code) => FIELDS.filter((f) => new RegExp(`\\b${f}: `).test(code))
const run = (code) => { const c = vm.createContext({ console, fields: FIELDS }); vm.runInContext(code, c); return docs.map((d) => JSON.stringify(c.check(structuredClone(d)))) }

// body, the fields its module writes, and the same page over the runtime.
const cases = [
  ['a map over two fields', 'globalThis.check = (d) => { const r = v.validate(d); return r.valid ? [] : r.errors.map((e) => [e.instancePath, e.message]) }', ['instancePath', 'message'], (r) => r.errors.map((e) => [e.instancePath, e.message])],
  ['a pattern in the loop', 'globalThis.check = (d) => { const out = []; const { errors } = v.validate(d); for (const { keyword, params } of errors) out.push(keyword, params); return out }', ['keyword', 'params'], (r) => r.errors.flatMap((e) => [e.keyword, e.params])],
  ['one field in one place and another elsewhere', 'const a = (d) => v.validate(d).errors.map((e) => e.message)\nglobalThis.check = (d) => { const r = v.validate(d); const first = r.errors[0]; return [a(d), first && first.schemaPath] }', ['schemaPath', 'message'], (r) => [r.errors.map((e) => e.message), r.errors[0] && r.errors[0].schemaPath]],
  ['a count alone', 'globalThis.check = (d) => { const r = v.validate(d); return [r.valid, r.errors.length] }', ['keyword'], (r) => [r.valid, r.errors.length]],
]
for (const [name, body, fields, want] of cases) {
  test(`${name}: the module writes ${fields.join(' and ')}`, async () => {
    const code = await bundle(body)
    assert.deepEqual(written(code), fields)
    const v = new Validator(schema)
    assert.deepEqual(run(code), docs.map((d) => { const r = v.validate(d); return JSON.stringify(want({ valid: r.valid, errors: [...r.errors] })) }))
  })
}

// Uses nothing here can follow to a list of fields: every error the page gets
// has all five, with the values the runtime gives.
const five = (e) => FIELDS.map((f) => e[f])
for (const [name, body] of [
  ['an error handed to a call', 'const five = (e) => globalThis.fields.map((f) => e[f])\nglobalThis.check = (d) => v.validate(d).errors.map((e) => five(e))'],
  ['a computed key', 'globalThis.check = (d) => v.validate(d).errors.map((e) => [e[globalThis.fields[0]], e[globalThis.fields[1]], e[globalThis.fields[2]], e[globalThis.fields[3]], e[globalThis.fields[4]]])'],
  ['the list returned', 'const list = (d) => v.validate(d).errors\nglobalThis.check = (d) => list(d).map((e) => globalThis.fields.map((f) => e[f]))'],
  ['one read followed, one not', 'const a = (d) => v.validate(d).errors.map((e) => e.message)\nconst list = (d) => v.validate(d).errors\nglobalThis.check = (d) => { a(d); return list(d).map((e) => globalThis.fields.map((f) => e[f])) }'],
]) test(`${name}: the errors keep every field`, async () => {
  const v = new Validator(schema)
  assert.deepEqual(run(await bundle(body)), docs.map((d) => JSON.stringify([...v.validate(d).errors].map(five))))
})

test('errors asked to be plain and handed on keep every field', async () => {
  const code = await bundle('globalThis.check = (d) => w.validate(d).errors', `const w = new Validator(${JSON.stringify(schema)}, { richErrors: false })`)
  const w = new Validator(schema, { richErrors: false })
  assert.deepEqual(run(code), docs.map((d) => JSON.stringify(w.validate(d).errors)))
})
