// Unions, arrays whose items may be missing, and parse() of an object of
// simple fields, each held to the application's own zod: the forms through
// the real zodResolver, in every mode it has, on documents drawn at random.
// ZOD_AT names a file that finds other copies of zod and @hookform/resolvers
// to run the comparison against.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { transform } from 'esbuild'
import { Validator } from 'ata-validator'
import { appendErrors } from 'react-hook-form'

import { planZod, selfCheck, zodRuntime, zodRuntimeFor, opsOf, resolverUnions, ZOD_THROWS, zodObjectFor, superFn } from '../src/zod-resolver.js'
import { planObject, piecesText, told } from '../src/zod-object.js'

// Both through require: zod 4.3.6 keeps its messages apart per module format.
const from = process.env.ZOD_AT || fileURLToPath(import.meta.url)
const { z } = createRequire(from)('zod')
const { zodResolver } = createRequire(from)('@hookform/resolvers/zod')
const { toNestErrors, validateFieldsNatively } = createRequire(from)('@hookform/resolvers')
const kind = resolverUnions(from)
const here = path.dirname(fileURLToPath(import.meta.url))
const loader = createRequire(import.meta.url)('../src/turbopack.cjs')
let seed = 11
const next = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 8) % n }
const pick = (l) => l[next(l.length)]
const LEAVES = [undefined, null, '', ' ', 'a', 'ab', 'abcdef', 'a@b.co', ' A@b.co ', 'yes', 'x'.repeat(101), 0, 1, 2.5, -1, NaN, Infinity, true, false, [], {}, ['a'], ['', undefined], { x: '' }, { y: 1 }, new Date(0)]

