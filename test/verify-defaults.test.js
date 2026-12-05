// `verify: true` holds what the page runs against the runtime the call
// builds, filled defaults included. A page that fills a default the runtime
// does not fill (ata-validator 2.x without useDefaults: true) accepts a
// document with a required property missing that the runtime refuses: verify
// has to fail on it. Its documents include one with each defaulted required
// property taken out, and it compares the document afterwards as well as the
// answer.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { runVerify } from '../src/index.js'
import { compileAway } from '../src/compile-away.js'
import { __internal } from '../src/core.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const ata = await __internal.loadAta()
const skip = !ata.verify && 'the installed ata-validator has no verify'
let dir
before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'tmp-verify-defaults-')) })
after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })

// A required property with a default, at the top and one level down, beside
// properties the generator fills in.
const SCHEMA = { type: 'object', properties: { plan: { type: 'string', enum: ['free', 'pro'], default: 'free' }, name: { type: 'string', minLength: 2 }, home: { type: 'object', properties: { zip: { type: 'string', default: '00000' }, city: { type: 'string' } }, required: ['zip', 'city'] } }, required: ['plan', 'name', 'home'] }
const kernels = (src) => src.replace(/(['"])ata-validator\/kernels\1/g, () => JSON.stringify(ata.kernelsUrl))

describe('verify catches a page that fills defaults the runtime does not', { skip }, () => {
  it('an IR module that fills, held against a runtime built without useDefaults: true', { skip: !ata.ir && 'no ata-validator/ir' }, async () => {
    // The page's module fills; the runtime fills only where it is asked.
    const src = kernels(ata.ir.specialize(SCHEMA, { verdict: true, useDefaults: true, fillSource: ata.defaultsSource || undefined }))
    const runtimeFills = ata.fillsUnasked
    const entries = new Map([['page.js:1', { schema: SCHEMA, src, ...(runtimeFills ? { options: { useDefaults: false } } : {}) }]])
    await assert.rejects(runVerify(entries, ata, 10, null), /disagree with the runtime/)
  })

  it('a standalone module whose wrapper fills, held against a runtime that does not', async () => {
    const src = ata.compiledModuleFor(SCHEMA, { format: 'esm' })
    assert.match(src, /applyDefaults/)
    const entries = new Map([['page.js:2', { schema: SCHEMA, src, fill: true, ...(ata.fillsUnasked ? { options: { useDefaults: false } } : {}) }]])
    await assert.rejects(runVerify(entries, ata, 10, null), /disagree with the runtime/)
  })

  // The build told the wrong rule (1.x's on a 2.x runtime, or 2.x's on a
  // 1.x one) writes a page that fills where the runtime does not, or the
  // other way round: verify has to fail the build on it, on the smallest
  // schema that shows it.
  const SMALL = { properties: { plan: { default: 'free' } }, required: ['plan'] }
  for (const ir of [true, false]) {
    it(`a build that fills by the other major's rule fails verify, ir ${ir}`, async () => {
      const verifying = new Map()
      const code = `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(SMALL)})\nexport const run = (d) => v.validate(d)\n`
      const out = compileAway(code, path.join(dir, 'wrong.mjs'), { ...ata, fillsUnasked: !ata.fillsUnasked }, { ir, verifying })
      assert.ok(out && out.replaced === 1)
      await assert.rejects(runVerify(verifying, ata, 10, null), /disagree with the runtime/)
    })
  }

  // An optional property with a default: the answer is the same either way,
  // the document afterwards is not.
  const OPTIONAL = { type: 'object', properties: { plan: { type: 'string', default: 'free' } } }
  for (const ir of [true, false]) {
    it(`a fill on an optional property, by the other major's rule, fails verify on the document afterwards, ir ${ir}`, async () => {
      const verifying = new Map()
      const code = `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(OPTIONAL)})\nexport const run = (d) => v.validate(d)\n`
      const out = compileAway(code, path.join(dir, 'optional.mjs'), { ...ata, fillsUnasked: !ata.fillsUnasked }, { ir, verifying })
      assert.ok(out && out.replaced === 1)
      await assert.rejects(runVerify(verifying, ata, 10, null), /afterwards/)
    })
  }

  for (const opts of ['', ', { useDefaults: true }', ', { useDefaults: false }']) {
    for (const ir of [true, false]) {
      it(`what the build writes for new Validator(schema${opts}) passes, ir ${ir}`, async () => {
        const verifying = new Map()
        const code = `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(SCHEMA)}${opts})\nexport const run = (d) => v.validate(d)\nexport const ok = (d) => v.isValidObject(d)\n`
        const out = compileAway(code, path.join(dir, 'page.mjs'), ata, { ir, verifying })
        assert.ok(out && out.replaced === 1)
        assert.ok(verifying.size >= 1)
        await runVerify(verifying, ata, 10, null)
      })
    }
  }
})
