// transform(), and lengths and patterns after url(), compiled away
// (src/zod-resolver.js): every claim is a comparison with the real
// zodResolver, on the documents selfCheck makes and on a few of its own.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { toNestErrors, validateFieldsNatively } from '@hookform/resolvers'
import { appendErrors } from 'react-hook-form'

import { __internal } from '../src/core.js'
import { compileAway } from '../src/compile-away.js'
import { planZod, selfCheck, zodRuntime, zodRuntimeFor, ZodRefused } from '../src/zod-resolver.js'

const ata = await __internal.loadAta()
const RT = zodRuntime(toNestErrors, validateFieldsNatively, appendErrors)
const OPTS = [{ fields: {}, shouldUseNativeValidation: false }, { fields: {}, shouldUseNativeValidation: false, criteriaMode: 'all' }]
const form = (a) => z.object({ a, b: z.string().min(2) })
const outside = 'x'

const TAKEN = {
  'a rewrite of its own, then a refine': form(z.string().transform((s) => s.trim()).refine((v) => v === 'abc', { error: 'no' })),
  'another type': form(z.string().min(3, 'short').transform((s) => s.length)),
  'an answer of undefined under optional()': form(z.string().transform((v) => v === '' ? undefined : v).optional()),
  'an answer of null, which the refine sees': form(z.string().transform((v) => v === 'a' ? null : v).refine((v) => v !== null, 'was null').nullish()),
  'an answer of undefined, which the refine sees': form(z.string().transform((v) => v || undefined).refine((v) => v !== undefined, 'was empty')),
  'a number': form(z.coerce.number().int().transform((n) => n * 2).refine((n) => n > 4, { message: 'x', path: ['q'] })),
  'a list': form(z.array(z.string().min(1)).min(1).transform((l) => [...new Set(l)]).refine((l) => l.length < 2, 'many')),
  'a list of objects, keys added': form(z.array(z.object({ k: z.string() })).transform((l) => l.map((x) => ({ ...x, extra: 1 })))),
  'each item': form(z.array(z.string().transform((s) => s.toUpperCase()).refine((s) => s !== 'A', 'A'))),
  'each value of a record': z.object({ a: z.record(z.string(), z.string().transform((s) => s + '?').refine((s) => s !== 'a?', 'q')) }),
  'a refine of the form above it': form(z.string().min(2).transform((s) => s + '!')).refine((v) => v.a !== v.b + '!', { message: 'same', path: ['b'] }),
  'a trim after the checks': form(z.string().min(1).trim().transform((s) => [s])),
  'after url()': form(z.string().url().transform((s) => new URL(s).host)),
  'one that throws': form(z.string().transform((s) => { if (s === 'a') throw new Error('t'); return s })),
  'a refine that stops the next': form(z.string().transform((s) => s.trim()).refine((s) => s !== 'ab', { abort: true }).refine((s) => s.length > 2, 'l')),
  'url().max()': form(z.url().max(20)),
  'url() between lengths, and a pattern': form(z.string().min(3).url('bad').max(30, 'long').regex(/^https/, 'https')),
  'url().length()': form(z.url().length(19)),
  'url().min().refine()': form(z.url().min(5).refine((v) => v.startsWith('https'), 's').nullish()),
  'url().startsWith()': form(z.string().url().startsWith('https://').max(25)),
  'a length after url() that stops': form(z.url().max(20, { abort: true }).refine(() => false, 'never')),
}
const REFUSED = {
  'takes the context': [form(z.string().transform((s, c) => c ? s : s)), /more than the value/],
  'takes the rest': [form(z.string().transform((...a) => a[0])), /more than the value/],
  'a native function': [form(z.string().transform(Number)), /more than the value/],
  'reads what is outside it': [form(z.string().transform((s) => outside + s)), /reads `outside`/],
  'is async': [form(z.string().transform(async (s) => s)), /at once/],
  'answers with a promise': [form(z.string().transform((s) => Promise.resolve(s))), /at once/],
  'inside a union': [form(z.union([z.string().transform((s) => s), z.number()])), /inside a union/],
  'of strict objects': [form(z.array(z.strictObject({ k: z.string() })).transform((l) => l)), /strict object/],
  'a schema after it': [form(z.string().transform((s) => +s).pipe(z.number())), /transform or a pipe/],
  'a rewrite after url()': [form(z.url().trim()), /after url\(\)/],
}

