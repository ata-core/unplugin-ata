// The 2.0 browser and worker entry of ata-validator (lib/core/entry.mjs): a
// browser build resolves `ata-validator` to it, and it refuses a schema that
// needs a piece the page did not register ("ata2: ..."). The build asks that
// entry what each validator it leaves on the runtime needs and writes the
// imports and one Validator.use() into the file (src/web-entry.js,
// src/compile-away.js planWeb). These tests run against the ata-validator
// installed beside the plugin; without the web entry they are skipped.
// ATA_V2_TEST, a checkout, adds the suite's schemas.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'

import { compileAway } from '../src/compile-away.js'
import { __internal } from '../src/core.js'
import { webEntryFor, __internal as webInternal } from '../src/web-entry.js'
import esbuildPlugin from '../src/esbuild.js'
import vitePlugin from '../src/vite.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const ATA = path.join(here, '..', 'node_modules', 'ata-validator')
const web = webEntryFor(path.join(here, 'probe.js'))
const skip = web ? false : 'the installed ata-validator has no 2.0 browser entry (lib/core/entry.mjs)'
const V2 = process.env.ATA_V2_TEST || null

const D7 = 'http://json-schema.org/draft-07/schema#'
const COMMON = ['email', 'uri', 'date-time', 'date', 'time', 'uuid', 'ipv4', 'hostname']
const featureOf = (name) => ('format-' + name).replace(/-./g, (m) => m[1].toUpperCase())
const fm = (names) => ({ type: 'object', properties: Object.fromEntries(names.map((n) => [n, { type: 'string', format: n }])) })

// The entry with exactly these pieces registered, in this process: a query
// of its own per set, as the build asks it (the registry is module state).
const pieces = new Map()
async function piece(name) {
  if (!pieces.has(name)) {
    const files = [path.join(ATA, 'lib', 'features', name + '.mjs'), path.join(ATA, 'lib', 'features', name + '.js')]
    const m = await import(pathToFileURL(files.find((f) => fs.existsSync(f))).href)
    pieces.set(name, m[name] || m.default[name])
  }
  return pieces.get(name)
}
let q = 0
async function entryWith(names) {
  const m = await import(pathToFileURL(path.join(ATA, 'lib', 'core', 'entry.mjs')).href + '?test=' + q++)
  if (names.length) m.Validator.use(...await Promise.all(names.map(piece)))
  return m.Validator
}
const builds = (V, schema, options, docs = []) => {
  try { const v = new V(structuredClone(schema), options); for (const d of docs) v.addSchema(structuredClone(d)); v._build(); return true } catch (e) { return String(e && e.message) }
}

