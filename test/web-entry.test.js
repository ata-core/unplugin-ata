// The 2.0 browser and worker entry of ata-validator (the root export's browser
// target): a browser build resolves `ata-validator` to it, and it refuses a
// schema that needs a piece the page did not register. The build asks the
// copy's featuresFor() what each validator it leaves on the runtime needs and
// writes the imports and one Validator.use() into the file (src/web-entry.js,
// src/compile-away.js planWeb). These tests run against the ata-validator
// installed beside the plugin, and are skipped only where its root is not the
// 2.0 browser entry, read from its package.json and not from the code under
// test: a plugin that no longer finds the entry fails here, it is not
// skipped. ATA_V2_TEST, a checkout, adds the suite's schemas.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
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
const ATA_PKG = JSON.parse(fs.readFileSync(path.join(ATA, 'package.json'), 'utf8'))
const rootBrowser = ((n) => { while (n && typeof n === 'object') n = n.browser ?? n.import ?? n.default; return n })(ATA_PKG.exports && ATA_PKG.exports['.'])
const skip = rootBrowser === './index.v2.browser.mjs' ? false : `the installed ata-validator ${ATA_PKG.version} has no 2.0 browser entry at its root`
const web = webEntryFor(path.join(here, 'probe.js'))
// Where the engine is with nothing registered: `ata-validator/v2`, or the root
// of a copy from before the root had every piece.
// The pieces the entry registers by itself, as it lists them; null for one that
// has every piece but patternFallback (2.0.0-rc.4 to rc.11).
const LIST = web ? web.registered() : null
const ALONE = web && web.whole ? 'ata-validator/v2' : 'ata-validator'
const V2 = process.env.ATA_V2_TEST || null

const D7 = 'http://json-schema.org/draft-07/schema#'
const COMMON = ['email', 'uri', 'date-time', 'date', 'time', 'uuid', 'ipv4', 'hostname']
const featureOf = (name) => ('format-' + name).replace(/-./g, (m) => m[1].toUpperCase())
const fm = (names) => ({ type: 'object', properties: Object.fromEntries(names.map((n) => [n, { type: 'string', format: n }])) })

// A page on the entry a browser build resolves, with exactly these pieces
// registered: a Node process of its own under the browser condition, which
// imports `ata-validator` and `ata-validator/features/<name>` by name, as a
// bundled page does. True where the validator builds, else the message.
// `idn` names idn formats IDNA2008 stands in for, as a check of the caller's.
const builds = (names, schema, options, docs = [], idn = []) => {
  const src = `import { Validator } from '${ALONE}'\n${names.map((n) => `import { ${n} } from 'ata-validator/features/${n}'\n`).join('')}${names.length ? `Validator.use(${names.join(', ')})\n` : ''}const [schema, options, docs, idn] = JSON.parse(process.argv.at(-1))\nconst o = idn.length ? { ...options, formats: Object.fromEntries(idn.map((n) => [n, () => true])) } : options\ntry { const v = new Validator(schema, o); for (const d of docs) v.addSchema(d); v.validate(null); console.log('true') } catch (e) { console.log(JSON.stringify(String(e && e.message))) }\n`
  const r = spawnSync(process.execPath, ['--conditions=browser', '--input-type=module', '-e', src, JSON.stringify([schema, options ?? null, docs, idn])], { cwd: here, encoding: 'utf8' })
  if (r.status !== 0) return 'the page did not run: ' + r.stderr
  return JSON.parse(r.stdout.trim().split('\n').at(-1))
}
// A piece as the build's own process imports it, through the package
// exports under the import condition.
const piece = async (name) => (await import(`ata-validator/features/${name}`))[name]

