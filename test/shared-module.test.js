// Call sites in one file that compile to the same module (the same schema,
// written the same way for the same use) share one copy of it: the second
// is the first under its own name. Each still answers as the runtime does.
// Call sites in different files, or that need different modules (another
// option, another use), keep their own.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { compileAway } from '../src/compile-away.js'
import { __internal } from '../src/core.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const ata = await __internal.loadAta()
// The option that changes the module: the one that is not the installed
// Validator's own rule for defaults (1.x fills unasked, 2.x only when told).
const OTHER = ata.fillsUnasked ? '{ useDefaults: false }' : '{ useDefaults: true }'
let dir
let n = 0
before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'tmp-shared-module-')) })
after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })

const S = "{ type: 'object', properties: { name: { type: 'string', minLength: 2 }, email: { type: 'string', format: 'email' }, plan: { type: 'string', enum: ['free', 'pro'], default: 'free' } }, required: ['name', 'email'] }"
const DOCS = [{ name: 'Ada', email: 'ada@example.com' }, { name: 'A', email: 'nope' }, {}, null]
const RO = { fields: {}, criteriaMode: 'firstError', shouldUseNativeValidation: false }
const bodies = (code) => (code.match(/^const __ataCompiled\d+ = (?:\/\*#__PURE__\*\/ )?\(/gm) || []).length
const aliases = (code) => (code.match(/^const __ataCompiled\d+ = __ataCompiled\d+;$/gm) || []).length

async function both (code, options) {
  const src = path.join(dir, `in-${n++}.mjs`)
  await fs.writeFile(src, code)
  const out = compileAway(code, src, ata, { kept: [], ...options })
  const dst = path.join(dir, `out-${n++}.mjs`)
  await fs.writeFile(dst, out.code)
  const runtime = await import(pathToFileURL(src).href); const page = await import(pathToFileURL(dst).href)
  for (const k of Object.keys(runtime)) for (const d of DOCS) {
    const a = structuredClone(d); const b = structuredClone(d)
    const call = async (f, x) => k.startsWith('r') ? f(x, undefined, RO) : f(x)
    assert.equal(JSON.stringify([await call(page[k], b), b]), JSON.stringify([await call(runtime[k], a), a]), `${k} ${JSON.stringify(d)}`)
  }
  return out
}

describe('one module for call sites that compile to the same one', () => {
  for (const ir of [true, false]) {
    it(`two validators of one schema used the same way, ir ${ir}`, async () => {
      const out = await both(`import { Validator } from 'ata-validator'\nconst S = ${S}\nconst a = new Validator(S)\nexport const ok = (d) => a.isValidObject(d)\nconst b = new Validator(S)\nexport const ok2 = (d) => b.isValidObject(d)\nconst c = new Validator(S, ${OTHER})\nexport const ok3 = (d) => c.isValidObject(d)\n`, { ir })
      assert.equal(out.replaced, 3)
      assert.equal(bodies(out.code), 2, out.code.slice(0, 200))
      assert.equal(aliases(out.code), 1)
    })
  }
  it('two resolvers of one schema', async () => {
    const out = await both(`import { ataResolver } from '@hookform/resolvers/ata-validator'\nconst S = ${S}\nexport const r1 = ataResolver(S)\nexport const r2 = ataResolver(S, undefined, { raw: true })\n`, { ir: true })
    assert.equal(bodies(out.code), 1)
    assert.equal(aliases(out.code), 1)
  })
})

describe('table plans shared by call sites', { skip: !(ata.ir && ata.ir.tableModule) && 'no table backend' }, () => {
  it('a plan shared by two call sites counts twice', async () => {
    const { tableForms } = await import('../src/compile-away.js')
    const file = path.join(dir, 'plans.mjs')
    const code = `import { Validator } from 'ata-validator'\nconst S = ${S}\nconst a = new Validator(S, { richErrors: false })\nexport const r1 = (d) => a.validate(d)\nconst b = new Validator(S, { richErrors: false })\nexport const r2 = (d) => b.validate(d)\n`
    const forms = tableForms([[code, file]], ata, 'auto')
    assert.equal(forms.get(file).calls, 2)
  })
})
