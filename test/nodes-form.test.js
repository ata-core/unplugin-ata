// The nodes form of ata-validator/ir (nodeModule): a validator whose errors
// the code reads only through instancePath and message, or not at all, goes
// out as a line of calls to the shared kernel of ata-validator/nodes where the
// file takes the form. It answers as the runtime on the fields the code
// reads; a call site that reads more keeps the written module, and so does a
// schema the form refuses. `verify` holds the nodes module itself against the
// runtime. Which files take it is decided for what a page loads together
// (nodesFormsPay), and the decision is never the larger bundle on the form
// pages below.
// ata-validator with nodeModule is not published yet: ATA_V2_TEST names a
// checkout of it, which is copied into the fixture's node_modules. Without it
// these tests are skipped.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { compileAway, nodesForms, nodesFormsPay } from '../src/compile-away.js'
import { __internal, runVerify } from '../src/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const V2 = process.env.ATA_V2_TEST || null
const skip = V2 && fs.existsSync(path.join(V2, 'lib/ir/nodes.mjs')) ? false : 'set ATA_V2_TEST to an ata-validator checkout with lib/ir/nodes.mjs'

let dir
let ata
let n = 0
before(async () => {
  if (skip) return
  dir = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-nodes-'))
  const dest = path.join(dir, 'node_modules', 'ata-validator')
  fs.mkdirSync(dest, { recursive: true })
  for (const e of fs.readdirSync(V2, { withFileTypes: true })) {
    if (e.isDirectory() ? !['lib', 'bin', 'features'].includes(e.name) : !/^(package\.json|.*\.(m?js|cjs|d\.ts))$/.test(e.name)) continue
    fs.cpSync(path.join(V2, e.name), path.join(dest, e.name), { recursive: true })
  }
  const req = createRequire(path.join(dest, 'x.js'))
  const build = req('./build.js')
  ata = {
    ...(await __internal.loadAta()),
    ir: await import(pathToFileURL(path.join(dest, 'lib/ir/index.mjs')).href),
    kernelsUrl: pathToFileURL(path.join(dest, 'lib/kernels/index.mjs')).href,
    nodesUrl: pathToFileURL(path.join(dest, 'lib/kernels/nodes.mjs')).href,
    compiledOptions: build.compiledOptions,
    compiledBuildOptions: build.compiledBuildOptions,
    compiledModuleFor: build.compiledModuleFor,
    compiledSchemaFor: build.compiledSchemaFor,
    defaultsSource: build.defaultsSource,
    verify: build.verify,
  }
})
after(async () => { if (dir) await fsp.rm(dir, { recursive: true, force: true }) })

async function load (code, options = {}) {
  const file = path.join(dir, `entry-${n++}.mjs`)
  await fsp.writeFile(file, code)
  const kept = []
  const verifying = new Map()
  const out = compileAway(code, file, ata, { ir: true, kept, verifying, ...options })
  const original = await import(pathToFileURL(file).href)
  let rewritten = null
  if (out) { const f = path.join(dir, `out-${n++}.mjs`); await fsp.writeFile(f, out.code); rewritten = await import(pathToFileURL(f).href) }
  return { out, kept, original, rewritten, verifying, file }
}