describe('needs(): what the web entry asks for', { skip }, () => {
  it('names exactly the pieces of a rare format, uniqueItems, defaults under useDefaults, a pattern for the linear engine and an older spelling to fill', () => {
    const rows = [
      [{ type: 'object', properties: { a: { type: 'string', minLength: 1 } } }, undefined, []],
      [fm(['duration']), undefined, ['formatDuration']],
      [fm(['ipv6', 'uri-reference', 'json-pointer']), undefined, ['formatIpv6', 'formatJsonPointer', 'formatUriReference']],
      [{ type: 'array', uniqueItems: true }, undefined, ['uniqueItems']],
      [{ properties: { a: { default: 1 } } }, undefined, []],
      [{ properties: { a: { default: 1 } } }, { useDefaults: true }, ['defaults']],
      [{ type: 'string', pattern: '^[a-z]+$' }, undefined, []],
      [{ type: 'string', pattern: '(a+)+$' }, undefined, ['patterns']],
      [{ $schema: D7, properties: { a: { type: 'string' } } }, undefined, []],
      [{ $schema: D7, items: [{ default: 1 }] }, undefined, []],
      [{ $schema: D7, items: [{ default: 1 }] }, { useDefaults: true }, ['defaults', 'draft7']],
      [{ $ref: D7 }, undefined, null],
      [{}, { coerceTypes: true }, ['coerceTypes']],
      [{ errorMessage: 'no' }, undefined, ['errorMessages']],
    ]
    for (const [schema, options, want] of rows) {
      const got = web.needs(schema, options, [])
      assert.equal(got.refused, undefined, JSON.stringify(schema))
      if (want) assert.deepEqual(got.names, want, JSON.stringify([schema, options]))
      else assert.ok(got.names.includes('metaschemas'), JSON.stringify(got))
    }
  })

  it('each common format builds with what is named, and names no other piece', async () => {
    for (const n of COMMON) {
      const got = web.needs(fm([n]), undefined, [])
      assert.ok(got.names.every((x) => x === featureOf(n)), `${n}: ${got.names}`)
      assert.equal(builds(await entryWith(got.names), fm([n])), true, n)
    }
  })

  it('an idn format: its piece, and IDNA2008 for the import', () => {
    assert.deepEqual(web.needs(fm(['idn-hostname']), undefined, []), { names: ['formatIdnHostname'], idna: ['idn-hostname'] })
    const both = web.needs(fm(['email', 'idn-email']), undefined, [])
    assert.ok(both.names.includes('formatIdnEmail'))
    assert.deepEqual(both.idna, ['idn-email'])
    // A check of the caller's own for the name needs neither.
    assert.deepEqual(web.needs(fm(['idn-hostname']), { formats: { 'idn-hostname': () => true } }, []), { names: [], idna: [] })
  })

  it('documents given through addSchema() count, and a refusal no piece answers is reported', () => {
    assert.deepEqual(web.needs({ $ref: 'https://e.com/d.json' }, undefined, [{ $id: 'https://e.com/d.json', type: 'array', uniqueItems: true }]).names, ['uniqueItems'])
    assert.match(web.needs({}, { bogus: 1 }, []).refused, /^ata2: option bogus/)
  })

  it('a piece is imported when a refusal names it, not before', async () => {
    const tmp = await fsp.mkdtemp(path.join(dir, 'lazy-'))
    const mark = path.join(tmp, 'imported')
    const wrap = path.join(tmp, 'uniqueItems.mjs')
    fs.writeFileSync(wrap, `import fs from 'node:fs'\nfs.writeFileSync(${JSON.stringify(mark)}, '')\nexport { uniqueItems } from ${JSON.stringify(pathToFileURL(path.join(ATA, 'lib', 'features', 'uniqueItems.js')).href)}\n`)
    const needs = webInternal.asker(path.join(ATA, 'lib', 'core', 'entry.mjs'), [['uniqueItems', wrap]])
    assert.deepEqual(needs({ type: 'array', items: { type: 'string' } }, undefined, []), { names: [], idna: [] })
    assert.equal(fs.existsSync(mark), false, 'a question that needs no piece imports none')
    assert.deepEqual(needs({ type: 'array', uniqueItems: true }, undefined, []), { names: ['uniqueItems'], idna: [] })
    assert.equal(fs.existsSync(mark), true)
    assert.deepEqual(needs(fm(['duration']), undefined, []).refused, 'ata2: format duration, Validator.use(formats) after import { formats } from \'ata-validator/features/formats\' (or load(schema) from \'ata-validator/load\')', 'a piece the copy does not have is refused')
  })

  // Bun returns one module for every query of the entry, so a thread there
  // would keep what one question registered for the next: each question is
  // asked in a thread of its own. The answers are Node's, in any order.
  const bun = spawnSync('bun', ['--version'], { encoding: 'utf8' }).status === 0
  it('under Bun, a question does not see the pieces an earlier one registered', { skip: bun ? false : 'bun is not installed' }, () => {
    const qs = [
      [{ type: 'array', uniqueItems: true, items: { default: 1 } }, { useDefaults: true }],
      [{ $schema: 'http://json-schema.org/draft-04/schema#', properties: { a: { default: 1, minimum: 1, exclusiveMinimum: true } } }, { useDefaults: true }],
      [{ $schema: D7, items: [{ default: 1 }] }, { useDefaults: true }],
      [{ type: 'string', pattern: '^(a)\\1$' }, undefined],
      [{ type: 'string', pattern: '(a+)+$' }, undefined],
      [{ $ref: 'https://e.com/d.json' }, undefined],
    ]
    const want = qs.map(([s, o]) => web.needs(s, o, []))
    for (const order of [qs, qs.slice().reverse()]) {
      const script = path.join(dir, 'bun-needs.mjs')
      fs.writeFileSync(script, `import { webEntryFor } from ${JSON.stringify(pathToFileURL(path.join(here, '..', 'src', 'web-entry.js')).href)}\nconst web = webEntryFor(${JSON.stringify(path.join(here, 'probe.js'))})\nconsole.log(JSON.stringify(${JSON.stringify(order)}.map(([s, o]) => web.needs(s, o, []))))\n`)
      const r = spawnSync('bun', [script], { encoding: 'utf8' })
      assert.equal(r.status, 0, r.stderr)
      assert.deepEqual(JSON.parse(r.stdout), order === qs ? want : want.slice().reverse())
    }
  })

  it('the pieces named make the entry build, and withholding any one of them makes it refuse', async (t) => {
    const schemas = [
      [fm(['duration', 'ipv6', 'regex']), undefined],
      [{ type: 'object', properties: { t: { type: 'array', uniqueItems: true }, p: { type: 'string', pattern: '(a|a)*$' }, d: { default: 2 } } }, { useDefaults: true }],
      [{ $schema: D7, items: [{ default: 1 }], uniqueItems: true }, { useDefaults: true }],
      [{ $ref: D7 }, undefined],
      ...suiteSchemas(),
    ]
    let checked = 0
    let withheld = 0
    for (const [schema, options, docs] of schemas) {
      const got = web.needs(schema, options, docs || [])
      if (got.refused !== undefined) continue
      // IDNA2008 stands in as a check of the caller's for an idn name whose
      // piece is registered, as the page's import gives it.
      const optsFor = (names) => { const idn = got.idna.filter((n) => names.includes(featureOf(n))); return idn.length ? { ...options, formats: Object.fromEntries(idn.map((n) => [n, () => true])) } : options }
      assert.equal(builds(await entryWith(got.names), schema, optsFor(got.names), docs), true, JSON.stringify(schema).slice(0, 200))
      for (const n of got.names) {
        const rest = got.names.filter((x) => x !== n)
        const r = builds(await entryWith(rest), schema, optsFor(rest), docs)
        assert.ok(typeof r === 'string' && r.startsWith('ata2:'), `${n} withheld from ${JSON.stringify(schema).slice(0, 200)}: ${r}`)
        withheld++
      }
      checked++
    }
    assert.ok(checked >= 4 && withheld >= 8, `${checked} schemas, ${withheld} withheld`)
    t.diagnostic(`${checked} schemas build on the pieces named; ${withheld} pieces withheld one at a time, each refused`)
  })
})

