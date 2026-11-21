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

import { compileAway } from '../src/compile-away.js'
import { __internal } from '../src/core.js'
import { featureCoreFor } from '../src/feature-core.js'
import esbuildPlugin from '../src/esbuild.js'
import vitePlugin from '../src/vite.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const V2 = process.env.ATA_V2_TEST || null
const needsV2 = V2 && fs.existsSync(path.join(V2, 'index.v2.core.mjs')) ? false : 'set ATA_V2_TEST to an ata-validator checkout with ./v2/plugin-core'

// The files of the package as a project installs them, from a checkout.
function copyAta(dest) {
  fs.mkdirSync(dest, { recursive: true })
  for (const e of fs.readdirSync(V2, { withFileTypes: true })) {
    if (e.isDirectory() ? !['lib', 'bin'].includes(e.name) : !/^(package\.json|.*\.(m?js|cjs|d\.ts))$/.test(e.name)) continue
    fs.cpSync(path.join(V2, e.name), path.join(dest, e.name), { recursive: true })
  }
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
  F = await import(pathToFileURL(path.join(dir, 'node_modules', 'ata-validator', 'index.v2.features.mjs')).href)
})
after(async () => { if (dir) await fsp.rm(dir, { recursive: true, force: true }) })

const rewrite = (src, opts = {}) => {
  const coreOut = {}
  const out = compileAway(src, file(), ata, { featureCore: core, coreOut, ir: true, ...opts })
  return { code: out ? out.code : src, out: coreOut }
}
const registered = (code) => { const m = /__ataCore\.use\(([^)]*)\)/.exec(code); return m ? m[1].split(',').map((x) => x.trim().split('.').pop()).sort() : [] }

