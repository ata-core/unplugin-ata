// The 2.0 core: a file whose validators compile-away keeps on the runtime, but
// whose schemas, options and addSchema() documents the build reads, imports
// ata-validator/v2/plugin-core and registers only what featuresFor() names
// (src/compile-away.js planCore, src/feature-core.js). The ata-validator with
// that core is not published: ATA_V2_TEST names a checkout of it, which is
// copied into each fixture's node_modules (a symlink takes the package out of
// node_modules for Vite, which then treats it as application source). Without
// it only the 1.x case runs.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

import { compileAway } from '../src/compile-away.js'
import { __internal } from '../src/core.js'
import { featureCoreFor, idnaFor } from '../src/feature-core.js'
import { webEntryFor } from '../src/web-entry.js'
import esbuildPlugin from '../src/esbuild.js'
import vitePlugin from '../src/vite.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const V2 = process.env.ATA_V2_TEST || null
// The JSON Schema Test Suite: in a checkout it is tests/suite; a packed
// ata-validator has none, and ATA_V2_SUITE names one.
const SUITE = process.env.ATA_V2_SUITE || (V2 ? path.join(V2, 'tests', 'suite') : null)
// The suite's 2020-12 and draft-07 groups, each with its schema (`$schema`
// set for the dialect), its tests and the documents it names, by URL. Since
// JSON-Schema-Test-Suite e2a68a1 the suite is one tree with a registry per
// case, which the checkout's tests/suite-loader.js reads; before it, one
// directory per dialect shared one remotes directory.
function suiteGroups () {
  const DIALECTS = [['draft2020-12', 'https://json-schema.org/draft/2020-12/schema'], ['draft7', 'http://json-schema.org/draft-07/schema#']]
  const isSchema = (s) => typeof s === 'object' && s !== null
  const out = []
  const loader = V2 && !process.env.ATA_V2_SUITE ? path.join(V2, 'tests', 'suite-loader.js') : null
  if (loader && fs.existsSync(path.join(SUITE, 'validation'))) {
    const s = createRequire(import.meta.url)(loader)
    for (const [d] of DIALECTS) for (const c of s.cases(d)) if (isSchema(c.schema)) out.push({ schema: c.schema, tests: c.tests, remotes: s.registry(c) })
    return out
  }
  const remotes = {}
  ;(function collect (d, prefix) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) collect(path.join(d, e.name), prefix + e.name + '/')
      else if (e.name.endsWith('.json')) remotes['http://localhost:1234/' + prefix + e.name] = JSON.parse(fs.readFileSync(path.join(d, e.name), 'utf8'))
    }
  })(path.join(SUITE, 'remotes'), '')
  for (const [dialect, uri] of DIALECTS) {
    const at = path.join(SUITE, 'tests', dialect)
    for (const f of fs.readdirSync(at).filter((x) => x.endsWith('.json')).sort()) {
      for (const g of JSON.parse(fs.readFileSync(path.join(at, f), 'utf8'))) {
        if (!isSchema(g.schema)) continue
        const schema = '$schema' in g.schema ? g.schema : { $schema: uri, ...g.schema }
        out.push({ schema, tests: g.tests, remotes: JSON.stringify(g.schema).includes('localhost:1234') ? remotes : {} })
      }
    }
  }
  return out
}
const needsV2 = V2 && fs.existsSync(path.join(V2, 'index.v2.core.mjs')) ? false : 'set ATA_V2_TEST to an ata-validator checkout with ./v2/plugin-core'
// A copy that has the 2.0 browser entry (lib/core/entry.mjs) takes the
// pieces there, file by file, and moves nothing to this core: those files
// are test/web-entry.test.js's.
const webTakes = !needsV2 && fs.existsSync(path.join(V2, 'lib', 'core', 'entry.mjs')) ? 'this checkout has the 2.0 browser entry, which takes these files (test/web-entry.test.js)' : false

// The files of the package as a project installs them, from a checkout or
// from a packed copy. With `rootV2` the root export a browser build takes
// is the 2.0 browser entry, as it is from 2.0.0; without it, the 1.x entry,
// as on the branches before the release, which the plugin does not rewrite.
function copyAta(dest, rootV2 = true) {
  fs.mkdirSync(dest, { recursive: true })
  for (const e of fs.readdirSync(V2, { withFileTypes: true })) {
    if (e.isDirectory() ? !['lib', 'bin', 'features'].includes(e.name) : !/^(package\.json|.*\.(m?js|cjs|d\.ts))$/.test(e.name)) continue
    fs.cpSync(path.join(V2, e.name), path.join(dest, e.name), { recursive: true })
  }
  const pj = path.join(dest, 'package.json')
  const pkg = JSON.parse(fs.readFileSync(pj, 'utf8'))
  pkg.exports['.'].browser = rootV2 ? { import: './index.v2.browser.mjs', require: pkg.exports['.'].browser.require } : { import: './index.browser.mjs', require: './index.js' }
  fs.writeFileSync(pj, JSON.stringify(pkg, null, 2))
}

let dir
let ata
let core
let F
let n = 0
const file = (name = `m${n++}.js`) => path.join(dir, name)
before(async () => {
  ata = await __internal.loadAta()
  if (needsV2) return
  dir = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-core-'))
  copyAta(path.join(dir, 'node_modules', 'ata-validator'))
  core = await featureCoreFor(file('probe.js'))
  F = await import(pathToFileURL(path.join(dir, 'node_modules', 'ata-validator', 'features', 'index.mjs')).href)
})
after(async () => { if (dir) await fsp.rm(dir, { recursive: true, force: true }) })

const rewrite = (src, opts = {}) => {
  const coreOut = {}
  const out = compileAway(src, file(), ata, { featureCore: core, coreOut, ir: true, ...opts })
  return { code: out ? out.code : src, out: coreOut }
}
// The features a rewritten file registers: each imported from its own export.
const registered = (code) => {
  const imports = [...code.matchAll(/^import \{ (\w+) as (__ataF\d+) \} from 'ata-validator\/features\/(\w+)';$/gm)]
  for (const m of imports) assert.equal(m[1], m[3])
  const m = /__ataCore\.use\(([^)]*)\)/.exec(code)
  const used = m ? m[1].split(',').map((x) => x.trim()) : []
  assert.deepEqual(used.sort(), imports.map((x) => x[2]).sort())
  return imports.map((x) => x[1]).sort()
}