// The suite's 2020-12 and draft-07 schemas with their documents, where
// ATA_V2_TEST names a checkout; a sample, as each set of pieces is an entry
// held for the rest of the run.
function suiteSchemas() {
  if (!V2) return []
  const loader = path.join(V2, 'tests', 'suite-loader.js')
  if (!fs.existsSync(loader)) return []
  const s = createRequire(import.meta.url)(loader)
  const out = []
  let i = 0
  for (const d of ['draft2020-12', 'draft7']) {
    for (const c of s.cases(d)) {
      if (typeof c.schema !== 'object' || c.schema === null || (i++ % 4) !== 0) continue
      const reg = s.registry(c)
      out.push([c.schema, undefined, Object.entries(reg || {}).filter(([, x]) => x && typeof x === 'object' && !Array.isArray(x)).map(([k, x]) => (x.$id ? x : { ...x, $id: k }))])
    }
  }
  return out
}

let dir
let ata
before(async () => {
  ata = await __internal.loadAta()
  if (!skip) dir = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-web-'))
})
after(async () => { if (dir) await fsp.rm(dir, { recursive: true, force: true }) })

// Every piece, and IDNA2008: what a page that registers everything has. The
// pages built with the plugin must answer as this one.
const ALL = ['formats', 'uri', 'patterns', 'uniqueItems', 'defaults', 'draft7', 'metaschemas', 'verbose', 'errorMessages', 'coerceTypes', 'removeAdditional', 'formatsOff']
const everyPiece = () => {
  const p = path.join(dir, 'every-piece.mjs')
  if (!fs.existsSync(p)) fs.writeFileSync(p, `import 'ata-validator/idna'\nimport { Validator } from ${JSON.stringify(path.join(ATA, 'index.v2.browser.mjs'))}\n${ALL.map((n) => `import { ${n} } from 'ata-validator/features/${n}'\n`).join('')}Validator.use(${ALL.join(', ')})\nexport { Validator }\n`)
  return p
}
const asEvery = () => ({ name: 'ata-every', setup(b) { b.onResolve({ filter: /^ata-validator$/ }, (a) => a.importer === everyPiece() ? undefined : { path: everyPiece() }) } })
async function esbuildPage(root, entries, every, extra = {}) {
  const { build } = await import('esbuild')
  const outdir = `${root}-${every ? 'every' : 'plugin'}`
  await fsp.rm(outdir, { recursive: true, force: true })
  await build({ entryPoints: entries.map((e) => path.join(root, e)), absWorkingDir: root, bundle: true, format: 'esm', platform: 'browser', outdir, write: true, logLevel: 'silent', external: ['react'], ...extra, plugins: every ? [asEvery(), esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false, compileAway: false })] : [esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false })] })
  return (e) => path.join(outdir, e)
}
const IDNA = Symbol.for('ata-validator.idna')
const fresh = (file) => { delete globalThis[IDNA]; return import(pathToFileURL(file).href) }
const rows = (check, docs) => docs.map((d) => { try { const r = check(structuredClone(d)); return [r.valid, r.valid ? null : r.errors.map((e) => [e.keyword, e.instancePath, e.message])] } catch (e) { return ['throw', String(e && e.message)] } })

