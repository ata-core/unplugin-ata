// The common formats (email, date, date-time, time, uuid, ipv4, hostname, and
// the uri family) on a 2.0 browser entry that no longer carries them: a
// validator the build leaves on the runtime gets the import of each format's
// own piece (src/web-entry.js needs(), src/compile-away.js planWeb), and
// nothing for a format it does not use. A compiled module carries its checks
// itself, and a schema known only at run time is refused on its first call,
// naming the import.
//
// ATA_V2_TEST names a checkout whose entry refuses `format: 'email'` without
// a piece; it is copied into the fixture's node_modules, which the pages
// resolve. Without one these tests are skipped.

import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { z } from 'zod'

import { compileAway } from '../src/compile-away.js'
import { __internal } from '../src/core.js'
import { webEntryFor } from '../src/web-entry.js'
import { schemasOf } from '../src/zod.js'
import esbuildPlugin from '../src/esbuild.js'
import vitePlugin from '../src/vite.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const V2 = process.env.ATA_V2_TEST || null

const fm = (names) => ({ type: 'object', properties: Object.fromEntries(names.map((n) => [n, { type: 'string', format: n }])) })
const featureOf = (name) => ('format-' + name).replace(/-./g, (m) => m[1].toUpperCase())

let dir = null
let web = null
if (V2 && fs.existsSync(path.join(V2, 'lib', 'core', 'entry.mjs'))) {
  dir = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-wformats-'))
  const dest = path.join(dir, 'node_modules', 'ata-validator')
  fs.mkdirSync(dest, { recursive: true })
  for (const e of fs.readdirSync(V2, { withFileTypes: true })) {
    if (e.isDirectory() ? !['lib', 'bin', 'features'].includes(e.name) : !/^(package\.json|.*\.(m?js|cjs|d\.ts))$/.test(e.name)) continue
    fs.cpSync(path.join(V2, e.name), path.join(dest, e.name), { recursive: true })
  }
  web = webEntryFor(path.join(dir, 'probe.js'))
}
const asked = web ? web.needs(fm(['email']), undefined, []) : null
const skip = !V2 ? 'set ATA_V2_TEST to an ata-validator checkout whose browser entry leaves the common formats to pieces'
  : !web ? 'the ATA_V2_TEST checkout has no 2.0 browser entry'
    : !(asked.names && asked.names.join() === 'formatEmail') ? `the ATA_V2_TEST entry carries email itself (${JSON.stringify(asked)})` : false
after(async () => { if (dir) await fsp.rm(dir, { recursive: true, force: true }) })

const ata = await __internal.loadAta()
const COMMON = ['email', 'date', 'date-time', 'time', 'uuid', 'ipv4', 'hostname', 'uri']
const URI_FAMILY = ['uri', 'uri-reference', 'iri', 'iri-reference']