const s = (o = {}) => ({ type: 'string', ...o })
const FORMS = {
  login: { type: 'object', properties: { email: s({ minLength: 1, format: 'email' }), password: s({ minLength: 8 }) }, required: ['email', 'password'] },
  contact: { type: 'object', properties: { name: s({ minLength: 1, maxLength: 80 }), email: s({ format: 'email' }), topic: { enum: ['sales', 'support', 'billing', 'other'] }, message: s({ minLength: 10, maxLength: 2000 }), phone: s({ maxLength: 20 }) }, required: ['name', 'email', 'topic', 'message'] },
  order: { type: 'object', properties: { sku: s({ pattern: '^[A-Z]{3}-\\d{4}$' }), qty: { type: 'integer', minimum: 1, maximum: 99 }, gift: { type: 'boolean', default: false }, tags: { type: 'array', items: s({ maxLength: 8 }), maxItems: 3 } }, required: ['sku', 'qty'] },
  profile: { type: 'object', properties: { username: s({ minLength: 3, maxLength: 20 }), bio: s({ maxLength: 160 }), theme: { enum: ['light', 'dark', 'system'] }, site: s({ format: 'uri' }) }, required: ['username', 'theme'] },
  survey: { type: 'object', properties: { score: { type: 'integer', minimum: 0, maximum: 10 }, why: s({ maxLength: 500 }), when: s({ format: 'date-time' }), id: s({ format: 'uuid' }) }, required: ['score'] },
}
const DOCS = [{}, { email: 'a@b.co', password: 'correct horse' }, { email: 'nope', password: 'x' }, { name: 'Ada', email: 'a@b.co', topic: 'help', message: 'short' }, { sku: 'ABC-1234', qty: 2 }, { sku: 'x', qty: 0, tags: ['123456789', 1, 'a', 'b'] }, { username: 'ad', theme: 'blue', site: 'not a uri' }, { score: 11, when: '2026-13-01T00:00:00Z', id: 'x' }, null, 'x', []]
const readMessages = (names) => `import { Validator } from 'ata-validator'
${names.map((k) => `const ${k} = new Validator(${JSON.stringify(FORMS[k])}${k === 'order' ? ', { useDefaults: true }' : ''})`).join('\n')}
export const run = { ${names.map((k) => `${k}: (d) => { const r = ${k}.validate(d); return r.valid ? { ok: true, data: r.data } : { ok: false, lines: r.errors.map((e) => e.instancePath + ' ' + e.message) } }`).join(', ')} }
export const ok = { ${names.map((k) => `${k}: (d) => ${k}.isValidObject(d)`).join(', ')} }
`