// A record: a few names, some of which stand for more than themselves in a path.
const rec = (l) => next(12) === 0 ? pick([undefined, null, [], ['a'], 'a', new Date(0), 1]) : Object.fromEntries(Array.from({ length: next(4) }, () => [pick(['a', 'a.b', 'c/d', 'e~1', '0', '10', '2', 'constructor', '', 'k']), pick(l)]))
const email = () => z.email().or(z.literal(''))
const person = (required, mail) => z.object({ required: z.literal(required), name: z.string().trim().min(1).max(100), email: mail, note: z.string().max(5).optional() })
const FORMS = {
  'a union as the whole form': [z.union([person(true, z.email()), person(false, email())]), () => ({ required: pick([true, false, 1]), name: pick(LEAVES), email: pick(LEAVES), note: pick(LEAVES) })],
  'a union as a field': [z.object({ e: email(), n: z.union([z.string().min(3, 's'), z.number().min(3, 'n')], { error: 'pick' }), s: z.union([z.string().min(5), z.string().max(2)]) }), () => ({ e: pick(LEAVES), n: pick(LEAVES), s: pick(LEAVES) })],
  'under optional and nullable': [z.object({ a: email().optional(), b: email().nullable(), c: email().nullish() }), () => ({ a: pick(LEAVES), b: pick(LEAVES), c: pick(LEAVES) })],
  'a union in a union': [z.object({ a: z.union([z.object({ x: email() }), z.object({ y: z.number().int() })]), 'k/~': z.string() }), () => ({ a: pick([...LEAVES, { x: pick(LEAVES) }, { y: pick(LEAVES), x: pick(LEAVES) }]), 'k/~': pick(LEAVES) })],
  'an option that rewrites': [z.object({ o: z.object({ a: z.union([z.string().trim().toUpperCase().min(2), z.number()]) }) }), () => ({ o: pick([undefined, { a: pick(LEAVES) }, { a: pick(LEAVES), more: 1 }]) })],
  'a union as an item': [z.object({ l: z.array(z.string().min(2).or(z.number()).or(z.null())), m: z.array(z.object({ v: z.array(email()), n: z.number() })) }), () => ({ l: pick([undefined, 'a', [], [pick(LEAVES), pick(LEAVES)]]), m: pick([[], [{ v: [pick(LEAVES), pick(LEAVES)], n: pick(LEAVES) }, pick(LEAVES)], [{ v: pick(LEAVES), n: 1 }]]) })],
  'items that are unions in a list with bounds': [z.object({ l: z.array(z.object({ u: z.union([z.object({ a: z.string() }), z.object({ b: z.number() })]) })).max(3) }), () => ({ l: pick([undefined, [], Array.from({ length: next(5) }, () => ({ u: pick([{ a: pick(LEAVES) }, { b: pick(LEAVES) }, pick(LEAVES)]) }))]) })],
  'a discriminated union': [z.object({ name: z.string().min(1), 'to/~': z.discriminatedUnion('kind', [z.object({ kind: z.literal('a'), url: z.string().trim().min(3) }), z.object({ kind: z.enum(['b', 'c']), n: z.number().int(), deep: z.object({ x: z.string().optional() }) }), z.object({ kind: z.literal(true) })], { error: 'pick one' }), late: z.string().max(2) }), () => ({ name: pick(LEAVES), 'to/~': pick([pick(LEAVES), { kind: pick(['a', 'b', 'c', true, 'x', undefined, 1]), url: pick(LEAVES), n: pick(LEAVES), deep: pick([{}, { x: pick(LEAVES) }, pick(LEAVES)]) }]), late: pick(LEAVES) })],
  'a discriminated union, optional and nullable, whole and as an item': [z.object({ a: z.discriminatedUnion('t', [z.object({ t: z.literal('x'), v: email() }), z.object({ t: z.literal('y'), w: z.array(z.discriminatedUnion('u', [z.object({ u: z.literal(1), s: z.string() }), z.object({ u: z.literal(2) })])) })]).optional(), b: z.discriminatedUnion('t', [z.object({ t: z.literal('x') }), z.object({ t: z.literal('y'), d: z.string().default('z') })]).nullable() }), () => ({ a: pick([undefined, null, { t: pick(['x', 'y', 'q']), v: pick(LEAVES), w: pick([[], 'a', [{ u: pick([1, 2, 3]), s: pick(LEAVES) }, pick(LEAVES)]]) }]), b: pick([null, undefined, [], { t: pick(['x', 'y', null]), d: pick(LEAVES) }]) })],
  'records': [z.object({ h: z.record(z.string(), z.string().trim().min(2)), o: z.record(z.string(), z.boolean()).optional(), n: z.record(z.string(), z.object({ x: z.number().int(), y: z.string().optional() })).nullish(), d: z.record(z.string(), z.string()).default({}), u: z.record(z.string(), z.unknown()) }), () => ({ h: rec(LEAVES), o: rec([true, false, 'a']), n: rec([{ x: 1 }, { x: pick(LEAVES), y: pick(LEAVES) }, null]), d: rec(['a', 'b', 1]), u: rec(LEAVES) })],
  'a record of records, lists and unions': [z.object({ r: z.record(z.string(), z.record(z.string(), z.array(email()).max(2))), t: z.array(z.record(z.string(), z.string().or(z.number()))), l: z.record(z.string(), z.discriminatedUnion('k', [z.object({ k: z.literal('a'), v: z.record(z.string(), z.number()) }), z.object({ k: z.literal('b') })])) }), () => ({ r: rec([rec([['a@b.co'], [pick(LEAVES), ''], ['', '', '']]), {}]), t: pick([[], [rec(['a', 1, true])], [{}, rec([2, 'b'])]]), l: rec([{ k: 'a', v: rec([1, 2, 'x']) }, { k: 'b' }, { k: 'c' }, pick(LEAVES)]) })],
  'a refine on, in and above a record': [z.object({ r: z.record(z.string(), z.object({ a: z.string().min(1) }).refine((v) => v.a !== 'ab', { path: ['a'] })).refine((v) => Object.keys(v).length < 3, 'few'), s: z.string() }).refine((v) => Object.keys(v.r).join() !== 'a.b', { path: ['r', 'a.b'] }), () => ({ r: rec([{ a: 'x' }, { a: pick(LEAVES) }]), s: pick(['a', 'b', 1]) })],
  'a refine inside an option': [z.object({ a: z.union([z.string().min(2), z.object({ m: z.string(), n: z.number().optional() }).refine((v) => v.m.length !== 2, { path: ['m'], message: 'two' })]), l: z.array(z.union([z.number(), z.object({ m: z.array(z.string()) }).refine((v) => v.m.length < 2, 'long')])) }), () => ({ a: pick(['a', 'ab', { m: pick(LEAVES), n: pick([1, 'x', undefined]) }, {}, pick(LEAVES)]), l: pick([[], [1, { m: pick([['a'], ['a', 'b'], 'a', undefined, [1]]) }], [{}, 'x']]) })],
  'a refine above records of unions, and a record in an option': [z.object({ r: z.record(z.string(), z.union([z.string().min(2), z.object({ m: z.record(z.string(), z.number().max(5)) }).refine((v) => !('k' in v.m), { path: ['m', 'k'], message: 'no k' })])).refine((v) => Object.keys(v).length !== 2, { path: ['a.b'], message: 'two' }), o: z.record(z.string(), z.array(email()).max(2)).optional() }).refine((v) => JSON.stringify(v).length % 3 !== 0, { path: ['r', 'a'], message: 'above' }), () => ({ r: rec(['ab', 'a', { m: rec([1, 9, 'x']) }, { m: {} }, 3]), o: rec([['a@b.co'], ['', 'x'], ['', '', '']]) })],
  'a record with strict and any() beside and in it': [z.object({ r: z.record(z.string(), z.strictObject({ a: z.string() })), w: z.any() }), () => ({ r: rec([{ a: 'x' }, { a: 'x', b: 1 }, pick(LEAVES)]), w: pick(LEAVES) })],
  'a refine above a union': [z.object({ a: z.union([z.string().min(3), z.object({ x: z.string().trim().min(2) }), z.object({ x: z.number(), y: z.number().max(5) })]), b: z.array(email()).max(3) }).refine((v) => JSON.stringify(v).length % 3 !== 0, { path: ['a', 'x'], message: 'above' }).superRefine(superFn((v, ctx) => { if (JSON.stringify(v).length % 2) ctx.addIssue({ code: 'custom', message: 'in', path: ['b', 0] }) })), () => ({ a: pick([...LEAVES, { x: pick(LEAVES) }, { x: pick(LEAVES), y: pick([1, 9, 'a']) }]), b: pick([undefined, [], [pick(LEAVES)], [pick(LEAVES), pick(LEAVES)], ['', '', '', '']]) })],
  'a refine above, inside and between discriminated unions': [z.object({ c: z.discriminatedUnion('type', [z.object({ type: z.literal('e'), events: z.array(z.object({ n: z.string().min(2), v: z.array(z.string().or(z.number()).or(z.null())) }).refine((v) => v.n.length % 2 === v.v.length % 2, 'item')).min(1) }), z.object({ type: z.literal('f'), u: z.object({ w: email() }).refine((v) => v.w !== '', { path: ['w'] }) })]) }).refine((v) => JSON.stringify(v).length % 3 !== 0, { path: ['c', 'type'], message: 'whole' }), () => ({ c: pick([pick(LEAVES), { type: 'f', u: pick([{ w: pick(LEAVES) }, { w: 'a@b.co' }, 1]) }, { type: pick(['e', 'e', 'x']), events: pick([[], 'a', [{ n: pick(LEAVES), v: pick([[], [pick(LEAVES)], 1]) }, { n: 'abc', v: ['a'] }], [{ n: 'abcd', v: [1, null] }], [{ n: 'ab', v: [] }], [{ n: 'abc', v: [2] }]]) }]) })],
  'a discriminated union as the whole form': [z.discriminatedUnion('type', [z.object({ type: z.literal('person'), first: z.string().min(1, 'First') }), z.object({ type: z.literal('company'), vat: z.string().regex(/^[A-Z]{2}\d+$/, 'VAT') })]), () => ({ type: pick(['person', 'company', 'x', undefined]), first: pick(LEAVES), vat: pick(['TR1', ...LEAVES]) })],
  'items that may be missing': [z.object({ votes: z.array(z.object({ id: z.string(), type: z.enum(['yes', 'no']).optional() }).optional()), tags: z.array(z.string().min(2).optional()).min(1).max(3) }), () => ({ votes: pick([undefined, [], [undefined, { id: pick(LEAVES), type: pick(LEAVES) }], [null], [{ id: 'a' }, pick(LEAVES)]]), tags: Array.from({ length: next(5) }, () => pick(LEAVES)) })],
}

