// A form whose schema is made while the page runs, for messages a call gives
// (`t('key')`): the hook and its useMemo stay, the zod expression becomes the
// list of messages (liveSchema and liveText in src/zod-resolver.js). Each file
// is run as written, with zod, and as compiled, with the same messages.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { z } from 'zod'

import { compileAway } from '../src/compile-away.js'
import { planZod, selfCheck } from '../src/zod-resolver.js'
import { __internal } from '../src/core.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const HEAD = `'use client'\nimport { zodResolver } from '@hookform/resolvers/zod'\nimport * as React from 'react'\nimport { z } from 'zod'\nimport { useT } from './t'\n`
const LOGIN = `${HEAD}function useLogin() {
  const { t } = useT()
  return React.useMemo(() => {
    return z.object({
      identifier: z.string().trim().pipe(z.email(t('validEmail', { defaultValue: 'x' as string }))),
      password: z.string().optional(),
    })
  }, [t])
}
export function resolver() { const schema = useLogin(); return zodResolver(schema) }
`
const RULES = `${HEAD}import { MAX } from './t'
const useRules = () => {
  const { t } = useT()
  return z.object({
    name: z.string({ error: t('text') }).min(2, { message: t('short') }).max(5, t('long', { max: MAX })).regex(/^a/, t('a')),
    kind: z.enum(['x', 'y'], { error: t('kind') }),
    n: z.number({ message: t('number') }).int(t('int')).min(1, t('one')),
    tags: z.array(z.string().min(1, t('tag'))).min(1, t('some')).max(MAX, t('many')),
    a: z.string(), b: z.string(),
  }).refine((d) => d.a === d.b, { path: ['b'], message: t('same') }).refine((d) => d.a !== 'no', t('no'))
}
export function resolver() { const rules = useRules(); return zodResolver(rules) }
`
const INLINE = `${HEAD}export function resolver() {
  const { t } = useT()
  const schema = z.object({ code: z.string().length(3, t('three')).refine((v) => v !== 'abc', { error: t('abc') }) })
  return zodResolver(schema)
}
`
const POOL = [undefined, null, '', ' ', 'a', 'ab', 'abc', 'abcdefg', 'a@b.co', ' a@b.co ', 'x', 0, 0.5, 1, 3, NaN, true, [], [''], ['a'], ['a', 'b', 'c', 'd'], ['', '', '', '', 1], {}]