describe('the nodes form', { skip }, () => {
  it('a validator read through instancePath and message becomes calls to the shared kernel, and answers as the runtime', async () => {
    const names = Object.keys(FORMS)
    const { out, kept, original, rewritten, verifying } = await load(readMessages(names), { nodes: true })
    assert.deepEqual(kept, [])
    assert.ok(out && !out.code.includes('new Validator('), 'every call is replaced')
    assert.match(out.code, /from 'ata-validator\/nodes'/, 'the kernel is imported once')
    assert.equal((out.code.match(/R = __ataN_R\b/g) || []).length, names.length, 'each schema a node')
    for (const k of names) {
      for (const d of DOCS) {
        assert.deepEqual(rewritten.run[k](structuredClone(d)), original.run[k](structuredClone(d)), `${k}: ${JSON.stringify(d)}`)
        assert.equal(rewritten.ok[k](structuredClone(d)), original.ok[k](structuredClone(d)))
      }
    }
    // verify holds each nodes module itself against the runtime.
    assert.equal(verifying.size, names.length)
    for (const e of verifying.values()) assert.deepEqual(e.fields, ['instancePath', 'message'])
    await runVerify(new Map(verifying), ata, 30, null)
    // And a nodes module that answers otherwise is caught.
    const [key, entry] = [...verifying][0]
    const broken = new Map([[key, { ...entry, src: entry.src.replace('const S0=R(', 'const S0=R((d,e)=>true||') }]])
    await assert.rejects(runVerify(broken, ata, 30, null), /disagree with the runtime/)
  })

  it('a call site that reads another field of an error keeps the written module', async () => {
    const code = `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(FORMS.login)})\nexport const run = (d) => v.validate(d).errors?.map((e) => e.keyword)\n`
    const { out } = await load(code, { nodes: true })
    assert.ok(out && !out.code.includes('new Validator('))
    assert.doesNotMatch(out.code, /ata-validator\/nodes/)
  })

  it('a result handed to code the build does not follow keeps the written module', async () => {
    const code = `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(FORMS.login)})\nexport const run = (d) => v.validate(d)\n`
    const { out } = await load(code, { nodes: true })
    assert.doesNotMatch(out.code, /ata-validator\/nodes/)
  })

  it('a schema the form refuses is written as before', async () => {
    const closed = { ...FORMS.login, unevaluatedProperties: false }
    const code = `import { Validator } from 'ata-validator'\nconst v = new Validator(${JSON.stringify(closed)})\nexport const run = (d) => v.validate(d).errors?.map((e) => e.message)\n`
    const { out, rewritten, original } = await load(code, { nodes: true })
    assert.doesNotMatch(out.code, /ata-validator\/nodes/)
    for (const d of DOCS) assert.deepEqual(rewritten.run(structuredClone(d)), original.run(structuredClone(d)))
  })

  it('without the option nothing changes', async () => {
    const code = readMessages(['login'])
    const a = await load(code, {})
    const b = await load(code, { nodes: false })
    assert.equal(a.out.code.replace(/entry-\d+/g, ''), b.out.code.replace(/entry-\d+/g, ''))
    assert.doesNotMatch(a.out.code, /ata-validator\/nodes/)
  })

  it('a load whose files took plans is not credited with the interpreter: another file of it may keep plans', async () => {
    const names = Object.keys(FORMS)
    const file = path.join(dir, `plans-${n++}.mjs`)
    const code = readMessages(names)
    await fsp.writeFile(file, code)
    const forms = nodesForms([[code, file]], ata, undefined, true, new Set([path.resolve(file)]))
    const f = forms.get(file)
    assert.ok(f && /__ataK_table(?:Plain|Rich)\(/.test(f.today), 'today the file has plans')
    const pay = await nodesFormsPay(forms, null)
    const gz = (t) => zlib.gzipSync(t).length
    assert.equal(pay.saving, gz(f.today) - gz(f.nodes), 'the saving is the two texts\' difference alone')
  })

  it('the decision: one form stays as it was, five forms take the nodes form, and the choice is never the larger bundle', async () => {
    const { build } = await import('esbuild')
    const page = async (names) => {
      const file = path.join(dir, `page-${n++}.mjs`)
      await fsp.writeFile(file, readMessages(names))
      return [await fsp.readFile(file, 'utf8'), file]
    }
    const bundle = async (code) => {
      const f = path.join(dir, `b-${n++}.mjs`)
      await fsp.writeFile(f, code)
      const r = await build({ entryPoints: [f], bundle: true, minify: true, format: 'esm', platform: 'browser', write: false, logLevel: 'silent', conditions: ['production'], absWorkingDir: dir })
      return zlib.gzipSync(r.outputFiles[0].contents, { level: 9 }).length
    }
    const names = Object.keys(FORMS)
    const rows = []
    for (let k = 1; k <= names.length; k++) {
      const src = await page(names.slice(0, k))
      const forms = nodesForms([src], ata, undefined, true, null)
      const pay = await nodesFormsPay(forms, null)
      const today = await bundle(compileAway(src[0], src[1], ata, { ir: true, smallFormats: true }).code)
      const nodes = await bundle(compileAway(src[0], src[1], ata, { ir: true, smallFormats: true, nodes: true }).code)
      rows.push({ forms: k, today, nodes, chosen: pay.pays ? 'nodes' : 'today', saving: pay.saving })
      assert.ok(pay.pays ? nodes <= today : true, `${k} forms: the nodes form was chosen and is the larger bundle (${nodes} against ${today})`)
    }
    console.log(JSON.stringify(rows))
    assert.equal(rows[0].chosen, 'today', 'one form keeps its written module')
    assert.equal(rows[names.length - 1].chosen, 'nodes', `${names.length} forms take the nodes form: ${JSON.stringify(rows)}`)
  })
})
