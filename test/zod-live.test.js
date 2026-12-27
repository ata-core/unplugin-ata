// A form whose schema is made while the page runs, for messages a call gives
// (`t('key')`): the hook and its useMemo stay, the zod expression becomes the
// list of messages (liveSchema and liveText in src/zod-resolver.js). Each file
// is run as written, with zod, and as compiled, with the same messages.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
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

// What a form of the tests below imports: hooks and builders of other modules.
const OTHERS = {
  'rules/strength.ts': `let asked = 0\nexport function strength (v: string): number { asked++; return new Set(v).size }\nexport const levels: Record<string, number> = { good: 2 }\nexport default levels\n`,
  'rules/password.ts': `import { z } from 'zod'
import { useT as useWords } from '../t'
import levels, { strength } from './strength'
import * as all from './strength'
const LIMITS = { most: 5 } as const
const long = (v: string) => v.length <= LIMITS.most
const strong = (v: string) => strength(v) >= levels.good && long(v) && all.levels.good === 2
export const plain = z.string().max(9).refine(strong, 'weak')
export function usePassword(hint?: string) {
  const { t } = useWords()
  const size = 1
  return z.string().max(9).refine(strong, t('weak', { hint, size }))
}
export const useCode = () => { const { t } = useWords(); return z.string().refine((v) => strong(v), t('code')) }
export const useHeld = () => { const held = z.string(); held.parse(''); return held.min(1) }
export const pick = (t: (k: string) => string, a: boolean) => { if (a) return z.string().min(1, t('a')); return z.string() }
let most = 3
export const more = () => { most++ }
export const useMost = () => { const { t } = useWords(); return z.string().refine((v) => v.length < most, t('most')) }
export const text = (t: (k: string) => string) => { const parsed = z.string().parse(t('x')); return z.string().min(1, parsed) }
export const shadow = (long: string) => z.string().refine((v) => strong(v) && v !== long)
`,
  'rules/index.ts': `export { useCode as useOther, usePassword } from './password'\n`,
  'rules/build.ts': `import { z } from 'zod'
export type Say = (key: string, o: { defaultValue: string }) => string
export function buildEvent(t: Say, most = 3) {
  return z.object({ name: z.string().min(1).max(4, t('long', { defaultValue: 'x' })), at: z.string().optional() }).superRefine((d, ctx) => {
    if (d.name === 'ab' && !d.at) ctx.addIssue({ code: 'custom', path: ['at'], message: t('at', { defaultValue: 'q' }) })
    if (d.name.length > most) ctx.addIssue({ code: 'custom', message: t('whole', { defaultValue: 'q' }) })
  })
}
export const defaults = { name: '', at: '' }
`,
}