describe('needs() on an entry without the common formats', { skip }, () => {
  it('each common format names its own piece and nothing else', () => {
    for (const n of [...COMMON, ...URI_FAMILY]) assert.deepEqual(web.needs(fm([n]), undefined, []), { names: [featureOf(n)], idna: [] }, n)
    assert.deepEqual(web.needs(fm(COMMON), undefined, []).names, COMMON.map(featureOf).sort())
  })

  it('a uri-family format names only uri pieces, and a schema with no format names none', () => {
    assert.deepEqual(web.needs(fm(URI_FAMILY), undefined, []).names, URI_FAMILY.map(featureOf).sort())
    assert.deepEqual(web.needs({ type: 'object', properties: { n: { type: 'string', minLength: 1 }, k: { type: 'integer' } } }, undefined, []).names, [])
    // A format that only an unreferenced definition names is not checked.
    assert.deepEqual(web.needs({ type: 'string', $defs: { a: { format: 'email' } } }, undefined, []).names, [])
  })

  it('formats behind $ref: $defs, a chain, addSchema() documents and the schemas option', () => {
    assert.deepEqual(web.needs({ $ref: '#/$defs/a', $defs: { a: fm(['email']) } }, undefined, []).names, ['formatEmail'])
    assert.deepEqual(web.needs({ $ref: '#/$defs/a', $defs: { a: { $ref: '#/$defs/b' }, b: { anyOf: [{ format: 'hostname' }, { format: 'ipv4' }] } } }, undefined, []).names, ['formatHostname', 'formatIpv4'])
    assert.deepEqual(web.needs({ $ref: 'https://e.com/d.json' }, undefined, [{ $id: 'https://e.com/d.json', format: 'uuid' }]).names, ['formatUuid'])
    assert.deepEqual(web.needs({ $ref: 'https://e.com/d.json' }, { schemas: [{ $id: 'https://e.com/d.json', format: 'date' }] }, []).names, ['formatDate'])
    assert.deepEqual(web.needs({ $ref: 'https://e.com/d.json' }, { schemas: { 'https://e.com/d.json': { $id: 'https://e.com/d.json', format: 'iri' } } }, []).names, ['formatIri'])
  })

  it('a check of the caller\'s own for a format needs no piece', () => {
    assert.deepEqual(web.needs(fm(['email', 'uri']), { formats: { email: () => true } }, []).names, ['formatUri'])
  })

  // zod writes its own regex beside the format name for every string format
  // but the url ones, and the plugin keeps the regex alone (src/zod.js
  // patternOnly): those need the pattern engine at most, never a format
  // piece. z.url() is written as `format: 'uri'` and needs the uri piece.
  it('zod: the JSON Schema each string format is written as, and the pieces it needs', async () => {
    const rows = [
      ['email', z.email()], ['string().email', z.string().email()], ['uuid', z.uuid()], ['guid', z.guid()],
      ['iso.datetime', z.iso.datetime()], ['string().datetime', z.string().datetime()], ['iso.date', z.iso.date()],
      ['iso.time', z.iso.time()], ['iso.duration', z.iso.duration()], ['ipv4', z.ipv4()], ['ipv6', z.ipv6()], ['hostname', z.hostname()],
    ]
    const file = path.join(dir, 'zod-formats.mjs')
    for (const [name, s] of rows) {
      const js = (await schemasOf(file, { s }, {}, null)).s
      assert.equal(js.format, undefined, name)
      assert.equal(typeof js.pattern, 'string', name)
      const got = web.needs(js, undefined, [])
      assert.ok(got.names.every((n) => n === 'patterns'), `${name}: ${got.names}`)
    }
    for (const [name, s] of [['url', z.url()], ['string().url', z.string().url()]]) {
      const js = (await schemasOf(file, { s }, {}, null)).s
      assert.equal(js.format, 'uri', name)
      assert.deepEqual(web.needs(js, undefined, []).names, ['formatUri'], name)
    }
  })

  // zodResolver(schema) and schema.safeParse(value) are compiled into a
  // module that checks each format with zod's regex, or z.url() with the
  // URL parser as zod does: neither leaves a validator on the runtime entry.
  it('zod: zodResolver and safeParse with formats get a compiled check and no piece', async () => {
    const shape = 'z.object({ mail: z.email(), id: z.uuid(), site: z.url() })'
    const resolver = `import { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\nconst schema = ${shape}\nexport const resolver = zodResolver(schema)\n`
    const parse = `import { z } from 'zod'\nconst schema = ${shape}\nexport const ok = (d) => schema.safeParse(d).success\n`
    const { unpluginFactory } = await import('../src/index.js')
    const hooks = unpluginFactory({ root: dir, schemas: 'none/*.json', verify: false, report: false })
    await hooks.buildStart.call({})
    for (const [name, code, made] of [['resolver.js', resolver, /__ataZodResolver\(/], ['parse.js', parse, /__ataZ/]]) {
      const out = await hooks.transform.call({}, code, path.join(dir, name))
      assert.ok(out, `${name} is compiled`)
      assert.match(out.code, made, name)
      assert.doesNotMatch(out.code, /from 'zod'/, name)
      assert.doesNotMatch(out.code, /features\/|__ataWeb/, name)
    }
  })

  it('zod: a validator of a .validators.mjs module that stays on the runtime gets the uri piece', () => {
    // The module as the zod option writes it; an api without the compiled
    // modules keeps its validator on the runtime, as a schema the compiler
    // declines would be.
    const code = "import { Validator } from 'ata-validator'\nconst v0 = new Validator({\"type\":\"object\",\"properties\":{\"site\":{\"type\":\"string\",\"format\":\"uri\"},\"mail\":{\"type\":\"string\",\"pattern\":\"^[^@]+@[^@]+$\"}}}, {\"richErrors\":false})\nexport const ev = { validate: (data) => v0.validate(data), isValidObject: (data) => v0.isValidObject(data) }\n"
    const out = compileAway(code, path.join(dir, 'ev.validators.mjs'), { ...ata, compiledModuleFor: () => null, compiledModule: () => null, ir: null }, { webEntry: web })
    assert.ok(out, 'the file is rewritten')
    assert.match(out.code, /^import \{ formatUri as __ataP0 \} from 'ata-validator\/features\/formatUri';$/m)
    assert.doesNotMatch(out.code, /features\/format(?!Uri')/)
  })
})

// A page whose validator the build leaves on the runtime: exported, so it is
// not compiled away.
const KEPT = (schema) => `import { Validator } from 'ata-validator'\nexport const v = new Validator(${JSON.stringify(schema)})\nexport const check = (d) => v.validate(d)\n`
const EMAIL = KEPT(fm(['email']))
const PLAIN = KEPT({ type: 'object', properties: { name: { type: 'string', minLength: 1 } } })
const URI = KEPT(fm(['uri']))

async function viteBuild(root, entry, options = {}) {
  const { build } = await import('vite')
  const r = await build({ root, logLevel: 'silent', configFile: false, plugins: [vitePlugin({ schemas: 'none/*.json', verify: false, report: false, ...options })], build: { write: false, minify: true, lib: { entry: path.join(root, entry), formats: ['es'], fileName: entry.replace(/\.js$/, '') } } })
  const chunk = (Array.isArray(r) ? r[0] : r).output.find((c) => c.type === 'chunk' && c.isEntry)
  const out = path.join(root, `out-${entry.replace(/\.js$/, '')}-${options.features === false ? 'off' : 'on'}.mjs`)
  fs.writeFileSync(out, chunk.code)
  return { file: out, code: chunk.code, gz: gzipSync(chunk.code, { level: 9 }).length }
}
async function esbuildBuild(root, entry) {
  const { build } = await import('esbuild')
  const r = await build({ entryPoints: [path.join(root, entry)], absWorkingDir: root, bundle: true, minify: true, format: 'esm', platform: 'browser', write: false, logLevel: 'silent', plugins: [esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false })] })
  const out = path.join(root, `out-${entry.replace(/\.js$/, '')}-esbuild.mjs`)
  fs.writeFileSync(out, r.outputFiles[0].text)
  return { file: out, code: r.outputFiles[0].text, gz: gzipSync(r.outputFiles[0].text, { level: 9 }).length }
}
const run = async (file) => import(pathToFileURL(file).href)
const GOOD = { email: 'a@b.co' }
const BAD = [{ email: 'nope' }, { email: 'a@' }, { email: '@b.co' }]

describe('a page with a format, built with no import of the piece', { skip }, () => {
  let root
  const page = (name, src) => { fs.writeFileSync(path.join(root, name), src); return name }
  it('Vite: format email builds, runs, and rejects an invalid email', async (t) => {
    root = await fsp.mkdtemp(path.join(dir, 'vite-'))
    const src = page('email.js', EMAIL)
    assert.doesNotMatch(EMAIL, /features/, 'the page imports no piece')
    const out = compileAway(EMAIL, path.join(root, src), ata, { webEntry: webEntryFor(path.join(root, src)) })
    assert.match(out.code, /^import \{ formatEmail as __ataP0 \} from 'ata-validator\/features\/formatEmail';$/m)
    assert.doesNotMatch(out.code, /features\/(formats|uri)'/)
    const built = await viteBuild(root, src)
    const m = await run(built.file)
    assert.equal(m.check(GOOD).valid, true)
    for (const d of BAD) {
      const r = m.check(d)
      assert.equal(r.valid, false, JSON.stringify(d))
      assert.equal(r.errors[0].keyword, 'format')
    }
    // Without the plugin's import the same page is refused on its first call.
    const off = await run((await viteBuild(root, src, { features: false })).file)
    assert.throws(() => off.check(GOOD), /^Error: ata2: format email, Validator\.use\(formats\) after import \{ formats \} from 'ata-validator\/features\/formats'/)
    t.diagnostic(`vite email page ${built.gz} B gz`)
  })

  it('Vite: a page without a format gets no piece import, and no byte over features: false', async (t) => {
    const src = page('plain.js', PLAIN)
    assert.equal(compileAway(PLAIN, path.join(root, src), ata, { webEntry: webEntryFor(path.join(root, src)) }), null)
    const on = await viteBuild(root, src)
    const off = await viteBuild(root, src, { features: false })
    assert.equal(on.gz, off.gz)
    assert.equal(on.code, off.code)
    const m = await run(on.file)
    assert.equal(m.check({ name: 'a' }).valid, true)
    assert.equal(m.check({ name: '' }).valid, false)
    const email = await viteBuild(root, 'email.js')
    t.diagnostic(`vite: page without a format ${on.gz} B gz, with format email ${email.gz} B gz (+${email.gz - on.gz})`)
  })

  it('Vite: format uri gets the uri piece only', async () => {
    const src = page('uri.js', URI)
    const out = compileAway(URI, path.join(root, src), ata, { webEntry: webEntryFor(path.join(root, src)) })
    assert.deepEqual([...out.code.matchAll(/from 'ata-validator\/features\/(\w+)'/g)].map((x) => x[1]), ['formatUri'])
    const m = await run((await viteBuild(root, src)).file)
    assert.equal(m.check({ uri: 'https://e.com/a' }).valid, true)
    assert.equal(m.check({ uri: 'not a uri' }).valid, false)
  })

  it('Vite: a validator compiled away carries the check itself', async () => {
    const src = page('compiled.js', `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(fm(['email', 'uuid']))})\nexport const check = (d) => v.validate(d)\n`)
    const built = await viteBuild(root, src)
    assert.doesNotMatch(built.code, /ata2:/, 'no runtime entry on the page')
    const m = await run(built.file)
    assert.equal(m.check({ email: 'a@b.co', uuid: '123e4567-e89b-12d3-a456-426614174000' }).valid, true)
    assert.equal(m.check({ email: 'nope' }).valid, false)
    assert.equal(m.check({ uuid: 'x' }).valid, false)
  })

  it('Vite: a schema known only at run time keeps the refusal that names the import', async () => {
    const src = page('late.js', "import { Validator } from 'ata-validator'\nexport const mk = (s) => new Validator(s)\n")
    const m = await run((await viteBuild(root, src)).file)
    assert.throws(() => m.mk({ format: 'email' }).validate('x'), /^Error: ata2: format email, Validator\.use\(formats\) after import \{ formats \} from 'ata-validator\/features\/formats'/)
    assert.throws(() => m.mk({ format: 'uri' }).validate('x'), /^Error: ata2: format uri, Validator\.use\(uri\) after import \{ uri \} from 'ata-validator\/features\/uri'/)
    assert.equal(m.mk({ type: 'string' }).validate('x').valid, true)
  })

  it('esbuild: format email builds, runs, and rejects an invalid email; a page without a format gets no piece', async () => {
    const built = await esbuildBuild(root, 'email.js')
    const m = await run(built.file)
    assert.equal(m.check(GOOD).valid, true)
    for (const d of BAD) assert.equal(m.check(d).valid, false, JSON.stringify(d))
    const plain = await esbuildBuild(root, 'plain.js')
    assert.doesNotMatch(plain.code, /__ataWeb/)
  })
})