describe('a schema made on the page for its messages', () => {
  let dir; let ata; let n = 0
  before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-live-')); ata = await __internal.loadAta(); await fs.writeFile(path.join(dir, 't.ts'), 'export const MAX = 3\n') })
  after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })
  const compile = (src, file = path.join(dir, 'form.tsx')) => { const kept = []; const out = compileAway(src, file, ata, { zodResolver: true, ir: true, kept, resolveImport: (spec, from) => spec === './t' ? path.join(path.dirname(from), 't.ts') : null }); return { code: out && out.code, why: kept.map((k) => k.reason).join('\n') } }
  const load = async (code) => {
    const at = path.join(dir, 'm' + n++); await fs.mkdir(at)
    await fs.writeFile(path.join(at, 'form.tsx'), code)
    await fs.writeFile(path.join(at, 't.ts'), `export const MAX = 3\nexport const useT = () => ({ t: (globalThis as any).__say })\n`)
    await fs.writeFile(path.join(at, 'react.js'), `export const useMemo = (f) => f()\nexport const createContext = () => ({})\nexport default { useMemo, createContext }\n`)
    await build({ entryPoints: [path.join(at, 'form.tsx')], bundle: true, format: 'esm', platform: 'browser', outfile: path.join(at, 'o.mjs'), logLevel: 'silent', alias: { react: path.join(at, 'react.js') } })
    return import(pathToFileURL(path.join(at, 'o.mjs')).href)
  }
  const options = { fields: {}, shouldUseNativeValidation: false }
  const same = async (src, base, says = true, more = []) => {
    const { code, why } = compile(src)
    assert.ok(code, why)
    assert.ok(!/from 'zod'|hookform.resolvers.zod/.test(code), code.split('\n').filter((l) => /zod'/.test(l)).join('\n'))
    const [zod, ours] = [await load(src), await load(code)]
    const docs = [base, {}, ...more]
    for (const k of Object.keys(base)) for (const v of POOL) docs.push({ ...base, [k]: v })
    for (let i = 0; i < 80; i++) docs.push(Object.fromEntries(Object.keys(base).map((k, j) => [k, POOL[(i * (j + 3) + j * j) % POOL.length]])))
    let refused = 0
    for (const say of [(k, o) => `${k}${o ? JSON.stringify(o) : ''}`, () => '', () => undefined, (k) => k.length % 2 ? '' : k + '"\u2028`${1}']) {
      globalThis.__say = say
      const [a, b] = [zod.resolver(), ours.resolver()]
      for (const criteriaMode of ['firstError', 'all']) for (const d of docs) {
        const want = await a(structuredClone(d), undefined, { ...options, criteriaMode })
        if (Object.keys(want.errors).length) refused++
        assert.deepEqual(await b(structuredClone(d), undefined, { ...options, criteriaMode }), want, JSON.stringify(d))
      }
    }
    assert.ok(refused > 50)
    if (!says) return code
    // Another language: the resolver of the next render says it.
    const wrong = Object.fromEntries(Object.keys(base).map((k) => [k, 'zz'])); const seen = []
    for (const lang of ['en', 'tr']) { globalThis.__say = (k) => lang + k; seen.push(JSON.stringify((await ours.resolver()(wrong, undefined, options)).errors)) }
    assert.ok(seen[0].includes('"en') && seen[1].includes('"tr') && seen[1] === seen[0].replaceAll('"en', '"tr'))
    return code
  }

  it('a login form with useMemo and a trimmed email', async () => {
    const code = await same(LOGIN, { identifier: 'a@b.co', password: 'x' })
    assert.match(code, /React\.useMemo\(\(\) => \{\s+return \[t\('validEmail', \{ defaultValue: 'x' as string \}\)\]\s+\}, \[t\]\)/)
  })
  it('messages of every kind of rule, and an import only a rule and a message read', async () => {
    assert.match(await same(RULES, { name: 'abc', kind: 'x', n: 2, tags: ['a'], a: 'q', b: 'q' }), /import \{ MAX \} from '\.\/t'/)
  })
  it('a constant of the component, and the expression in the call itself', async () => {
    await same(INLINE, { code: 'xyz' })
    await same(INLINE.replace('const schema = ', '').replace(/z\.object[^\n]*\n  return zodResolver\(schema\)/, (m) => `return zodResolver(${m.split('\n')[0]})`), { code: 'xyz' })
  })

  it('leaves the call where the schema or a value of it is not known', () => {
    const left = (src, why) => { const r = compile(src); assert.equal(r.code, null); assert.match(r.why, why) }
    // The schema goes somewhere else too, or comes out of a choice.
    left(LOGIN.replace('return zodResolver(schema)', 'schema.parse({}); return zodResolver(schema)'), /./)
    left(LOGIN.replace('function useLogin', 'export function useLogin'), /./)
    left(LOGIN.replace('const { t } = useT()\n', 'const { t } = useT()\n  if (!t) return z.object({})\n'), /./)
    left(LOGIN + 'export const other = () => useLogin()\n', /./)
    left(LOGIN.replace("import * as React from 'react'", "import * as React from './react'"), /./)
    // A call that gives more than a message.
    left(INLINE.replace("length(3, t('three'))", "length(t('three'))"), /./)
    left(INLINE.replace(/string\(\).length\(3.*?\}\)/, "enum(['a', 'b'], t('k')).or(z.literal(t('three')))"), /./)
    left(INLINE.replace(/string\(\).length\(3.*?\}\)/, "literal(t('three'))"), /more than a message/)
    left(INLINE.replace("t('three')", 'three'), /`three`/)
    // A function of the file may give zod a function to call for the message.
    left(INLINE.replace("t('three')", "{ error: errorFor('three') }") + 'const errorFor = (k) => () => k\n', /./)
    left(INLINE.replace("t('three')", "{ error: useT('three') }"), /./)
    // A hook of another module.
    left(LOGIN.replace('z.string().optional()', 'useRule()').replace('import { useT }', 'import { useRule, useT }'), /./)
  })

  it('a refine that reads a value of the component stays where it is written', async () => {
    const CONFIRM = `${HEAD}const useDelete = (email: string) => {
  const { t } = useT()
  return z.object({
    email: z.email().refine((v) => v.toLowerCase() === email.toLowerCase(), { message: t('match') }),
    note: z.string().min(1, t('note')).refine((v: string) => { if (v === 'x') return false; return !v.includes(email as string) }),
    site: z.url().refine((v) => v !== email && v.startsWith('https:')),
  }).refine((d) => d.note !== d.email || d.note === email, { path: ['note'], error: t('same') })
}
export function resolver() { const schema = useDelete('A@b.co'); return zodResolver(schema) }
`
    const code = await same(CONFIRM, { email: 'a@b.co', note: 'ab', site: ' https://a.b/ ' })
    assert.match(code, /=> v\.toLowerCase\(\) === email\.toLowerCase\(\)/)
  })
  const EVENT = `z.object({
    name: z.string().min(1).max(255), max: z.string().optional(), kind: z.enum(['', 'here', 'link']), at: z.string().optional(), url: z.url(),
    tags: z.array(z.string()).superRefine((l, c) => { l.forEach((x: string, i) => { if (x === 'a') c.addIssue({ code: 'custom', path: [i], message: 'tag ' + i }) }) }),
  }).superRefine((data, ctx) => {
    if (data.max) { const n = Number(data.max); if (!Number.isInteger(n) || n <= 0) ctx.addIssue({ path: ['max'], code: 'custom', message: SAY('max') }) }
    if (data.kind === 'here') { if (!data.at?.trim()) { ctx.addIssue({ path: ['at'], code: 'custom', message: SAY('at') }); return } } else if (data.kind === 'link') {
      try { new URL(data.at as string) } catch { ctx.addIssue({ path: ['at', 'x/y'], message: SAY('url') }); ctx.addIssue({ code: 'custom', message: SAY('whole') }) }
    }
  })`
  const EVENT_DOC = { name: 'n', max: '3', kind: 'x', at: 'q', url: ' https://a.b ', tags: ['b'] }
  const superDocs = [['here', '', 'x'], ['here', 'a', '1'], ['link', 'x', '-1'], ['link', 'https://a.b', '0'], ['', undefined, '']].flatMap(([kind, at, max]) => [['a', 'b', 'a'], ['b'], [1, 'a'], 'x'].flatMap((tags) => ['https://a.b', 'zz', undefined].map((url) => ({ name: 'n', max, kind, at, url, tags }))))
  it('superRefine reports its issues where zod puts them', async () => {
    await same(`${HEAD}const useEvent = () => { const { t } = useT(); return ${EVENT.replaceAll('SAY', 't')} }\nexport function resolver() { const schema = useEvent(); return zodResolver(schema) }\n`, EVENT_DOC, false, superDocs)
    await same(`${HEAD}const SAY = (k: string) => k === 'whole' ? '' : 'say ' + k\nconst schema = ${EVENT}\nexport function resolver() { useT(); return zodResolver(schema) }\n`, EVENT_DOC, false, superDocs)
    await same(`${HEAD}const schema = z.object({ u: z.url().superRefine((v, ctx) => { if (v.length > 9) ctx.addIssue(v) }).or(z.literal('')), b: z.string() })\nexport function resolver() { useT(); return zodResolver(schema) }\n`.replace('ctx.addIssue(v)', "ctx.addIssue({ message: v })"), { u: ' https://a.bc ', b: 'x' }, false, [{ u: ' https://a.bcdef\t ', b: 'x' }, { u: 'https:/ab', b: 'x' }])
  })
  it('a superRefine that does more with its context keeps zod', () => {
    for (const body of ["ctx.addIssue({ code: 'custom', message: 'x', fatal: true })", "ctx.addIssue({ code: 'too_small', minimum: 1 })", 'ctx.issues.push({})', "ctx.addIssue('x')", 'report(ctx)', 'const c = ctx', 'return v === name', "Promise.resolve().then(async () => ctx.addIssue({ message: 'x' }))", 'ctx.addIssue({ ...v })', "ctx['addIssue']({ message: 'x' })"]) {
      const { code, why } = compile(`${HEAD}export function resolver(name: string, report: any) { const { t } = useT(); return zodResolver(z.object({ a: z.string().min(1, t('a')).superRefine((v: any, ctx) => { ${body} }) })) }\n`)
      assert.equal(code, null, body); assert.match(why, /superRefine/, body)
    }
    for (const fn of ["async (v, ctx) => { ctx.addIssue({ message: 'x' }) }", "(v, ctx) => ctx.addIssue({ message: 'x' })", "(v, { addIssue }) => { addIssue({ message: 'x' }) }"]) assert.equal(compile(`${HEAD}export function resolver() { const { t } = useT(); return zodResolver(z.object({ a: z.string().superRefine(${fn}) })) }\n`).code, null, fn)
  })
  it('a function that could give a promise keeps zod', () => {
    for (const fn of ['(v) => check(v)', 'async (v) => v === name', '(v) => v !== name && check(v)', '(v) => { if (v) return name; return check(v) }', '(v) => v ? check(v) : true', '(v) => name || v === \'a\'', 'function* (v) { yield name }', 'check']) {
      const { code, why } = compile(`${HEAD}export function resolver(name: string, check: any) { const { t } = useT(); return zodResolver(z.object({ a: z.string().refine(${fn}, t('a')) })) }\n`)
      assert.equal(code, null, fn); assert.ok(why, fn)
    }
  })
  it('a field none of the build\'s values passes is held to zod with written answers', async () => {
    await same(`${HEAD}const sum = (k: string) => { let n = 0; for (const c of k) n += c.charCodeAt(0); return n }
const key = (k: string) => { const p = k.split('-'); return p.length === 3 && sum(p[0]) === +p[2] }
export function resolver() { useT(); return zodResolver(z.object({ key: z.string().trim().min(1).refine(key, { error: 'Invalid key' }), b: z.string() })) }
`, { key: 'ab-x-195', b: 'a' }, false)
  })
  it('text piped into a second string schema', () => {
    const check = (s) => { const p = planZod(s); const v = new ata.Validator(p.json, { richErrors: false }); assert.equal(selfCheck(s, p, (d) => v.validate(d)), null) }
    check(z.object({ a: z.string().trim().pipe(z.email('M')), b: z.string().toLowerCase().pipe(z.string().min(3).max(5)).optional() }))
    check(z.object({ a: z.string().pipe(z.string().trim().length(2).refine((v) => v !== 'ab')).nullable() }))
    for (const s of [z.string().min(2).pipe(z.email()), z.string().pipe(z.coerce.number()), z.string().pipe(z.email()).refine(() => true), z.string().transform((v) => v)]) assert.throws(() => planZod(z.object({ a: s })), /pipe/)
  })
})
