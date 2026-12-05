// A `default` is filled where the runtime fills it, and nowhere else. In
// ata-validator 2.x a Validator fills only under `useDefaults: true`; in 1.x
// filling was on unless `useDefaults: false`. The compiled page has to make
// the same choice as the installed copy, or a required property with a
// default is accepted on the page and refused by the runtime (2.x), or the
// other way round (1.x). Each file below is imported twice, as written (the
// runtime) and as the build rewrites it, and every export is asked the same
// documents: the answer and the document afterwards must be the same.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { compileAway } from '../src/compile-away.js'
import { __internal } from '../src/core.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const ata = await __internal.loadAta()
const major = Number(String(ata.ataVersion || '0').split('.')[0])
let dir
let n = 0
before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'tmp-defaults-')) })
after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })

const S = `{ type: 'object', properties: { plan: { type: 'string', default: 'free' }, name: { type: 'string', minLength: 2 }, home: { type: 'object', properties: { zip: { type: 'string', default: '00000' } }, required: ['zip'] } }, required: ['plan'] }`
const DOCS = [{}, { name: 'Ada' }, { plan: 'pro' }, { plan: 1 }, { name: 'A' }, { plan: 'pro', home: {} }, { home: { zip: 1 } }, null, [], 'x']

// Every wrapper the build writes for a Validator: errors read, the verdict
// alone, valid alone, plain errors, the result returned, handed over.
const VALIDATORS = (opts) => {
  const o = opts === undefined ? '' : `, ${opts}`
  return `import { Validator } from 'ata-validator'
const S = ${S}
const sink = []
const give = (v) => { sink.push(v); return v }
const a = new Validator(S${o})
export const errorsRead = (d) => { const r = a.validate(d); return r.valid ? [] : r.errors.map((e) => e.instancePath + ' ' + e.message) }
const b = new Validator(S${o})
export const verdict = (d) => b.isValidObject(d)
const c = new Validator(S${o})
export const validOnly = (d) => c.validate(d).valid
const e = new Validator(S${o})
export const returned = (d) => JSON.parse(JSON.stringify(e.validate(d)))
const f = new Validator(S${o})
give(f)
export const handed = (d) => f.validate(d).valid
`
}

const RESOLVERS = `import { ataResolver } from '@hookform/resolvers/ata-validator'
const S = ${S}
export const none = ataResolver(S)
export const undef = ataResolver(S, undefined, { raw: true })
export const empty = ataResolver(S, {})
export const fill = ataResolver(S, { useDefaults: true })
export const noFill = ataResolver(S, { useDefaults: false })
`

const RO = { fields: {}, criteriaMode: 'firstError', shouldUseNativeValidation: false }
async function answers (mod, isResolver) {
  const out = {}
  for (const [k, fn] of Object.entries(mod)) {
    if (typeof fn !== 'function') continue
    out[k] = []
    for (const d of DOCS) {
      const doc = structuredClone(d)
      let got
      try { got = isResolver ? await fn(doc, undefined, RO) : fn(doc) } catch (e) { got = 'threw ' + e.message }
      out[k].push(JSON.stringify([got, doc]))
    }
  }
  return out
}

async function same (code, options, isResolver) {
  const src = path.join(dir, `in-${n++}.mjs`)
  await fs.writeFile(src, code)
  const kept = []
  const out = compileAway(code, src, ata, { kept, ...options })
  assert.ok(out, 'the file is rewritten')
  const dst = path.join(dir, `out-${n++}.mjs`)
  await fs.writeFile(dst, out.code)
  const want = await answers(await import(pathToFileURL(src).href), isResolver)
  const got = await answers(await import(pathToFileURL(dst).href), isResolver)
  for (const k of Object.keys(want)) for (let i = 0; i < DOCS.length; i++) assert.equal(got[k][i], want[k][i], `${k} on ${JSON.stringify(DOCS[i])} (${JSON.stringify(options)})`)
  return { out, kept }
}

const PATHS = [{ ir: true }, { ir: true, table: true }, { ir: false }]

describe(`defaults filled where ata-validator ${ata.ataVersion} fills them`, () => {
  for (const options of PATHS) {
    for (const opts of [undefined, '{ useDefaults: true }', '{ useDefaults: false }', '{ richErrors: false }', '{ richErrors: false, useDefaults: true }']) {
      it(`new Validator(schema${opts ? ', ' + opts : ''}) ${JSON.stringify(options)}`, async () => {
        const { out } = await same(VALIDATORS(opts), options, false)
        assert.ok(out.replaced > 0)
      })
    }
    it(`ataResolver with and without useDefaults ${JSON.stringify(options)}`, async () => {
      const { out, kept } = await same(RESOLVERS, options, true)
      // With 2.x a resolver that passes useDefaults is compiled too: filling
      // is an option the module writes, not the default it assumed.
      if (major >= 2) assert.deepEqual(kept.filter((k) => /ataResolver/.test(k.reason)), [])
      assert.ok(out.replaced >= 3)
    })
  }
})