it('a later @hookform/resolvers is taken where its zod files are those of one that was read', async () => {
  const at = createRequire(from).resolve('@hookform/resolvers/zod'); const dist = path.dirname(at)
  const dir = await fs.mkdtemp(path.join(here, 'fixtures', 'resolvers-'))
  try {
    const put = async (name, version, change = '') => {
      const own = path.join(dir, name, 'node_modules/@hookform/resolvers')
      await fs.mkdir(path.join(own, 'zod/dist'), { recursive: true })
      await fs.writeFile(path.join(own, 'package.json'), JSON.stringify({ name: '@hookform/resolvers', version, exports: { './zod': { import: './zod/dist/zod.mjs', require: './zod/dist/zod.js' } } }))
      for (const f of ['zod.js', 'zod.mjs']) await fs.writeFile(path.join(own, 'zod/dist', f), await fs.readFile(path.join(dist, f), 'utf8') + (f === change ? '\n' : ''))
      return resolverUnions(path.join(dir, name, 'form.js'))
    }
    assert.equal(await put('same', '7.0.999'), kind)
    assert.equal(await put('major', '8.0.0'), kind)
    assert.equal(await put('esm', '7.0.999', 'zod.mjs'), null)
    assert.equal(await put('cjs', '7.0.999', 'zod.js'), null)
  } finally { await fs.rm(dir, { recursive: true, force: true }) }
})

