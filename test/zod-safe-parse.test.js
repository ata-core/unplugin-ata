// `schema.safeParse(value)` on a zod schema, compiled away
// (src/compile-away.js, src/zod-resolver.js): the file keeps its schema and
// its calls and ships without zod, where it reads what safeParse returns
// only through `success`, `data` and the `code`, `path` and `message` of
// each issue. Every claim here is a comparison with zod's own safeParse.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { z } from 'zod'

import esbuildPlugin from '../src/esbuild.js'
import { planZod, parseRefusal, selfCheck, zodRuntime, ZodRefused } from '../src/zod-resolver.js'
import { __internal } from '../src/core.js'
import { forms, show, clone } from './zod-forms.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const ata = await __internal.loadAta()
const RT = zodRuntime(null, null, null)
// What a file may read of a result: the verdict, the data, and of each
// issue its code, path and message. A path keeps a number apart from a string.
const read = (r) => r.success ? { success: true, data: r.data } : { success: false, issues: r.error.issues.map((i) => ({ code: i.code, path: i.path, message: i.message })) }
const ROOTS = [undefined, null, 'a', 0, NaN, true, [], [{}], new Date(0)]

describe('safeParse compiled away: the plan against zod', () => {
  it('answers as zod.safeParse on generated forms: verdict, data, and each issue with its path', () => {
    const seed = Number(process.env.ZOD_FORMS_SEED) || 1
    let taken = 0; let refused = 0; let answers = 0; let rejected = 0; let indexed = 0; const why = {}
    for (const { schema, docs } of forms(seed, 220)) {
      let plan
      try { plan = planZod(schema) } catch (e) { if (!(e instanceof ZodRefused)) throw e; refused++; continue }
      const no = parseRefusal(plan)
      if (no) { refused++; why[no] = (why[no] || 0) + 1; continue }
      const v = new ata.Validator(plan.json, { richErrors: false })
      let checked
      try { checked = selfCheck(schema, plan, (d) => v.validate(d)) || selfCheck(schema, plan, (d) => v.validate(d), true) } catch (e) { if (!(e instanceof ZodRefused)) throw e; refused++; continue }
      assert.equal(checked, null)
      taken++
      const mine = RT.schema({ validate: (d) => v.validate(d) }, plan.table, plan.paths, plan.refines, plan.fns)
      for (const d of [...docs, ...ROOTS]) {
        const theirs = schema.safeParse(clone(d)); const got = mine.safeParse(clone(d))
        const want = read(theirs)
        assert.equal(show(read(got)), show(want), `on ${show(d)}`)
        if (!want.success) { assert.equal(show(RT.flat(got.error)), show(theirs.error.flatten()), `flatten on ${show(d)}`); assert.equal(show(RT.flat(got.error)), show(z.flattenError(theirs.error))) }
        answers++
        if (!want.success) { rejected++; if (want.issues.some((i) => i.path.some((x) => typeof x === 'number'))) indexed++ }
      }
    }
    if (process.env.ZOD_FORMS_SEED) console.log(`seed ${seed}: ${taken} taken, ${refused} refused, ${answers} answers, ${rejected} rejected, ${indexed} with an index in a path, refusals for safeParse ${JSON.stringify(why)}`)
    assert.ok(taken >= 100, `only ${taken} of 220 forms were taken (${JSON.stringify(why)})`)
    assert.ok(rejected > answers / 2 && rejected < answers, `${rejected} of ${answers} answers were rejections`)
    if (seed === 1) assert.ok(indexed >= 100, `only ${indexed} answers had an index in a path`)
  })
  // A required field with a regex() that no fixed sample passes: the build
  // writes a sample from the pattern, zod decides whether the field takes
  // it, and the plan is then held to zod as any other. A pattern the build
  // cannot write a sample for (a lookahead, a word boundary) is still left
  // as written, with the reason.
  it('a required field with regex(): a sample written from the pattern, and the same answers as zod', async () => {
    const order = z.object({ email: z.email(), items: z.array(z.object({ sku: z.string().regex(/^[A-Z]{3}-[0-9]{4}$/), qty: z.int().min(1).max(99), note: z.string().max(200).optional() })).min(1).max(50), code: z.string().min(8).regex(/^(?:[a-f]|\d){2,}[-_.]x$/), zip: z.string().regex(/^\d{5}(-\d{4})?$/), coupon: z.string().regex(/^[A-Z0-9]{6,12}$/).optional() })
    const plan = planZod(order)
    const v = new ata.Validator(plan.json, { richErrors: false })
    assert.equal(selfCheck(order, plan, (d) => v.validate(d)), null)
    assert.equal(selfCheck(order, plan, (d) => v.validate(d), true), null)
    const mine = RT.schema({ validate: (d) => v.validate(d) }, plan.table, plan.paths, plan.refines, plan.fns)
    const good = { email: 'a@b.co', items: [{ sku: 'ABC-1234', qty: 2 }], code: 'aa00ff_x', zip: '12345' }
    for (const d of [good, { ...good, items: [{ sku: 'abc-1234', qty: 2 }] }, { ...good, zip: '1234' }, { ...good, code: 'zz_x' }, { ...good, coupon: 'abc' }, { ...good, coupon: 'ABCDEF' }, {}, ...ROOTS]) {
      assert.equal(show(read(mine.safeParse(clone(d)))), show(read(order.safeParse(clone(d)))), `on ${show(d)}`)
    }
    // Escapes, a class the fixed characters miss, and nested quantifiers are
    // written; a count or a sample past the bound is not, and ends as before.
    for (const re of [/^A\x42[B-D]\$\u{1F600}x$/u, /^((((((a+)+)+)+)+)+)+$/, /^(ab|cd){2}[\]a]$/]) {
      const s = z.object({ f: z.string().regex(re) })
      const p = planZod(s)
      const w = new ata.Validator(p.json, { richErrors: false })
      assert.equal(selfCheck(s, p, (d) => w.validate(d)), null, String(re))
    }
    for (const re of [/^(?=.*\d)[a-z0-9]{8}$/, /^\bQ[a-z]{3}\b$/, /^a{999999999}$/, /^a{2000}$/, /^(?<n>Q)Z$/]) {
      const s = z.object({ f: z.string().regex(re) })
      const p = planZod(s)
      const w = new ata.Validator(p.json, { richErrors: false })
      assert.throws(() => selfCheck(s, p, (d) => w.validate(d)), (e) => e instanceof ZodRefused && /f: the build has no sample value/.test(e.message), String(re))
    }
  })
  it('flattens an error as zod does, a field named like a method of every object included', () => {
    // The keys come from a refine's path: a field of those names is one zod
    // reads from the prototype of what it is given, and such a schema is
    // kept as written by the build's own check.
    const schema = z.object({ a: z.object({ b: z.string() }), l: z.array(z.string()) }).refine(() => false, 'Whole').refine(() => false, { message: 'Proto', path: ['__proto__'] }).refine(() => false, { message: 'Has', path: ['hasOwnProperty'] }).refine(() => false, { message: 'Str', path: ['toString', 'deeper'] }).refine(() => false, { message: 'Str too', path: ['toString'] })
    const plan = planZod(schema)
    assert.equal(parseRefusal(plan), null)
    const v = new ata.Validator(plan.json, { richErrors: false })
    assert.equal(selfCheck(schema, plan, (d) => v.validate(d), true), null)
    const mine = RT.schema({ validate: (d) => v.validate(d) }, plan.table, plan.paths, plan.refines, plan.fns)
    let seen = 0
    for (const d of [{}, { a: { b: 1 }, l: [1, 'a', 2] }, { a: { b: 'x' }, l: [] }, { a: { b: 'x' }, l: ['a'], extra: 1 }, null]) {
      const want = schema.safeParse(clone(d)); const got = mine.safeParse(clone(d))
      assert.equal(got.success, false)
      const flat = RT.flat(got.error)
      assert.equal(show(flat), show(want.error.flatten()), `on ${show(d)}`)
      assert.deepEqual(Object.keys(flat.fieldErrors), Object.keys(want.error.flatten().fieldErrors))
      if (Object.prototype.hasOwnProperty.call(flat.fieldErrors, '__proto__')) seen++
    }
    assert.ok(seen >= 2)
  })
  it('keeps a schema with a field every object inherits, which zod reads from the prototype', () => {
    for (const schema of [z.object({ toString: z.string() }), z.object({ constructor: z.number().optional(), a: z.string() })]) {
      const plan = planZod(schema)
      const v = new ata.Validator(plan.json, { richErrors: false })
      assert.notEqual(selfCheck(schema, plan, (d) => v.validate(d)) || selfCheck(schema, plan, (d) => v.validate(d), true), null)
    }
  })
  it('refuses a refine whose path the page could not write as zod does', () => {
    const cases = [
      z.object({ a: z.array(z.string()) }).refine(() => false, { path: ['a', 0] }),
      z.object({ a: z.array(z.string()) }).refine(() => false, { path: ['a', '0'] }),
      z.object({ a: z.array(z.string()).refine(() => false, { path: ['x'] }) }),
      z.object({ o: z.object({ l: z.array(z.string()) }).refine(() => false, { path: ['l', 'x'] }) }),
    ]
    for (const schema of cases) assert.notEqual(parseRefusal(planZod(schema)), null)
    for (const schema of [z.object({ a: z.string(), b: z.string() }).refine((v) => v.a === v.b, { path: ['b'] }), z.object({ o: z.object({ a: z.string() }).refine(() => false, { path: ['a', 'deeper'] }) }), z.object({ a: z.array(z.string()).refine(() => false) })]) {
      const plan = planZod(schema)
      assert.equal(parseRefusal(plan), null)
      const v = new ata.Validator(plan.json, { richErrors: false })
      assert.equal(selfCheck(schema, plan, (d) => v.validate(d), true), null)
    }
  })
  it('the build-time check notices a path that is wrong', () => {
    const schema = z.object({ lines: z.array(z.object({ qty: z.int().min(1) })).min(1), name: z.string() })
    const plan = planZod(schema)
    const v = new ata.Validator(plan.json, { richErrors: false })
    const check = () => selfCheck(schema, plan, (d) => v.validate(d), true)
    assert.equal(check(), null)
    for (const breakIt of [() => { delete plan.paths['/lines'].a }, () => { plan.paths['/lines'].o = 9 }, () => { plan.paths[''].k = ['lines'] }, () => { plan.table['#/properties/name/type'].t = { m: 'other' } }]) {
      const keep = JSON.stringify(plan)
      breakIt()
      let said
      try { said = check() } catch (e) { said = String(e) }
      assert.notEqual(said, null, String(breakIt))
      for (const k of Object.keys(plan.paths)) delete plan.paths[k]
      Object.assign(plan, JSON.parse(keep), { fns: plan.fns })
    }
    assert.equal(check(), null)
  })
})