const SCHEMA = { type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' }, tags: { type: 'array', items: { type: 'string' }, uniqueItems: true }, site: { type: 'string', format: 'uri' } } }
const KEPT = (schema, opts) => `import { Validator } from 'ata-validator'
const schema = ${JSON.stringify(schema)}
const v = new Validator(schema, ${opts})
export const check = (d) => v.validate(d)
`

// IDNA2008 in a browser bundle: `import 'ata-validator/idna'` leaves the
// checks under this key of globalThis, and a Validator reads the key on its
// first call that needs them. A bundle loaded here would find what an earlier
// one left, so the key is cleared before each is imported, and a bundle's
// answers are taken before the next is loaded.
const IDNA = Symbol.for('ata-validator.idna')
const fresh = (file) => { delete globalThis[IDNA]; return import(pathToFileURL(file).href) }
// Text only lib/idna-impl.js holds (its label separators), as a bundler
// writes it.
const IDNA_CODE = /。．｡|\\u3002\\uFF0E\\uFF61/i
const idnaImports = (code) => (code.match(/^import 'ata-validator\/idna';?$/gm) || []).length
const IDN = { type: 'object', properties: { host: { type: 'string', format: 'idn-hostname' } } }
// What Node answers for each, where IDNA2008 is always present.
const IDN_DOCS = [[{ host: 'münchen.de' }, true], [{ host: 'xn--mnchen-3ya.de' }, true], [{ host: '-münchen.de' }, false], [{ host: 'xn--a.de' }, false], [{ host: 'a..b' }, false], [{}, true]]
const idnRows = (check) => IDN_DOCS.map(([d]) => { try { return check(structuredClone(d)).valid } catch (e) { return String(e && e.message) } })
const IDN_WANT = IDN_DOCS.map(([, valid]) => valid)

describe('the 2.0 core', { skip: needsV2 || webTakes }, () => {
  it('a static schema the runtime keeps: the core and exactly its features', () => {
    const { code, out } = rewrite(KEPT(SCHEMA, "{ abortEarly: false, formats: { color: (s) => /^#[0-9a-f]{6}$/i.test(s) } }"))
    const want = F.featuresFor(SCHEMA, { formats: { color: () => true } }).sort()
    assert.deepEqual(out.names, want)
    assert.deepEqual(registered(code), want)
    assert.deepEqual(want, ['formatEmail', 'formatUri', 'uniqueItems'])
    assert.match(code, /import \{ Validator \} from 'ata-validator\/v2\/plugin-core'/)
    assert.doesNotMatch(code, /from 'ata-validator'/)
  })

  it('options change the set', () => {
    const names = (opts) => rewrite(KEPT({ ...SCHEMA, properties: { ...SCHEMA.properties, n: { type: 'integer', default: 1 } } }, opts)).out.names
    assert.deepEqual(names('{ abortEarly: false }'), ['defaults', 'formatEmail', 'formatUri', 'uniqueItems'])
    assert.deepEqual(names('{ abortEarly: false, useDefaults: false }'), ['formatEmail', 'formatUri', 'uniqueItems'])
    assert.deepEqual(names("{ abortEarly: false, formats: { email: (s) => s.includes('@'), uri: (s) => s.length > 0 } }"), ['defaults', 'uniqueItems'])
    // assertFormat: false strips the format checks through the formatsOff
    // feature.
    assert.deepEqual(names('{ abortEarly: false, assertFormat: false }'), ['defaults', 'formatsOff', 'uniqueItems'])
    assert.deepEqual(names('{ verbose: true }'), ['defaults', 'formatEmail', 'formatUri', 'uniqueItems', 'verbose'])
    // A draft-07 tuple reads through the draft7 group; draft-07 definitions
    // alone do not.
    assert.deepEqual(rewrite(KEPT({ $schema: 'http://json-schema.org/draft-07/schema#', items: [{ type: 'string' }], additionalItems: false }, '{ abortEarly: false }')).out.names, ['draft7'])
    assert.deepEqual(rewrite(KEPT({ $schema: 'http://json-schema.org/draft-07/schema#', definitions: { a: { type: 'string' } }, properties: { x: { $ref: '#/definitions/a' } } }, '{ abortEarly: false }')).out.names, [])
    // Registered, richErrors would give every validator of the bundle the
    // rich fields: that module stays on the full entry.
    assert.match(rewrite(KEPT(SCHEMA, '{ richErrors: true }')).out.skip, /richErrors/)
  })

  it('documents given to addSchema() count', () => {
    const src = `import { Validator } from 'ata-validator'
const shared = { $id: 'https://example.com/shared', type: 'object', properties: { home: { type: 'string', format: 'uri' } } }
const v = new Validator({ type: 'object', properties: { owner: { $ref: 'https://example.com/shared' } } })
v.addSchema(shared)
export const check = (d) => v.validate(d)
`
    const { code, out } = rewrite(src)
    // A reference into a registered document fills defaults through it.
    const want = F.featuresFor({ type: 'object', properties: { owner: { $ref: 'https://example.com/shared' } } }, undefined, [{ $id: 'https://example.com/shared', type: 'object', properties: { home: { type: 'string', format: 'uri' } } }]).sort()
    assert.deepEqual(want, ['defaults', 'formatUri'])
    assert.deepEqual(out.names, want)
    assert.deepEqual(registered(code), want)
  })

  it("a schema that asserts idn-hostname or idn-email imports 'ata-validator/idna', and no other schema does", () => {
    const kept = (schema, opts = '{ abortEarly: false }') => rewrite(KEPT(schema, opts))
    const one = (name) => ({ type: 'object', properties: { p: { type: 'string', format: name } } })
    // At the root, and through a $ref.
    let r = kept(IDN)
    assert.deepEqual(r.out.names, ['formatIdnHostname'])
    assert.equal(idnaImports(r.code), 1)
    assert.equal(idnaImports(kept(one('idn-email')).code), 1)
    assert.equal(idnaImports(kept({ type: 'object', properties: { a: { $ref: '#/$defs/host' } }, $defs: { host: { type: 'string', format: 'idn-hostname' } } }).code), 1)
    // No idn format: no import, whatever else the schema asserts.
    for (const schema of [SCHEMA, one('hostname'), one('email'), { type: 'object', properties: { format: { const: 'idn-hostname' } } }]) {
      r = kept(schema)
      assert.ok(Array.isArray(r.out.names), JSON.stringify(schema))
      assert.equal(idnaImports(r.code), 0, JSON.stringify(schema))
      assert.doesNotMatch(r.code, /ata-validator\/idna/)
    }
    // Inside the formats group, whose name does not say which formats it is for.
    const many = { type: 'object', properties: Object.fromEntries(['email', 'date', 'date-time', 'ipv6', 'time', 'uri-template', 'duration', 'uuid', 'regex', 'idn-email'].map((n, i) => ['p' + i, { type: 'string', format: n }])) }
    r = kept(many)
    assert.deepEqual(r.out.names, ['formats'])
    assert.equal(idnaImports(r.code), 1)
    delete many.properties.p9
    r = kept(many)
    assert.deepEqual(r.out.names, ['formats'])
    assert.equal(idnaImports(r.code), 0)
    // In a document given to addSchema(), and in one of the schemas option.
    const doc = { $id: 'https://example.com/host', type: 'string', format: 'idn-hostname' }
    const ref = { type: 'object', properties: { host: { $ref: 'https://example.com/host' } } }
    r = rewrite(`import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(ref)}, { abortEarly: false })\nv.addSchema(${JSON.stringify(doc)})\nexport const check = (d) => v.validate(d)\n`)
    assert.ok(Array.isArray(r.out.names))
    assert.equal(idnaImports(r.code), 1)
    r = kept(ref, `{ abortEarly: false, schemas: [${JSON.stringify(doc)}] }`)
    assert.ok(Array.isArray(r.out.names))
    assert.equal(idnaImports(r.code), 1)
    // Where the format is not ata's check, the page is not refused and needs
    // no import: assertFormat: false, and a function of the caller's for the
    // name. One name given, the other asserted: the import.
    assert.equal(idnaImports(kept(IDN, '{ abortEarly: false, assertFormat: false }').code), 0)
    assert.equal(idnaImports(kept(IDN, "{ abortEarly: false, formats: { 'idn-hostname': (s) => s.length > 0 } }").code), 0)
    const both = { type: 'object', properties: { host: IDN.properties.host, mail: { type: 'string', format: 'idn-email' } } }
    assert.equal(idnaImports(kept(both, "{ abortEarly: false, formats: { 'idn-hostname': (s) => s.length > 0 } }").code), 1)
    // Two validators of one file: one import.
    r = rewrite(KEPT(IDN, '{ abortEarly: false }') + `const w = new Validator(${JSON.stringify(one('idn-email'))}, { abortEarly: false })\nexport const other = (d) => w.validate(d)\n`)
    assert.deepEqual(r.out.names, ['formatIdnEmail', 'formatIdnHostname'])
    assert.equal(idnaImports(r.code), 1)
  })

  it("a file that imports 'ata-validator/idna' itself still moves to the core, and gets no second import", () => {
    const r = rewrite("import 'ata-validator/idna'\n" + KEPT(IDN, '{ abortEarly: false }'))
    assert.deepEqual(r.out.names, ['formatIdnHostname'])
    assert.match(r.code, /import \{ Validator \} from 'ata-validator\/v2\/plugin-core'/)
    assert.equal(idnaImports(r.code), 1)
  })

  it('a validator compiled at build time holds its own IDNA2008 and gets no import', () => {
    const r = rewrite(`import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(IDN)})\nexport const check = (d) => v.validate(d)\n`)
    assert.match(r.out.skip, /no validator is left on the runtime/)
    assert.match(r.code, /__ataCompiled0/)
    assert.doesNotMatch(r.code, /ata-validator\/idna/)
  })

  it("a validator left on the full entry imports 'ata-validator/idna' where the build reads an idn format in its schema", () => {
    // An exported instance stays on the full entry, which refuses the schema
    // the same way. `idna` is the specifier where the ata-validator the file
    // resolves is a 2.0 copy (src/feature-core.js idnaFor), for any target.
    const src = (schema, opts = '{ abortEarly: false }') => `import { Validator } from 'ata-validator'\nexport const v = new Validator(${JSON.stringify(schema)}, ${opts})\n`
    const run = (code, opts) => { const out = compileAway(code, file(), ata, { ir: true, ...opts }); return out ? out.code : code }
    assert.equal(idnaFor(file()), 'ata-validator/idna')
    assert.equal(core.idna, 'ata-validator/idna')
    for (const opts of [{ featureCore: core, idna: core.idna }, { idna: core.idna }]) {
      const code = run(src(IDN), opts)
      assert.equal(idnaImports(code), 1)
      assert.match(code, /import \{ Validator \} from 'ata-validator'/)
      assert.equal(run(src(SCHEMA), opts), src(SCHEMA))
      assert.equal(run(src(IDN, '{ abortEarly: false, assertFormat: false }'), opts), src(IDN, '{ abortEarly: false, assertFormat: false }'))
      assert.equal(idnaImports(run("import 'ata-validator/idna'\n" + src(IDN), opts)), 1)
      // Options the build cannot read: the schema's text decides.
      assert.equal(idnaImports(run(src(IDN, 'window.options'), opts)), 1)
      // A document the file gives the instance through addSchema().
      const doc = { $id: 'https://example.com/host', type: 'string', format: 'idn-hostname' }
      const withDoc = (d) => src({ type: 'object', properties: { host: { $ref: 'https://example.com/host' } } }) + `v.addSchema(${JSON.stringify(d)})\n`
      assert.equal(idnaImports(run(withDoc(doc), opts)), 1)
      assert.equal(run(withDoc({ ...doc, format: 'hostname' }), opts), withDoc({ ...doc, format: 'hostname' }))
    }
    // An ata-validator that is not such a copy (1.x): nothing is written.
    assert.equal(run(src(IDN), {}), src(IDN))
    // The resolver of @hookform/resolvers builds its Validator on that entry too.
    const form = `import { ataResolver } from '@hookform/resolvers/ata-validator'\nexport const resolver = ataResolver(${JSON.stringify(IDN)}, { coerceTypes: true })\n`
    assert.equal(idnaImports(run(form, { idna: core.idna, zodResolver: false })), 1)
  })

  it('a validator handed to a Standard Schema consumer registers standardSchema, and one only called does not', () => {
    const src = `import { Validator } from 'ata-validator'
import { sValidator } from '@hono/standard-validator'
const v = new Validator(${JSON.stringify(SCHEMA)}, { abortEarly: false })
export const route = sValidator('json', v)
`
    const { code, out } = rewrite(src)
    assert.deepEqual(out.names, ['formatEmail', 'formatUri', 'standardSchema', 'uniqueItems'])
    assert.deepEqual(registered(code), out.names)
    // featuresFor() does not name it: it follows from where the validator goes.
    assert.ok(!F.featuresFor(SCHEMA, { abortEarly: false }).includes('standardSchema'))
    assert.ok(!rewrite(KEPT(SCHEMA, '{ abortEarly: false }')).out.names.includes('standardSchema'))
  })

  it('two validators of one module that together cross to the formats group take the group alone', () => {
    const fm = (names) => ({ type: 'object', properties: Object.fromEntries(names.map((n, i) => ['p' + i, { type: 'string', format: n }])) })
    const A = fm(['email', 'date', 'date-time', 'ipv6'])
    const B = fm(['time', 'uri-template', 'idn-email', 'duration', 'uuid', 'regex'])
    // Each alone is smaller as names; together as the group, as ata decides
    // for one schema holding all ten. The sets sit well clear of the crossing
    // by features/format-sizes.mjs (on 01d7553: 1,815 and 1,291 B as names,
    // 3,085 together, against 2,708 for the group), so a regenerated table
    // that moves a figure by a few bytes does not flip them; the sets of
    // three before sat at 2,708 exactly.
    assert.ok(!F.featuresFor(A).includes('formats'))
    assert.ok(!F.featuresFor(B).includes('formats'))
    const two = (a, b) => `import { Validator } from 'ata-validator'\nconst a = new Validator(${JSON.stringify(a)}, { abortEarly: false })\nconst b = new Validator(${JSON.stringify(b)}, { abortEarly: false })\nexport const check = (d) => [a.validate(d), b.validate(d)]\n`
    const { code, out } = rewrite(two(A, B))
    assert.deepEqual(out.names, ['formats'])
    assert.deepEqual(registered(code), ['formats'])
    // The join is ata's own.
    assert.deepEqual(out.names, F.joinFeatures(F.featuresFor(A), F.featuresFor(B)).sort())
    // A group one validator asks for drops the names another asks for that
    // it holds: no check twice.
    const both = fm(['email', 'date', 'date-time', 'ipv6', 'time', 'uri-template', 'idn-email', 'duration', 'uuid', 'regex'])
    assert.ok(F.featuresFor(both).includes('formats'))
    // ata's joinFeatures() decides formatUri against the uri group with the
    // formats group in: both groups here, as featuresFor() answers for one
    // schema with all of these formats.
    const joined = rewrite(two(both, fm(['email', 'uri']))).out.names
    assert.deepEqual(joined, ['formats', 'uri'])
    assert.deepEqual(joined, F.featuresFor(fm(['email', 'date', 'date-time', 'ipv6', 'time', 'uri-template', 'idn-email', 'duration', 'uuid', 'regex', 'uri'])).sort())
    assert.deepEqual(out.names, F.featuresFor(fm(['email', 'date', 'date-time', 'ipv6', 'time', 'uri-template', 'idn-email', 'duration', 'uuid', 'regex'])).sort())
  })

  it('a site the build cannot read keeps the full entry', () => {
    for (const [src, why] of [
      [KEPT(SCHEMA, '{ formats: { color: isColor } }').replace("import { Validator } from 'ata-validator'", "import { Validator } from 'ata-validator'\nimport { isColor } from './colors.js'"), /options/],
      ["import { Validator } from 'ata-validator'\nexport const make = (schema) => new Validator(schema, { abortEarly: false })\n", /not a const of its own/],
      [KEPT(SCHEMA, '{ abortEarly: false }').replace('export const check = (d) => v.validate(d)', 'export { v }'), /used other than/],
      [KEPT(SCHEMA, '{ abortEarly: false }') + 'export const add = (doc) => v.addSchema(doc)\n', /addSchema\(\) is not a value/],
      [KEPT(SCHEMA, '{ abortEarly: false }') + 'export const V = Validator\n', /other than as `new Validator/],
      [KEPT(SCHEMA, '{ abortEarly: false }') + "export const load = () => import('ata-validator')\n", /named here/],
      [KEPT(SCHEMA, '{ abortEarly: false }').replace("import { Validator } from 'ata-validator'", "import { Validator, defineSchema } from 'ata-validator'") + 'export const d = defineSchema\n', /defineSchema from ata-validator is used/],
    ]) {
      const { code, out } = rewrite(src)
      assert.match(out.skip || '', why, src)
      assert.doesNotMatch(code, /plugin-core/)
    }
  })

  it('a module with one static site and one it cannot read stays on the full entry', () => {
    const src = `import { Validator } from 'ata-validator'
const a = new Validator(${JSON.stringify(SCHEMA)}, { abortEarly: false })
export const one = (d) => a.validate(d)
export const two = (schema, d) => new Validator(schema, { abortEarly: false }).validate(d)
`
    const { code, out } = rewrite(src)
    assert.match(out.skip, /schema is not a value/)
    assert.doesNotMatch(code, /plugin-core/)
    assert.match(code, /from 'ata-validator'/)
  })

  it('a site compile-away takes leaves the rest to the core, and a file with none left is not touched by it', () => {
    const src = `import { Validator } from 'ata-validator'
const a = new Validator({ type: 'string', format: 'email' })
const b = new Validator(${JSON.stringify(SCHEMA)}, { abortEarly: false })
export const one = (d) => a.validate(d)
export const two = (d) => b.validate(d)
`
    const { code, out } = rewrite(src)
    assert.deepEqual(out.names, ['formatEmail', 'formatUri', 'uniqueItems'])
    assert.match(code, /__ataCompiled0/)
    const only = rewrite("import { Validator } from 'ata-validator'\nconst a = new Validator({ type: 'string' })\nexport const one = (d) => a.validate(d)\n")
    assert.match(only.out.skip, /no validator is left/)
  })

  it('ataResolver with options compile-away does not take: the resolver around a core Validator', () => {
    const src = `import { ataResolver } from '@hookform/resolvers/ata-validator'
const schema = ${JSON.stringify(SCHEMA)}
export const resolver = ataResolver(schema, { abortEarly: false, formats: { phone: (s) => /^[0-9 +]{7,}$/.test(s) } }, { raw: true })
`
    const { code, out } = rewrite(src)
    assert.deepEqual(out.names, ['formatEmail', 'formatUri', 'uniqueItems'])
    assert.match(code, /__ataCoreResolver\(new __ataCore\(schema, \{ abortEarly: false, formats: [^\n]*\}\), \{ raw: true \}\)/)
    assert.doesNotMatch(code, /@hookform\/resolvers\/ata-validator/)
  })

  it('an rjsf form left on its runtime validator keeps the full entry', () => {
    const src = `import Form from '@rjsf/core'
import validator from '@rjsf/validator-ata'
import { Validator } from 'ata-validator'
const v = new Validator(${JSON.stringify(SCHEMA)}, { abortEarly: false })
export const check = (d) => v.validate(d)
export const el = (schema) => <Form schema={schema} validator={validator} />
`
    const { code, out } = rewrite(src)
    assert.match(out.skip, /@rjsf\/validator-ata keeps its own ata-validator/)
    assert.doesNotMatch(code, /plugin-core/)
  })

  it('a schema the core refuses for another reason keeps the full entry', () => {
    const { out } = rewrite(KEPT({ type: 'string' }, '{ coerceTypes: true, bogus: 1 }'))
    assert.match(out.skip, /refuses a schema: ata2: option bogus/)
  })
})

// Builds: the page as a browser gets it, before (the full 2.0 entry, which
// the root import becomes in 2.0) and after.
const FULL = () => path.join(dir, 'node_modules', 'ata-validator', 'index.v2.browser.mjs')
// The full entry as a page that needs them has it: the 2.0 entries wire in
// every schema-decided group, and leave verbose, the meta-schemas, error
// messages, coercion, removal and assertFormat: false (formatsOff), like
// richErrors, to Validator.use() by the page, and IDNA2008 to its import of
// ata-validator/idna. Registered, each changes only a validator that asks for it (an option
// or a keyword); richErrors and codegen would change every one, and are left
// out.
const fullShim = () => {
  const p = path.join(dir, 'full-entry.mjs')
  const own = ['verbose', 'metaschemas', 'errorMessages', 'coerceTypes', 'removeAdditional', 'formatsOff']
  if (!fs.existsSync(p)) fs.writeFileSync(p, `import 'ata-validator/idna'\nimport { Validator } from ${JSON.stringify(FULL())}\n${own.map((n) => `import { ${n} } from 'ata-validator/features/${n}'\n`).join('')}Validator.use(${own.join(', ')})\nexport { Validator }\n`)
  return p
}
const asFull = () => ({ name: 'ata-full', setup(b) { b.onResolve({ filter: /^ata-validator$/ }, () => ({ path: fullShim() })) } })
async function esbuildPage(root, entries, features, extra = {}, plugin = {}) {
  const { build } = await import('esbuild')
  // Outside the root: the plugin scans the root, and a built bundle there is
  // read as a source of the application.
  const outdir = `${root}-${features === false ? 'full' : 'core'}`
  await fsp.rm(outdir, { recursive: true, force: true })
  await build({ entryPoints: entries.map((e) => path.join(root, e)), absWorkingDir: root, bundle: true, format: 'esm', platform: 'browser', outdir, write: true, logLevel: 'silent', ...extra, plugins: [asFull(), esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false, features, ...plugin })] })
  const at = (e) => path.join(outdir, e)
  at.all = () => fs.readdirSync(outdir).map((f) => fs.readFileSync(path.join(outdir, f), 'utf8')).join('\n')
  return at
}
const answers = (v, docs) => docs.map((d) => {
  try {
    const a = v.isValidObject(structuredClone(d))
    const r = v.validate(structuredClone(d))
    return [a, r.valid, r.valid ? null : r.errors.map((e) => [e.keyword, e.instancePath, e.schemaPath, e.message, JSON.stringify(e.params)])]
  } catch (e) { return ['throw', String(e && e.message)] }
})

describe('the 2.0 core in a bundle', { skip: needsV2 || webTakes }, () => {
  it('validates as the full entry on suite schemas, and never refuses', async (t) => {
    const root = await fsp.mkdtemp(path.join(dir, 'suite-'))
    // Each with an option the build does not write into a module, so the
    // validator stays on the runtime: from ata-validator 2.0.0 assertFormat
    // and a format function alone are compiled.
    const OPTS = ['{ abortEarly: false }', '{ abortEarly: false, assertFormat: false }', "{ abortEarly: false, formats: { 'x-test': (s) => s === 'x' } }", '{ verbose: true }']
    const entries = []
    const docs = []
    let i = 0
    let withRemotes = 0
    for (const g of suiteGroups()) {
      const { schema, remotes } = g
      // Every group that names a remote, the documents it names in the
      // `schemas` option or through addSchema() in turn; a sample of every
      // third of the rest, options in turn.
      const remote = Object.keys(remotes).length > 0
      if (!remote && (i++ % 3) !== 0) continue
      const name = `e${entries.length}.js`
      // The options keep the validator on the runtime (compile-away
      // reproduces useDefaults alone); the instance is read only through
      // its calls.
      let src
      if (remote) {
        const docsFor = Object.entries(remotes).map(([k, d]) => d && typeof d === 'object' && !Array.isArray(d) && !d.$id ? { ...d, $id: k } : d)
        src = entries.length % 2 === 0
          ? `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(schema)}, { schemas: ${JSON.stringify(Object.fromEntries(Object.entries(remotes)))} })\nexport const api = { isValidObject: (d) => v.isValidObject(d), validate: (d) => v.validate(d) }\n`
          : `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(schema)})\n${docsFor.map((d) => `v.addSchema(${JSON.stringify(d)})`).join('\n')}\nexport const api = { isValidObject: (d) => v.isValidObject(d), validate: (d) => v.validate(d) }\n`
        withRemotes++
      } else src = `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(schema)}, ${OPTS[entries.length % OPTS.length]})\nexport const api = { isValidObject: (d) => v.isValidObject(d), validate: (d) => v.validate(d) }\n`
      fs.writeFileSync(path.join(root, name), src)
      entries.push(name)
      docs.push(g.tests.map((t) => t.data))
    }
    const before = await esbuildPage(root, entries, false)
    const after = await esbuildPage(root, entries, undefined)
    let rewritten = 0
    let compared = 0
    let refusedBoth = 0
    for (let k = 0; k < entries.length; k++) {
      const code = fs.readFileSync(after(entries[k]), 'utf8')
      if (code.includes('validator-small')) rewritten++
      const a = answers((await fresh(before(entries[k]))).api, docs[k])
      const b = answers((await fresh(after(entries[k]))).api, docs[k])
      // The core never asks for a feature. A schema both entries refuse for
      // something no feature gives (a meta-schema with $vocabulary) stays on
      // the full entry and is refused the same way there.
      assert.ok(!/ata2: [^"]*Validator\.use\(/.test(JSON.stringify(b)), `${entries[k]}: the core refused: ${JSON.stringify(b).match(/ata2:[^"]*/)}`)
      if (JSON.stringify(b).includes('ata2:')) { assert.ok(!code.includes('validator-small'), `${entries[k]} was moved and refused`); refusedBoth++ }
      assert.deepEqual(b, a, `${entries[k]}`)
      compared += docs[k].length
    }
    // Most entries moved; the rest are schemas the core does not take.
    assert.ok(rewritten > entries.length * 0.9, `${rewritten} of ${entries.length} rewritten`)
    assert.ok(compared > 300, `${compared} documents`)
    assert.ok(withRemotes > 20, `${withRemotes} schemas with remotes`)
    t.diagnostic(`${rewritten} of ${entries.length} suite schemas on the core (${withRemotes} with remote documents), ${compared} documents answered as the full entry, ${refusedBoth} refused by both entries for a reason no feature gives`)
  })

  it('a page that loads the full entry anyway moves nothing to the core', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'page-'))
    fs.writeFileSync(path.join(root, 'a.js'), `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(SCHEMA)}, { richErrors: true })\nexport const a = (d) => v.validate(d)\n`)
    fs.writeFileSync(path.join(root, 'b.js'), KEPT(SCHEMA, '{ abortEarly: false }'))
    fs.writeFileSync(path.join(root, 'page.js'), "import { a } from './a.js'\nimport { check } from './b.js'\nexport { a, check }\n")
    fs.writeFileSync(path.join(root, 'solo.js'), "import { check } from './b.js'\nexport { check }\n")
    const after = await esbuildPage(root, ['page.js'], undefined)
    const code = fs.readFileSync(after('page.js'), 'utf8')
    assert.doesNotMatch(code, /validator-small/)
    // b alone on a page moves.
    const solo = await esbuildPage(root, ['solo.js'], undefined)
    assert.match(fs.readFileSync(solo('solo.js'), 'utf8'), /validator-small/)
  })

  it('an application that registers a feature itself moves nothing', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'uses-'))
    fs.writeFileSync(path.join(root, 'b.js'), KEPT(SCHEMA, '{ abortEarly: false }'))
    fs.writeFileSync(path.join(root, 'setup.js'), "import { Validator } from 'ata-validator'\nimport { verbose } from './features.js'\nValidator.use(verbose)\n")
    fs.writeFileSync(path.join(root, 'features.js'), 'export const verbose = {}\n')
    const after = await esbuildPage(root, ['b.js'], undefined)
    assert.doesNotMatch(fs.readFileSync(after('b.js'), 'utf8'), /validator-small/)
  })

  it('Vite: a form left on the runtime gets the core and answers as the full entry', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'vite-'))
    fs.writeFileSync(path.join(root, 'form.js'), KEPT(SCHEMA, "{ abortEarly: false, formats: { color: (s) => /^#[0-9a-f]{6}$/i.test(s) } }"))
    const { build } = await import('vite')
    const run = async (features) => {
      const r = await build({ root, logLevel: 'silent', configFile: false, resolve: { alias: [{ find: /^ata-validator$/, replacement: FULL() }] }, plugins: [vitePlugin({ schemas: 'none/*.json', verify: false, report: false, features })], build: { write: false, minify: false, lib: { entry: path.join(root, 'form.js'), formats: ['es'], fileName: 'form' } } })
      const chunk = (Array.isArray(r) ? r[0] : r).output.find((c) => c.type === 'chunk' && c.isEntry)
      const out = `${root}-form-${features === false ? 'full' : 'core'}.mjs`
      fs.writeFileSync(out, chunk.code)
      return { code: chunk.code, mod: await import(pathToFileURL(out).href) }
    }
    const full = await run(false)
    const after = await run(undefined)
    // The core's own registration (regroup) is in the one bundle and not the other.
    assert.ok(!/function regroup/.test(full.code), "the full entry has no registration")
    assert.ok(/function regroup/.test(after.code), "the core bundle has its registration")
    const docs = [{ email: 'a@b.co', tags: ['x', 'y'] }, { email: 'nope', tags: ['x', 'x'], site: 'not a uri' }, {}, null, { email: 'a@b.co', site: 'https://e.com/' }]
    const rows = (m) => docs.map((d) => { try { const r = m.check(structuredClone(d)); return [r.valid, r.valid ? null : r.errors.map((e) => [e.keyword, e.instancePath, e.message])] } catch (e) { return ['throw', e.message] } })
    assert.deepEqual(rows(after.mod), rows(full.mod))
    assert.ok(!JSON.stringify(rows(after.mod)).includes('ata2:'))
  })

  it('only for a browser target, whatever smallFormats says', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'target-'))
    fs.writeFileSync(path.join(root, 'b.js'), KEPT(SCHEMA, '{ abortEarly: false }'))
    const node = await esbuildPage(root, ['b.js'], undefined, { platform: 'node' }, { smallFormats: true })
    assert.doesNotMatch(node('b.js') && fs.readFileSync(node('b.js'), 'utf8'), /validator-small/)
    const browser = await esbuildPage(root, ['b.js'], undefined, {}, { smallFormats: false })
    assert.match(fs.readFileSync(browser('b.js'), 'utf8'), /validator-small/)
  })

  it('a page reached by import() from one that loads the full entry moves nothing', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'lazy-'))
    fs.writeFileSync(path.join(root, 'a.js'), `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(SCHEMA)}, { richErrors: true })\nexport const a = (d) => v.validate(d)\n`)
    fs.writeFileSync(path.join(root, 'b.js'), KEPT(SCHEMA, '{ abortEarly: false }'))
    fs.writeFileSync(path.join(root, 'page.js'), "import { a } from './a.js'\nexport const later = () => import('./b.js')\nexport { a }\n")
    fs.writeFileSync(path.join(root, 'other.js'), "export const later = () => import('./b.js')\n")
    const after = await esbuildPage(root, ['page.js'], undefined, { splitting: true })
    assert.doesNotMatch(after.all(), /validator-small/)
    // From a page without the full entry, the lazy page moves.
    const alone = await esbuildPage(root, ['other.js'], undefined, { splitting: true })
    assert.match(alone.all(), /validator-small/)
  })

  it('ataResolver rewritten answers as ataResolver on the full entry', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'resolver-'))
    fs.writeFileSync(path.join(root, 'form.js'), `import { ataResolver } from '@hookform/resolvers/ata-validator'
const schema = { type: 'object', required: ['name', 'email', 'phone'], properties: { name: { type: 'string', minLength: 2 }, email: { type: 'string', format: 'email' }, phone: { type: 'string', format: 'phone' }, tags: { type: 'array', items: { type: 'string', minLength: 2 }, uniqueItems: true }, newsletter: { type: 'boolean', default: false } }, additionalProperties: false }
export const resolver = ataResolver(schema, { abortEarly: false, formats: { phone: (s) => /^\\+?[0-9 ]{7,15}$/.test(s) } })
export const raw = ataResolver(schema, { abortEarly: false, formats: { phone: (s) => /^\\+?[0-9 ]{7,15}$/.test(s) } }, { raw: true })
`)
    const before = await esbuildPage(root, ['form.js'], false)
    const after = await esbuildPage(root, ['form.js'], undefined)
    assert.doesNotMatch(fs.readFileSync(before('form.js'), 'utf8'), /validator-small/)
    assert.match(fs.readFileSync(after('form.js'), 'utf8'), /validator-small/)
    const a = await import(pathToFileURL(before('form.js')).href)
    const b = await import(pathToFileURL(after('form.js')).href)
    const values = [{ name: 'Al', email: 'a@b.co', phone: '+90 555 1234567' }, { name: 'A', email: 'nope', phone: 'x', tags: ['ab', 'ab', 'c'] }, { extra: 1 }]
    for (const criteriaMode of ['firstError', 'all']) {
      for (const shouldUseNativeValidation of [false, true]) {
        const o = { fields: {}, criteriaMode, shouldUseNativeValidation }
        for (const v of values) {
          for (const k of ['resolver', 'raw']) {
            const x = await a[k](structuredClone(v), undefined, o)
            const y = await b[k](structuredClone(v), undefined, o)
            assert.deepEqual(y, x, `${k} ${criteriaMode} ${JSON.stringify(v)}`)
            assert.ok(!JSON.stringify(y).includes('ata2:'))
          }
        }
      }
    }
  })

  it('two files of one page that together cross to the formats group register the group, not the names', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'join-'))
    const fm = (names) => ({ type: 'object', properties: Object.fromEntries(names.map((n, i) => ['p' + i, { type: 'string', format: n }])) })
    fs.writeFileSync(path.join(root, 'a.js'), KEPT(fm(['email', 'date', 'date-time', 'ipv6']), '{ abortEarly: false }'))
    fs.writeFileSync(path.join(root, 'b.js'), KEPT(fm(['time', 'uri-template', 'idn-email', 'duration', 'uuid', 'regex']), '{ abortEarly: false }').replace('export const check', 'export const checkB'))
    fs.writeFileSync(path.join(root, 'page.js'), "export { check } from './a.js'\nexport { checkB } from './b.js'\n")
    fs.writeFileSync(path.join(root, 'solo.js'), "export { check } from './a.js'\n")
    const before = await esbuildPage(root, ['page.js'], false)
    const after = await esbuildPage(root, ['page.js'], undefined)
    const code = fs.readFileSync(after('page.js'), 'utf8')
    assert.match(code, /lib\/features\/formats\.js/)
    assert.doesNotMatch(code, /lib\/features\/format[A-Z]\w*\.js/)
    // b.js asserts idn-email, which the group's name does not say: the page
    // carries IDNA2008 for it.
    assert.match(code, IDNA_CODE)
    const docs = [{ p0: 'a@b.co', p1: '2026-11-21', p2: '2026-11-21T10:00:00Z' }, { p0: 'x', p1: 'y', p2: 'z' }, { p0: '10:00:00Z', p1: '{a}', p2: 'é@x.y' }, { p2: 'é@münchen.de' }, { p2: 'é@-x.y' }]
    const shape = (r) => [r.valid, r.valid ? null : r.errors.map((e) => [e.keyword, e.instancePath, e.schemaPath, e.message])]
    const rows = async (f) => { const m = await fresh(f); return docs.flatMap((d) => ['check', 'checkB'].map((k) => shape(m[k](structuredClone(d))))) }
    const x = await rows(before('page.js'))
    const y = await rows(after('page.js'))
    assert.deepEqual(y, x)
    assert.ok(!JSON.stringify(y).includes('ata2:'))
    // idn-email is checked: p2 of the last three documents.
    assert.deepEqual([5, 7, 9].map((i) => y[i][0]), [true, true, false])
    // a.js on a page alone keeps its names, and has no idn format.
    const solo = await esbuildPage(root, ['solo.js'], undefined)
    const s = fs.readFileSync(solo('solo.js'), 'utf8')
    assert.match(s, /lib\/features\/formatEmail\.js/)
    assert.doesNotMatch(s, /lib\/features\/formats\.js/)
    assert.doesNotMatch(s, IDNA_CODE)
  })

  // A page whose schema asserts idn-hostname. Without the import the 2.0
  // Validator refuses the schema on its first call ("ata2: format
  // idn-hostname, import 'ata-validator/idna'"), on the core and on the full
  // entry alike.
  const IDN_PAGE = KEPT(IDN, '{ abortEarly: false }')
  const IDN_FULL = `import { Validator } from 'ata-validator'\nexport const v = new Validator(${JSON.stringify(IDN)}, { abortEarly: false })\nexport const check = (d) => v.validate(d)\n`
  it('esbuild: a page whose schema asserts idn-hostname carries IDNA2008 and checks it, on the core and on the full entry, and a page without carries none', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'idna-'))
    fs.writeFileSync(path.join(root, 'idn.js'), IDN_PAGE)
    fs.writeFileSync(path.join(root, 'full.js'), IDN_FULL)
    fs.writeFileSync(path.join(root, 'plain.js'), KEPT(SCHEMA, '{ abortEarly: false }'))
    fs.writeFileSync(path.join(root, 'plain-full.js'), IDN_FULL.replace(JSON.stringify(IDN), JSON.stringify(SCHEMA)))
    // The bare full entry, as a page that registers nothing has it.
    const bare = { name: 'ata-bare', setup(b) { b.onResolve({ filter: /^ata-validator$/ }, () => ({ path: FULL() })) } }
    const { build } = await import('esbuild')
    const outdir = `${root}-out`
    await build({ entryPoints: ['idn.js', 'full.js', 'plain.js', 'plain-full.js'].map((e) => path.join(root, e)), absWorkingDir: root, bundle: true, format: 'esm', platform: 'browser', outdir, write: true, logLevel: 'silent', plugins: [bare, esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false })] })
    const read = (e) => fs.readFileSync(path.join(outdir, e), 'utf8')
    for (const [e, onCore] of [['idn.js', true], ['full.js', false]]) {
      assert.equal(read(e).includes('validator-small'), onCore, e)
      assert.match(read(e), IDNA_CODE, e)
      const m = await fresh(path.join(outdir, e))
      assert.equal(typeof globalThis[IDNA], 'function', e)
      assert.deepEqual(idnRows(m.check), IDN_WANT, e)
    }
    for (const e of ['plain.js', 'plain-full.js']) {
      assert.doesNotMatch(read(e), IDNA_CODE, e)
      const m = await fresh(path.join(outdir, e))
      assert.equal(globalThis[IDNA], undefined, e)
      assert.equal(m.check({ email: 'a@b.co' }).valid, true)
      assert.equal(m.check({ email: 'nope' }).valid, false)
    }
  })

  // A Worker takes the same entry through the workerd condition, under
  // esbuild's default platform (what wrangler hands it) or the neutral one,
  // where the plugin's reading of the target says nothing of a browser.
  it('esbuild for a Worker: the page carries IDNA2008 and checks it under the workerd condition, on either platform', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'worker-idna-'))
    fs.writeFileSync(path.join(root, 'idn.js'), IDN_PAGE)
    fs.writeFileSync(path.join(root, 'plain.js'), KEPT(SCHEMA, '{ abortEarly: false }'))
    const { build } = await import('esbuild')
    const BUILDS = { unset: { conditions: ['workerd', 'worker', 'browser'] }, neutral: { platform: 'neutral', conditions: ['workerd', 'worker', 'browser'], mainFields: ['browser', 'module', 'main'] } }
    for (const [name, opts] of Object.entries(BUILDS)) {
      const outdir = `${root}-${name}`
      await build({ entryPoints: ['idn.js', 'plain.js'].map((e) => path.join(root, e)), absWorkingDir: root, bundle: true, format: 'esm', outdir, write: true, logLevel: 'silent', ...opts, plugins: [esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false })] })
      const read = (e) => fs.readFileSync(path.join(outdir, e), 'utf8')
      assert.match(read('idn.js'), IDNA_CODE, name)
      assert.deepEqual(idnRows((await fresh(path.join(outdir, 'idn.js'))).check), IDN_WANT, name)
      assert.doesNotMatch(read('plain.js'), IDNA_CODE, name)
      const m = await fresh(path.join(outdir, 'plain.js'))
      assert.equal(globalThis[IDNA], undefined, name)
      assert.equal(m.check({ email: 'nope' }).valid, false, name)
    }
  })

  it('Vite: a page whose schema asserts idn-hostname carries IDNA2008 and checks it, and a page without carries none', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'vite-idna-'))
    fs.writeFileSync(path.join(root, 'idn.js'), IDN_PAGE)
    fs.writeFileSync(path.join(root, 'full.js'), IDN_FULL)
    fs.writeFileSync(path.join(root, 'plain.js'), KEPT(SCHEMA, '{ abortEarly: false }'))
    const { build } = await import('vite')
    const run = async (entry) => {
      const r = await build({ root, logLevel: 'silent', configFile: false, resolve: { alias: [{ find: /^ata-validator$/, replacement: FULL() }] }, plugins: [vitePlugin({ schemas: 'none/*.json', verify: false, report: false })], build: { write: false, minify: false, lib: { entry: path.join(root, entry), formats: ['es'], fileName: 'out' } } })
      const chunk = (Array.isArray(r) ? r[0] : r).output.find((c) => c.type === 'chunk' && c.isEntry)
      const out = `${root}-${entry.replace('.js', '')}.mjs`
      fs.writeFileSync(out, chunk.code)
      return { code: chunk.code, mod: await fresh(out) }
    }
    for (const [e, onCore] of [['idn.js', true], ['full.js', false]]) {
      const { code, mod } = await run(e)
      assert.equal(/function regroup/.test(code), onCore, e)
      assert.match(code, IDNA_CODE, e)
      assert.deepEqual(idnRows(mod.check), IDN_WANT, e)
    }
    const plain = await run('plain.js')
    assert.doesNotMatch(plain.code, IDNA_CODE)
    assert.equal(globalThis[IDNA], undefined)
    assert.equal(plain.mod.check({ email: 'nope' }).valid, false)
  })

  for (const name of ['webpack', 'rspack']) {
    it(`${name}: a page whose schema asserts idn-hostname carries IDNA2008 and checks it, and a page without carries none`, async () => {
      const root = await fsp.mkdtemp(path.join(dir, `${name}-idna-`))
      fs.writeFileSync(path.join(root, 'idn.js'), IDN_PAGE)
      fs.writeFileSync(path.join(root, 'plain.js'), KEPT(SCHEMA, '{ abortEarly: false }'))
      const bundler = name === 'rspack' ? (await import('@rspack/core')).rspack : (await import('webpack')).default
      const unplugin = (await import('../src/index.js')).default
      const run = async (entry) => {
        const out = `${root}-${entry.replace('.js', '')}`
        await new Promise((resolve, reject) => bundler({ mode: 'production', context: root, entry: path.join(root, entry), experiments: { outputModule: true }, output: { path: out, filename: 'out.mjs', library: { type: 'module' } }, optimization: { minimize: false }, resolve: { alias: { 'ata-validator$': FULL() } }, plugins: [unplugin[name]({ schemas: 'none/*.json', verify: false, report: false })] }, (err, stats) => err ? reject(err) : stats.hasErrors() ? reject(new Error(stats.toString({ errors: true, all: false }))) : resolve()))
        return { code: fs.readFileSync(path.join(out, 'out.mjs'), 'utf8'), mod: await fresh(path.join(out, 'out.mjs')) }
      }
      const idn = await run('idn.js')
      assert.ok(/function regroup/.test(idn.code), 'the page is on the core')
      assert.match(idn.code, IDNA_CODE)
      assert.deepEqual(idnRows(idn.mod.check), IDN_WANT)
      const plain = await run('plain.js')
      assert.ok(/function regroup/.test(plain.code), 'the page is on the core')
      assert.doesNotMatch(plain.code, IDNA_CODE)
      assert.equal(globalThis[IDNA], undefined)
      assert.equal(plain.mod.check({ email: 'nope' }).valid, false)
    })
  }

  it('a page that hands its validator to a Standard Schema consumer reads ~standard on the core', async () => {
    const root = await fsp.mkdtemp(path.join(dir, 'standard-'))
    fs.writeFileSync(path.join(root, 'consumer.js'), 'export const accept = (schema) => (value) => schema[\'~standard\'].validate(value)\n')
    fs.writeFileSync(path.join(root, 'page.js'), `import { Validator } from 'ata-validator'\nimport { accept } from './consumer.js'\nconst v = new Validator(${JSON.stringify(SCHEMA)}, { abortEarly: false })\nexport const check = accept(v)\n`)
    fs.writeFileSync(path.join(root, 'plain.js'), KEPT(SCHEMA, '{ abortEarly: false }'))
    const plugin = { standardConsumers: ['./consumer.js'] }
    const before = await esbuildPage(root, ['page.js', 'plain.js'], false, {}, plugin)
    const after = await esbuildPage(root, ['page.js', 'plain.js'], undefined, {}, plugin)
    const code = fs.readFileSync(after('page.js'), 'utf8')
    assert.match(code, /validator-small/)
    assert.match(code, /lib\/features\/standardSchema\.js/)
    // The page without a consumer moves too, without the feature.
    const plain = fs.readFileSync(after('plain.js'), 'utf8')
    assert.match(plain, /validator-small/)
    assert.doesNotMatch(plain, /lib\/features\/standardSchema\.js/)
    const a = (await import(pathToFileURL(before('page.js')).href)).check
    const b = (await import(pathToFileURL(after('page.js')).href)).check
    for (const d of [{ email: 'a@b.co', tags: ['x'] }, { email: 'nope', tags: ['x', 'x'] }, null]) {
      const x = JSON.parse(JSON.stringify(await a(structuredClone(d))))
      const y = JSON.parse(JSON.stringify(await b(structuredClone(d))))
      assert.deepEqual(y, x)
      assert.ok(!JSON.stringify(y).includes('ata2:'))
    }
  })

  for (const name of ['webpack', 'rspack']) {
    it(`${name}: a form left on the runtime gets the core and answers as the full entry`, async () => {
      const root = await fsp.mkdtemp(path.join(dir, `${name}-`))
      fs.writeFileSync(path.join(root, 'form.js'), KEPT(SCHEMA, "{ abortEarly: false, formats: { color: (s) => /^#[0-9a-f]{6}$/i.test(s) } }"))
      const bundler = name === 'rspack' ? (await import('@rspack/core')).rspack : (await import('webpack')).default
      const unplugin = (await import('../src/index.js')).default
      const run = async (features) => {
        const out = `${root}-${features === false ? 'full' : 'core'}`
        await new Promise((resolve, reject) => bundler({ mode: 'production', context: root, entry: path.join(root, 'form.js'), experiments: { outputModule: true }, output: { path: out, filename: 'out.mjs', library: { type: 'module' } }, optimization: { minimize: false }, resolve: { alias: { 'ata-validator$': fullShim() } }, plugins: [unplugin[name]({ schemas: 'none/*.json', verify: false, report: false, features })] }, (err, stats) => err ? reject(err) : stats.hasErrors() ? reject(new Error(stats.toString({ errors: true, all: false }))) : resolve()))
        const code = fs.readFileSync(path.join(out, 'out.mjs'), 'utf8')
        return { code, mod: await import(pathToFileURL(path.join(out, 'out.mjs')).href) }
      }
      const full = await run(false)
      const after = await run(undefined)
      assert.ok(!/function regroup/.test(full.code), 'the full entry has no registration')
      assert.ok(/function regroup/.test(after.code), 'the core bundle has its registration')
      const docs = [{ email: 'a@b.co', tags: ['x', 'y'] }, { email: 'nope', tags: ['x', 'x'], site: 'not a uri' }, {}, null]
      const rows = (m) => docs.map((d) => { try { const r = m.check(structuredClone(d)); return [r.valid, r.valid ? null : r.errors.map((e) => [e.keyword, e.instancePath, e.message])] } catch (e) { return ['throw', e.message] } })
      assert.deepEqual(rows(after.mod), rows(full.mod))
      assert.ok(!JSON.stringify(rows(after.mod)).includes('ata2:'))
    })
  }
})

