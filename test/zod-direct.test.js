// A form of plain fields handed straight to useForm is written as one
// function per field (src/zod-direct.js). Each form here is built as a page
// with and without the plugin, and the two resolvers are asked the same.
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import unplugin from '../src/esbuild.js'

const here = path.dirname(fileURLToPath(import.meta.url))
let dir; let n = 0
// Bytes, gzipped, with the packages a page imports left outside.
const [LOGIN, ACCOUNT, TAGS] = [480, 615, 1060]
before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-direct-')) })
after(async () => { await fs.rm(dir, { recursive: true, force: true }) })

const HEAD = "import { useForm } from 'react-hook-form'\nimport { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\n"
// useForm hands back what it was given; the resolvers read the real package.
const stub = { name: 'stub', setup (b) { b.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'react' })); b.onLoad({ filter: /.*/, namespace: 'react' }, () => ({ contents: 'export const useMemo = (f) => f()' })); b.onResolve({ filter: /^react-hook-form$/ }, () => ({ path: 'stub', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const useForm = (o) => o.resolver; export const createFormControl = useForm; export { appendErrors } from "react-hook-form/real"' })) } }
async function pages (text, files = {}) {
  const root = path.join(dir, String(n++))
  await fs.mkdir(root); await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}')
  for (const [k, t] of Object.entries({ ...files, 'form.js': text })) await fs.writeFile(path.join(root, k), t)
  const make = async (as, plugins) => {
    const outfile = path.join(root, 'dist', as + '.mjs')
    await build({ entryPoints: [path.join(root, 'form.js')], outfile, bundle: true, format: 'esm', platform: 'browser', absWorkingDir: root, logLevel: 'silent', alias: {}, external: ['@hookform/resolvers', '@hookform/resolvers/*', 'zod', 'react-hook-form/real'], plugins: [...plugins, stub] })
    const out = (await fs.readFile(outfile, 'utf8')).replaceAll('react-hook-form/real', 'react-hook-form'); await fs.writeFile(outfile, out)
    return { text: out, f: (await import(pathToFileURL(outfile).href)).f }
  }
  return { zod: await make('zod', []), ata: await make('ata', [unplugin({ report: false })]) }
}
// The order of the names is compared too: a page may show the first error.
const show = (x) => JSON.stringify(x, (k, v) => v === undefined ? '\u0000undefined' : typeof v === 'number' && !Number.isFinite(v) ? '\u0000' + v : typeof v === 'bigint' || typeof v === 'symbol' || typeof v === 'function' ? '\u0000' + String(v) : v)
const same = async (zod, ata, docs, keys, label) => {
  let passed = 0; let turn = 0
  for (const d of docs) {
    const t = turn++
    const fields = Object.fromEntries(keys.filter((_, i) => (i + t) % 5).map((k, i) => [k, [{}, { ref: { name: k } }, { ref: { name: k }, refs: [{ name: 'first' }, { name: 'second' }] }][(i + t) % 3]]))
    const o = { criteriaMode: 'firstError', shouldUseNativeValidation: false, names: keys, fields }
    const [want, got] = [await zod(d, undefined, o), await ata(d, undefined, o)]
    assert.equal(show({ values: got.values, errors: got.errors }), show({ values: want.values, errors: want.errors }), `${label} on ${show(d)}`)
    if (Object.keys(want.errors).length === 0) { passed++; assert.equal(Object.getPrototypeOf(got.values), Object.getPrototypeOf(want.values)) }
  }
  return passed
}

const WRONG = [undefined, null, '', ' ', 'a', 'ab', 'abc', 'Abc1', 'x-y', 'a@b.co', 'a@b..co', '.a@b.co', '\u{1f600}', '\u{1f600}\u{1f600}', '\u{1f600}'.repeat(4), 'x'.repeat(9), '123456', 'line\nbreak', 0, -0, 1, 7, 0.5, -3, 2 ** 60, -(2 ** 60), NaN, Infinity, -Infinity, 10n, '7', ' a@b.co ', ' ABCD ', Object.create(null, { length: { value: 2 } }), true, false, [], ['a', 'b', 'c'], {}, { length: 1 }, new Date(0), new Map(), Object.create(null), () => 1, Symbol.iterator]
const LEAVES = [
  ['z.string()', 'x'], ["z.string().min(2)", 'abc'], ["z.string('Text, please').min(1, 'Required').max(8, 'Too long')", 'abc'], ["z.string().length(6, 'Six digits')", '123456'],
  ['z.email()', 'a@b.co'], ["z.string().min(5, 'Short').email('Not an address')", 'a@b.co'], ["z.string().regex(/^[a-z]+$/, 'Letters')", 'abc'], ['z.string().regex(/[A-Z]/).regex(/[0-9]/)', 'Abc1'], ['z.uuid()', '123e4567-e89b-42d3-a456-426614174000'],
  ["z.string().startsWith('x')", 'x-y'], ["z.string().endsWith('y', 'Ends in y')", 'x-y'], ["z.string().includes('-')", 'x-y'], ["z.string().min(1, 'A \\u2028 and a \"quote\" and ${x}')", 'x'],
  ['z.number()', 1], ['z.number().min(1).max(10)', 7], ["z.number('A number').int('Whole').positive()", 7], ['z.int()', 7], ['z.number().gt(0).lt(8)', 7], ['z.number().min(5).int()', 7], ["z.number().int().min(18, 'Adults')", 20],
  ['z.string().trim()', ' x '], ["z.string().trim().min(1, 'Required')", ' x '], ['z.string().min(2).trim()', ' x'], ['z.string().trim().toLowerCase().min(2).max(4)', ' ABC'], ['z.string().max(4).toUpperCase()', 'abc'], ["z.string().trim().pipe(z.email('Not an address'))", ' a@b.co '],
  ['z.coerce.number()', '7'], ["z.coerce.number('A number').int('Whole').min(1)", '7'], ['z.coerce.number().max(5)', null],
  ['z.boolean()', true], ["z.boolean('Choose')", false], ['z.literal(true)', true], ["z.literal(7, 'Seven')", 7], ["z.enum(['a', 'ab', 'abc'])", 'ab'], ["z.enum(['a', 'b'], 'Choose one')", 'a'], ["z.literal(['x', 2])", 2],
]
const WRAPS = ['', '', '', '.optional()', '.nullable()', '.nullish()', '.nullable().optional()']

describe('a form of plain fields', () => {
  let seed = 11; const int = (k) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 8) % k }
  const NAMES = ['email', 'password', 'name', 'age', 'a', 'firstName', 'x1', '$b', '_c', 'plan']
  const list = Array.from({ length: 120 }, (_, i) => {
    const fields = {}
    // Every kind once by itself, then mixed.
    if (i < LEAVES.length) fields.only = [...LEAVES[i], '']
    else for (let k = 1 + int(5); k > 0; k--) fields[NAMES[int(NAMES.length)]] = [...LEAVES[int(LEAVES.length)], WRAPS[int(WRAPS.length)]]
    return fields
  })
  it('answers as zodResolver does', async () => {
    const text = HEAD + list.map((f, i) => `const s${i} = z.object({ ${Object.entries(f).map(([k, [src, , w]]) => `${k}: ${src}${w}`).join(', ')} })\n`).join('') + `export const f = [${list.map((_, i) => `() => useForm({ mode: 'onBlur', resolver: zodResolver(s${i}), defaultValues: {} })`).join(',\n')}]\n`
    const { zod, ata } = await pages(text)
    assert.ok(!/from "zod"|hookform/.test(ata.text), 'nothing of zod or its resolver is left')
    assert.equal(ata.text.split(/__ataZForm\(\{/).length - 1, list.length)
    for (const [i, f] of list.entries()) {
      const good = Object.fromEntries(Object.entries(f).map(([k, [, v]]) => [k, v])); const keys = Object.keys(f)
      const docs = [good, {}, { extra: 1, ...good }, undefined, null, 'a', 5, [], [good], new Date(0), new Map(), Object.assign(Object.create({ plan: 'a' }), good), Object.assign(Object.create(null), good), JSON.parse('{"__proto__":{"email":"a@b.co"}}')]
      for (const k of keys) { const { [k]: _, ...rest } = good; docs.push(rest); for (const v of WRONG) docs.push({ ...good, [k]: v }) }
      for (let j = 0; j < 20 && keys.length > 1; j++) docs.push(Object.fromEntries(keys.filter(() => int(5)).map((k) => [k, int(2) ? good[k] : WRONG[int(WRONG.length)]])))
      assert.ok(await same(zod.f[i](), ata.f[i](), docs, keys, JSON.stringify(f)) > 0, 'a document passes')
    }
  })
})

describe('what keeps the other form', () => {
  const S = 'const s = z.object({ code: z.string().min(2) })\n'
  const REST = {
    'criteriaMode': "useForm({ resolver: zodResolver(s), criteriaMode: 'all' })",
    'native validation': 'useForm({ shouldUseNativeValidation: true, resolver: zodResolver(s) })',
    'a name in quotes': "useForm({ resolver: zodResolver(s), 'criteriaMode': 'all' })",
    'options spread in': 'useForm({ ...more, resolver: zodResolver(s) })',
    'a computed name': "useForm({ resolver: zodResolver(s), [more.x]: 'all' })",
    'a control made elsewhere': 'useForm({ resolver: zodResolver(s), formControl: more })',
    'a second argument': 'useForm({ resolver: zodResolver(s) }, more)',
    'another function': 'hook({ resolver: zodResolver(s) })',
    'an object of its own': '(() => { const o = { resolver: zodResolver(s) }; o.criteriaMode = "all"; return useForm(o) })()',
    'the resolver kept': '(() => { const r = zodResolver(s); return useForm({ resolver: r }) })()',
  }
  for (const [name, call] of Object.entries(REST)) {
    it(name, async () => {
      const { zod, ata } = await pages(`${HEAD}${S}const more = {}\nconst hook = (o) => o.resolver\nexport const f = () => ${call}\n`)
      assert.ok(!/from "zod"/.test(ata.text) && !ata.text.includes('__ataZForm'), 'compiled, in the other form')
      for (const o of [{ criteriaMode: 'all', fields: {} }, { fields: {}, names: ['code.0'] }]) for (const d of [{}, { code: 'a' }, { code: 'ab' }, { code: [] }]) assert.deepEqual(await ata.f()(d, undefined, o), await zod.f()(d, undefined, o))
    })
  }
  for (const own of ['isFinite', 'Number', 'Object']) {
    it(`a file with a ${own} of its own`, async () => {
      const { zod, ata } = await pages(`${HEAD}const s = z.object({ n: z.number() })\nconst ${own} = () => false\nexport const mine = ${own}\nexport const f = () => useForm({ resolver: zodResolver(s) })\n`)
      assert.ok(!ata.text.includes('__ataZForm'))
      for (const d of [{}, { n: 1 }, { n: 'a' }]) assert.deepEqual(await ata.f()(d, undefined, { fields: {} }), await zod.f()(d, undefined, { fields: {} }))
    })
  }
  for (const own of ['isFinite', 'Number', 'Object']) {
    it(`a component with a ${own} of its own, and translated messages`, async () => {
      const { zod, ata } = await pages(`${HEAD}import { useT } from './t.js'\nexport const f = () => { const t = useT(); const ${own} = () => false; const s = z.object({ n: z.number(t('n')), a: z.string() }); return [useForm({ resolver: zodResolver(s) }), ${own}][0] }\n`, { 't.js': 'export const useT = () => (k) => k\n' })
      for (const d of [{}, { n: 1, a: '' }, { n: NaN, a: 1 }, { n: 'a', a: [] }, { n: 1, a: new Map() }]) assert.deepEqual(await ata.f()(d, undefined, { fields: {} }), await zod.f()(d, undefined, { fields: {} }))
    })
  }
  const FIELDS = { 'a strict object': 'z.strictObject({ b: z.string() })', 'a refine on an array': 'z.array(z.string()).refine((v) => v.length !== 1)', 'a refine that stops the rest': "z.string().refine((v) => v !== 'a', { abort: true }).min(2)", 'a superRefine': "z.string().superRefine((v, c) => { if (v === 'a') c.addIssue({ code: 'custom', message: 'No' }) })", 'any()': 'z.any()', 'a pattern the platform can be slow on': 'z.string().regex(/^(a|aa)+$/)' }
  for (const [name, field] of Object.entries(FIELDS)) {
    it(name, async () => {
      const { zod, ata } = await pages(`${HEAD}const more = { x: 'a' }\nconst s = z.object({ a: ${field} })\nexport const f = () => useForm({ resolver: zodResolver(s) })\n`)
      assert.ok(!ata.text.includes('__ataZForm'))
      for (const d of [{}, { a: 'a' }, { a: 'aa' }, { a: { b: 'x' } }, { a: ['x'] }, { a: ' ' }]) assert.deepEqual(await ata.f()(d, undefined, { fields: {} }), await zod.f()(d, undefined, { fields: {} }))
    })
  }
})

// Arrays and objects: each error under its path, placed by toNestErrors.
describe('a form with arrays and objects in it', () => {
  let seed = 5; const int = (k) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 8) % k }
  const pick = (l) => l[int(l.length)]
  const AFTER = ['', '', '', '.optional()', '.nullable()', '.nullish()']
  // [source, a value it takes]
  const make = (depth, held = false) => {
    const kind = depth === 0 ? 2 : int(4)
    if (kind === 0) { const [s, v] = make(depth - 1, true); const [rules, n] = pick([['', 1], ['.min(1)', 1], [".min(2, 'Two')", 2], ['.max(2)', 2], ['.length(2)', 2], ['.nonempty()', 1]]); return [`z.array(${s})${rules}${pick(AFTER)}`, Array(n).fill(v)] }
    if (kind === 1) { const l = ['a', 'name', 'b1'].slice(0, 1 + int(3)).map((k) => [k, make(depth - 1)]); return [`z.object({ ${l.map(([k, [s]]) => `${k}: ${s}`).join(', ')} })${pick(AFTER)}`, Object.fromEntries(l.map(([k, [, v]]) => [k, v]))] }
    const [s, v] = pick(LEAVES); return [s + (!held && typeof v === 'string' && int(6) === 0 && !/trim|Case|coerce/.test(s) ? `.default(${JSON.stringify(v)})` : pick(AFTER)), v]
  }
  // Every place of a value given something else, and taken away.
  const wrong = (v) => {
    const out = [...[undefined, null, '', 'a', 7, NaN, true, [], [''], ['a', 'b', 'c'], {}, [{}], [[]], [undefined, 'x']]]
    if (Array.isArray(v)) v.forEach((x, i) => wrong(x).forEach((y) => out.push(v.map((z, j) => j === i ? y : z)))); else if (v && typeof v === 'object') for (const k in v) for (const y of wrong(v[k])) out.push({ ...v, [k]: y })
    return out
  }
  const FORMS = [
    ['z.array(z.string())', ['a']], ["z.array(z.string().min(1, 'Empty')).min(1, 'Some').max(3)", ['a']], ['z.array(z.string().trim().min(2))', [' ab ']], ["z.array(z.enum(['a', 'b'])).default([])", ['a']], ['z.array(z.string().refine((v) => v > "b", "Later"))', ['c']],
    ["z.object({ city: z.string().min(1, 'City'), zip: z.string().trim().length(5) })", { city: 'x', zip: ' 12345' }], ['z.array(z.object({ key: z.string().min(1), value: z.coerce.number() })).max(2)', [{ key: 'a', value: '1' }]], ["z.array(z.array(z.string()), 'A list')", [['a']]], ["z.object({ a: z.boolean().default(false), b: z.string().default('x') }, 'An address').optional()", { a: true, b: '' }],
  ]
  for (let i = 0; i < 60; i++) { let m; do m = make(1 + int(3)); while (!/array|object/.test(m[0])); FORMS.push(m) }
  const list = FORMS.map(([src, v], i) => [[`x: ${src}`, `y: z.string().min(1)${i % 7 ? '' : ".default('y')"}`], { x: v, y: 'y' }])
  it('answers as zodResolver does', async () => {
    const text = HEAD + list.map(([f], i) => `const s${i} = z.object({ ${f.join(', ')} })${i % 5 ? '' : ".refine((v) => v.y !== 'no', { path: ['y'], message: 'No' })"}\n`).join('') + `export const f = [${list.map((_, i) => `() => useForm({ resolver: zodResolver(s${i}) })`).join(',\n')}]\n`
    const { zod, ata } = await pages(text)
    assert.ok(!/from "zod"|resolvers.zod/.test(ata.text), 'nothing of zod or its resolver is left')
    // The rest keep the other form: a number that is not whole stops zod before
    // it asks an array for two items, and a refine is handed a rewritten text.
    const small = ata.text.match(/= \/\* @__PURE__ \*\/ __ataZForm\(/g).length
    assert.ok(small >= 55 && small < list.length, `${small} of ${list.length}`)
    for (const [i, [src, good]] of list.entries()) {
      const docs = [good, {}, null, ...wrong(good.x).map((x) => ({ ...good, x })), { ...good, y: 'no' }, { x: {}, y: 'no' }, { x: good.x, y: '' }]
      for (const names of [['x', 'y'], ['x.0', 'x.0.a', 'x.a.0', 'x.name.1', 'y'], ['x.city', 'y']]) assert.ok(await same(zod.f[i](), ata.f[i](), docs, names, src.join(', ')) > 0, src.join(', '))
    }
  })
  it('an item left out of a list', async () => {
    const { zod, ata } = await pages(`${HEAD}const s = z.object({ x: z.array(z.string().min(2).optional()).max(3), y: z.array(z.object({ a: z.boolean().optional() })) })\nexport const f = () => useForm({ resolver: zodResolver(s) })\n`)
    assert.ok(ata.text.includes('__ataZForm'))
    const holes = [new Array(2), [undefined], [, 'ab'], ['a', , 'ab'], new Array(4)] // eslint-disable-line no-sparse-arrays
    for (const x of holes) for (const y of [[], [{}], new Array(1), [{ a: undefined }, , { a: 1 }]]) { // eslint-disable-line no-sparse-arrays
      const [want, got] = [await zod.f()({ x, y }, undefined, { fields: {} }), await ata.f()({ x, y }, undefined, { fields: {} })]
      assert.deepStrictEqual(got.errors, want.errors); assert.deepStrictEqual(got.values, want.values)
    }
  })
  it('a name registered inside a plain field', async () => {
    const { zod, ata } = await pages(`${HEAD}const s = z.object({ code: z.string().min(2), a: z.string() })\nexport const f = () => [useForm({ resolver: zodResolver(s) }), 'code.0'][0]\n`)
    assert.ok(ata.text.includes('__ataZForm') && ata.text.includes('__ataZPut'))
    for (const names of [['code'], ['code.0', 'a']]) await same(zod.f(), ata.f(), [{}, { code: 'a' }, { code: 'ab', a: '' }, { code: [] }], names, 'code')
  })
})

// Each refine writes down what it is asked: zod asks one of a value its other
// checks refused too, and one of the form where every field has its type.
describe('refines', () => {
  const ask = (name, yes) => `(v) => { Math.asked && Math.asked.push(['${name}', JSON.stringify(v)]); return ${yes} }`
  const FORMS = {
    'the two passwords': [`z.object({ password: z.string().min(3, 'Short'), confirm: z.string() }).refine(${ask('same', 'v.password === v.confirm')}, { path: ['confirm'], message: 'Not the same' })`, { password: 'abcd', confirm: 'abcd' }],
    'on the form, without a place or a message': [`z.object({ a: z.string().trim(), n: z.number().int().max(5) }).refine(${ask('one', 'v.a.length > v.n')}).refine(${ask('two', "v.a !== 'no'")}, { path: ['elsewhere'], message: 'Never' })`, { a: ' abc ', n: 2 }],
    'on fields': [`z.object({ a: z.string().trim().min(2, 'Short').refine(${ask('a', "!v.includes('x')")}, 'No x').max(5).refine(${ask('b', "v !== 'no'")}), n: z.number().int().min(1).refine(${ask('c', 'v % 2')}, 'Odd').optional(), b: z.boolean().optional() })`, { a: 'abc', n: 3 }],
    'on a number given as text, and on null': [`z.object({ n: z.coerce.number().refine(${ask('n', 'v > 1')}, 'More'), s: z.string().refine(${ask('s', "v > 'b'")}).nullable() })`, { n: '3', s: 'c' }],
  }
  for (const [name, [src, good]] of Object.entries(FORMS)) {
    it(name, async () => {
      const { zod, ata } = await pages(`${HEAD}const s = ${src}\nexport const f = () => useForm({ resolver: zodResolver(s) })\n`)
      assert.ok(ata.text.includes('__ataZForm') && !/from "zod"/.test(ata.text))
      const keys = Object.keys(good); const docs = [good, {}, null, { ...good, extra: 1 }]
      for (const k of keys) for (const v of [...WRONG, 'x', 'no', 'axb', 'toolong', 2, 3, 2.5, 1.5]) docs.push({ ...good, [k]: v })
      for (const v of ['', 'ab', 'no', 'x', 7, null]) for (const w of ['', 'ab', 'no', 1.5, 9]) docs.push({ [keys[0]]: v, [keys[1]]: w })
      assert.ok(await same(zod.f(), ata.f(), docs, keys, name) > 0)
      const logs = []
      for (const m of [zod, ata]) { Math.asked = []; await same(m.f(), m.f(), docs, keys, name); logs.push(Math.asked); delete Math.asked }
      assert.ok(logs[0].length > 10); assert.deepEqual(logs[1], logs[0])
    })
  }
  it('a refine that reads a constant of the file', async () => {
    const { zod, ata } = await pages(`${HEAD}const TAKEN = ['root', 'admin']\nconst s = z.object({ a: z.string().refine((v) => !TAKEN.includes(v), 'Taken') })\nexport const f = () => useForm({ resolver: zodResolver(s) })\n`)
    assert.ok(ata.text.includes('__ataZForm'))
    await same(zod.f(), ata.f(), ['root', 'a', 5, undefined].map((a) => ({ a })), ['a'], 'a constant')
  })
  it('an int check after another, with a refine on the form', async () => {
    const { zod, ata } = await pages(`${HEAD}const s = z.object({ n: z.number().min(5).int() }).refine((v) => v.n === 7, 'Seven')\nexport const f = () => useForm({ resolver: zodResolver(s) })\n`)
    for (const n of [1, 1.5, 5.5, 6, 7]) assert.deepEqual(await ata.f()({ n }, undefined, { fields: {} }), await zod.f()({ n }, undefined, { fields: {} }))
  })
})

// A schema made while the page runs, for messages a call gives: the list of
// them stays in the component, and the form reads it.
describe('translated messages', () => {
  const FORMS = {
    'a message for every check': ["z.object({ a: z.string(t('text')).min(2, t('short')).max(5, { message: t('long') }), b: z.email({ error: t('mail') }), c: z.enum(['x', 'y'], t('kind')), n: z.number({ message: t('number') }).int(t('whole')).min(1, t('least')), d: z.string().min(1, t('d')).optional(), e: z.boolean(t('yes')) })", { a: 'abc', b: 'a@b.co', c: 'x', n: 2, e: true }],
    'a message of the field its checks fall back to': ["z.object({ a: z.string(t('text')).min(2).max(4, t('long')), b: z.literal(true, t('terms')), c: z.string().trim().min(1, t('c')).toLowerCase() })", { a: 'abc', b: true, c: ' C ' }],
    'the two passwords': ["z.object({ password: z.string().min(3, t('short')), confirm: z.string().min(1, 'Again') }).refine((v) => v.password === v.confirm, { path: ['confirm'], message: t('same') })", { password: 'abcd', confirm: 'abcd' }],
    'a refine that reads the component': ["z.object({ a: z.string().refine((v) => v === name, t('name')), b: z.string().min(2) })", { a: 'abc', b: 'ab' }],
    'a number given as text': ["z.object({ n: z.coerce.number().min(3, t('least')), m: z.coerce.number(t('number')).optional() })", { n: '7', m: '1' }],
  }
  const WORDS = [(k) => k, () => '', () => undefined, (k) => k.length % 2 ? '' : k + '"\u2028`${1}'] // eslint-disable-line no-template-curly-in-string
  for (const [name, [src, good]] of Object.entries(FORMS)) {
    for (const [as, page] of Object.entries({ 'in a useMemo': `const use = (name) => { const t = useT(); return useMemo(() => ${src}, [t, name]) }\nexport const f = () => { const schema = use('abc'); return useForm({ resolver: zodResolver(schema) }) }`, 'in the component': `export const f = () => { const t = useT(); const name = 'abc'; const schema = ${src}; return useForm({ resolver: zodResolver(schema), mode: 'onBlur' }) }` })) {
      it(`${name}, ${as}`, async () => {
        const { zod, ata } = await pages(`${HEAD}import { useT } from './t.js'\nimport { useMemo } from 'react'\n${page}\n`, { 't.js': 'export const useT = () => Math.say\n' })
        assert.ok(ata.text.includes('__ataZForm') && !/from "zod"|hookform/.test(ata.text), ata.text)
        const keys = Object.keys(good); const docs = [good, {}, null, [], { ...good, extra: 1 }]
        for (const k of keys) for (const v of WRONG) docs.push({ ...good, [k]: v })
        for (const say of WORDS) { Math.say = say; assert.ok(await same(zod.f(), ata.f(), docs, keys, name) > 0) }
        // Another language: what the next render hands over is said.
        const seen = ['en', 'tr'].map((lang) => { Math.say = (k) => `${lang} ${k}`; return ata.f() })
        const said = []
        for (const f of seen) said.push(JSON.stringify((await f(Object.fromEntries(keys.map((k) => [k, ''])), undefined, { fields: {} })).errors))
        assert.ok(said[0].includes('"en ') && said[1] === said[0].replaceAll('"en ', '"tr ')); delete Math.say
      })
    }
  }
})

// Rules whose refusal stops zod, where the documents of the build are not
// refused by them: what a form says must not depend on the build noticing.
describe('what stops zod', () => {
  const NO_X = ".refine((v) => v.a !== 'x', { path: ['a'], message: 'No x' })"
  const FORMS = {
    'a check that stops, before a refine that throws': ["z.object({ a: z.string().regex(/^[^~#]*$/, { error: 'Chars', abort: true }).refine((v) => decodeURIComponent(v) !== 'x') })", [{ a: '~%' }, { a: 'a' }]],
    'a check that stops, under a refine of the form': [`z.object({ n: z.number().min(-10, { error: 'Min', abort: true }), a: z.string() })${NO_X}`, [{ n: -20, a: 'x' }, { n: 1, a: 'x' }]],
    'a check that stops, in a list': ["z.object({ a: z.array(z.number().min(-10, { error: 'Min', abort: true })).min(2, 'Two') })", [{ a: [-20] }, { a: [1] }]],
    'a number that is not whole, in a list too long': ["z.object({ a: z.array(z.number('N').int('Whole'), 'List').max(2, 'Two') })", [{ a: [1, 2, 0.5] }, { a: [0.5] }, { a: ['a', 2, 3] }]],
    'a list too long, under a refine of the form': [`z.object({ l: z.array(z.array(z.string()).max(2, 'Two')).max(3), a: z.string() })${NO_X}`, [{ l: [['a', 'b', 'c']], a: 'x' }, { l: [['a']], a: 'x' }]],
    'a number that is not finite': ["z.object({ a: z.object({ b: z.number() }), n: z.number().optional(), l: z.array(z.string()).optional() })", [Infinity, -Infinity, NaN].flatMap((x) => [x, { a: x }, { a: { b: x } }, { a: { b: 1 }, n: x, l: x }])],
  }
  for (const [name, [src, docs]] of Object.entries(FORMS)) {
    it(name, async () => {
      const { zod, ata } = await pages(`${HEAD}const s = ${src}\nexport const f = () => useForm({ resolver: zodResolver(s) })\n`)
      await same(zod.f(), ata.f(), docs, ['a', 'n'], name)
    })
  }
  it('a default of -0', async () => {
    const { ata } = await pages(`${HEAD}const s = z.object({ n: z.number().default(-0) })\nexport const f = () => useForm({ resolver: zodResolver(s) })\n`)
    assert.ok(Object.is((await ata.f()({}, undefined, { fields: {} })).values.n, -0))
  })
})

it('what the form adds to a page', async () => {
  const size = async (schema, call, plugins) => {
    const root = path.join(dir, String(n++))
    await fs.mkdir(root); await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}'); await fs.writeFile(path.join(root, 'form.js'), `${HEAD}${schema}export const f = () => useForm({ ${call} })\n`)
    const r = await build({ entryPoints: [path.join(root, 'form.js')], bundle: true, minify: true, write: false, outfile: path.join(root, 'out.js'), format: 'esm', platform: 'browser', absWorkingDir: root, logLevel: 'silent', external: ['react-hook-form'], plugins })
    return zlib.gzipSync(r.outputFiles[0].contents, { level: 9 }).length
  }
  const none = await size('', '', [])
  for (const [schema, most] of [
    ["const s = z.object({ email: z.email(), password: z.string().min(8) })\n", LOGIN],
    ["const s = z.object({ name: z.string().min(1, 'Enter a name'), email: z.email('Enter an email address such as name@example.com'), password: z.string().min(8, 'Use at least 8 characters'), plan: z.enum(['free', 'team'], 'Choose a plan'), note: z.string().max(200, 'Use at most 200 characters').optional() })\n", ACCOUNT],
    ["const s = z.object({ name: z.string().min(1), tags: z.array(z.string().min(1)).max(5) })\n", TAGS],
  ]) { const adds = await size(schema, 'resolver: zodResolver(s)', [unplugin({ report: false })]) - none; if (process.env.SHOW) console.log(adds); assert.ok(adds <= most, `${adds} bytes gzipped`) }
})
