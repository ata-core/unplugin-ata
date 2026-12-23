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
import { createRequire } from 'node:module'
import childProcess from 'node:child_process'
import { z } from 'zod'

import { compileAway } from '../src/compile-away.js'
import { __internal } from '../src/core.js'
import { webEntryFor } from '../src/web-entry.js'
import { schemasOf } from '../src/zod.js'
import esbuildPlugin from '../src/esbuild.js'
import vitePlugin from '../src/vite.js'
import unplugin from '../src/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const V2 = process.env.ATA_V2_TEST || null

const fm = (names) => ({ type: 'object', properties: Object.fromEntries(names.map((n) => [n, { type: 'string', format: n }])) })
const featureOf = (name) => ('format-' + name).replace(/-./g, (m) => m[1].toUpperCase())

let dir = null
let web = null
// A 2.0 copy: its root export's browser target is the 2.0 browser entry,
// read from its package.json, never from a file path inside it.
const rootIsV2 = (dir) => { try { let n = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).exports['.']; while (n && typeof n === 'object') n = n.browser ?? n.import ?? n.default; return n === './index.v2.browser.mjs' } catch { return false } }
if (V2 && rootIsV2(V2)) {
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
    : web.whole ? 'the ATA_V2_TEST entry has every piece registered (test/web-entry.test.js covers it)'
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
    // A document of its own needs the resources piece beside the format's.
    const own = (names) => names.filter((n) => n !== 'resources')
    assert.deepEqual(own(web.needs({ $ref: 'https://e.com/d.json' }, undefined, [{ $id: 'https://e.com/d.json', format: 'uuid' }]).names), ['formatUuid'])
    assert.deepEqual(own(web.needs({ $ref: 'https://e.com/d.json' }, { schemas: [{ $id: 'https://e.com/d.json', format: 'date' }] }, []).names), ['formatDate'])
    assert.deepEqual(own(web.needs({ $ref: 'https://e.com/d.json' }, { schemas: { 'https://e.com/d.json': { $id: 'https://e.com/d.json', format: 'iri' } } }, []).names), ['formatIri'])
  })

  it('a check of the caller\'s own for a format needs no piece', () => {
    assert.deepEqual(web.needs(fm(['email', 'uri']), { formats: { email: () => true } }, []).names, ['formatUri'])
  })

  // zod writes its own regex beside the format name, and the plugin keeps
  // the regex alone (src/zod.js patternOnly): those need the pattern engine
  // at most, never a format piece. z.url() is carried as zod's own check, a
  // function run beside the compiled one (src/zod-exact.js), so the
  // `format: 'uri'` the conversion writes is taken out and no piece is
  // needed. z.ipv6(), which zod checks with the URL parser and not its
  // pattern, is declined.
  it('zod: the JSON Schema each string format is written as, and the pieces it needs', async () => {
    const rows = [
      ['email', z.email()], ['string().email', z.string().email()], ['uuid', z.uuid()], ['guid', z.guid()],
      ['iso.datetime', z.iso.datetime()], ['string().datetime', z.string().datetime()], ['iso.date', z.iso.date()],
      ['iso.time', z.iso.time()], ['iso.duration', z.iso.duration()], ['ipv4', z.ipv4()], ['hostname', z.hostname()],
    ]
    const file = path.join(dir, 'zod-formats.mjs')
    for (const [name, s] of rows) {
      const js = (await schemasOf(file, { s }, {}, null)).s
      assert.equal(js.format, undefined, name)
      assert.equal(typeof js.pattern, 'string', name)
      const got = web.needs(js, undefined, [])
      assert.ok(got.names.every((n) => n === 'pattern' || n === 'patterns'), `${name}: ${got.names}`)
    }
    for (const [name, s] of [['url', z.url()], ['string().url', z.string().url()], ['httpUrl', z.httpUrl()]]) {
      const carried = {}
      const js = (await schemasOf(file, { s }, {}, null, carried)).s
      assert.equal(js.format, undefined, name)
      assert.ok(carried.s.some((r) => r.kind === 'r' && /new URL|URL\.canParse/.test(r.text)), name)
      assert.deepEqual(web.needs(js, undefined, []).names, [], name)
    }
    await assert.rejects(() => schemasOf(file, { s: z.object({ ip: z.ipv6() }) }, {}, null), /ipv6\(\) is not carried/)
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

  it('a generated validators module with format uri (TypeBox through the from option) that stays on the runtime gets the uri piece', () => {
    // The module as the from option writes a TypeBox schema; an api without the compiled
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
// The refusal names the format and the import that gives it; its other
// words are ata's and differ between releases.
const REFUSED_EMAIL = /^Error: ata2: format email\b.*'ata-validator\/features\/formats'/

const OPTS = { schemas: 'none/*.json', verify: false, report: false }
const written = (root, entry, tag, code) => {
  const file = path.join(root, `out-${entry.replace(/\.js$/, '')}-${tag}.mjs`)
  fs.writeFileSync(file, code)
  return { file, code, gz: gzipSync(code, { level: 9 }).length }
}
const packed = (bundler, root, entry, options) => new Promise((resolve, reject) => {
  const out = fs.mkdtempSync(path.join(root, 'pack-'))
  bundler({
    mode: 'production', context: root, target: 'web', entry: path.join(root, entry),
    experiments: { outputModule: true }, output: { path: out, filename: 'out.mjs', library: { type: 'module' } },
    optimization: { minimize: false }, infrastructureLogging: { level: 'error' }, plugins: [options.plugin],
  }, (err, stats) => {
    if (err) return reject(err)
    if (stats.hasErrors()) return reject(new Error(stats.toString({ errors: true, all: false })))
    resolve(fs.readFileSync(path.join(out, 'out.mjs'), 'utf8'))
  })
})
const hasBun = (() => { try { return childProcess.execFileSync('bun', ['--version'], { stdio: 'pipe' }).length > 0 } catch { return false } })()
// Each bundler the plugin is tested under that resolves a bare import on its
// own, building for a browser. Rollup needs a resolve plugin, which this
// repo does not install.
const BUILDERS = {
  vite: async (root, entry, options) => {
    const { build } = await import('vite')
    const r = await build({ root, logLevel: 'silent', configFile: false, plugins: [vitePlugin({ ...OPTS, ...options })], build: { write: false, minify: true, lib: { entry: path.join(root, entry), formats: ['es'], fileName: entry.replace(/\.js$/, '') } } })
    return (Array.isArray(r) ? r[0] : r).output.find((c) => c.type === 'chunk' && c.isEntry).code
  },
  esbuild: async (root, entry, options) => {
    const { build } = await import('esbuild')
    const r = await build({ entryPoints: [path.join(root, entry)], absWorkingDir: root, bundle: true, minify: true, format: 'esm', platform: 'browser', write: false, logLevel: 'silent', plugins: [esbuildPlugin({ ...OPTS, ...options })] })
    return r.outputFiles[0].text
  },
  rolldown: async (root, entry, options) => {
    const { rolldown } = await import('rolldown')
    const bundle = await rolldown({ input: path.join(root, entry), cwd: root, platform: 'browser', logLevel: 'silent', plugins: [unplugin.rolldown({ ...OPTS, root, ...options })] })
    const { output } = await bundle.generate({ format: 'es' })
    await bundle.close()
    return output.find((c) => c.type === 'chunk' && c.isEntry).code
  },
  webpack: async (root, entry, options) => packed((await import('webpack')).default, root, entry, { plugin: unplugin.webpack({ ...OPTS, ...options }) }),
  rspack: async (root, entry, options) => packed((await import('@rspack/core')).rspack, root, entry, { plugin: unplugin.rspack({ ...OPTS, ...options }) }),
  bun: hasBun ? async (root, entry, options) => {
    const out = fs.mkdtempSync(path.join(root, 'bun-'))
    const script = path.join(out, 'build.mjs')
    fs.writeFileSync(script, `import ata from ${JSON.stringify(path.join(here, '..', 'src', 'bun.js'))}
const r = await Bun.build({ entrypoints: [${JSON.stringify(path.join(root, entry))}], root: ${JSON.stringify(root)}, outdir: ${JSON.stringify(out)}, target: 'browser', format: 'esm', naming: 'out.mjs', plugins: [ata(${JSON.stringify({ ...OPTS, ...options })})] })
if (!r.success) { console.error(r.logs.map(String).join('\\n')); process.exit(1) }
`)
    childProcess.execFileSync('bun', [script], { stdio: 'pipe' })
    return fs.readFileSync(path.join(out, 'out.mjs'), 'utf8')
  } : null,
}
const built = async (name, root, entry, options = {}) => written(root, entry, `${name}-${options.features === false ? 'off' : 'on'}`, await BUILDERS[name](root, entry, options))
const run = async (file) => import(pathToFileURL(file).href)
const GOOD = [{ email: 'a@b.co' }, { email: '"a b"@e.com' }, { email: 'a@[127.0.0.1]' }]
const BAD = [{ email: 'nope' }, { email: 'a@' }, { email: '@b.co' }, { email: 'a..b@e.com' }]

describe('a page with a format, built with no import of the piece', { skip }, () => {
  let root
  const page = (name, src) => { fs.writeFileSync(path.join(root, name), src); return name }
  const ready = async () => {
    if (root) return
    root = await fsp.mkdtemp(path.join(dir, 'pages-'))
    page('email.js', EMAIL)
    page('plain.js', PLAIN)
    page('uri.js', URI)
  }

  it('the build writes formatEmail for format email, and nothing for a page without a format', async () => {
    await ready()
    assert.doesNotMatch(EMAIL, /features/, 'the page imports no piece')
    const out = compileAway(EMAIL, path.join(root, 'email.js'), ata, { webEntry: webEntryFor(path.join(root, 'email.js')) })
    assert.match(out.code, /^import \{ formatEmail as __ataP0 \} from 'ata-validator\/features\/formatEmail';$/m)
    assert.deepEqual([...out.code.matchAll(/from 'ata-validator\/features\/(\w+)'/g)].map((x) => x[1]), ['formatEmail'])
    assert.equal(compileAway(PLAIN, path.join(root, 'plain.js'), ata, { webEntry: webEntryFor(path.join(root, 'plain.js')) }), null)
    const uri = compileAway(URI, path.join(root, 'uri.js'), ata, { webEntry: webEntryFor(path.join(root, 'uri.js')) })
    assert.deepEqual([...uri.code.matchAll(/from 'ata-validator\/features\/(\w+)'/g)].map((x) => x[1]), ['formatUri'])
  })

  for (const name of Object.keys(BUILDERS)) {
    it(`${name}: format email builds, runs and rejects an invalid email; without the plugin's import it is refused; a page without a format is the same page`, { skip: BUILDERS[name] ? false : `${name} is not installed` }, async (t) => {
      await ready()
      const on = await built(name, root, 'email.js')
      const m = await run(on.file)
      for (const d of GOOD) assert.equal(m.check(d).valid, true, JSON.stringify(d))
      for (const d of BAD) {
        const r = m.check(d)
        assert.equal(r.valid, false, JSON.stringify(d))
        assert.equal(r.errors[0].keyword, 'format')
      }
      // The control: the same page with nothing registered is refused, so
      // the build above ran the browser entry and not a Node one.
      const off = await run((await built(name, root, 'email.js', { features: false })).file)
      assert.throws(() => off.check(GOOD[0]), REFUSED_EMAIL)
      const plain = await built(name, root, 'plain.js')
      const plainOff = await built(name, root, 'plain.js', { features: false })
      assert.equal(plain.gz, plainOff.gz, 'no byte over features: false')
      assert.doesNotMatch(plain.code, /__ataWeb/)
      const p = await run(plain.file)
      assert.deepEqual([p.check({ name: 'a' }).valid, p.check({ name: '' }).valid], [true, false])
      const u = await run((await built(name, root, 'uri.js')).file)
      assert.deepEqual([u.check({ uri: 'https://e.com/a' }).valid, u.check({ uri: 'not a uri' }).valid], [true, false])
      t.diagnostic(`${name}: page without a format ${plain.gz} B gz, with format email ${on.gz} B gz (+${on.gz - plain.gz})`)
    })
  }

  it('Vite: a validator compiled away carries the check itself', async () => {
    await ready()
    const src = page('compiled.js', `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(fm(['email', 'uuid']))})\nexport const check = (d) => v.validate(d)\n`)
    const b = await built('vite', root, src)
    assert.doesNotMatch(b.code, /ata2:/, 'no runtime entry on the page')
    const m = await run(b.file)
    assert.equal(m.check({ email: 'a@b.co', uuid: '123e4567-e89b-12d3-a456-426614174000' }).valid, true)
    assert.equal(m.check({ email: 'nope' }).valid, false)
    assert.equal(m.check({ uuid: 'x' }).valid, false)
  })

  it('Vite: a schema known only at run time keeps the refusal that names the import', async () => {
    await ready()
    const src = page('late.js', "import { Validator } from 'ata-validator'\nexport const mk = (s) => new Validator(s)\n")
    const m = await run((await built('vite', root, src)).file)
    assert.throws(() => m.mk({ format: 'email' }).validate('x'), REFUSED_EMAIL)
    assert.throws(() => m.mk({ format: 'uri' }).validate('x'), /^Error: ata2: format uri\b.*'ata-validator\/features\/uri'/)
    assert.equal(m.mk({ type: 'string' }).validate('x').valid, true)
  })

  // The plugin registers each format's own file, where a page written by
  // hand would register the two groups (formats, uri). The checks are the
  // same source; here they are held to each other on the eight common
  // formats, on documents near each check's edges, and both pages measured.
  it('Vite: the per-format pieces answer as the formats and uri groups, in fewer bytes', async (t) => {
    await ready()
    const schema = fm(COMMON)
    page('eight.js', KEPT(schema))
    page('groups.js', `import { Validator } from 'ata-validator'\nimport { formats } from 'ata-validator/features/formats'\nimport { uri } from 'ata-validator/features/uri'\nValidator.use(formats, uri)\nexport const v = new Validator(${JSON.stringify(schema)})\nexport const check = (d) => v.validate(d)\n`)
    const mine = await built('vite', root, 'eight.js')
    const groups = await built('vite', root, 'groups.js', { features: false })
    const values = {
      email: ['a@b.co', '"a b"@e.com', '"a\\"b"@e.com', 'a@[127.0.0.1]', 'a@[IPv6:::1]', 'a@xn--mnchen-3ya.de', 'a@münchen.de', '.a@e.com', 'a.@e.com', 'a@-e.com', 'a'.repeat(65) + '@e.com', 'a@e'],
      date: ['2024-02-29', '2023-02-29', '2026-13-01', '2026-1-01'],
      'date-time': ['2026-12-04T10:00:00Z', '2026-12-04t10:00:00.5+03:00', '2026-12-04T24:00:00Z', '2016-12-31T23:59:60Z', '2026-12-04 10:00:00Z'],
      time: ['10:00:00Z', '23:59:60Z', '10:00:00', '10:00:00+25:00'],
      uuid: ['123e4567-e89b-12d3-a456-426614174000', '123E4567-E89B-12D3-A456-426614174000', '123e4567e89b12d3a456426614174000', '123e4567-e89b-12d3-a456-42661417400g'],
      ipv4: ['10.0.0.1', '256.0.0.1', '01.0.0.1', '1.2.3'],
      hostname: ['e.com', 'xn--mnchen-3ya.de', 'xn--a', '-e.com', 'a'.repeat(64) + '.com', 'a.' .repeat(127) + 'a', 'münchen.de'],
      uri: ['https://e.com/a?b#c', 'http://[::1]/', 'http://[::ffff:1.2.3.4]/', 'urn:isbn:0', 'https://e.com/' + 'a/'.repeat(800), '//e.com', 'http://e.com/a b', 'http://[::1/'],
    }
    const rows = (check) => Object.entries(values).flatMap(([k, vs]) => vs.map((x) => [k, x, check({ [k]: x }).valid]))
    const a = rows((await run(mine.file)).check)
    const b = rows((await run(groups.file)).check)
    assert.deepEqual(a, b)
    assert.ok(a.some((r) => r[2] === false) && a.some((r) => r[2] === true))
    assert.ok(mine.gz < groups.gz, `${mine.gz} >= ${groups.gz}`)
    t.diagnostic(`eight common formats: per-format pieces ${mine.gz} B gz, formats and uri groups ${groups.gz} B gz; ${a.length} documents, same answers`)
  })

  // ataResolver(schema, options) where @hookform/resolvers resolves the same
  // ata-validator as the page: the call stays, and the file gets the pieces.
  it('esbuild: ataResolver with format email, on the copy the page resolves', async () => {
    await ready()
    const real = path.dirname(createRequire(path.join(here, 'probe.js')).resolve('@hookform/resolvers/package.json'))
    const mine = path.join(dir, 'node_modules', '@hookform', 'resolvers')
    if (!fs.existsSync(mine)) fs.cpSync(real, mine, { recursive: true })
    const src = page('form.js', `import { ataResolver } from '@hookform/resolvers/ata-validator'\nexport const resolver = ataResolver(${JSON.stringify({ type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' } } })}, { abortEarly: false })\n`)
    const coreOut = {}
    const out = compileAway(fs.readFileSync(path.join(root, src), 'utf8'), path.join(root, src), ata, { webEntry: webEntryFor(path.join(root, src)), coreOut })
    assert.deepEqual([...out.code.matchAll(/from 'ata-validator\/features\/(\w+)'/g)].map((x) => x[1]), ['formatEmail'])
    assert.match(out.code, /ataResolver\(/, 'the call is left as written')
    const m = await run((await built('esbuild', root, src)).file)
    const ask = (values) => m.resolver(values, undefined, { fields: {}, criteriaMode: 'all' })
    assert.deepEqual(Object.keys((await ask({ email: 'a@b.co' })).errors), [])
    const bad = await ask({ email: 'nope' })
    assert.ok(!JSON.stringify(bad).includes('ata2:'), JSON.stringify(bad))
    assert.deepEqual(Object.keys(bad.errors), ['email'])
    const off = await run((await built('esbuild', root, src, { features: false })).file)
    await assert.rejects(async () => off.resolver({ email: 'a@b.co' }, undefined, { fields: {} }), REFUSED_EMAIL)
  })
})