describe('needs(): what the web entry asks for', { skip }, () => {
  it('names exactly the pieces of a rare format, uniqueItems, defaults under useDefaults, a pattern for the linear engine and an older spelling to fill', () => {
    const rows = [
      [{ type: 'object', properties: { a: { type: 'string', minLength: 1 } } }, undefined, []],
      [fm(['duration']), undefined, ['formatDuration']],
      [fm(['ipv6', 'uri-reference', 'json-pointer']), undefined, ['formatIpv6', 'formatJsonPointer', 'formatUriReference']],
      [{ type: 'array', uniqueItems: true }, undefined, ['uniqueItems']],
      [{ properties: { a: { default: 1 } } }, undefined, []],
      [{ properties: { a: { default: 1 } } }, { useDefaults: true }, ['defaults']],
      [{ type: 'string', pattern: '^[a-z]+$' }, undefined, ['pattern']],
      [{ type: 'string', pattern: '(a+)+$' }, undefined, ['pattern', 'patterns']],
      [{ $schema: D7, properties: { a: { type: 'string' } } }, undefined, []],
      [{ $schema: D7, items: [{ default: 1 }] }, undefined, ['draft7']],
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
      assert.equal(builds(got.names, fm([n])), true, n)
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
    assert.deepEqual(web.needs({ $ref: 'https://e.com/d.json' }, undefined, [{ $id: 'https://e.com/d.json', type: 'array', uniqueItems: true }]).names, ['resources', 'uniqueItems'])
    assert.match(web.needs({}, { bogus: 1 }, []).refused, /^ata2: option bogus/)
    // A reference nothing resolves: no piece gives it, and the page would be
    // refused on its first call.
    assert.equal(typeof web.needs({ $ref: 'https://e.com/nowhere.json' }, undefined, []).refused, 'string')
  })

  // The build asks the copy's featuresFor() and passes its answer on: a list
  // is the pieces, a throw is a refusal whose message is shown as it is and
  // never read. A copy whose featuresFor() answers in words no ata release
  // uses gets the same treatment, so no wording can turn a refusal into
  // something else.
  it('the answer is the copy\'s featuresFor(): its list, or its error\'s message as it is', async () => {
    const tmp = await fsp.mkdtemp(path.join(dir, 'stub-'))
    const index = path.join(tmp, 'features.mjs')
    fs.writeFileSync(index, "export function featuresFor (schema, options, docs) {\n  if (schema.boom) throw new Error('any words at all, format email, Validator.use(x)')\n  return Object.keys(schema).filter((k) => k !== 'type').concat(docs.length ? ['fromDocs'] : [], options && options.formats ? Object.keys(options.formats).map((k) => 'own:' + k) : [])\n}\n")
    const needs = webInternal.asker(index)
    assert.deepEqual(needs({ type: 'string', zeta: 1, alpha: 1 }, undefined, []), { names: ['alpha', 'zeta'], idna: [] })
    assert.deepEqual(needs({ boom: 1 }, undefined, []), { refused: 'any words at all, format email, Validator.use(x)' })
    assert.deepEqual(needs({ type: 'string' }, { formats: { color: () => true } }, [{}]), { names: ['fromDocs', 'own:color'], idna: [] })
    // IDNA2008 is read from the schema, whatever featuresFor() names.
    assert.deepEqual(needs({ type: 'string', format: 'idn-email' }, undefined, []), { names: ['format'], idna: ['idn-email'] })
    // A copy whose features export has no featuresFor() asks nothing.
    const none = path.join(tmp, 'none.mjs')
    fs.writeFileSync(none, 'export const x = 1\n')
    assert.ok(typeof webInternal.asker(none)({ type: 'string' }, undefined, []).refused === 'string')
  })

  it('a piece the copy does not export is reported, not dropped without a word', () => {
    const coreOut = {}
    // As on an entry with nothing registered, where the page needs them.
    const fake = { ...web, whole: false, files: { has: (n) => n !== 'formatDuration' && web.files.has(n) } }
    const out = compileAway(KEPT({ type: 'object', properties: { d: { type: 'string', format: 'duration' }, t: { type: 'array', uniqueItems: true } } }, '{ abortEarly: false }'), path.join(dir, 'm.js'), ata, { webEntry: fake, coreOut })
    assert.doesNotMatch(out.code, /features\/formatDuration/)
    assert.match(out.code, /features\/uniqueItems/)
    assert.ok(coreOut.refused.some((r) => r.reason.includes('ata-validator/features/formatDuration')), JSON.stringify(coreOut.refused))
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
      const idnFor = (names) => got.idna.filter((n) => names.includes(featureOf(n)))
      assert.equal(builds(got.names, schema, options, docs || [], idnFor(got.names)), true, JSON.stringify(schema).slice(0, 200))
      for (const n of got.names) {
        const rest = got.names.filter((x) => x !== n)
        const r = builds(rest, schema, options, docs || [], idnFor(rest))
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
const ALL = ['formats', 'uri', 'pattern', 'patterns', 'deepEqual', 'more', 'unevaluated', 'dynamic', 'resources', 'uniqueItems', 'defaults', 'draft7', 'metaschemas', 'verbose', 'errorMessages', 'coerceTypes', 'removeAdditional', 'formatsOff']
const everyPiece = (idna = true) => {
  const p = path.join(dir, idna ? 'every-piece.mjs' : 'every-piece-no-idna.mjs')
  if (!fs.existsSync(p)) fs.writeFileSync(p, `${idna ? "import 'ata-validator/idna'\n" : ''}import { Validator } from ${JSON.stringify(path.join(ATA, 'index.v2.browser.mjs'))}\n${ALL.map((n) => `import { ${n} } from 'ata-validator/features/${n}'\n`).join('')}Validator.use(${ALL.join(', ')})\nexport { Validator }\n`)
  return p
}
const run = (pack, entry, out) => new Promise((resolve, reject) => pack({ mode: 'production', entry, target: 'web', output: { path: out, filename: 'a.js' } }, (e, s) => e || s.hasErrors() ? reject(e || new Error(s.toString({ all: false, errors: true }))) : resolve()))
const asEvery = (idna) => ({ name: 'ata-every', setup(b) { b.onResolve({ filter: /^ata-validator$/ }, (a) => a.importer === everyPiece(idna) ? undefined : { path: everyPiece(idna) }) } })
async function esbuildPage(root, entries, every, extra = {}) {
  const { build } = await import('esbuild')
  const outdir = `${root}-${every ? 'every' + every : 'plugin'}`
  await fsp.rm(outdir, { recursive: true, force: true })
  await build({ entryPoints: entries.map((e) => path.join(root, e)), absWorkingDir: root, bundle: true, format: 'esm', platform: 'browser', outdir, write: true, logLevel: 'silent', external: ['react'], ...extra, plugins: every ? [asEvery(every !== 'no-idna'), esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false, compileAway: false, features: false })] : [esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false })] })
  return (e) => path.join(outdir, e)
}
const IDNA = Symbol.for('ata-validator.idna')
const fresh = (file) => { delete globalThis[IDNA]; return import(pathToFileURL(file).href) }
const rows = (check, docs) => docs.map((d) => { try { const r = check(structuredClone(d)); return [r.valid, r.valid ? null : JSON.parse(JSON.stringify(r.errors))] } catch (e) { return ['throw', String(e && e.message)] } })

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
  // The rich errors of an older spelling need a piece its verdict does not.
  'draft7-plain.js': [KEPT({ $schema: D7, type: 'object', properties: { a: { $ref: '#/definitions/x' } }, definitions: { x: { enum: [1, 'x'] } } }, '{ abortEarly: false }'), [{ a: 1 }, { a: 2 }]],
  // An A-label is checked where the entry has IDNA2008 and rejected without it.
  'hostname.js': [KEPT(fm(['hostname']), '{ abortEarly: false }'), [{ hostname: 'xn--mnchen-3ya.de' }, { hostname: 'xn--a' }, { hostname: 'e.com' }, { hostname: '-' }]],
  // A reference that names nothing fails where it stands, and nothing refuses the page.
  'no-target.js': [KEPT({ type: 'object', properties: { a: { $ref: 'https://e.com/none.json' }, b: { type: 'string' } } }, '{ abortEarly: false }'), [{ b: 'x' }, { a: 1 }, { b: 1 }]],
  'branches.js': [KEPT({ properties: { b: { anyOf: [{ type: 'string' }, { type: 'number', minimum: 5 }] }, a: { oneOf: [{ type: 'number' }, { minimum: 1 }] } }, required: ['c'] }, '{ abortEarly: false }'), [{ b: 3, a: 2 }, { b: 6, a: 0, c: 1 }]],
  // An instance that leaves the module: the core path took no such file.
  'exported.js': [`import { Validator } from 'ata-validator'\nexport const v = new Validator(${JSON.stringify(fm(['email', 'duration']))}, { abortEarly: false })\nexport const check = (d) => v.validate(d)\n`, [{ email: 'a@b.co', duration: 'P1D' }, { email: 'x', duration: 'x' }]],
}

describe('a page built with the plugin on the web entry', { skip }, () => {
  it('esbuild: every validator left on the runtime answers as on an entry with every piece, and is never refused', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'pages-'))
    for (const [f, [src]] of Object.entries(PAGES)) fs.writeFileSync(path.join(root, f), src)
    const entries = Object.keys(PAGES)
    const every = await esbuildPage(root, entries, true)
    // An entry that lists its pieces has no IDNA2008: a page whose schemas name
    // no idn format rejects an `xn--` label, as that entry alone does.
    const bare = LIST === null ? every : await esbuildPage(root, entries, 'no-idna')
    const plugin = await esbuildPage(root, entries, false)
    for (const f of entries) {
      const docs = PAGES[f][1]
      const a = rows((await fresh((f === 'idn.js' ? every : bare)(f))).check, docs)
      const b = rows((await fresh(plugin(f))).check, docs)
      assert.ok(!JSON.stringify(a).includes('ata2:'), `${f} on every piece: ${JSON.stringify(a)}`)
      assert.ok(!JSON.stringify(b).includes('ata2:'), `${f} refused: ${JSON.stringify(b)}`)
      assert.deepEqual(b, a, f)
    }
  })

  it('writes the pieces of a rare format by name, and nothing for a schema that needs none', () => {
    const out = compileAway(KEPT(fm(['duration']), '{ abortEarly: false }'), path.join(dir, 'a.js'), ata, { webEntry: { ...web, whole: false } })
    assert.match(out.code, /^import \{ Validator as __ataWeb \} from 'ata-validator';$/m)
    assert.match(out.code, /^import \{ formatDuration as __ataP0 \} from 'ata-validator\/features\/formatDuration';$/m)
    assert.match(out.code, /^__ataWeb\.use\(__ataP0\);$/m)
    assert.match(out.code, /^import \{ Validator \} from 'ata-validator'$/m, "the file's own import is left as written")
    assert.equal(compileAway(KEPT({ type: 'string' }, '{ abortEarly: false }'), path.join(dir, 'b.js'), ata, { webEntry: web }), null)
  })

  // On an entry with every piece registered, a browser build of a file it reads
  // whole takes the engine alone and the pieces its own schemas name.
  const small = (code, o = {}) => { const out = compileAway(code, path.join(dir, 's.js'), ata, { webEntry: web, webSmall: true, coreOut: {}, ...o }); return out ? out.code : code }
  const onWhole = { skip: web && web.whole ? false : 'the installed entry has nothing registered' }
  it('a file read whole takes ata-validator/v2 with its pieces, and the errors of the entry', onWhole, () => {
    const code = small(KEPT(fm(['duration']), '{ abortEarly: false }'))
    assert.match(code, /^import \{ Validator \} from 'ata-validator\/v2'$/m)
    assert.match(code, /^import \{ Validator as __ataWeb \} from 'ata-validator\/v2';$/m)
    const fields = LIST === null ? 'richErrors' : 'errorCode'
    for (const n of ['formatDuration', 'order', fields]) assert.match(code, new RegExp(`features/${n}'`))
    if (LIST !== null) assert.doesNotMatch(code, /features\/richErrors'/)
    assert.doesNotMatch(code, /features\/branches|from 'ata-validator'/)
    assert.match(small(KEPT({ anyOf: [{ type: 'string' }, { type: 'number' }] }, '{ abortEarly: false }')), /features\/branches'/)
  })
  it('a file that keeps the entry gets no second copy of a piece it has', onWhole, () => {
    const schema = JSON.stringify(fm(COMMON))
    const code = `import { Validator } from 'ata-validator'\nexport const v = new Validator(${schema}, { abortEarly: false })\n`
    assert.equal(small(code), code)
    // The one piece it has not is still written.
    const lax = `import { Validator } from 'ata-validator'\nexport const v = new Validator({ type: 'string', pattern: '^a' }, { patternFallback: true })\n`
    assert.match(small(lax), /features\/patternFallback'/)
  })
  // The plugin leaves a piece out of such a file by the entry's own list, or by
  // name for an entry that has none, so what a bundle of the entry does not
  // carry is held here: a list that is off fails this test, not a page.
  it('what the entry with every piece does not carry is what the plugin knows of', onWhole, async () => {
    const { build } = await import('esbuild')
    const r = await build({ stdin: { contents: "export { Validator } from 'ata-validator'", resolveDir: dir }, bundle: true, write: false, metafile: true, format: 'esm', platform: 'browser', logLevel: 'silent' })
    const on = new Set(Object.keys(r.metafile.inputs).map((f) => path.basename(f).replace(/\.m?js$/, '')))
    const names = fs.readdirSync(path.join(web.dir, 'features')).filter((f) => f.endsWith('.d.ts')).map((f) => f.slice(0, -5)).filter((n) => n !== 'index')
    if (LIST !== null) {
      for (const n of LIST) assert.ok(n === 'branchCollapse' || on.has(n), `${n} is on the list and not in a bundle of the entry`)
      for (const n of ['richErrors', 'verbose', 'coerceTypes', 'removeAdditional', 'errorMessages', 'metaschemas', 'patternFallback', 'codegen', 'formats']) assert.ok(!LIST.has(n) && !on.has(n), n)
      return
    }
    assert.ok(on.has('formats') && on.has('uri'), 'every format is on it by its group')
    const lacks = names.filter((n) => !on.has(n) && !/^format[A-Z]/.test(n))
    // No schema or option is answered with codegen or standardSchema.
    assert.deepEqual(lacks.sort(), ['codegen', 'patternFallback', 'standardSchema'])
  })
  it('a file that keeps an entry with a list gets the pieces that entry lacks, a format by its own piece', { skip: LIST === null ? 'the installed entry has every piece' : false }, async () => {
    const page = (schema, o = '{ abortEarly: false }') => `import { Validator } from 'ata-validator'\nexport const v = new Validator(${JSON.stringify(schema)}, ${o})\nexport const check = (d) => v.validate(d)\n`
    const pieces = (code) => [...code.matchAll(/features\/(\w+)'/g)].map((m) => m[1])
    const many = fm([...COMMON, 'duration', 'ipv6', 'json-pointer', 'iri', 'uri-template'])
    assert.deepEqual(pieces(small(page(many))), ['formatIri', 'formatJsonPointer', 'formatUriTemplate'])
    assert.deepEqual(pieces(small(page({ $ref: D7 }))), ['metaschemas'])
    assert.deepEqual(pieces(small(page({ type: 'integer' }, '{ coerceTypes: true, abortEarly: false }'))), ['coerceTypes'])
    assert.deepEqual(pieces(small(page({ type: 'integer', errorMessage: 'a number' }))), ['errorMessages'])
    // Built and run: nothing is refused, and the rejection names each format.
    const root = await fsp.mkdtemp(path.join(dir, 'lacks-'))
    fs.writeFileSync(path.join(root, 'a.js'), page(many))
    const { check } = await fresh((await esbuildPage(root, ['a.js'], false))('a.js'))
    assert.equal(check({ 'json-pointer': '/a', iri: 'https://e.com/\u00fc', 'uri-template': '{a}' }).valid, true)
    assert.deepEqual(check({ 'json-pointer': 'a', iri: 'x', 'uri-template': '{' }).errors.map((e) => e.params.format), ['json-pointer', 'iri', 'uri-template'])
  })
  it('a file it does not read whole, or whose validator leaves it, keeps the entry', onWhole, () => {
    const s = JSON.stringify(fm(['duration']))
    const o = '{ abortEarly: false }'
    const rows = {
      'an exported instance': `import { Validator } from 'ata-validator'\nexport const v = new Validator(${s}, ${o})\n`,
      'exported by name': `import { Validator } from 'ata-validator'\nconst v = new Validator(${s}, ${o})\nexport { v }\n`,
      'the default export': `import { Validator } from 'ata-validator'\nexport default new Validator(${s}, ${o})\n`,
      'in an exported object': `import { Validator } from 'ata-validator'\nexport const forms = { a: new Validator(${s}, ${o}) }\n`,
      'one schema not known': `import { Validator } from 'ata-validator'\nconst v = new Validator(${s}, ${o})\nexport const mk = (x) => [v.isValidObject(x), new Validator(x, ${o})]\n`,
      'a subclass': `import { Validator } from 'ata-validator'\nclass F extends Validator {}\nconst v = new Validator(${s}, ${o})\nexport const c = (d) => [v.validate(d), new F(d)]\n`,
      'a document not known': `import { Validator } from 'ata-validator'\nconst v = new Validator(${s}, ${o})\nexport const add = (d) => v.addSchema(d)\n`,
    }
    for (const [label, code] of Object.entries(rows)) assert.doesNotMatch(small(code), /ata-validator\/v2/, label)
    assert.doesNotMatch(small(KEPT(fm(['duration']), o), { webSmall: false }), /ata-validator\/v2/, 'a build not known to be a browser one')
  })
  // What is minified here is ata-validator's own source: a page with no plugin.
  for (const [name, bundle] of Object.entries({
    webpack: async (entry, out) => run((await import('webpack')).default, entry, out),
    rspack: async (entry, out) => run((await import('@rspack/core')).rspack, entry, out),
    vite: async (entry, out) => { const { build } = await import('vite'); await build({ root: out, configFile: false, logLevel: 'silent', build: { outDir: out, emptyOutDir: false, lib: { entry, formats: ['iife'], name: 'x', fileName: () => 'a.js' } } }) },
  })) {
    it(`${name}, minified, with no plugin: the root import answers with nothing registered, and is left out where only defineSchema is used`, onWhole, async () => {
      const root = await fsp.mkdtemp(path.join(dir, name + '-'))
      const page = async (label, code) => {
        const out = path.join(root, label)
        fs.mkdirSync(out)
        fs.writeFileSync(path.join(out, 'in.mjs'), code)
        await bundle(path.join(out, 'in.mjs'), out)
        const text = fs.readFileSync(path.join(out, 'a.js'), 'utf8')
        const context = vm.createContext({ TextDecoder, URL })
        vm.runInContext(text, context)
        return { text, answer: context.answer }
      }
      const asked = `globalThis.answer = JSON.stringify([new Validator({ format: 'email' }).validate('x').errors[0].code, new Validator({ format: '${LIST === null ? 'idn-hostname' : 'hostname'}' }).validate('a..b').valid, new Validator({ properties: { a: { type: 'string' } } }).validate({ a: 'b' }).valid])`
      assert.equal((await page('import', "import { Validator } from 'ata-validator'\n" + asked)).answer, '["ATA3001",false,true]')
      const { text } = await page('declared', "import { defineSchema } from 'ata-validator'\nglobalThis.answer = defineSchema({ type: 'string' }).type")
      assert.ok(text.length < 2048, `${text.length} bytes for defineSchema alone`)
    })
  }
  it('the page that takes it is smaller than the entry by most of the entry', onWhole, async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'small-'))
    fs.writeFileSync(path.join(root, 'a.js'), KEPT(fm(['email']), '{ abortEarly: false }'))
    const { build } = await import('esbuild')
    const size = async (plugins) => (await build({ entryPoints: [path.join(root, 'a.js')], absWorkingDir: root, bundle: true, minify: true, format: 'esm', platform: 'browser', write: false, logLevel: 'silent', plugins })).outputFiles[0].contents.length
    const [a, b] = [await size([]), await size([esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false })])]
    assert.ok(b * 2 < a, `${b} bytes with the plugin, ${a} without`)
  })

  it('a schema the build cannot read is reported and gets nothing', () => {
    const coreOut = {}
    const out = compileAway("import { Validator } from 'ata-validator'\nexport const mk = (s) => new Validator(s, { abortEarly: false })\n", path.join(dir, 'c.js'), ata, { webEntry: web, coreOut })
    assert.equal(out, null)
    // No gap where the entry has every piece: the file keeps that entry.
    assert.equal((coreOut.unread || []).length, web.whole && LIST === null ? 0 : 1)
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
    if (web.whole) assert.equal(out, null, 'the entry has the pieces of the schema: the file is left as written')
    else {
      assert.doesNotMatch(out.code, /features\/richErrors/)
      assert.match(out.code, /features\/formatDuration/)
    }
    assert.equal((coreOut.refused || []).some((r) => /richErrors/.test(r.reason)), !web.whole || LIST !== null)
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
    // An entry with every piece has these already.
    assert.deepEqual(coreOut.names, web.whole ? [] : ['defaults', 'formatDuration', 'uniqueItems'])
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

  // A login form left on the runtime (compileAway: false), bundled for the
  // browser: its first call validates. On 2.0.0-rc.2 the plugin looked for
  // the entry at a path that release no longer ships, registered nothing,
  // said nothing, and the page threw on its first call.
  it('the runtime fallback page of a login form validates on its first call', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'login-'))
    const login = { type: 'object', properties: { email: { type: 'string', minLength: 1, format: 'email' }, password: { type: 'string', minLength: 8 } }, required: ['email', 'password'] }
    fs.writeFileSync(path.join(root, 'page.js'), `import { Validator } from 'ata-validator'\nconst V = new Validator(${JSON.stringify(login)})\nexport const validate = (data) => { const r = V.validate(data); return r.valid ? null : r.errors.map((e) => e.instancePath + ' ' + e.message) }\n`)
    const { build } = await import('esbuild')
    const warn = []
    const r = await build({ entryPoints: [path.join(root, 'page.js')], absWorkingDir: root, bundle: true, format: 'esm', platform: 'browser', write: false, logLevel: 'silent', plugins: [esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false, compileAway: false, logger: { info () {}, warn: (m) => warn.push(m) } })] })
    assert.deepEqual(warn, [])
    const out = `${root}-out.mjs`
    fs.writeFileSync(out, r.outputFiles[0].text)
    const page = await fresh(out)
    assert.equal(page.validate({ email: 'a@b.co', password: '12345678' }), null)
    const bad = page.validate({ email: 'nope', password: '1' })
    assert.ok(Array.isArray(bad) && bad.some((m) => m.startsWith('/email ')) && bad.some((m) => m.startsWith('/password ')), JSON.stringify(bad))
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
    const { Validator } = await import(pathToFileURL(path.join(deps, web.whole ? 'ata-validator_v2.js' : 'ata-validator.js')).href)
    const cjs = async (n) => { const m = await import(pathToFileURL(path.join(deps, `ata-validator_features_${n}.js`)).href); return m[n] ?? m.default[n] }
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
      const needs = webInternal.asker('/nowhere/features.mjs', pathToFileURL(path.join(tmp, name)), W)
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
