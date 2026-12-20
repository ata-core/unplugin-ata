// The `zod` option: a module of zod schemas, read at build time and written
// as validators a page's build compiles away. The page must give zod's
// verdict on every document, unknown keys included, and a schema the
// conversion would silently loosen must stop the build by name.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { compileZod, unrepresentable, closesOver } from '../src/zod.js'
import { compileAway } from '../src/compile-away.js'
import { __internal, compile } from '../src/core.js'
import unplugin from '../src/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const ata = await __internal.loadAta()
let dir
before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'tmp-zod-')) })
after(async () => { await fs.rm(dir, { recursive: true, force: true }) })

const MODULE = `import { z } from 'zod'
export const widgetEvent = z.object({
  event: z.enum(['view', 'click']),
  widgetId: z.string().min(1),
  position: z.number().int().min(0),
  label: z.string().optional(),
})
export const strictEvent = z.strictObject({ id: z.string().uuid(), n: z.number() })
export const anyEvent = z.union([widgetEvent, z.object({ ping: z.literal(true) })])
export const notASchema = { event: 'view' }
`
const DOCS = [
  { event: 'click', widgetId: 'w1', position: 3 },
  { event: 'click', widgetId: 'w1', position: 3, extra: 'unknown', nested: { a: 1 } },
  { event: 'hover', widgetId: '', position: -1 },
  { event: 'view', widgetId: 'w', position: 1.5 },
  { id: '3b241101-e2bb-4255-8caf-4136c566a962', n: 1 },
  { id: '3b241101-e2bb-4255-8caf-4136c566a962', n: 1, extra: true },
  { ping: true }, { ping: false }, {}, null, 'x', [],
]
const write = async (f, s) => { await fs.writeFile(f, s); return true }
const files = (globs, root) => __internal.resolveSchemaFiles(globs, root)
const load = (f) => import(pathToFileURL(f).href + `?t=${Date.now()}`)