describe('transform() and checks after url(), against zod', () => {
  for (const [name, schema] of Object.entries(TAKEN)) {
    it(name, async () => {
      const plan = planZod(schema)
      const v = new ata.Validator(plan.json, { richErrors: false }); const validate = (d) => v.validate(d)
      assert.equal(selfCheck(schema, plan, validate), null)
      const mine = RT.resolver({ validate }, plan.table, plan.paths, undefined, plan.refines, plan.fns)
      const theirs = zodResolver(schema)
      const settle = async (f, d, o) => { try { return { is: await f(d, undefined, o) } } catch (e) { return { threw: e.message } } }
      const of = (a, b = 'ab') => ({ a, b })
      const docs = [of(undefined), of(null), of(''), of('a'), of('ab'), of(' ab '), of('abc'), of('A'), of(3), of('3'), of([]), of(['a', 'a']), of(['a', '']), of([{ k: 'a', z: 1 }]), of({ x: 'a', y: 'b' }), of('https://example.com'), of(' https://example.com '), of('http://a.co'), of(`https://example.com/${'x'.repeat(40)}`), of(`https://a.co/${'\u{1f600}'.repeat(5)}`), of('ab', ''), {}, { b: 'ab' }]
      for (const d of docs) for (const o of OPTS) {
        const given = structuredClone(d)
        assert.deepEqual(await settle(mine, given, o), await settle(theirs, structuredClone(d), o), JSON.stringify(d))
        assert.deepEqual(given, d, 'the values of the form are not written to')
      }
    })
  }
  for (const [name, [schema, why]] of Object.entries(REFUSED)) {
    it(`leaves to zod: ${name}`, () => { assert.throws(() => planZod(schema), (e) => e instanceof ZodRefused && why.test(e.message)) })
  }
  it('leaves to zod: an answer that differs between two calls', () => {
    const schema = form(z.string().transform(() => Math.random())); const plan = planZod(schema)
    const v = new ata.Validator(plan.json, { richErrors: false })
    assert.match(selfCheck(schema, plan, (d) => v.validate(d)), /^data on/)
  })
  it('runs a transform once for a document', async () => {
    const schema = form(z.string().transform((s) => s + '!').refine((s) => s !== 'zz')).refine((v) => v.a !== 'q')
    const plan = planZod(schema); const v = new ata.Validator(plan.json, { richErrors: false })
    let calls = 0; const at = plan.refines.find((r) => r[4] === 1)[2]; const fn = plan.fns[at]
    plan.fns[at] = (...a) => { calls++; assert.equal(a.length, 1); return fn(...a) }
    const mine = RT.resolver({ validate: (d) => v.validate(d) }, plan.table, plan.paths, undefined, plan.refines, plan.fns)
    assert.deepEqual((await mine({ a: 'abc', b: 'ab' }, undefined, OPTS[0])).values, { a: 'abc!', b: 'ab' })
    assert.equal(calls, 1)
  })
  it('a page without a transform does not carry the part for it', () => {
    assert.ok(!zodRuntimeFor(true, true, false).includes('turned'))
    assert.ok(zodRuntimeFor(true, true, false, true, false, false, { transforms: true }).includes('turned'))
  })
  it('a file with a transform of a name of its module is written without zod', async () => {
    const code = "import { useForm } from 'react-hook-form'\nimport { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\nconst clean = (value) => value.trim().replace(/^\\/+/, '').toLowerCase()\nconst schema = z.object({ slug: z.string().transform(clean).refine((v) => v.length > 0, 'Required') })\nexport const useIt = () => useForm({ resolver: zodResolver(schema) })\n"
    const kept = []
    const out = compileAway(code, new URL('./form.js', import.meta.url).pathname, ata, { zodResolver: true, ir: true, kept })
    assert.deepEqual(kept, [])
    assert.equal(out.zod, 1); assert.ok(!/from 'zod'/.test(out.code), out.code)
  })
})