describe('unions and missing items against zodResolver', () => {
  for (const [name, [schema, doc]] of Object.entries(FORMS)) {
    it(name, async () => {
      const plan = planZod(schema); assert.ok(kind); if (plan.kinds.unions) plan.paths[''].v = kind
      const v = new Validator(plan.json, { richErrors: false }); const validate = (d) => v.validate(d)
      assert.equal(selfCheck(schema, plan, validate), null)
      const rt = zodRuntime(toNestErrors, validateFieldsNatively, appendErrors, plan.kinds)
      // The text a page gets: with the parts this form does not need cut out.
      const text = zodRuntimeFor(!!plan.rewrites, !!plan.refines, !!plan.strict, true, false, false, { ...plan.kinds, whole: true, ops: new Set(opsOf(plan)), arrays: Object.values(plan.paths).some((n) => n.a) })
      const page = new Function('__ataZNest', '__ataZNative', '__ataZAppend', text + '\nreturn __ataZodResolver')(toNestErrors, validateFieldsNatively, appendErrors)({ validate }, plan.table, plan.paths, undefined, plan.refines, plan.fns)
      const mine = rt.resolver({ validate }, plan.table, plan.paths, undefined, plan.refines, plan.fns)
      const theirs = zodResolver(schema)
      let passed = 0
      for (let i = 0; i < 1500; i++) {
        const d = doc(); for (const k of Object.keys(d)) if (next(8) === 0) delete d[k]
        const options = { fields: {}, criteriaMode: pick(['all', 'firstError']), shouldUseNativeValidation: next(5) === 0 }
        const was = structuredClone(d)
        const want = await theirs(structuredClone(d), undefined, options); const got = await mine(d, undefined, options)
        assert.deepEqual(got, want); assert.deepEqual(d, was)
        const sent = await page(structuredClone(d), undefined, options); assert.deepEqual(sent, want); if (!Object.keys(want.errors).length) assert.equal(JSON.stringify(sent.values), JSON.stringify(want.values))
        if (!Object.keys(want.errors).length) { passed++; assert.equal(JSON.stringify(got.values), JSON.stringify(want.values)) }
      }
      assert.ok(passed > 0 && passed < 1500, `${passed} passed`)
    })
  }

  it('refuses what it does not carry', () => {
    for (const [schema, why] of [
      [z.object({ a: z.discriminatedUnion('k', [z.object({ k: z.literal('a') }), z.object({ k: z.literal('b') })], { unionFallback: true }) }), /falls back/],
      [z.object({ a: z.discriminatedUnion('k', [z.object({ k: z.literal(null) }), z.object({ k: z.literal('b') })]) }), /not named by texts/],
      [z.object({ a: z.discriminatedUnion('k', [z.object({ k: z.literal('a') }), z.object({ k: z.literal('b') })], { error: (i) => i.code === 'invalid_union' ? 'pick' : 'wrong' }).refine(() => true) }), /a check on a union/],
      [z.record(z.string(), z.string()), /not an object/],
      [z.object({ a: z.record(z.enum(['a', 'b']), z.string()) }), /more than z\.string\(\)/],
      [z.object({ a: z.record(z.string().min(2), z.string()) }), /more than z\.string\(\)/],
      [z.object({ a: z.record(z.string(), z.string().default('x')) }), /values have a default/],
      [z.object({ a: z.null().nullable() }), /null\(\)/],
      [z.object({ a: email().refine(() => true) }), /a check on a union/],
      [z.object({ a: email().default('') }), /default/],
      [z.strictObject({ a: email() }), /strict/],
      [z.object({ a: z.union([z.string().min(2, { abort: true }), z.number()]) }), /stops, inside a union/],
      [z.object({ a: z.array(z.string().default('x')) }), /items have a default/],
    ]) assert.throws(() => planZod(schema), why)
  })
})