// Validators the build leaves on the runtime (an option compile-away does
// not write into a module keeps one there), each in a file of its own.
const KEPT = (schema, opts) => `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(schema)}, ${opts})\nexport const check = (d) => v.validate(d)\n`
const PAGES = {
  'common.js': [KEPT(fm(COMMON), '{ abortEarly: false }'), [Object.fromEntries(COMMON.map((n) => [n, 'x'])), { email: 'a@b.co', uri: 'https://e.com/', 'date-time': '2026-12-03T10:00:00Z', date: '2026-12-03', time: '10:00:00Z', uuid: '123e4567-e89b-12d3-a456-426614174000', ipv4: '10.0.0.1', hostname: 'e.com' }]],
  'rare.js': [KEPT(fm(['duration', 'ipv6', 'uri-template']), '{ abortEarly: false }'), [{ duration: 'P1D', ipv6: '::1', 'uri-template': '{a}' }, { duration: 'x', ipv6: 'y', 'uri-template': '{' }]],
  'defaults.js': [KEPT({ type: 'object', properties: { n: { type: 'boolean', default: false }, t: { type: 'array', uniqueItems: true } } }, '{ useDefaults: true, abortEarly: false }'), [{}, { t: [1, 1] }, { t: [1, 2] }]],
  'pattern.js': [KEPT({ type: 'object', properties: { a: { type: 'string', pattern: '(a+)+$' }, b: { type: 'string', pattern: '^[0-9]{3}$' } } }, '{ abortEarly: false }'), [{ a: 'aaa', b: '123' }, { a: 'b', b: '12' }]],
  'draft7.js': [KEPT({ $schema: D7, type: 'array', items: [{ type: 'string', default: 'x' }, { type: 'string', format: 'email' }] }, '{ useDefaults: true, abortEarly: false }'), [[], ['a', 'a@b.co'], ['a', 'nope']]],
  'idn.js': [KEPT(fm(['idn-hostname']), '{ abortEarly: false }'), [{ 'idn-hostname': 'münchen.de' }, { 'idn-hostname': '-x.de' }]],
  // An instance that leaves the module: the core path took no such file.
  'exported.js': [`import { Validator } from 'ata-validator'\nexport const v = new Validator(${JSON.stringify(fm(['email', 'duration']))}, { abortEarly: false })\nexport const check = (d) => v.validate(d)\n`, [{ email: 'a@b.co', duration: 'P1D' }, { email: 'x', duration: 'x' }]],
}