const SCHEMA = { type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' }, tags: { type: 'array', items: { type: 'string' }, uniqueItems: true }, site: { type: 'string', format: 'uri' } } }
const KEPT = (schema, opts) => `import { Validator } from 'ata-validator'
const schema = ${JSON.stringify(schema)}
const v = new Validator(schema, ${opts})
export const check = (d) => v.validate(d)
`

describe('the 2.0 core', { skip: needsV2 }, () => {
  it('a static schema the runtime keeps: the core and exactly its features', () => {
    const { code, out } = rewrite(KEPT(SCHEMA, "{ formats: { color: (s) => /^#[0-9a-f]{6}$/i.test(s) } }"))
    const want = F.featuresFor(SCHEMA, { formats: { color: () => true } }).sort()
    assert.deepEqual(out.names, want)
    assert.deepEqual(registered(code), want)
    assert.deepEqual(want, ['formats', 'uniqueItems', 'uri'])
    assert.match(code, /import \{ Validator \} from 'ata-validator\/v2\/plugin-core'/)
    assert.doesNotMatch(code, /from 'ata-validator'/)
  })

  it('options change the set', () => {
    const names = (opts) => rewrite(KEPT({ ...SCHEMA, properties: { ...SCHEMA.properties, n: { type: 'integer', default: 1 } } }, opts)).out.names
    assert.deepEqual(names('{ abortEarly: false }'), ['defaults', 'formats', 'uniqueItems', 'uri'])
    assert.deepEqual(names('{ abortEarly: false, useDefaults: false }'), ['formats', 'uniqueItems', 'uri'])
    assert.deepEqual(names("{ formats: { email: (s) => s.includes('@'), uri: (s) => s.length > 0 } }"), ['defaults', 'uniqueItems'])
    // assertFormat: false strips the format checks through the draft7 group.
    assert.deepEqual(names('{ assertFormat: false }'), ['defaults', 'draft7', 'uniqueItems'])
    assert.deepEqual(names('{ verbose: true }'), ['defaults', 'formats', 'uniqueItems', 'uri', 'verbose'])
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
    assert.deepEqual(want, ['defaults', 'uri'])
    assert.deepEqual(out.names, want)
    assert.deepEqual(registered(code), want)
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
    assert.deepEqual(out.names, ['formats', 'uniqueItems', 'uri'])
    assert.match(code, /__ataCompiled0/)
    const only = rewrite("import { Validator } from 'ata-validator'\nconst a = new Validator({ type: 'string' })\nexport const one = (d) => a.validate(d)\n")
    assert.match(only.out.skip, /no validator is left/)
  })

  it('ataResolver with options compile-away does not take: the resolver around a core Validator', () => {
    const src = `import { ataResolver } from '@hookform/resolvers/ata-validator'
const schema = ${JSON.stringify(SCHEMA)}
export const resolver = ataResolver(schema, { formats: { phone: (s) => /^[0-9 +]{7,}$/.test(s) } }, { raw: true })
`
    const { code, out } = rewrite(src)
    assert.deepEqual(out.names, ['formats', 'uniqueItems', 'uri'])
    assert.match(code, /__ataCoreResolver\(new __ataCore\(schema, \{ formats: [^\n]*\}\), \{ raw: true \}\)/)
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
// messages, coercion and removal, like richErrors, to Validator.use() by the
// page. Registered, each changes only a validator that asks for it (an option
// or a keyword); richErrors and codegen would change every one, and are left
// out.
const fullShim = () => {
  const p = path.join(dir, 'full-entry.mjs')
  const own = ['verbose', 'metaschemas', 'errorMessages', 'coerceTypes', 'removeAdditional']
  if (!fs.existsSync(p)) fs.writeFileSync(p, `import { Validator } from ${JSON.stringify(FULL())}\nimport { ${own.join(', ')} } from ${JSON.stringify(path.join(dir, 'node_modules', 'ata-validator', 'index.v2.features.mjs'))}\nValidator.use(${own.join(', ')})\nexport { Validator }\n`)
  return p
}
const asFull = () => ({ name: 'ata-full', setup(b) { b.onResolve({ filter: /^ata-validator$/ }, () => ({ path: fullShim() })) } })
async function esbuildPage(root, entries, features) {
  const { build } = await import('esbuild')
  // Outside the root: the plugin scans the root, and a built bundle there is
  // read as a source of the application.
  const outdir = `${root}-${features === false ? 'full' : 'core'}`
  await fsp.rm(outdir, { recursive: true, force: true })
  await build({ entryPoints: entries.map((e) => path.join(root, e)), absWorkingDir: root, bundle: true, format: 'esm', platform: 'browser', outdir, write: true, logLevel: 'silent', plugins: [asFull(), esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false, features })] })
  return (e) => path.join(outdir, e.replace(/\.js$/, '.js'))
}
const answers = (v, docs) => docs.map((d) => {
  try {
    const a = v.isValidObject(structuredClone(d))
    const r = v.validate(structuredClone(d))
    return [a, r.valid, r.valid ? null : r.errors.map((e) => [e.keyword, e.instancePath, e.schemaPath, e.message, JSON.stringify(e.params)])]
  } catch (e) { return ['throw', String(e && e.message)] }
})

describe('the 2.0 core in a bundle', { skip: needsV2 }, () => {
  it('validates as the full entry on suite schemas, and never refuses', async (t) => {
    const root = await fsp.mkdtemp(path.join(dir, 'suite-'))
    const suite = path.join(V2, 'tests', 'suite', 'tests')
    const OPTS = ['{ abortEarly: false }', '{ assertFormat: false }', "{ formats: { 'x-test': (s) => s === 'x' } }", '{ verbose: true }']
    const entries = []
    const docs = []
    let i = 0
    for (const [dialect, uri] of [['draft2020-12', 'https://json-schema.org/draft/2020-12/schema'], ['draft7', 'http://json-schema.org/draft-07/schema#']]) {
      for (const f of fs.readdirSync(path.join(suite, dialect)).filter((x) => x.endsWith('.json')).sort()) {
        const groups = JSON.parse(fs.readFileSync(path.join(suite, dialect, f), 'utf8'))
        for (const g of groups) {
          if (JSON.stringify(g.schema).includes('localhost:1234') || typeof g.schema !== 'object' || g.schema === null) continue
          // A sample: every third group, options in turn.
          if ((i++ % 3) !== 0) continue
          const schema = '$schema' in g.schema ? g.schema : { $schema: uri, ...g.schema }
          const name = `e${entries.length}.js`
          // The options keep the validator on the runtime (compile-away
          // reproduces useDefaults alone); the instance is read only through
          // its calls.
          fs.writeFileSync(path.join(root, name), `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(schema)}, ${OPTS[entries.length % OPTS.length]})\nexport const api = { isValidObject: (d) => v.isValidObject(d), validate: (d) => v.validate(d) }\n`)
          entries.push(name)
          docs.push(g.tests.map((t) => t.data))
        }
      }
    }
    const before = await esbuildPage(root, entries, false)
    const after = await esbuildPage(root, entries, undefined)
    let rewritten = 0
    let compared = 0
    for (let k = 0; k < entries.length; k++) {
      const code = fs.readFileSync(after(entries[k]), 'utf8')
      if (code.includes('validator-small')) rewritten++
      const a = answers((await import(pathToFileURL(before(entries[k])).href)).api, docs[k])
      const b = answers((await import(pathToFileURL(after(entries[k])).href)).api, docs[k])
      assert.ok(!JSON.stringify(b).includes('ata2:'), `${entries[k]}: the core refused: ${JSON.stringify(b).match(/ata2:[^"]*/)}`)
      assert.deepEqual(b, a, `${entries[k]}`)
      compared += docs[k].length
    }
    // Most entries moved; the rest are schemas the core does not take.
    assert.ok(rewritten > entries.length * 0.9, `${rewritten} of ${entries.length} rewritten`)
    assert.ok(compared > 300, `${compared} documents`)
    t.diagnostic(`${rewritten} of ${entries.length} suite schemas on the core, ${compared} documents answered as the full entry`)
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
    fs.writeFileSync(path.join(root, 'form.js'), KEPT(SCHEMA, "{ formats: { color: (s) => /^#[0-9a-f]{6}$/i.test(s) } }"))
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
    // The core's own refusal table is in the one bundle and not the other.
    assert.ok(!/function stubTable/.test(full.code), "the full entry has no refusal table")
    assert.ok(/function stubTable/.test(after.code), "the core bundle has its refusal table")
    const docs = [{ email: 'a@b.co', tags: ['x', 'y'] }, { email: 'nope', tags: ['x', 'x'], site: 'not a uri' }, {}, null, { email: 'a@b.co', site: 'https://e.com/' }]
    const rows = (m) => docs.map((d) => { try { const r = m.check(structuredClone(d)); return [r.valid, r.valid ? null : r.errors.map((e) => [e.keyword, e.instancePath, e.message])] } catch (e) { return ['throw', e.message] } })
    assert.deepEqual(rows(after.mod), rows(full.mod))
    assert.ok(!JSON.stringify(rows(after.mod)).includes('ata2:'))
  })
})

describe('an ata-validator without the 2.0 core', () => {
  it('is left as it is', async () => {
    const f = path.join(here, 'fixtures', 'nm', 'probe.js')
    assert.equal(await featureCoreFor(f), null)
    const src = KEPT(SCHEMA, "{ formats: { color: (s) => s[0] === '#' } }")
    const a = compileAway(src, f, ata, { ir: true })
    const b = compileAway(src, f, ata, { ir: true, featureCore: await featureCoreFor(f) })
    assert.equal(a, null)
    assert.equal(b, null)
  })
})