const text = () => z.string().optional().transform((val) => val?.trim() || undefined)
const SEARCH = {
  'search parameters': z.object({ status: z.enum(['open', 'closed']).optional().catch('open').default('open'), page: z.coerce.number().int().min(1).catch(1), size: z.coerce.number().int().min(1).transform((val) => Math.min(val, 100)).catch(50), q: text() }),
  'fields that report': z.object({ s: z.string(), e: z.enum(['a', 'b']), l: z.literal(1).optional(), n: z.string().nullable(), d: z.string().default('x') }),
  'the order of the pieces': z.object({ a: z.string().default('a').catch('b'), b: z.string().default('a').optional(), c: z.string().catch('b').optional(), d: z.string().optional().catch('c'), e: z.string().default('1').pipe(z.enum(['1', '2'])), f: z.string().min(2).max(4).catch('zz'), g: z.number().gt(2).lt(5.5).catch(3), h: z.boolean().catch(false), i: z.string().optional().transform((v) => v ?? 'none') }),
}
describe('parse() of an object against zod', () => {
  for (const [name, schema] of Object.entries(SEARCH)) {
    it(name, () => {
      const { js, used, early } = planObject(schema)
      const mine = new Function(`${ZOD_THROWS}${zodObjectFor(true, early)}${piecesText(used)}return ${js}`)()
      const keys = Object.keys(schema.shape); const seen = new Set()
      const values = [...LEAVES, 'open', 'closed', 'b', '1', '2', '7', '250', '1e3', ' 4 ', 'zzzzz', 3, 5.5, 2 ** 53, 1n, Symbol('s'), ['7'], () => 1]
      for (let i = 0; i < 4000; i++) {
        const d = {}; for (const k of keys) if (next(6)) d[k] = pick(values)
        const want = told(schema, d); seen.add(want.slice(0, 7)); assert.equal(told(mine, d), want)
      }
      assert.ok(seen.has('["gave"'))
      for (const v of LEAVES) assert.equal(told(mine, v), told(schema, v))
    })
  }

  it('refuses what it does not carry', () => {
    for (const [schema, why] of [
      [z.object({ s: z.string().min(1) }), /reports this field's errors/], [z.object({ s: z.coerce.number() }), /reports this field's errors/], [z.object({ s: z.string('no') }), /reports this field's errors/],
      [z.object({ s: z.string().catch(() => 'x') }), /catch\(\) with a function/], [z.strictObject({ s: z.string() }), /rule of its own/], [z.object({ s: z.string() }).refine(() => true), /rule of its own/],
      [z.object({ s: z.string().transform(async (v) => v) }), /transform/], [z.object({ s: z.string().transform((v, c) => v) }), /transform/], [z.object({ s: z.string().transform((v) => v + here) }), /outside its own argument/], [z.object({ s: z.object({}) }), /reports this field's errors/],
    ]) assert.throws(() => planObject(schema), why)
  })
})

describe('both in a build for a page', () => {
  let dir; let n = 0
  before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-union-')) })
  after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })
  const SCHEMA = `import * as z from 'zod'\nconst SIZE = 50\nexport const status = z.enum(['open', 'closed']).optional().catch('open').default('open')\nexport const search = z.object({ status, size: z.coerce.number().int().min(1).transform((val) => Math.min(val, 100)).catch(SIZE), q: z.string().optional().transform((val) => val?.trim() || undefined) })\n`
  const run = async (list, schema = SCHEMA) => {
    const root = path.join(dir, 'p' + n++); const file = path.join(root, 'app/list.tsx')
    await fs.mkdir(path.dirname(file), { recursive: true })
    for (const [name, code] of [['app/page.tsx', "import { list } from './list'\nexport default () => list\n"], ['app/list.tsx', list], ['schema.ts', schema]]) await fs.writeFile(path.join(root, name), code)
    const code = await new Promise((resolve, reject) => loader.call({ async: () => (e, code) => e ? reject(e) : resolve(code), getOptions: () => ({ report: false, verify: false, ataDir: root, ataPage: true }), resourcePath: file, resourceQuery: '', rootContext: root, target: 'web', mode: 'production', addDependency () {} }, list))
    return { code, load: async () => { const out = path.join(root, 'app/out.mjs'); await fs.writeFile(out, (await transform(code, { loader: 'tsx', format: 'esm' })).code); return import(pathToFileURL(out).href) } }
  }
  const LIST = "'use client'\nimport { search } from '../schema'\nexport const list = (v: unknown) => search.parse(v)\n"

  it('takes the schema of the search parameters out of the file', async () => {
    const out = await run(LIST)
    assert.doesNotMatch(out.code, /schema'/); assert.ok(out.code.startsWith("'use client'"))
    const { list } = await out.load()
    assert.deepEqual([list({ q: ' a ', size: '500', status: 'closed' }), list({ size: '0', status: 'x' }), list({})], [{ status: 'closed', size: 100, q: 'a' }, { status: 'open', size: 50 }, { status: 'open', size: 50 }])
    assert.throws(() => list(null), { name: 'ZodError', message: /expected object, received null/ })
  })

  it('keeps zod for a default the source gives as a function', async () => {
    assert.match((await run(LIST, SCHEMA.replace("default('open')", "default(() => 'open')"))).code, /from '..\/schema'/)
  })

  it('writes modules that answer as zodResolver', async () => {
    const forms = {
      a: "z.union([z.object({ required: z.literal(true), name: z.string().trim().min(1).max(100), email: z.email(), note: z.string().max(5).optional() }), z.object({ required: z.literal(false), name: z.string().trim().min(1).max(100), email: z.email().or(z.literal('')), note: z.string().max(5).optional() })])",
      b: "z.object({ votes: z.array(z.object({ id: z.string(), type: z.enum(['yes', 'no']).optional() }).optional()), tags: z.array(z.string().min(2).optional()).min(1).max(3) })",
      c: "z.object({ a: z.union([z.object({ x: z.email().or(z.literal('')) }), z.object({ y: z.number().int() })]), 'k/~': z.string() })",
    }
    const names = { a: 'a union as the whole form', b: 'items that may be missing', c: 'a union in a union' }
    const out = await run(`'use client'\nimport { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\n${Object.entries(forms).map(([k, s]) => `const ${k}S = ${s}\nexport const ${k} = zodResolver(${k}S)\n`).join('')}export const list = 1\n`)
    assert.doesNotMatch(out.code, /from 'zod'|resolvers\/zod/)
    const made = await out.load()
    const theirs = await import('@hookform/resolvers/zod'); const own = (await import('zod')).z
    for (const [k, s] of Object.entries(forms)) {
      const want = theirs.zodResolver(new Function('z', `return ${s}`)(own)); const doc = FORMS[names[k]][1]
      for (let i = 0; i < 1000; i++) { const d = doc(); const options = { fields: {}, criteriaMode: pick(['all', 'firstError']) }; assert.deepEqual(await made[k](d, undefined, options), await want(structuredClone(d), undefined, options)) }
    }
  })

  it('stands beside a form of the same file', async () => {
    const out = await run(`'use client'\nimport { useForm } from 'react-hook-form'\nimport { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\nimport { search } from '../schema'\nconst form = z.object({ mail: z.email().or(z.literal('')) })\nexport const resolver = zodResolver(form)\nexport const list = (v: unknown) => search.parse(v)\nexport const use = () => useForm({ resolver })\n`)
    assert.doesNotMatch(out.code, /from 'zod'|resolvers\/zod|schema'/)
    const { list, resolver } = await out.load()
    assert.deepEqual(list({}), { status: 'open', size: 50 })
    assert.deepEqual((await resolver({ mail: '' }, undefined, { fields: {} })).values, { mail: '' })
    assert.equal((await resolver({ mail: 'x' }, undefined, { fields: {} })).errors.mail.type, 'invalid_format')
  })
})