describe('a page built with the plugin on the web entry', { skip }, () => {
  it('esbuild: every validator left on the runtime answers as on an entry with every piece, and is never refused', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'pages-'))
    for (const [f, [src]] of Object.entries(PAGES)) fs.writeFileSync(path.join(root, f), src)
    const entries = Object.keys(PAGES)
    const every = await esbuildPage(root, entries, true)
    const plugin = await esbuildPage(root, entries, false)
    for (const f of entries) {
      const docs = PAGES[f][1]
      const a = rows((await fresh(every(f))).check, docs)
      const b = rows((await fresh(plugin(f))).check, docs)
      assert.ok(!JSON.stringify(a).includes('ata2:'), `${f} on every piece: ${JSON.stringify(a)}`)
      assert.ok(!JSON.stringify(b).includes('ata2:'), `${f} refused: ${JSON.stringify(b)}`)
      assert.deepEqual(b, a, f)
    }
  })

  it('writes the pieces of a rare format by name, and nothing for a schema that needs none', () => {
    const out = compileAway(KEPT(fm(['duration']), '{ abortEarly: false }'), path.join(dir, 'a.js'), ata, { webEntry: web })
    assert.match(out.code, /^import \{ Validator as __ataWeb \} from 'ata-validator';$/m)
    assert.match(out.code, /^import \{ formatDuration as __ataP0 \} from 'ata-validator\/features\/formatDuration';$/m)
    assert.match(out.code, /^__ataWeb\.use\(__ataP0\);$/m)
    assert.match(out.code, /^import \{ Validator \} from 'ata-validator'$/m, "the file's own import is left as written")
    assert.equal(compileAway(KEPT({ type: 'string' }, '{ abortEarly: false }'), path.join(dir, 'b.js'), ata, { webEntry: web }), null)
  })

  it('a schema the build cannot read is reported and gets nothing', () => {
    const coreOut = {}
    const out = compileAway("import { Validator } from 'ata-validator'\nexport const mk = (s) => new Validator(s, { abortEarly: false })\n", path.join(dir, 'c.js'), ata, { webEntry: web, coreOut })
    assert.equal(out, null)
    assert.equal(coreOut.unread.length, 1)
  })

  it('a validator the entry refuses for something no piece gives is reported with its line', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'refused-'))
    fs.writeFileSync(path.join(root, 'r.js'), `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(fm(['duration']))}, { bogus: 1 })\nexport const check = (d) => v.validate(d)\n`)
    const { build } = await import('esbuild')
    const warn = []
    const w = console.warn
    console.warn = (...a) => warn.push(a.join(' '))
    try { await build({ entryPoints: [path.join(root, 'r.js')], absWorkingDir: root, bundle: true, format: 'esm', platform: 'browser', write: false, plugins: [esbuildPlugin({ schemas: 'none/*.json', verify: false })] }) } finally { console.warn = w }
    assert.ok(warn.some((l) => /pieces not registered: r\.js:2 ata2: option bogus/.test(l)), warn.join('\n'))
  })

  it('richErrors is not registered: it would give every validator of the bundle the rich fields', () => {
    const coreOut = {}
    const out = compileAway(KEPT(fm(['duration']), '{ richErrors: true }'), path.join(dir, 'd.js'), ata, { webEntry: web, coreOut })
    assert.doesNotMatch(out.code, /features\/richErrors/)
    assert.match(out.code, /features\/formatDuration/)
    assert.ok(coreOut.refused.some((r) => /richErrors/.test(r.reason)))
  })

  it('ataResolver: email, uniqueItems, a default under useDefaults and an idn format answer as on every piece', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'resolver-'))
    const schema = { type: 'object', required: ['name', 'email'], properties: { name: { type: 'string', minLength: 2 }, email: { type: 'string', format: 'email' }, host: { type: 'string', format: 'idn-hostname' }, tags: { type: 'array', items: { type: 'string' }, uniqueItems: true }, newsletter: { type: 'boolean', default: false } }, additionalProperties: false }
    fs.writeFileSync(path.join(root, 'form.js'), `import { ataResolver } from '@hookform/resolvers/ata-validator'\nexport const resolver = ataResolver(${JSON.stringify(schema)}, { useDefaults: true, abortEarly: false })\n`)
    const every = await esbuildPage(root, ['form.js'], true)
    const plugin = await esbuildPage(root, ['form.js'], false)
    const code = fs.readFileSync(plugin('form.js'), 'utf8')
    assert.match(code, /。．｡|\\u3002\\uFF0E\\uFF61/i, 'IDNA2008 is on the page')
    const a = await fresh(every('form.js'))
    const answersA = []
    const values = [{ name: 'Al', email: 'a@b.co' }, { name: 'A', email: 'nope', host: '-x', tags: ['a', 'a'] }, { name: 'Al', email: 'a@b.co', host: 'münchen.de', extra: 1 }]
    for (const v of values) answersA.push(await a.resolver(structuredClone(v), undefined, { fields: {}, criteriaMode: 'all' }))
    const b = await fresh(plugin('form.js'))
    for (let i = 0; i < values.length; i++) {
      const y = await b.resolver(structuredClone(values[i]), undefined, { fields: {}, criteriaMode: 'all' })
      assert.ok(!JSON.stringify(y).includes('ata2:'), JSON.stringify(y))
      assert.deepEqual(y, answersA[i], JSON.stringify(values[i]))
    }
    // The default is filled.
    assert.equal(answersA[0].values.newsletter, false)
  })

  it('ataResolver from a package that resolves another ata-validator: the same resolver around a Validator of the file, which gets the pieces', async () => {
    const schema = { type: 'object', required: ['name'], properties: { name: { type: 'string', minLength: 2 }, d: { type: 'string', format: 'duration' }, tags: { type: 'array', items: { type: 'string' }, uniqueItems: true }, n: { type: 'boolean', default: false } }, additionalProperties: false }
    const src = `import { ataResolver } from '@hookform/resolvers/ata-validator'\nexport const resolver = ataResolver(${JSON.stringify(schema)}, { useDefaults: true, abortEarly: false })\n`
    // The page as written, on the resolvers installed beside the plugin and an
    // entry with every piece.
    const same = await fsp.mkdtemp(path.join(dir, 'resolver-same-'))
    fs.writeFileSync(path.join(same, 'form.js'), src)
    // The same page where @hookform/resolvers resolves an ata-validator of its
    // own: its ataResolver must not be what the page runs.
    const root = await fsp.mkdtemp(path.join(dir, 'resolver-foreign-'))
    fs.writeFileSync(path.join(root, 'form.js'), src)
    const pkg = path.join(root, 'node_modules', '@hookform', 'resolvers')
    const real = path.dirname(createRequire(path.join(here, 'probe.js')).resolve('@hookform/resolvers/package.json'))
    fs.mkdirSync(path.join(pkg, 'node_modules', 'ata-validator'), { recursive: true })
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: '@hookform/resolvers', version: '0.0.0', type: 'module', exports: { '.': './index.js', './ata-validator': './ata-validator.js', './package.json': './package.json' } }))
    fs.writeFileSync(path.join(pkg, 'index.js'), `export { toNestErrors, validateFieldsNatively } from ${JSON.stringify(path.join(real, 'dist', 'resolvers.mjs'))}\n`)
    fs.writeFileSync(path.join(pkg, 'ata-validator.js'), "import { Validator } from 'ata-validator'\nglobalThis.__foreignAta = true\nexport const ataResolver = (s, o) => { new Validator(s, o); throw new Error('the foreign copy ran') }\n")
    fs.writeFileSync(path.join(pkg, 'node_modules', 'ata-validator', 'package.json'), JSON.stringify({ name: 'ata-validator', version: '0.0.0', type: 'module', exports: { '.': './index.js', './package.json': './package.json' } }))
    fs.writeFileSync(path.join(pkg, 'node_modules', 'ata-validator', 'index.js'), 'export class Validator {}\n')
    const coreOut = {}
    const out = compileAway(src, path.join(root, 'form.js'), ata, { webEntry: webEntryFor(path.join(root, 'form.js')), coreOut })
    assert.match(out.code, /__ataCoreResolver\(new __ataWeb\(/)
    assert.deepEqual(coreOut.names, ['defaults', 'formatDuration', 'uniqueItems'])
    const every = await esbuildPage(same, ['form.js'], true)
    const plugin = await esbuildPage(root, ['form.js'], false)
    const a = await fresh(every('form.js'))
    delete globalThis.__foreignAta
    const b = await fresh(plugin('form.js'))
    const values = [{ name: 'Al' }, { name: 'A', d: 'x', tags: ['a', 'a'], extra: 1 }, { name: 'Al', d: 'P1D', tags: ['a', 'b'] }]
    for (const v of values) {
      const want = await a.resolver(structuredClone(v), undefined, { fields: {}, criteriaMode: 'all' })
      const got = await b.resolver(structuredClone(v), undefined, { fields: {}, criteriaMode: 'all' })
      assert.ok(!JSON.stringify(got).includes('ata2:'), JSON.stringify(got))
      assert.deepEqual(got, want, JSON.stringify(v))
    }
    assert.equal(globalThis.__foreignAta, undefined, 'the other copy is not on the page')
  })

  // compileAway: false keeps every validator on the runtime; on the 2.0
  // browser entry each still needs its pieces, or the page is refused on its
  // first call ("ata2: format email").
  it('compileAway: false still registers the pieces the kept validators need', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'nocompile-'))
    const schema = { type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' }, tags: { type: 'array', uniqueItems: true } } }
    fs.writeFileSync(path.join(root, 'form.js'), `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(schema)})\nexport const check = (d) => v.validate(d)\n`)
    fs.writeFileSync(path.join(root, 'resolver.js'), `import { ataResolver } from '@hookform/resolvers/ata-validator'\nconst r = ataResolver(${JSON.stringify(schema)})\nexport const check = async (d) => { const o = await r(d, undefined, { fields: {}, shouldUseNativeValidation: false }); return { valid: Object.keys(o.errors).length === 0, errors: Object.entries(o.errors).map(([k, e]) => ({ keyword: e.type, instancePath: k, message: e.message })) } }\n`)
    const docs = [{ email: 'a@b.co' }, { email: 'nope' }, { email: 'a@b.co', tags: [1, 1] }, {}]
    const every = await esbuildPage(root, ['form.js', 'resolver.js'], true)
    const { build } = await import('esbuild')
    const outdir = `${root}-off`
    await build({ entryPoints: ['form.js', 'resolver.js'].map((e) => path.join(root, e)), absWorkingDir: root, bundle: true, format: 'esm', platform: 'browser', outdir, write: true, logLevel: 'silent', plugins: [esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false, compileAway: false })] })
    for (const f of ['form.js', 'resolver.js']) {
      const answer = async (file) => { const m = await fresh(file); const out = []; for (const d of docs) { try { const r = await m.check(structuredClone(d)); out.push([r.valid, r.valid ? null : r.errors.map((e) => [e.keyword, e.instancePath])]) } catch (e) { out.push(['throw', String(e && e.message)]) } } return out }
      const a = await answer(every(f))
      const b = await answer(path.join(outdir, f))
      assert.ok(!JSON.stringify(b).includes('ata2:'), `${f}: ${JSON.stringify(b)}`)
      assert.deepEqual(b, a, f)
    }
  })

  it('Vite: a form left on the runtime answers as on every piece', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'vite-'))
    fs.writeFileSync(path.join(root, 'form.js'), PAGES['common.js'][0].replace('{ abortEarly: false }', "{ abortEarly: false, formats: { color: (s) => /^#[0-9a-f]{6}$/i.test(s) } }"))
    const { build } = await import('vite')
    const r = await build({ root, logLevel: 'silent', configFile: false, plugins: [vitePlugin({ schemas: 'none/*.json', verify: false, report: false })], build: { write: false, minify: false, lib: { entry: path.join(root, 'form.js'), formats: ['es'], fileName: 'form' } } })
    const chunk = (Array.isArray(r) ? r[0] : r).output.find((c) => c.type === 'chunk' && c.isEntry)
    const out = `${root}-form.mjs`
    fs.writeFileSync(out, chunk.code)
    const docs = PAGES['common.js'][1]
    const every = await esbuildPage(root, ['form.js'], true)
    const a = rows((await fresh(every('form.js'))).check, docs)
    const b = rows((await fresh(out)).check, docs)
    assert.ok(!JSON.stringify(b).includes('ata2:'), JSON.stringify(b))
    assert.deepEqual(b, a)
  })

  it('Vite dev server: the pieces reach the page through its dependency optimizer, beside the entry they register on', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'vdev-'))
    fs.writeFileSync(path.join(root, 'main.js'), KEPT({ type: 'object', properties: { t: { type: 'array', uniqueItems: true }, d: { type: 'string', format: 'duration' }, n: { default: 1 } } }, '{ useDefaults: true, abortEarly: false }'))
    fs.writeFileSync(path.join(root, 'index.html'), '<script type="module" src="/main.js"></script>\n')
    const cacheDir = path.join(root, '.vite')
    const { createServer } = await import('vite')
    const server = await createServer({ root, cacheDir, configFile: false, logLevel: 'silent', server: { port: 0 }, plugins: [vitePlugin({ schemas: 'none/*.json', verify: false, report: false })] })
    await server.listen()
    let main
    const deps = path.join(root, 'deps')
    try {
      const base = `http://localhost:${server.httpServer.address().port}`
      await (await fetch(base + '/')).text()
      main = await (await fetch(base + '/main.js')).text()
      // Each optimized file as the page fetches it, kept beside the others.
      fs.mkdirSync(deps)
      for (const [, u] of main.matchAll(/from "([^"]+)"/g)) {
        const text = await (await fetch(base + u)).text()
        for (const [, c] of text.matchAll(/(?:from|import) "([^"]*chunk-[^"]+)"/g)) fs.writeFileSync(path.join(deps, path.basename(c.split('?')[0])), (await (await fetch(base + c)).text()).replace(/"[^"]*\/(chunk-[\w-]+\.js)(?:\?v=\w+)?"/g, '"./$1"'))
        fs.writeFileSync(path.join(deps, path.basename(u.split('?')[0])), text.replace(/"[^"]*\/(chunk-[\w-]+\.js)(?:\?v=\w+)?"/g, '"./$1"'))
      }
    } finally { await server.close() }
    for (const n of ['defaults', 'formatDuration', 'uniqueItems']) assert.match(main, new RegExp(`deps/ata-validator_features_${n}\\.js`), n)
    assert.match(main, /__ataWeb\.use\(/)
    // The optimized files, run here: the CommonJS pieces through the
    // optimizer's interop register on the entry the page imports.
    const { Validator } = await import(pathToFileURL(path.join(deps, 'ata-validator.js')).href)
    const cjs = async (n) => (await import(pathToFileURL(path.join(deps, `ata-validator_features_${n}.js`)).href)).default[n]
    const refused = (() => { try { new Validator({ type: 'array', uniqueItems: true }).isValidObject([1, 1]); return null } catch (e) { return e.message } })()
    assert.match(refused, /^ata2: uniqueItems/)
    Validator.use(await cjs('uniqueItems'), await cjs('defaults'), (await import(pathToFileURL(path.join(deps, 'ata-validator_features_formatDuration.js')).href)).formatDuration)
    const doc = {}
    assert.deepEqual([new Validator({ type: 'array', uniqueItems: true }).isValidObject([1, 1]), new Validator({ format: 'duration' }).isValidObject('x'), new Validator({ properties: { n: { default: 1 } } }, { useDefaults: true }).validate(doc).valid, doc], [false, false, true, { n: 1 }])
  })

  it('a build for Node gets no piece imports', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'node-'))
    fs.writeFileSync(path.join(root, 'a.js'), KEPT(fm(['duration']), '{ abortEarly: false }'))
    const { build } = await import('esbuild')
    const r = await build({ entryPoints: [path.join(root, 'a.js')], absWorkingDir: root, bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent', plugins: [esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false })] })
    assert.doesNotMatch(r.outputFiles[0].text, /features\/formatDuration|__ataWeb/)
  })

  it('Validator.use() of a piece changes no answer on the Node entries, where a build may still take one', async () => {
    const schema = { type: 'object', properties: { d: { type: 'string', format: 'duration' }, x: { default: 1 }, u: { type: 'array', uniqueItems: true } } }
    const docs = [{ d: 'P1D' }, { d: 'x' }, { u: [1, 1] }]
    const ask = (V) => docs.map((d) => { const o = structuredClone(d); const r = new V(schema, { useDefaults: true }).validate(o); return [r.valid, o] })
    const req = createRequire(path.join(ATA, 'package.json'))
    for (const file of ['index.mjs', 'index.aot.mjs', 'index.js']) {
      const { Validator } = file.endsWith('.js') ? req(path.join(ATA, file)) : await import(pathToFileURL(path.join(ATA, file)).href)
      const before = ask(Validator)
      Validator.use(await piece('formatDuration'), await piece('defaults'), await piece('uniqueItems'))
      assert.deepEqual(ask(Validator), before, file)
    }
  })
})