describe('zod', () => {
  it('writes one validators module per zod module, one export per schema, and types', async () => {
    const file = path.join(dir, 'widget.mjs')
    await fs.writeFile(file, MODULE)
    const r = await compileZod('widget.mjs', dir, write, files, load, null)
    // A module namespace lists its exports in alphabetical order, so the
    // generated file is stable whatever the source's order.
    assert.deepEqual(r[0].exports, ['anyEvent', 'strictEvent', 'widgetEvent'])
    const src = await fs.readFile(path.join(dir, 'widget.validators.mjs'), 'utf8')
    assert.equal((src.match(/new Validator\(/g) || []).length, 3)
    assert.equal((src.match(/"richErrors":false/g) || []).length, 3, 'plain errors by default')
    assert.ok(src.includes('"pattern":"^([0-9a-fA-F]{8}-') && !src.includes('"format":"uuid"'), 'zod\'s regex stands alone, no format beside it')
    assert.ok(!src.includes('"additionalProperties":false,"properties":{"event"') && !src.includes('"properties":{"event"') || src.includes('"required":["event","widgetId","position"]'), 'the input schema is written')
    const dts = await fs.readFile(path.join(dir, 'widget.validators.d.mts'), 'utf8')
    assert.match(dts, /export declare const widgetEvent: \{ validate\(data: unknown\): Result<WidgetEventInput>/)
    assert.match(dts, /export declare namespace StrictEvent \{/)
  })

  it('an unknown key passes as it passes z.object, and the page gives zod verdicts on every document', async () => {
    const zod = await load(path.join(dir, 'widget.mjs'))
    const src = await fs.readFile(path.join(dir, 'widget.validators.mjs'), 'utf8')
    const server = await load(path.join(dir, 'widget.validators.mjs'))
    const out = compileAway(src, path.join(dir, 'widget.validators.mjs'), ata, { ir: true })
    assert.ok(out && !out.code.includes('new Validator('), 'every validator is compiled for the page')
    const pageFile = path.join(dir, 'page.mjs'); await fs.writeFile(pageFile, out.code)
    const page = await load(pageFile)
    let checks = 0
    for (const name of ['widgetEvent', 'strictEvent', 'anyEvent']) for (const d of DOCS) {
      const want = zod[name].safeParse(structuredClone(d)).success
      assert.equal(page[name].isValidObject(structuredClone(d)), want, `${name} page verdict on ${JSON.stringify(d)}`)
      assert.equal(server[name].validate(structuredClone(d)).valid, want, `${name} server verdict on ${JSON.stringify(d)}`)
      checks++
    }
    assert.equal(checks, 3 * DOCS.length)
    // Errors carry the field's path and a message.
    const r = page.widgetEvent.validate({ event: 'hover', widgetId: '', position: -1 })
    assert.equal(r.valid, false)
    assert.deepEqual(r.errors.map((e) => e.instancePath), ['/event', '/widgetId', '/position'])
    assert.ok(r.errors.every((e) => typeof e.message === 'string' && e.message.length))
    // The strict object stays closed; the plain one does not strip, it passes.
    assert.equal(page.strictEvent.isValidObject({ id: '3b241101-e2bb-4255-8caf-4136c566a962', n: 1, extra: true }), false)
    const open = { event: 'view', widgetId: 'w', position: 0, extra: 1 }
    assert.equal(page.widgetEvent.isValidObject(open), true)
    assert.equal('extra' in open, true)
  })

  // compile() is what a build script calls, with no bundler behind it. The
  // file it writes is compiled already: written as `new Validator(schema)`
  // it stayed small only in a build that ran the plugin, and a team whose
  // Rspack build did not took the whole runtime compiler into every
  // fragment that imported a validator.
  it('compile() writes the validators compiled, so a build without the plugin carries no runtime', async () => {
    const sub = path.join(dir, 'pre'); await fs.mkdir(sub, { recursive: true })
    await fs.writeFile(path.join(sub, 'widget.mjs'), MODULE)
    const r = await compile({ zod: 'widget.mjs', schemas: [], root: sub })
    assert.equal(r.results.find((x) => x.zod).zod.compiled, true)
    const file = path.join(sub, 'widget.validators.mjs')
    const src = await fs.readFile(file, 'utf8')
    assert.doesNotMatch(src, /new Validator\(/, 'no validator is built at run time')
    assert.doesNotMatch(src, /from\s+['"]ata-validator['"]/, 'the runtime entry is not imported')
    assert.match(src, /^\/\/ Generated by @ata-project\/unplugin from widget\.mjs\. Do not edit\.\n\/\/ Compiled at build time/)
    // The same answers as zod, and the same errors as the uncompiled file.
    const z = await load(path.join(sub, 'widget.mjs'))
    const page = await load(file)
    await compile({ zod: 'widget.mjs', schemas: [], root: sub, compiled: false })
    const plain = await fs.readFile(file, 'utf8')
    assert.equal((plain.match(/new Validator\(/g) || []).length, 3, 'compiled: false keeps the runtime form')
    const runtime = await load(file)
    for (const name of ['widgetEvent', 'strictEvent', 'anyEvent']) {
      for (const d of DOCS) {
        const want = z[name].safeParse(d).success
        assert.equal(page[name].isValidObject(d), want, `${name} ${JSON.stringify(d)}`)
        assert.deepEqual(JSON.parse(JSON.stringify(page[name].validate(d))), JSON.parse(JSON.stringify(runtime[name].validate(d))), `${name} ${JSON.stringify(d)}`)
      }
    }
    // Bundled by a build that knows nothing of the plugin.
    await fs.writeFile(file, src)
    const esbuild = await import('esbuild')
    const entry = path.join(sub, 'page.mjs')
    await fs.writeFile(entry, `import { widgetEvent } from './widget.validators.mjs'\nexport const check = (d) => widgetEvent.isValidObject(d)\n`)
    const sizes = {}
    for (const [label, text] of [['compiled', src], ['runtime', plain]]) {
      await fs.writeFile(file, text)
      const b = await esbuild.build({ entryPoints: [entry], bundle: true, minify: true, format: 'esm', platform: 'browser', write: false, logLevel: 'silent' })
      const code = b.outputFiles[0].text
      sizes[label] = gzipSync(code, { level: 9 }).length
      if (label === 'compiled') assert.doesNotMatch(code, /new Function|ATA9002/, 'the bundle carries no compiler')
    }
    await fs.writeFile(file, src)
    assert.ok(sizes.compiled < 4096, `compiled page ${sizes.compiled} B gz`)
    // Twice, not ten: on ata-validator 2.0 the entry a browser build
    // resolves is the 2.0 one. This page measured 26,456 B on its full entry
    // against 3,915 compiled, 9,889 B on the browser entry that holds the
    // engine alone (perf/web-size) against 2,767, and 6,168 B against 2,753
    // on 2.0.0-rc.2, whose browser entry is the keyword-table core.
    assert.ok(sizes.runtime > 2 * sizes.compiled, `runtime page ${sizes.runtime} B gz against ${sizes.compiled}`)
    console.log(`    one validator on a page built without the plugin, gzipped: ${sizes.compiled} B compiled, ${sizes.runtime} B as new Validator`)
  })

  // Seven flat event schemas in one entry, a team's widget page: written
  // each as its own checks they came to more than the zod they replaced.
  // compile() weighs all its files together and writes plans for one shared
  // interpreter where that is the smaller bundle.
  it('compile() writes many validators as plans for one interpreter when that is smaller', async () => {
    const sub = path.join(dir, 'many'); await fs.mkdir(sub, { recursive: true })
    const names = ['productCard', 'favoriteClick', 'button', 'productAds', 'filter', 'imagePreview', 'popup']
    const sizes = [60, 48, 43, 40, 28, 16, 10]
    const WORDS = ['action', 'label', 'widget', 'order', 'banner', 'content', 'merchant', 'listing', 'price', 'source', 'filter', 'screen', 'event', 'display', 'slider', 'review']
    const field = (i, j) => WORDS[(i * 7 + j * 3) % WORDS.length] + WORDS[(i + j * 5) % WORDS.length].replace(/^./, (c) => c.toUpperCase()) + (j % 4 === 0 ? 'Id' : j % 4 === 1 ? 'Type' : j % 4 === 2 ? 'Key' : '') + j
    let mod = `import { z } from 'zod'\n`
    names.forEach((n, i) => {
      const f = []
      for (let j = 0; j < sizes[i]; j++) f.push(`${field(i, j)}: z.string().optional()`)
      f.push('sendWithDelphoi: z.boolean().optional()', `kind: z.enum(['a', 'b']).optional()`, 'position: z.number().int().min(0).optional()')
      mod += `export const ${n} = z.object({ ${f.join(', ')} })\n`
    })
    await fs.writeFile(path.join(sub, 'events.mjs'), mod)
    const file = path.join(sub, 'events.validators.mjs')
    const esbuild = await import('esbuild')
    const entry = path.join(sub, 'page.mjs')
    await fs.writeFile(entry, `import { ${names.join(', ')} } from './events.validators.mjs'\nexport const all = { ${names.join(', ')} }\n`)
    const z = await load(path.join(sub, 'events.mjs'))
    const docs = [{}, { kind: 'a', position: 2, sendWithDelphoi: true }, { kind: 'c' }, { position: -1 }, { position: 1.5, sendWithDelphoi: 'x' }, { [field(0, 0)]: 1 }, { [field(2, 1)]: 'ok', extra: 1 }, null, 'x', []]
    const out = {}
    for (const [label, opts] of [['runtime', { compiled: false }], ['modules', { table: false }], ['plans', {}]]) {
      const r = await compile({ zod: 'events.mjs', schemas: [], root: sub, ...opts })
      out[label] = { table: r.table, src: await fs.readFile(file, 'utf8'), mod: await load(file) }
      if (label !== 'runtime') {
        const b = await esbuild.build({ entryPoints: [entry], bundle: true, minify: true, format: 'esm', platform: 'browser', write: false, logLevel: 'silent' })
        out[label].raw = b.outputFiles[0].text.length
        out[label].gz = gzipSync(b.outputFiles[0].text, { level: 9 }).length
        assert.doesNotMatch(b.outputFiles[0].text, /new Function|ATA9002/, `${label}: the bundle carries no compiler`)
      }
    }
    assert.equal(out.plans.table, true, 'plans are chosen for seven validators')
    assert.equal(out.modules.table, false)
    assert.match(out.plans.src, /__ataK_tablePlain\(/)
    assert.doesNotMatch(out.modules.src, /__ataK_tablePlain\(/)
    assert.doesNotMatch(out.plans.src, /new Validator\(/)
    for (const n of names) {
      for (const d of docs) {
        const want = z[n].safeParse(d).success
        for (const label of ['modules', 'plans']) {
          assert.equal(out[label].mod[n].isValidObject(d), want, `${label} ${n} ${JSON.stringify(d)}`)
          assert.deepEqual(JSON.parse(JSON.stringify(out[label].mod[n].validate(d))), JSON.parse(JSON.stringify(out.runtime.mod[n].validate(d))), `${label} ${n} ${JSON.stringify(d)}`)
        }
      }
    }
    assert.ok(out.plans.gz < out.modules.gz, `plans ${out.plans.gz} B gz, modules ${out.modules.gz}`)
    console.log(`    seven event validators on a page built without the plugin: plans ${out.plans.gz} B gzipped (${out.plans.raw} raw), modules ${out.modules.gz} B (${out.modules.raw} raw)`)
  })

  it('a TypeScript module goes through jiti', async () => {
    const file = path.join(dir, 'events.ts')
    await fs.writeFile(file, `import { z } from 'zod'\nexport const click = z.object({ x: z.number(), y: z.number() })\nexport type Click = z.infer<typeof click>\n`)
    const r = await compile({ zod: 'events.ts', schemas: 'none/**/*.schema.json', root: dir })
    const zodResult = r.results.find((x) => x.zod)
    assert.deepEqual(zodResult.zod.exports, ['click'])
    const page = await load(path.join(dir, 'events.validators.mjs'))
    assert.equal(page.click.validate({ x: 1, y: 2 }).valid, true)
    assert.equal(page.click.validate({ x: 1 }).valid, false)
    // The type is zod's own input type, not one written from the schema.
    const dts = await fs.readFile(path.join(dir, 'events.validators.d.mts'), 'utf8')
    assert.match(dts, /export type ClickInput = z\.input<typeof import\("\.\/events\.js"\)\.click>/)
    await fs.writeFile(path.join(dir, 'consumer.ts'), `import { click } from './events.validators.mjs'\ntype Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false\nconst r = click.validate({})\nif (r.valid) { const ok: Equal<typeof r.data, { x: number; y: number }> = true; void ok }\nconst e: string = r.valid ? '' : r.errors[0].instancePath\nvoid e\n`)
    await fs.writeFile(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, module: 'nodenext', moduleResolution: 'nodenext', target: 'es2022', skipLibCheck: true, types: [] }, files: ['consumer.ts'] }))
    const { execFileSync } = await import('node:child_process')
    const tsc = path.join(here, '..', 'node_modules', '.bin', 'tsc')
    let out = ''
    try { out = execFileSync(tsc, ['-p', path.join(dir, 'tsconfig.json')], { encoding: 'utf8', stdio: 'pipe' }) } catch (e) { out = String(e.stdout || '') + String(e.stderr || '') }
    assert.equal(out.trim(), '', `the consumer type-checks against zod's own type:\n${out}`)
  })

  it('a refine or transform stops the build by export and path; dropRefinements takes them out knowingly', async () => {
    const file = path.join(dir, 'refined.mjs')
    await fs.writeFile(file, `import { z } from 'zod'\nexport const signup = z.object({ email: z.string().email().refine((v) => !v.endsWith('@example.com'), 'no example'), name: z.string().transform((v, ctx) => { if (!v) ctx.addIssue({ code: 'custom', message: 'empty' }); return v.trim() }), tags: z.array(z.string().refine((t) => t.length < 10)) }).superRefine((o, ctx) => { if (o.tags.length > 3) ctx.addIssue({ code: 'custom', message: 'too many' }) })\n`)
    // The two refines read only their parameter and are carried; the
    // superRefine and the transform that takes ctx are what refuse the export.
    const found = unrepresentable((await load(file)).signup)
    assert.deepEqual(found, ['$: superRefine', '$.name: transform takes ctx, which a page cannot answer'])
    await assert.rejects(() => compileZod('refined.mjs', dir, write, files, load, null), /refined\.mjs export signup: \$: superRefine, \$\.name: transform takes ctx/)
    const warnings = []
    const r = await compileZod({ files: 'refined.mjs', dropRefinements: true }, dir, write, files, load, { warn: (m) => warnings.push(m) })
    assert.deepEqual(r[0].exports, ['signup'])
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /dropped \$: superRefine, \$\.name: transform takes ctx/)
  })

  it('a transform that reads only its parameter is carried: validate() hands back what zod parses, in order with the refines after it', async () => {
    const file = path.join(dir, 'transformed.mjs')
    await fs.writeFile(file, `import { z } from 'zod'
export const order = z.object({
  email: z.string().email().transform((v) => v.trim().toLowerCase()).refine((v) => !v.endsWith('@example.com'), 'no example'),
  qty: z.string().regex(/^[0-9]+$/).transform((v) => Number(v)).refine((n) => n > 0, 'at least one'),
  tags: z.array(z.string().transform((t) => t.trim())).optional(),
  note: z.string().optional().transform((v) => v ?? ''),
}).transform((o) => ({ ...o, total: o.qty * 2 }))
export const pre = z.preprocess((v) => String(v), z.string())
export const piped = z.string().transform((v) => v.trim()).pipe(z.string().min(3))
`)
    const mod = await load(file)
    assert.deepEqual(unrepresentable(mod.pre), ['$: preprocess'])
    // A pipe into a second schema is carried: the second schema becomes a
    // check of its own on the transformed value (tested below).
    assert.deepEqual(unrepresentable(mod.piped), [])
    await assert.rejects(() => compileZod('transformed.mjs', dir, write, files, load, null), /export pre: \$: preprocess/)
    // The one export alone, through a module of its own.
    await fs.writeFile(path.join(dir, 'order.mjs'), (await fs.readFile(file, 'utf8')).split('export const pre')[0])
    await compileZod('order.mjs', dir, write, files, load, null)
    const zod = (await load(path.join(dir, 'order.mjs'))).order
    const src = await fs.readFile(path.join(dir, 'order.validators.mjs'), 'utf8')
    const out = compileAway(src, path.join(dir, 'order.validators.mjs'), ata, { ir: true })
    assert.ok(out && !out.code.includes('new Validator('))
    const pageFile = path.join(dir, 'order-page.mjs'); await fs.writeFile(pageFile, out.code)
    const page = await load(pageFile)
    const docs = [{ email: ' Ada@B.co ', qty: '3', tags: [' a ', 'b '], note: undefined }, { email: 'ada@b.co', qty: '0' }, { email: 'x@example.com', qty: '2' }, { email: 'a@b.co', qty: 'x' }, { email: 'A@B.CO', qty: '1', note: 'n' }, {}]
    for (const d of docs) {
      const z = zod.safeParse(structuredClone(d))
      const input = structuredClone(d)
      const r = page.order.validate(input)
      assert.equal(r.valid, z.success, `verdict on ${JSON.stringify(d)}`)
      if (z.success) assert.deepEqual(r.data, z.data, `data on ${JSON.stringify(d)}`)
      const untouched = structuredClone(d)
      assert.equal(page.order.isValidObject(untouched), z.success)
      assert.deepEqual(untouched, d, 'isValidObject leaves the input as it was')
    }
    // 'X@Example.com' passes the email check as written; only the lowercased
    // value ends with '@example.com', so the refine must have seen that one.
    const e = page.order.validate({ email: 'X@Example.com', qty: '2' }).errors
    assert.deepEqual(e.map((x) => [x.instancePath, x.message]), [['/email', 'no example']], 'the refine after the transform sees the transformed value')
  })

  it('a pipe into a second schema checks the transformed value with a second compiled check at its place', async () => {
    const file = path.join(dir, 'piped.mjs')
    await fs.writeFile(file, `import { z } from 'zod'
export const form = z.object({
  qty: z.string().regex(/^-?[0-9]+$/).transform((v) => Number(v)).pipe(z.number().int().min(1).max(99)),
  name: z.string().transform((v) => v.trim()).pipe(z.string().min(3)).refine((v) => v !== 'bad', 'no bad'),
  ids: z.array(z.string().transform((v) => v.split(',').map(Number)).pipe(z.array(z.number().int()).min(1))).optional(),
})
`)
    await compileZod('piped.mjs', dir, write, files, load, null)
    const src = await fs.readFile(path.join(dir, 'piped.validators.mjs'), 'utf8')
    assert.equal((src.match(/new Validator\(/g) || []).length, 4, 'the main check and one per pipe')
    const zod = (await load(file)).form
    const out = compileAway(src, path.join(dir, 'piped.validators.mjs'), ata, { ir: true })
    assert.ok(out && !out.code.includes('new Validator('), 'every check is compiled for the page')
    const pageFile = path.join(dir, 'piped-page.mjs'); await fs.writeFile(pageFile, out.code)
    const page = await load(pageFile)
    const docs = [{ qty: '5', name: ' ada ' }, { qty: '0', name: 'ada' }, { qty: '100', name: 'ada' }, { qty: '5', name: '  ab ' }, { qty: '5', name: ' bad ' }, { qty: '5', name: 'ada', ids: ['1,2', '3'] }, { qty: '5', name: 'ada', ids: ['1.5'] }, { qty: '5', name: 'ada', ids: [''] }, { qty: 'x', name: 'ada' }, {}]
    for (const d of docs) {
      const z = zod.safeParse(structuredClone(d))
      const r = page.form.validate(structuredClone(d))
      assert.equal(r.valid, z.success, `verdict on ${JSON.stringify(d)}`)
      if (z.success) assert.deepEqual(r.data, z.data, `data on ${JSON.stringify(d)}`)
      assert.equal(page.form.isValidObject(structuredClone(d)), z.success)
    }
    const e = page.form.validate({ qty: '100', name: '  ab ' }).errors
    assert.deepEqual(e.map((x) => [x.instancePath, x.keyword]), [['/qty', 'maximum'], ['/name', 'minLength']], 'the second checks report at their place')
  })

  it('a refine that reads only its parameter is carried: the page gives zod verdicts, with zod path and message', async () => {
    const file = path.join(dir, 'carried.mjs')
    await fs.writeFile(file, `import { z } from 'zod'
export const signup = z.object({
  email: z.string().email().refine((v) => !v.endsWith('@example.com'), 'no example addresses'),
  password: z.string().min(8).refine((v) => /[0-9]/.test(v) && /[a-z]/.test(v), { message: 'needs a digit and a letter' }),
  tags: z.array(z.string().refine((t) => t.length < 10)).optional(),
  dates: z.object({ from: z.string(), to: z.string() }).refine((d) => d.from <= d.to, { message: 'from after to', path: ['to'] }),
}).refine((o) => o.email !== o.password, 'password equals email')
`)
    const r = await compileZod('carried.mjs', dir, write, files, load, null)
    assert.deepEqual(r[0].exports, ['signup'])
    const src = await fs.readFile(path.join(dir, 'carried.validators.mjs'), 'utf8')
    assert.ok(src.includes("(v) => !v.endsWith('@example.com')") && src.includes('function refined('), 'the refine text and the runner are in the module')
    const zod = await load(file)
    const out = compileAway(src, path.join(dir, 'carried.validators.mjs'), ata, { ir: true })
    assert.ok(out && !out.code.includes('new Validator('), 'the validator is compiled for the page')
    const pageFile = path.join(dir, 'carried-page.mjs'); await fs.writeFile(pageFile, out.code)
    const page = await load(pageFile)
    const base = { email: 'a@b.co', password: 'abc12345', dates: { from: '2026-01-01', to: '2026-02-01' } }
    const docs = [base, { ...base, email: 'x@example.com' }, { ...base, password: 'abcdefgh' }, { ...base, password: 'ab1@b.com', email: 'ab1@b.com' }, { ...base, tags: ['ok', 'this one is too long'] }, { ...base, tags: ['ok'] }, { ...base, dates: { from: '2026-03-01', to: '2026-02-01' } }, { ...base, password: 'short' }, { email: 'a@b.co' }, {}, 5]
    let checks = 0
    for (const d of docs) {
      const want = zod.signup.safeParse(structuredClone(d)).success
      assert.equal(page.signup.isValidObject(structuredClone(d)), want, `verdict on ${JSON.stringify(d)}`)
      assert.equal(page.signup.validate(structuredClone(d)).valid, want, `validate on ${JSON.stringify(d)}`)
      checks++
    }
    assert.equal(checks, docs.length)
    const e1 = page.signup.validate({ ...base, email: 'x@example.com' }).errors
    assert.deepEqual(e1.map((e) => [e.instancePath, e.message, e.keyword]), [['/email', 'no example addresses', 'refine']])
    const e2 = page.signup.validate({ ...base, dates: { from: '2026-03-01', to: '2026-02-01' } }).errors
    assert.deepEqual(e2.map((e) => [e.instancePath, e.message]), [['/dates/to', 'from after to']])
    const e3 = page.signup.validate({ ...base, tags: ['ok', 'this one is too long'] }).errors
    assert.deepEqual(e3.map((e) => [e.instancePath, e.message]), [['/tags/1', 'Invalid input']])
    const e4 = page.signup.validate({ ...base, password: 'ab1@b.com', email: 'ab1@b.com' }).errors
    assert.deepEqual(e4.map((e) => [e.instancePath, e.message]), [['', 'password equals email']])
  })

  it('a refine that closes over an outside name, or stands inside a union, is refused by path', async () => {
    const file = path.join(dir, 'closed.mjs')
    await fs.writeFile(file, `import { z } from 'zod'\nconst MAX = 9\nexport const a = z.object({ n: z.string().refine((v) => v.length < MAX) })\nexport const b = z.union([z.string().refine((v) => v !== 'x'), z.number()])\n`)
    await assert.rejects(() => compileZod('closed.mjs', dir, write, files, load, null), /export a: \$\.n: refine closes over MAX/)
    const mod = await load(file)
    assert.deepEqual(unrepresentable(mod.b), ['$|0: refine inside a union or record, which a page cannot place'])
  })

  it('a module with no zod export, or a zod type JSON Schema cannot carry, is refused', async () => {
    await fs.writeFile(path.join(dir, 'plain.mjs'), 'export const a = { type: "object" }\n')
    await assert.rejects(() => compileZod('plain.mjs', dir, write, files, load, null), /exports no zod, valibot or TypeBox schema/)
    await fs.writeFile(path.join(dir, 'dated.mjs'), `import { z } from 'zod'\nexport const when = z.object({ at: z.date() })\n`)
    await assert.rejects(() => compileZod('dated.mjs', dir, write, files, load, null), /dated\.mjs export when: /)
  })

  // The setup the option is for: a fragment built by Rspack, zod source in
  // the repository, the plugin's zod pass in the build.
  it('from: a valibot module compiles the same way, with its checks and transforms carried, and the page gives valibot verdicts', async () => {
    const file = path.join(dir, 'vb.mjs')
    await fs.writeFile(file, `import * as v from 'valibot'
export const signup = v.object({
  email: v.pipe(v.string(), v.email(), v.check((x) => !x.endsWith('@example.com'), 'no example')),
  name: v.pipe(v.string(), v.minLength(2), v.transform((x) => x.trim())),
  age: v.optional(v.pipe(v.number(), v.integer(), v.minValue(13))),
  kind: v.picklist(['a', 'b']),
})
export const strict = v.strictObject({ id: v.string() })
`)
    const r = await compileZod({ files: 'vb.mjs' }, dir, write, files, load, null)
    assert.deepEqual(r[0].exports, ['signup', 'strict'])
    const src = await fs.readFile(path.join(dir, 'vb.validators.mjs'), 'utf8')
    assert.ok(src.includes("(x) => !x.endsWith('@example.com')") && src.includes('(x) => x.trim()'), 'the check and the transform are carried')
    const lib = await load(file)
    const { safeParse } = await import('valibot')
    const out = compileAway(src, path.join(dir, 'vb.validators.mjs'), ata, { ir: true })
    assert.ok(out && !out.code.includes('new Validator('))
    const pageFile = path.join(dir, 'vb-page.mjs'); await fs.writeFile(pageFile, out.code)
    const page = await load(pageFile)
    const docs = [{ email: 'a@b.co', name: ' Ada ', kind: 'a' }, { email: 'a@b.co', name: 'Ada', kind: 'a', extra: 1 }, { email: 'x@example.com', name: 'Ada', kind: 'a' }, { email: 'nope', name: 'A', kind: 'c', age: 7 }, { email: 'a@b.co', name: 'Ada', kind: 'b', age: 13.5 }, {}, 'x']
    for (const d of docs) {
      const want = safeParse(lib.signup, structuredClone(d))
      const got = page.signup.validate(structuredClone(d))
      assert.equal(got.valid, want.success, `signup verdict on ${JSON.stringify(d)}`)
      // v.object strips an unknown key from its output; the page leaves it in
      // place, as with zod, so the data is compared on documents without one.
      if (want.success && !('extra' in d)) assert.deepEqual(got.data, want.output, `signup data on ${JSON.stringify(d)}`)
      assert.equal(page.signup.isValidObject(structuredClone(d)), want.success)
    }
    assert.equal(page.strict.isValidObject({ id: 'x', extra: 1 }), false, 'strictObject stays closed')
    assert.equal(safeParse(lib.strict, { id: 'x', extra: 1 }).success, false)
    // What a page cannot carry: a check after a transform, a rawCheck.
    await fs.writeFile(path.join(dir, 'vb-bad.mjs'), `import * as v from 'valibot'\nexport const a = v.pipe(v.string(), v.transform((x) => x.trim()), v.minLength(2))\nexport const b = v.pipe(v.string(), v.rawCheck(({ dataset, addIssue }) => { if (dataset.value === 'x') addIssue({ message: 'no x' }) }))\n`)
    await assert.rejects(() => compileZod({ files: 'vb-bad.mjs' }, dir, write, files, load, null), /valibot: vb-bad\.mjs export a: \$: min_length after a transform/)
  })

  it('from: a TypeBox module is JSON Schema as written; what its runtime adds beyond that is refused by path', async () => {
    const file = path.join(dir, 'tb.mjs')
    await fs.writeFile(file, `import { Type, FormatRegistry } from '@sinclair/typebox'
FormatRegistry.Set('slug', (v) => /^[a-z-]+$/.test(v))
export const item = Type.Object({ id: Type.Integer({ minimum: 1 }), name: Type.String({ minLength: 2 }), kind: Type.Union([Type.Literal('a'), Type.Literal('b')]), note: Type.Optional(Type.String()) }, { additionalProperties: false })
export const raw = Type.Object({ r: Type.Unsafe({ type: 'string', maxLength: 3 }) })
export const slug = Type.Object({ s: Type.String({ format: 'slug' }) })
`)
    await assert.rejects(() => compileZod({ files: 'tb.mjs' }, dir, write, files, load, null), /typebox: tb\.mjs export slug: \$\.s: format slug, which a page would not check/)
    await fs.writeFile(path.join(dir, 'tb-ok.mjs'), (await fs.readFile(file, 'utf8')).split('export const slug')[0])
    const r = await compileZod({ files: 'tb-ok.mjs' }, dir, write, files, load, null)
    assert.deepEqual(r[0].exports, ['item', 'raw'])
    const src = await fs.readFile(path.join(dir, 'tb-ok.validators.mjs'), 'utf8')
    const { Value } = await import('@sinclair/typebox/value')
    const lib = await load(path.join(dir, 'tb-ok.mjs'))
    const out = compileAway(src, path.join(dir, 'tb-ok.validators.mjs'), ata, { ir: true })
    assert.ok(out && !out.code.includes('new Validator('))
    const pageFile = path.join(dir, 'tb-page.mjs'); await fs.writeFile(pageFile, out.code)
    const page = await load(pageFile)
    for (const d of [{ id: 1, name: 'ab', kind: 'a' }, { id: 0, name: 'ab', kind: 'a' }, { id: 1, name: 'ab', kind: 'c' }, { id: 1, name: 'a', kind: 'a' }, { id: 1, name: 'ab', kind: 'a', note: 'n' }, { id: 1, name: 'ab', kind: 'a', extra: 1 }, {}, 5]) {
      assert.equal(page.item.isValidObject(structuredClone(d)), Value.Check(lib.item, d), `item verdict on ${JSON.stringify(d)}`)
    }
    // Type.Unsafe is JSON Schema TypeBox's own checker does not read; the page checks it as written.
    assert.equal(page.raw.isValidObject({ r: 'abc' }), true)
    assert.equal(page.raw.isValidObject({ r: 'toolong' }), false)
    const dts = await fs.readFile(path.join(dir, 'tb-ok.validators.d.mts'), 'utf8')
    assert.ok(!dts.includes('typebox'), 'a JavaScript source gets a type written from the schema')
  })

  it('from: a TypeScript module of valibot or TypeBox schemas gets the library\'s own type', async () => {
    await fs.writeFile(path.join(dir, 'lib.ts'), `import * as v from 'valibot'\nimport { Type } from '@sinclair/typebox'\nexport const click = v.object({ x: v.number(), y: v.number() })\nexport const point = Type.Object({ px: Type.Number(), py: Type.Number() })\n`)
    const r = await compile({ from: 'lib.ts', schemas: 'none/**/*.schema.json', root: dir })
    assert.deepEqual(r.results.find((x) => x.zod).zod.exports, ['click', 'point'])
    const dts = await fs.readFile(path.join(dir, 'lib.validators.d.mts'), 'utf8')
    assert.match(dts, /import type \{ InferInput \} from 'valibot'/)
    assert.match(dts, /import type \{ Static \} from '@sinclair\/typebox'/)
    assert.match(dts, /export type ClickInput = InferInput<typeof import\("\.\/lib\.js"\)\.click>/)
    assert.match(dts, /export type PointInput = Static<typeof import\("\.\/lib\.js"\)\.point>/)
    await fs.writeFile(path.join(dir, 'consumer2.ts'), `import { click, point } from './lib.validators.mjs'\ntype Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false\nconst a = click.validate({}); if (a.valid) { const ok: Equal<typeof a.data, { x: number; y: number }> = true; void ok }\nconst b = point.validate({}); if (b.valid) { const ok: Equal<typeof b.data, { px: number; py: number }> = true; void ok }\n`)
    await fs.writeFile(path.join(dir, 'tsconfig2.json'), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, module: 'nodenext', moduleResolution: 'nodenext', target: 'es2022', skipLibCheck: true, types: [] }, files: ['consumer2.ts'] }))
    const { execFileSync } = await import('node:child_process')
    let out = ''
    try { out = execFileSync(path.join(here, '..', 'node_modules', '.bin', 'tsc'), ['-p', path.join(dir, 'tsconfig2.json')], { encoding: 'utf8', stdio: 'pipe' }) } catch (e) { out = String(e.stdout || '') + String(e.stderr || '') }
    assert.equal(out.trim(), '', `the consumer type-checks against the libraries' own types:\n${out}`)
  })

  it('an Rspack fragment built with the zod option carries neither zod nor a runtime', async () => {
    const { rspack } = await import('@rspack/core')
    const fragment = path.join(dir, 'fragment.mjs')
    await fs.writeFile(fragment, `import { widgetEvent } from './widget.validators.mjs'\nexport const check = (d) => widgetEvent.isValidObject(d)\nexport const errors = (d) => widgetEvent.validate(d).errors\n`)
    const out = path.join(dir, 'rspack-out')
    await new Promise((resolve, reject) => {
      rspack({
        mode: 'production', context: dir, entry: fragment,
        experiments: { outputModule: true },
        output: { path: out, filename: 'fragment.out.mjs', library: { type: 'module' } },
        plugins: [unplugin.rspack({ zod: 'widget.mjs', schemas: 'none/**/*.schema.json' })],
      }, (err, stats) => { if (err) return reject(err); if (stats.hasErrors()) return reject(new Error(stats.toString({ errors: true, all: false }))); resolve() })
    })
    const built = await fs.readFile(path.join(out, 'fragment.out.mjs'), 'utf8')
    assert.doesNotMatch(built, /from\s+['"]ata-validator|require\(['"]ata-validator/, 'the fragment imports no runtime')
    assert.doesNotMatch(built, /zod|safeParse|new Function/, 'the fragment carries no zod')
    const mod = await load(path.join(out, 'fragment.out.mjs'))
    assert.equal(mod.check({ event: 'click', widgetId: 'w1', position: 3, extra: 1 }), true)
    assert.equal(mod.check({ event: 'hover', widgetId: '', position: -1 }), false)
    assert.deepEqual(mod.errors({ event: 'hover', widgetId: '', position: -1 }).map((e) => e.instancePath), ['/event', '/widgetId', '/position'])
    console.log(`    rspack fragment, gzipped: ${gzipSync(built, { level: 9 }).length} B`)
  })

  it('the page bundle carries neither zod nor a validator runtime, and is small', async () => {
    const esbuild = await import('esbuild')
    const src = await fs.readFile(path.join(dir, 'widget.validators.mjs'), 'utf8')
    const out = compileAway(src, path.join(dir, 'widget.validators.mjs'), ata, { ir: true })
    const pageFile = path.join(dir, 'page-bundle.mjs'); await fs.writeFile(pageFile, out.code + '\nexport const check = (d) => widgetEvent.isValidObject(d)\n')
    const zodFile = path.join(dir, 'zod-bundle.mjs'); await fs.writeFile(zodFile, `import { widgetEvent } from './widget.mjs'\nexport const check = (d) => widgetEvent.safeParse(d).success\n`)
    const sizes = {}
    for (const [name, entry] of [['ata', pageFile], ['zod', zodFile]]) {
      const b = await esbuild.build({ entryPoints: [entry], bundle: true, minify: true, format: 'esm', platform: 'browser', write: false, logLevel: 'silent', absWorkingDir: here })
      const text = b.outputFiles[0].text
      sizes[name] = gzipSync(text, { level: 9 }).length
      if (name === 'ata') { assert.ok(!/new Function|zod|interpreter/.test(text), 'no zod and no runtime in the page bundle') }
    }
    console.log(`    page bundle, gzipped: ata ${sizes.ata} B, zod ${sizes.zod} B (zod ${(await import('zod/package.json', { with: { type: 'json' } })).default.version})`)
    // Measured 3930 B: three schemas, one of them a union of objects, plain errors.
    assert.ok(sizes.ata < 4500, `the compiled page is small (${sizes.ata} B)`)
    assert.ok(sizes.zod > sizes.ata * 5, 'zod itself is what the page sheds')
  })
})

describe('closesOver: the names a function reads from outside', () => {
  it('does not count a name in a type, and counts one in a default value, a cast\'s expression or a type annotation\'s neighbour', () => {
    const cases = [
      ['(d) => !d.some((m) => (m as Record<string, unknown>).parts)', []],
      ['(v: string): v is string => typeof v === "string"', []],
      ['(v) => g<number>(v)', ['g']],
      ['(v) => v!.a?.b', []],
      ['({ a, b: [c, ...d] }, ...e) => [a, c, d, e]', []],
      ['(v) => { lab: for (;;) { break lab } }', []],
      ['(v: Max) => v < Max', ['Max']],
      ['(v, lim = LIMIT) => v < lim', ['LIMIT']],
      ['(v) => { const { x = Y } = v; return x }', ['Y']],
      ['(v) => v < (limit as number)', ['limit']],
      ['(v) => z.email().safeParse(v).success', ['z']],
    ]
    for (const [text, want] of cases) assert.deepEqual(closesOver(text), want, text)
    assert.deepEqual(closesOver('(v) => z.email().safeParse(v).success', new Set(['z'])), [])
    assert.deepEqual(closesOver('(v) => z.email().safeParse(v).success && w(v)', new Set(['z'])), ['w'])
  })
})