describe('an ata-validator whose root is still 1.x', { skip: needsV2 }, () => {
  it('has the plugin core and is left as it is', async () => {
    const root = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-core-root1x-'))
    try {
      copyAta(path.join(root, 'node_modules', 'ata-validator'), false)
      assert.ok(JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'ata-validator', 'package.json'), 'utf8')).exports['./v2/plugin-core'])
      const f = path.join(root, 'b.js')
      assert.equal(await featureCoreFor(f), null)
      fs.writeFileSync(f, KEPT(SCHEMA, "{ abortEarly: false, formats: { color: (s) => s[0] === '#' } }"))
      const { build } = await import('esbuild')
      const out = async (features) => (await build({ entryPoints: [f], absWorkingDir: root, bundle: true, format: 'esm', platform: 'browser', outdir: root + '-out', write: false, logLevel: 'silent', plugins: [esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false, features })] })).outputFiles.map((o) => o.text).join('\n')
      const on = await out(undefined)
      assert.equal(on, await out(false))
      assert.doesNotMatch(on, /plugin-core|validator-small/)
    } finally { await fsp.rm(root, { recursive: true, force: true }) }
  })
})

describe('an ata-validator without the 2.0 core', () => {
  it('is left as it is: the same bundle with the option on and off', async () => {
    // The fixture resolves a copy of this package's own ata-validator. A 1.x
    // release has no core; a 2.0 one is given the exports of 1.x here, without
    // ./v2/plugin-core, which is what the plugin reads.
    const root = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-core1x-'))
    try {
      const own = path.dirname(createRequire(import.meta.url).resolve('ata-validator/package.json'))
      const dest = path.join(root, 'node_modules', 'ata-validator')
      fs.mkdirSync(dest, { recursive: true })
      fs.cpSync(own, dest, { recursive: true, dereference: true })
      const pkg = JSON.parse(fs.readFileSync(path.join(dest, 'package.json'), 'utf8'))
      delete pkg.exports['./v2/plugin-core']
      // and the root a browser build takes is the 1.x entry, as in a 1.x
      // release: no 2.0 browser entry to register pieces on either.
      if (pkg.exports['.'].browser) pkg.exports['.'].browser = { import: './index.browser.mjs', require: './index.js' }
      fs.writeFileSync(path.join(dest, 'package.json'), JSON.stringify(pkg, null, 2))
      const f = path.join(root, 'b.js')
      assert.equal(await featureCoreFor(f), null)
      assert.equal(webEntryFor(f), null)
      fs.writeFileSync(f, KEPT(SCHEMA, "{ abortEarly: false, formats: { color: (s) => s[0] === '#' } }"))
      fs.writeFileSync(path.join(root, 'r.js'), "import { ataResolver } from '@hookform/resolvers/ata-validator'\nexport const r = ataResolver({ type: 'object', properties: { e: { type: 'string', format: 'email' } } }, { formats: { x: (s) => true } })\n")
      const { build } = await import('esbuild')
      const out = async (features) => (await build({ entryPoints: [f, path.join(root, 'r.js')], absWorkingDir: root, bundle: true, format: 'esm', platform: 'browser', outdir: root + '-out', write: false, logLevel: 'silent', plugins: [esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false, features })] })).outputFiles.map((o) => o.text).join('\n')
      const on = await out(undefined)
      assert.equal(on, await out(false))
      assert.doesNotMatch(on, /plugin-core|validator-small/)
    } finally { await fsp.rm(root, { recursive: true, force: true }) }
  })
})