// The thread that asks the entry, when it fails: one that throws as it loads
// and one that never answers. The question ends as refused after the wait,
// every later one at once with the same reason, and the build's process sees
// no error of the thread's.
describe('a thread behind needs() that fails', () => {
  const W = 300
  let tmp
  let uncaught = null
  const onUncaught = (e) => { uncaught = e }
  before(async () => {
    tmp = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-wfail-'))
    fs.writeFileSync(path.join(tmp, 'throws.mjs'), "throw new Error('the thread throws as it loads')\n")
    fs.writeFileSync(path.join(tmp, 'silent.mjs'), "import { parentPort } from 'node:worker_threads'\nparentPort.on('message', () => {})\n")
    process.on('uncaughtException', onUncaught)
  })
  after(async () => { process.off('uncaughtException', onUncaught); if (tmp) await fsp.rm(tmp, { recursive: true, force: true }) })
  for (const name of ['throws.mjs', 'silent.mjs']) {
    it(`${name === 'throws.mjs' ? 'throws as it loads' : 'never answers'}: refused, then refused at once`, async () => {
      const needs = webInternal.asker('/nowhere/entry.mjs', [], pathToFileURL(path.join(tmp, name)), W)
      const first = needs({ type: 'string' }, undefined, [])
      assert.deepEqual(first, { refused: 'the entry did not answer' })
      const t = performance.now()
      assert.deepEqual(needs({ format: 'duration' }, undefined, []), first)
      assert.deepEqual(needs({}, { useDefaults: true }, []), first)
      assert.ok(performance.now() - t < W, 'the later questions do not wait')
      await new Promise((r) => setTimeout(r, 100))
      assert.equal(uncaught, null, String(uncaught))
    })
  }
})