const SIGNUP = `z.strictObject({ email: z.email(), password: z.string().min(8).max(72), age: z.int().min(13).optional(), tags: z.array(z.string().min(2)).max(3).optional(), terms: z.literal(true) })`
const DOCS = [
  { email: 'a@b.co', password: 'longenough', terms: true }, { email: 'a@b.co', password: 'longenough', terms: true, age: 13, tags: ['ab', 'cd'] },
  { email: 'no', password: 'a', terms: false, age: 12.5, tags: ['a', 'bc', 5] }, { email: 'a@b.co', password: 'longenough', terms: true, extra: 1, more: undefined },
  { tags: ['ab', 'cd', 'ef', 'gh'] }, {}, null, undefined, 'a', [], 7,
]

describe('safeParse compiled away: a build', () => {
  let dir
  before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-safe-parse-')) })
  after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })
  let n = 0
  const build = async (source, others = {}, options = {}) => {
    const esbuild = await import('esbuild')
    // A folder a build: the scan for a zod locale reads the whole project.
    const root = path.join(dir, 'b' + n++)
    await fs.mkdir(root, { recursive: true })
    for (const [name, text] of Object.entries(others)) await fs.writeFile(path.join(root, name), text)
    await fs.writeFile(path.join(root, 'page.ts'), source)
    const out = path.join(root, 'dist', 'page.out.mjs')
    const kept = []
    const logger = { info: (m) => kept.push(m), warn: (m) => kept.push(m) }
    await esbuild.build({ absWorkingDir: root, entryPoints: ['page.ts'], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', plugins: [esbuildPlugin({ verify: false, logger, ...options })] })
    return { text: await fs.readFile(out, 'utf8'), mod: await import(pathToFileURL(out).href), log: kept }
  }
  // The same page with zod, bundled without the plugin.
  const zodOf = async (source, others = {}) => {
    const esbuild = await import('esbuild')
    const root = path.join(dir, 'z' + n++)
    await fs.mkdir(root, { recursive: true })
    for (const [name, text] of Object.entries(others)) await fs.writeFile(path.join(root, name), text)
    await fs.writeFile(path.join(root, 'page.ts'), source)
    const out = path.join(root, 'dist', 'page.out.mjs')
    await esbuild.build({ absWorkingDir: root, entryPoints: ['page.ts'], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' })
    return { text: await fs.readFile(out, 'utf8'), mod: await import(pathToFileURL(out).href) }
  }
  const HAS_ZOD = /ZodError|_zod\b/
  const real = (src) => new Function('z', `return ${src}`)(z)
  const sameAs = (check, schema, docs = DOCS) => { for (const d of docs) assert.equal(show(check(clone(d))), show(read(schema.safeParse(clone(d)))), `on ${show(d)}`) }
  const READ = `(d: unknown) => { const r = schema.safeParse(d); return r.success ? { success: true, data: r.data } : { success: false, issues: r.error.issues.map((i) => ({ code: i.code, path: i.path, message: i.message })) } }`

  it('replaces a schema of the file, takes zod out of the bundle, and answers as zod', async () => {
    const { text, mod, log } = await build(`import { z } from 'zod'\nconst schema = ${SIGNUP}\ntype Signup = z.infer<typeof schema>\nexport const check = ${READ}\nexport const ok = (d: unknown): d is Signup => schema.safeParse(d).success\n`)
    assert.match(text, /__ataZSchema/)
    assert.doesNotMatch(text, HAS_ZOD, 'zod is still in the bundle')
    assert.doesNotMatch(text, /__ataZodResolver|@hookform/, 'the resolver came with it')
    sameAs(mod.check, real(SIGNUP))
    for (const d of DOCS) assert.equal(mod.ok(clone(d)), real(SIGNUP).safeParse(clone(d)).success)
    assert.ok(log.some((l) => /safeParse: 1 of 1 zod schema compiled at build time/.test(l)), log.join('\n'))
  })
  it('checks scalar and array roots and returns the same data and issues as zod', async () => {
    for (const src of [
      'z.string().trim().min(2).max(5)', 'z.email()', 'z.boolean()', 'z.enum(["x", "y"])',
      'z.literal(42)', 'z.number().int().positive()', 'z.array(z.int()).min(1).max(2)',
      'z.array(z.strictObject({ name: z.string().trim().min(2) }))',
    ]) {
      const { text, log, mod } = await build(`import { z } from 'zod'\nconst schema = ${src}\nexport const check = ${READ}\n`)
      assert.doesNotMatch(text, HAS_ZOD, src + '\n' + log.join('\n'))
      sameAs(mod.check, real(src), [...ROOTS, 'a@b.co', 'x', '  abc  ', '\u{1F600}', -1, 1, 42, Infinity, 1.5, [1], [null], [1, 2, 3], [{ name: ' ab ' }], [{ name: '', extra: true }]])
    }
  })
  it('omits issue tables for success alone only when the check decides the verdict', async () => {
    const buildCheck = (src) => build(`import { z } from 'zod'\nconst schema = ${src}\nexport const check = (d: unknown) => { const { success } = schema.safeParse(d); return success }\n`)
    for (const src of ['z.email()', 'z.object({ name: z.string().min(2) })']) {
      const { text, mod } = await buildCheck(src)
      assert.doesNotMatch(text, HAS_ZOD)
      assert.doesNotMatch(text, /__ataZIssues|invalid_type|too_small/)
      for (const d of [...ROOTS, 'a@b.co', { name: 'ab' }, { name: '' }]) assert.equal(mod.check(d), real(src).safeParse(d).success)
    }
    for (const src of ['z.strictObject({ name: z.string() })', 'z.object({ name: z.string().trim().min(2) })', 'z.object({ name: z.unknown() })', 'z.object({ name: z.string().refine((v) => v !== "x") })']) {
      const { text, mod } = await buildCheck(src)
      assert.doesNotMatch(text, HAS_ZOD)
      for (const d of [{}, { name: 'x' }, { name: '  ' }, { name: 'abc', other: 1 }]) assert.equal(mod.check(d), real(src).safeParse(d).success, src)
    }
  })
  it('refuses what Number() throws on, as zod does', async () => {
    for (const src of ['z.coerce.number()', 'z.object({ a: z.coerce.number() })']) {
      const { text, mod } = await build(`import { z } from 'zod'\nconst schema = ${src}\nexport const check = (d: unknown) => schema.safeParse(d).success\n`)
      assert.doesNotMatch(text, HAS_ZOD)
      for (const v of [Symbol.iterator, Object.create(null), 10n, '7', 'x', [], [3], undefined]) for (const d of [v, { a: v }]) assert.equal(mod.check(d), real(src).safeParse(d).success)
    }
  })
  it('follows a result through names, patterns and loops', async () => {
    const SRC = `z.object({ name: z.string().min(2, 'Too short'), n: z.number().int().optional() })`
    const { text, mod } = await build(`import { z } from 'zod'
const schema = ${SRC}
export const a = (d: unknown) => { const { success, data, error } = schema.safeParse(d); if (success) return { success, data }; const issues = []; for (const { code, path, message } of error.issues) issues.push({ code, path, message }); return { success, issues } }
export const b = (d: unknown) => { const parsed = schema.safeParse(d); if (!parsed.success) { const first = parsed.error.issues[0]; return first ? first.path.join('.') + ': ' + first.message : '' } return parsed.data.name }
export const c = (d: unknown) => { const r = schema.safeParse(d); const e = r.error; return e ? e.issues.filter((i) => i.code !== 'custom').map((i) => i.message).length : 0 }
export const d = (x: unknown) => schema.safeParse(x).error?.issues.length ?? 0
`)
    assert.doesNotMatch(text, HAS_ZOD, 'zod is still in the bundle')
    const schema = real(SRC)
    const docs = [{ name: 'ab' }, { name: 'a', n: 1.5 }, { n: 'x' }, null, {}]
    sameAs(mod.a, schema, docs)
    for (const d of docs) {
      const r = schema.safeParse(clone(d))
      assert.equal(mod.b(clone(d)), r.success ? r.data.name : r.error.issues[0].path.join('.') + ': ' + r.error.issues[0].message)
      assert.equal(mod.c(clone(d)), r.success ? 0 : r.error.issues.length)
      assert.equal(mod.d(clone(d)), r.success ? 0 : r.error.issues.length)
    }
  })
  it('reads a schema declared in a function, one made of other constants, and one imported from a module of the project', async () => {
    const { text, mod } = await build(`import { z } from 'zod'
import { schema, type Signup } from './schemas'
const min = 2
const name = z.string().min(min)
export const check = ${READ}
export function inside (d: unknown) { const local = z.object({ name, on: z.boolean() }); const r = local.safeParse(d); return r.success ? r.data : r.error.issues.map((i) => i.path.join('/') + ' ' + i.code) }
export type { Signup }
`, { 'schemas.ts': `import { z } from 'zod'\nexport const schema = ${SIGNUP}\nexport type Signup = z.infer<typeof schema>\n` })
    assert.equal((text.match(/= \/\* @__PURE__ \*\/ __ataZSchema\(|= __ataZSchema\(/g) || []).length, 2, text.slice(0, 400))
    assert.doesNotMatch(text, HAS_ZOD, 'zod is still in the bundle')
    sameAs(mod.check, real(SIGNUP))
    const local = z.object({ name: z.string().min(2), on: z.boolean() })
    for (const d of [{ name: 'ab', on: true, x: 1 }, { name: 'a' }, null]) { const r = local.safeParse(clone(d)); assert.equal(show(mod.inside(clone(d))), show(r.success ? r.data : r.error.issues.map((i) => i.path.join('/') + ' ' + i.code))) }
  })
  it('rewrites error.flatten() and z.flattenError(error), and leaves zod for a mapper or another helper', async () => {
    const SRC = `z.object({ name: z.string().min(2, 'Too short'), age: z.int().optional() }).refine((v) => v.name !== 'root', 'Not root')`
    const { text, mod } = await build(`import { z } from 'zod'
const schema = ${SRC}
export const a = (d: unknown) => { const r = schema.safeParse(d); if (!r.success) return { errors: r.error.flatten().fieldErrors }; return { data: r.data } }
export const b = (d: unknown) => { const r = schema.safeParse(d); return r.success ? null : z.flattenError(r.error) }
export const c = (d: unknown) => { const { success, error } = schema.safeParse(d); if (success) return null; const flat = error.flatten(); return [flat.formErrors, Object.keys(flat.fieldErrors)] }
export const e = (d: unknown) => schema.safeParse(d).error?.issues.map((i) => i.message) ?? []
`)
    assert.doesNotMatch(text, HAS_ZOD, 'zod is still in the bundle')
    assert.match(text, /__ataZFlat/)
    const schema = real(SRC)
    for (const d of [{ name: 'ab' }, { name: 'a', age: 1.5 }, { name: 'root' }, {}, null]) {
      const r = schema.safeParse(clone(d))
      assert.equal(show(mod.a(clone(d))), show(r.success ? { data: r.data } : { errors: r.error.flatten().fieldErrors }), `a on ${show(d)}`)
      assert.equal(show(mod.b(clone(d))), show(r.success ? null : z.flattenError(r.error)), `b on ${show(d)}`)
      assert.equal(show(mod.c(clone(d))), show(r.success ? null : [r.error.flatten().formErrors, Object.keys(r.error.flatten().fieldErrors)]), `c on ${show(d)}`)
    }
    const none = await build(`import { z } from 'zod'\nconst schema = z.object({ a: z.string() })\nexport const f = (d: unknown) => schema.safeParse(d).success\n`)
    assert.doesNotMatch(none.text, /__ataZFlat/)
    for (const use of [`r.error.flatten((i) => i.code)`, `z.flattenError(r.error, (i) => i.code)`, `z.treeifyError(r.error)`, `z.prettifyError(r.error)`, `r.error.format()`, `other.flattenError(r.error)`]) {
      const kept = await build(`import { z } from 'zod'\nconst other = { flattenError: (e: unknown) => e }\nconst schema = z.object({ a: z.string() })\nexport const f = (d: unknown) => { const r = schema.safeParse(d); return r.success ? null : ${use} }\n`)
      assert.match(kept.text, HAS_ZOD, use)
      assert.doesNotMatch(kept.text, /__ataZSchema/, use)
    }
  })
  it('compiles a schema a resolver and a safeParse both use', async () => {
    const SRC = `z.object({ email: z.email(), age: z.int().optional() })`
    const { text, mod } = await build(`import { z } from 'zod'\nimport { zodResolver } from '@hookform/resolvers/zod'\nconst schema = ${SRC}\nexport const resolver = zodResolver(schema)\nexport const check = ${READ}\n`)
    assert.match(text, /__ataZodResolver/); assert.match(text, /__ataZSchema/)
    assert.doesNotMatch(text, HAS_ZOD, 'zod is still in the bundle')
    sameAs(mod.check, real(SRC), [{ email: 'a@b.co' }, { email: 'x', age: 1.5 }, {}])
  })
  it('leaves zod where the result is used in a way the build does not follow, and says why', async () => {
    const uses = [
      `export const f = (d: unknown) => schema.safeParse(d)`,
      `export const f = (d: unknown) => { const r = schema.safeParse(d); return r }`,
      `export const f = (d: unknown) => { const r = schema.safeParse(d); return r.success ? null : r.error }`,
      `export const f = (d: unknown) => { const r = schema.safeParse(d); return r.success ? null : r.error.issues }`,
      `export const f = (d: unknown) => { const r = schema.safeParse(d); return r.success ? null : r.error.message }`,
      `export const f = (d: unknown) => { const r = schema.safeParse(d); return r.success ? null : z.treeifyError(r.error) }`,
      `export const f = (d: unknown) => { const r = schema.safeParse(d); return r.success ? null : r.error.issues.map((i) => i) }`,
      `export const f = (d: unknown) => { const r = schema.safeParse(d); return r.success ? null : r.error.issues.map((i) => i.input) }`,
      `export const f = (d: unknown) => { const r = schema.safeParse(d); return r.success ? null : r.error.issues.map((i) => (i as any).expected) }`,
      `export const f = (d: unknown) => { const r = schema.safeParse(d); return r.success ? null : JSON.stringify(r.error.issues[0]) }`,
      `export const f = (d: unknown) => { const r = schema.safeParse(d); return r.success ? null : r.error.issues.map(({ code, ...rest }) => rest) }`,
      `export const f = (d: unknown) => { let r = schema.safeParse(d); return r.success }`,
      `export const f = (d: unknown) => { const r = schema.safeParse(d); return r['success'] }`,
      `export const f = (d: unknown) => { const r = schema.safeParse(d); log(r); return r.success }\nconst log = (x: unknown) => x`,
      `export const f = (d: unknown) => schema.safeParse(d).success\nexport const g = (d: unknown) => schema.parse(d)`,
      `export const f = (d: unknown) => schema.safeParse(d).success\nexport const g = schema`,
      `export const f = (d: unknown) => schema.safeParse(d).success\nexport const g = schema.shape`,
      `export const f = (d: unknown) => schema.safeParse(d, {}).success`,
      `export const f = async (d: unknown) => (await schema.safeParseAsync(d)).success`,
    ]
    for (const use of uses) {
      const { text, log } = await build(`import { z } from 'zod'\nconst schema = z.object({ a: z.string() })\n${use}\n`)
      assert.match(text, HAS_ZOD, `zod left the bundle for: ${use}`)
      assert.doesNotMatch(text, /__ataZSchema/, use)
      if (/safeParse\(d[,)]/.test(use)) assert.ok(log.some((l) => /left as written: page\.ts:\d+ schema\.safeParse\(\): /.test(l)), `${use}\n${log.join('\n')}`)
    }
  })
  it('leaves zod where the schema is not carried, is exported, or the application sets zod\'s messages', async () => {
    const READ1 = `export const f = (d: unknown) => schema.safeParse(d).success`
    for (const [src, others, why] of [
      [`import { z } from 'zod'\nconst schema = z.object({ a: z.union([z.string(), z.number()]) })\n${READ1}\n`, {}, /a union is not carried for safeParse/],
      [`import { z } from 'zod'\nconst schema = z.string().optional()\n${READ1}\n`, {}, /the schema is not an object/],
      [`import { z } from 'zod'\nexport const schema = z.object({ a: z.string() })\n${READ1}\n`, {}, /is exported/],
      [`import { z } from 'zod'\nconst schema = z.object({ l: z.array(z.string()) }).refine(() => true, { path: ['l', 0] })\n${READ1}\n`, {}, /a refine whose path names an index/],
      [`import { z } from 'zod'\nconst schema = z.object({ a: z.string() })\n${READ1}\n`, { 'setup.ts': `import { z } from 'zod'\nz.config(z.locales.fr())\n` }, null],
    ]) {
      const { text, log } = await build(src, others)
      assert.match(text, HAS_ZOD, src)
      assert.doesNotMatch(text, /__ataZSchema/, src)
      if (why) assert.ok(log.some((l) => /left as written: page\.ts:\d+ schema\.safeParse\(\)/.test(l) && why.test(l)), `${src}\n${log.join('\n')}`)
    }
    const off = await build(`import { z } from 'zod'\nconst schema = z.object({ a: z.string() })\n${READ1}\n`, {}, { zodSafeParse: false })
    assert.match(off.text, HAS_ZOD)
  })
  it('says nothing of a safeParse that is not a zod schema of the project', async () => {
    const { text, log } = await build(`import { thing } from './thing'\nexport const f = (d: unknown) => thing.safeParse(d).success\nimport { z } from 'zod'\nexport const s = z.string()\nconst own = { safeParse: (d: unknown) => ({ success: true, data: d }) }\nexport const g = (d: unknown) => own.safeParse(d).success\n`, { 'thing.ts': `export const thing = { safeParse: (d: unknown) => ({ success: d === 1 }) }\n` })
    assert.doesNotMatch(text, /__ataZSchema/)
    assert.ok(!log.some((l) => /safeParse/.test(l)), log.join('\n'))
  })
  it('compiles a refine whose only TypeScript is a cast, an annotation or `!`, and answers as zod', async () => {
    // Record is a type here, not a read: the refine is carried, the
    // TypeScript cut from its text.
    const SRC = `z.object({ items: z.array(z.object({ role: z.string(), parts: z.array(z.string()).optional() })).refine((data: Array<{ role: string }>): boolean => !data.some((m) => Array.isArray((m as Record<string, unknown>).parts!)), 'No parts') })`
    const { text, mod, log } = await build(`import { z } from 'zod'\nconst schema = ${SRC}\nexport const check = ${READ}\n`)
    assert.match(text, /__ataZSchema/)
    assert.doesNotMatch(text, HAS_ZOD, 'zod is still in the bundle')
    assert.ok(log.some((l) => /safeParse: 1 of 1 zod schema compiled/.test(l)), log.join('\n'))
    const schema = new Function('z', `return ${SRC.replace(/: Array<\{ role: string \}>\): boolean/, ')').replace(' as Record<string, unknown>', '').replace('parts!', 'parts')}`)(z)
    const docs = [{ items: [{ role: 'a' }] }, { items: [{ role: 'a', parts: [] }] }, { items: [{ role: 'a' }, { role: 'b', parts: ['x'] }] }, { items: [{ role: 'a', parts: 1 }] }, {}]
    assert.deepEqual(docs.map((d) => schema.safeParse(clone(d)).success), [true, false, false, false, false], 'the refine decides some of these')
    sameAs(mod.check, schema, docs)
  })
  it('compiles a refine that calls zod, hands it the file\'s zod, and says zod stays', async () => {
    const REFINE = `(value) => value.startsWith('@') ? value.length > 3 : ZOD.email().safeParse(value).success`
    const SENDERS = ['a@b.co', 'nope', '@ab.c', '@a', 'x@y']
    const expect = (schema) => SENDERS.map((s) => schema.safeParse({ sender: s }).success)
    // In the file, with no other use of zod left once it is compiled.
    const SRC = `z.object({ sender: z.string().refine(${REFINE.replace('ZOD', 'z')}, 'Enter a sender') })`
    const one = await build(`import { z } from 'zod'\nconst schema = ${SRC}\nexport const check = ${READ}\n`)
    assert.match(one.text, /__ataZSchema/)
    assert.ok(one.log.some((l) => /safeParse: 1 of 1 zod schema compiled/.test(l)), one.log.join('\n'))
    assert.ok(one.log.some((l) => /zod stays in page\.ts: a compiled refine there calls zod/.test(l)), one.log.join('\n'))
    const schema = real(SRC)
    assert.deepEqual(expect(schema), [true, false, true, false, false], 'the zod call inside the refine decides some of these')
    sameAs(one.mod.check, schema, SENDERS.map((sender) => ({ sender })).concat([{}, { sender: 1 }]))
    // A part imported from a module that names zod otherwise.
    const two = await build(`import { z } from 'zod'\nimport { sender } from './filter'\nconst schema = z.object({ sender })\nexport const check = ${READ}\n`, { 'filter.ts': `import * as zod from 'zod'\nexport const sender = zod.string().refine(${REFINE.replace('ZOD', 'zod')}, 'Enter a sender')\n` })
    assert.match(two.text, /__ataZSchema/)
    assert.ok(two.log.some((l) => /zod stays in page\.ts/.test(l)), two.log.join('\n'))
    sameAs(two.mod.check, schema, SENDERS.map((sender) => ({ sender })).concat([{}, null]))
    // A file with no import of zod has none to hand the refine: refused.
    const three = await build(`import { form } from './filter'\nexport const f = (d: unknown) => form.safeParse(d).success\n`, { 'filter.ts': `import * as zod from 'zod'\nexport const form = zod.object({ sender: zod.string().refine(${REFINE.replace('ZOD', 'zod')}) })\n` })
    assert.doesNotMatch(three.text, /__ataZSchema/)
    assert.ok(three.log.some((l) => /form\.safeParse\(\): a refine calls zod \(`zod`\), and this file has no import of zod to hand it/.test(l)), three.log.join('\n'))
  })
  // What a refine reads of its module goes with it: constants, functions and
  // what those read, from the file or from a module it imports them from.
  const page = (head, fn) => `import { z } from 'zod'\n${head}\nconst schema = z.object({ a: z.string().refine(${fn}) })\nexport const f = ${READ}\n`
  const AS = ['', 'a', 'ab', 'abc', 'abcd', 'root', 'admin', 'A1', '2024-01-01', null, 5].map((a) => ({ a }))
  it('carries a refine with the constants and functions it reads', async () => {
    for (const [decl, fn, others] of [
      ['const LIMIT = 3', '(v) => v.length < LIMIT'],
      ['function short (v: string): boolean { return v.length < 3 }', '(v) => short(v)'],
      ['const short = (v: string) => v.length < 3', 'short'],
      ['const limit: unknown = 3', '(v) => v.length < (limit as number)'],
      ['const LIMIT = 3', '(v, lim = LIMIT) => v.length < 3'],
      ['const z2 = { ok: (v: string) => v.length < 3 }', '(v) => z2.ok(v)'],
      ['const DAY = 24 * 60\nconst WEEK = 7 * DAY\nconst far = (n: number) => n < WEEK\nfunction ok (v: string) { return far(v.length) && !banned.has(v) }\nconst more = [\'admin\']\nconst banned = new Set<string>([\'root\', ...more])', 'ok'],
      ['const even = (n: number): boolean => n === 0 || odd(n - 1)\nconst odd = (n: number): boolean => n !== 0 && even(n - 1)', '(v) => even(v.length)'],
      ["import { banned, ok as fine } from './rules'", '(v) => fine(v) && !banned.includes(v as never)', { 'rules.ts': "export { banned } from './list'\nimport { MAX } from './list'\nconst own = /^[a-z]+$/\nexport function ok (v: string) { return own.test(v) && v.length < MAX }\n", 'list.ts': "export const banned = ['root', 'admin'] as const\nexport const MAX = 5\n" }],
    ]) {
      const { text, mod, log } = await build(page(decl, fn), others)
      assert.match(text, /__ataZSchema\(/, `${decl}\n${log.join('\n')}`)
      assert.doesNotMatch(text, HAS_ZOD, decl)
      const real = await zodOf(page(decl, fn), others)
      assert.doesNotMatch(real.text, /__ataZSchema\(/)
      for (const d of AS) assert.equal(show(mod.f(clone(d))), show(real.mod.f(clone(d))), `${decl} on ${show(d)}`)
    }
  })
  it('refuses a refine that reads something the page could see otherwise', async () => {
    for (const [decl, fn, why, others] of [
      ['let LIMIT = 3', '(v) => v.length < LIMIT', /reads `LIMIT` from outside/],
      ['const LIMIT = Date.now()', '(v) => v.length < LIMIT', /reads `LIMIT` from outside/],
      ['const LIMIT = Math.random()', '(v) => v.length < LIMIT', /reads `LIMIT` from outside/],
      ['const c = { n: 3 }\nexport const more = () => { c.n++ }', '(v) => v.length < c.n', /changes after declaring/],
      ['const list = [\'a\']\nexport const more = (v: string) => list.push(v)', '(v) => list.includes(v)', /changes after declaring/],
      ['const list = [\'a\']\nexport const more = (g: any) => g(list)', '(v) => list.includes(v)', /other code could change/],
      ['const o = { list: [\'a\'] }\nconst same = o.list\nsame.push(\'ab\')', '(v) => o.list.includes(v)', /other code could change/],
      ['export const list = [\'a\']', '(v) => list.includes(v)', /other code could change/],
      ['const re = /a/g', '(v) => re.test(v)', /keeps a position/],
      ['const fmt = async (v: string) => v', '(v) => !!fmt(v)', /async function/],
      ['const URL = { ok: (v: string) => v === \'a\' }', '(v) => URL.ok(v)', /global name/],
      ['const say = () => t', '(v) => v === say()', /reads `t` from outside/],
      ["import { ok } from './l'", 'ok', /from outside/, { 'l.ts': "export let MAX = 2\nexport const other = () => { const MAX = 99; return MAX }\nexport const ok = (v: string) => v.length < MAX\n" }],
      ["import { ok } from './l'", 'ok', /from outside|not found/, { 'm.ts': 'export default 2\n', 'l.ts': "import MAX from './m'\nexport const other = () => { const MAX = 99; return MAX }\nexport const ok = (v: string) => v.length < MAX\n" }],
      ["import { list } from './l'", '(v) => list.includes(v)', /other code could change/, { 'l.ts': "export const list = ['a']\n" }],
    ]) {
      const { text, log } = await build(page(decl, fn), others)
      assert.doesNotMatch(text, /__ataZSchema\(/, decl)
      assert.ok(log.some((l) => why.test(l)), `${decl}\n${log.join('\n')}`)
    }
  })
  it('hands a refine after url() what zod hands it', async () => {
    const http = "(v) => { seen(v); try { const { protocol } = new URL(v); return protocol === 'http:' || protocol === 'https:' } catch { return false } }"
    const src = (u) => `import { z } from 'zod'\nconst seen = (v: string) => v\nconst own = (v: string) => v === v.trim() && !v.includes('\\n')\nconst schema = z.object({ a: ${u}.refine(${http}, { message: 'http only' }).refine(own, 'untrimmed') }).refine((o) => o.a.length < 30, 'long')\nexport const f = ${READ}\n`
    for (const u of ['z.string().url()', 'z.url()', "z.string().min(3, 'short').url({ message: 'no', abort: true })"]) {
      const { text, mod, log } = await build(src(u))
      assert.match(text, /__ataZSchema\(/, log.join('\n')); assert.doesNotMatch(text, HAS_ZOD)
      const real = await zodOf(src(u))
      for (const a of ['https://a.co', ' https://a.co ', 'https://a\n.co', 'file:///x', ' ftp://a.co\t', 'x', ' x ', '', 'https://a.co/' + 'b'.repeat(30), ' ' + 'x'.repeat(29), ' https://a.co/' + 'b'.repeat(17), 5, null, undefined]) assert.equal(show(mod.f({ a })), show(real.mod.f({ a })), `${u} on ${show(a)}`)
    }
  })
  it('reads a schema made by a function of the project', async () => {
    const src = `import { z } from 'zod'\nconst file = <T extends string>(provider: T) => z.object({ provider: z.literal(provider), url: z.string().min(2) })\nfunction named (n: number) { const s = z.string().max(n); return s }\nconst schema = file('a').extend({ a: named(3).refine((v) => v !== 'ab') })\nexport const f = ${READ}\n`
    const { text, mod, log } = await build(src)
    assert.match(text, /__ataZSchema\(/, log.join('\n')); assert.doesNotMatch(text, HAS_ZOD)
    const real = await zodOf(src)
    for (const d of [{ provider: 'a', url: 'xx', a: 'a' }, { provider: 'b', url: 'x', a: 'abcd' }, { provider: 'a', url: 'xx', a: 'ab' }, {}, null]) assert.equal(show(mod.f(clone(d))), show(real.mod.f(clone(d))))
    // A refine that reads the function's own parameter is a closure.
    const own = await build(`import { z } from 'zod'\nconst under = (n: number) => z.string().refine((v) => v.length < n)\nconst schema = z.object({ a: under(3) })\nexport const f = ${READ}\n`)
    assert.doesNotMatch(own.text, /__ataZSchema\(/); assert.ok(own.log.some((l) => /reads `n` from outside/.test(l)), own.log.join('\n'))
  })
  it('refuses a cast that would change what a refine says once it is cut', async () => {
    // A cast at the end of a line, then a line that opens with a
    // parenthesis: two statements in TypeScript, a call once the cast is
    // cut. Here that would turn zod's rejection into an acceptance.
    const src = `import { z } from 'zod'\nconst schema = z.object({ a: z.string().refine((v) => {\n  const pick = String as unknown\n  (v)\n  return typeof pick !== 'function'\n}) })\nexport const f = (d: unknown) => schema.safeParse(d).success\n`
    const { text, mod, log } = await build(src)
    assert.doesNotMatch(text, /__ataZSchema/)
    assert.ok(log.some((l) => /schema\.safeParse\(\): the schema has TypeScript syntax in a refine the build does not take out/.test(l)), log.join('\n'))
    assert.equal(mod.f({ a: 'x' }), false, 'zod rejects it')
  })
})