describe('a schema made on the page for its messages', () => {
  let dir; let ata; let n = 0
  before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-live-')); ata = await __internal.loadAta(); await fs.writeFile(path.join(dir, 't.ts'), 'export const MAX = 3\nexport const useT = () => ({})\n'); for (const [f, text] of Object.entries(OTHERS)) { await fs.mkdir(path.dirname(path.join(dir, f)), { recursive: true }); await fs.writeFile(path.join(dir, f), text) } })
  after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })
  const compile = (src, file = path.join(dir, 'form.tsx')) => { const kept = []; const out = compileAway(src, file, ata, { zodResolver: true, ir: true, kept, resolveImport: (spec, from) => /^\.\.?\/[a-z/]+$/.test(spec) && existsSync(path.join(path.dirname(from), spec + '.ts')) ? path.join(path.dirname(from), spec + '.ts') : null }); return { code: out && out.code, why: kept.map((k) => k.reason).join('\n') } }
  const load = async (code) => {
    const at = path.join(dir, 'm' + n++); await fs.mkdir(at)
    for (const [f, text] of Object.entries(OTHERS)) { await fs.mkdir(path.dirname(path.join(at, f)), { recursive: true }); await fs.writeFile(path.join(at, f), text) }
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
  it('z.ZodIssueCode.custom reads nothing of zod', async () => {
    const key = "z.object({ k: z.string().superRefine((v, ctx) => { if (v === '') { return } if (v[0] !== '{') { ctx.addIssue({ code: z.ZodIssueCode.custom, message: `no key: z.ZodIssueCode.custom ${v}` }) } }), b: z.string() })"
    const out = await same(`${HEAD}const schema = ${key}\nexport function resolver() { useT(); return zodResolver(schema) }\n`, { k: '{', b: 'x' }, false, [{ k: '', b: 'x' }, { k: 'a', b: 'x' }, { k: 'a' }, { k: 1, b: 1 }])
    assert.match(out, /code: 'custom' {13}/); assert.match(out, /no key: z\.ZodIssueCode\.custom/)
    // A name that is not zod's there.
    assert.equal(compile(`${HEAD}const say = (z: any) => ({ code: z.ZodIssueCode.custom })\nconst schema = ${key}\nexport function resolver() { useT(); say(1); return zodResolver(schema) }\n`).code, null)
  })
  it('a record on a page', async () => {
    await same(`${HEAD}const schema = z.object({ headers: z.record(z.string(), z.string().trim().min(2, 'short')), flags: z.record(z.string(), z.object({ on: z.boolean() })).optional() })\nexport function resolver() { useT(); return zodResolver(schema) }\n`, { headers: { 'x-a': ' abc ' }, flags: { 'a.b': { on: true } } }, false, [{ headers: {} }, { headers: { 'x-a': 'a', b: 'abc', 'c/d': 1 }, flags: { k: { on: 1 }, 'a.b': {} } }, { headers: [] }, { headers: null }, { headers: JSON.parse('{"__proto__":"a","a":"bc"}') }])
  })
  it('a part made by a hook of another module, and a schema made by one', async () => {
    const one = await same(`${HEAD}import { usePassword } from './rules/password'\nfunction useChange() {\n  const { t } = useT()\n  const rule = usePassword('hint')\n  return z.object({ old: z.string().min(1, t('old')), next: rule, again: z.string() }).refine((d) => d.old !== d.next, { path: ['next'], message: t('same') })\n}\nexport function resolver() { const schema = useChange(); return zodResolver(schema) }\n`, { old: 'a', next: 'abc', again: 'x' })
    assert.match(one, /const rule = useAtaF0\('hint'\)/)
    assert.ok(!/rules\/password/.test(one) && /from "\.\/rules\/strength"/.test(one), one)
    await same(`${HEAD}import { useOther, usePassword } from './rules/index'\nexport function resolver() { useT(); const rule = useOther(); return zodResolver(z.object({ a: rule, b: usePassword(), c: z.array(z.string().refine((v) => v !== HEAD)) })) }\nconst HEAD = String('ab')\n`, { a: 'abc', b: 'abc', c: ['x'] })
    const built = await same(`'use client'\nimport { zodResolver } from '@hookform/resolvers/zod'\nimport * as React from 'react'\nimport { useT } from './t'\nimport { buildEvent, defaults } from './rules/build'\nexport function resolver() { const { t } = useT(); const schema = React.useMemo(() => buildEvent(t), [t]); return zodResolver(schema) }\nexport { defaults }\n`, { name: 'abc', at: 'x' }, false, [{ name: 'ab' }, { name: 'abcd', at: '' }, { name: 'abcde' }])
    assert.match(built, /useMemo\(\(\) => __ataF0\(t\), \[t\]\)/)
  })
  it('a function of another module the build cannot copy keeps zod', () => {
    for (const [call, why] of [['useHeld()', /./], ['pick(t, true)', /something else than one zod expression/], ['useMost()', /may change/], ['text(t)', /uses `t`/], ["shadow('x')", /two meanings/]]) {
      const { code, why: said } = compile(`${HEAD}import { ${call.split('(')[0]} } from './rules/password'\nexport function resolver() { const { t } = useT(); const part = ${call}; return zodResolver(z.object({ a: part, b: z.string().min(1, t('b')) })) }\n`)
      assert.equal(code, null, call); assert.match(said, why, call)
    }
    // The part is read a second time, by something else.
    assert.equal(compile(`${HEAD}import { usePassword } from './rules/password'\nexport function resolver() { const part = usePassword(); part.parse('x'); return zodResolver(z.object({ a: part })) }\n`).code, null)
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
  it('a text of the component a field has to hold', async () => {
    const code = await same(`${HEAD}export function resolver(props = { confirm: 'ab', other: 'x' }) {
  const { t } = useT()
  const sure = `+'`${props.confirm}`'+`.toLowerCase()
  const schema = z.object({
    name: z.string().trim().min(1, t('name')).includes(sure, { message: `+'`Type "${sure}" ${MAX}`'+` }),
    b: z.string().includes(props.other).includes('b'), c: z.string().includes(LETTER, `+'`no ${LETTER}`'+`).max(4, `+'`${props.other} long`'+`),
  })
  return zodResolver(schema)
}
const LETTER = 'c'
const MAX = 3
`, { name: 'ab', b: 'xb', c: 'c' }, false, ['xab', 'AB', 'a', ' ab ', '.b'].flatMap((name) => ['bx', 'b', 'x'].map((b) => ({ name, b, c: 'abcde' }))))
    assert.match(code, /__ataM\[\d\]\)/)
  })
  it('a call that chooses between two schemas, and an enum of texts', async () => {
    const CHOICE = `${HEAD}import { usePassword } from './rules/password'
export enum Copy { ONE = 'one', 'all of' = 'all' }
const one = z.object({ a: z.string().min(1), kind: z.enum(Copy) })
const two = one.extend({ b: z.literal(Copy.ONE) })
const pick = (edit: boolean) => zodResolver(edit ? two : one)
export function resolver() { useT(); return pick(EDIT) }
export const first = Copy.ONE
`
    for (const edit of ['true', 'false']) {
      const code = await same(CHOICE.replace('EDIT', edit), { a: 'x', kind: 'one', b: 'one' }, false, [{ a: 'x', kind: 'all', b: 'all' }, { a: 'x', kind: 'ONE' }])
      assert.match(code, /\(edit \? __ataZodResolver\(.*: __ataZodResolver\(/)
    }
    assert.equal(compile(CHOICE.replace('EDIT', 'true').replace('z.literal(Copy.ONE)', 'z.date()')).code, null)
    assert.equal(compile(CHOICE.replace('EDIT', 'true').replace("ONE = 'one'", 'ONE = 1')).code, null)
    // Either of the two refused alone keeps the call as it is, and a second
    // call of the file is compiled by itself.
    const APART = `${HEAD}const good = z.object({ a: z.string().min(1) })
const bad = z.object({ a: z.date() })
export const pick = (edit: boolean) => zodResolver(edit ? FIRST : SECOND)
export function resolver() { useT(); return zodResolver(z.object({ a: z.string().max(2) })) }
`
    for (const [first, second] of [['good', 'bad'], ['bad', 'good']]) {
      const { code } = compile(APART.replace('FIRST', first).replace('SECOND', second))
      assert.match(code, new RegExp(`zodResolver\\(edit \\? ${first} : ${second}\\)`))
      assert.match(code, /__ataZodResolver\(/)
    }
    assert.equal(compile(CHOICE.replace('EDIT', 'true') + 'export const parse = (v: unknown) => two.safeParse(v)\n').code, null)
    // The name is something else where the schema is made.
    assert.equal(compile(`${HEAD}enum Copy { ONE = 'one' }\nexport function resolver(Copy: any) { const s = z.object({ a: z.enum(Copy) }); return zodResolver(s) }\nexport const x = Copy.ONE\n`).code, null)
  })
  it('a name the file declares twice is not taken for the one at its top', () => {
    const top = `const limit = Number(String(3))\nconst check = (v: string) => v.length > limit\nconst report = (v: string, ctx: any) => { if (v.length > limit) ctx.addIssue({ code: 'custom', message: 'x' }) }\n`
    for (const rule of ['refine((v) => v !== name && check(v))', 'refine(check)', 'superRefine(report)']) {
      const at = (params) => `${HEAD}${top}export function resolver(${params}) { const { t } = useT(); return zodResolver(z.object({ a: z.string().min(1, t('a')).${rule} })) }\n`
      assert.ok(compile(at('name: string')).code, rule)
      assert.equal(compile(at('name: string, check: any, report: any')).code, null, rule)
    }
  })
  it('a schema at the top of the file whose refine reads what the build cannot copy', async () => {
    await same(`${HEAD}const limit = Number((globalThis as any).LIMIT || 8)
const schema = z.object({ password: z.string().min(3), confirm: z.string() }).refine((v) => v.password.length >= limit, 'short')
export function resolver() { useT(); return zodResolver(schema) }
`, { password: 'abcdefgh', confirm: 'x' }, false)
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
    for (const s of [z.string().min(2).pipe(z.email()), z.string().pipe(z.coerce.number()), z.string().pipe(z.email()).refine(() => true), z.string().transform((v) => v).pipe(z.string())]) assert.throws(() => planZod(z.object({ a: s })), /pipe/)
  })
})
