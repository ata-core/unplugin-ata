// Table plans trade the speed of a check for bytes a page loads. A build known
// to be for a server, and one with `prefer: 'speed'`, keeps written modules. It
// took plans, which check a document tens of times slower.
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as esbuild from 'esbuild'
import { rolldown } from 'rolldown'

import ataEsbuild from '../src/esbuild.js'
import ataRolldown from '../src/rolldown.js'

const here = path.dirname(fileURLToPath(import.meta.url))
// What only the table interpreter's text has.
const PLAN = /\btItems\b/

let dir
let entry
before(async () => {
  dir = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-plans-'))
  entry = path.join(dir, 'entry.mjs')
  const image = "{ type: 'object', properties: { id: { type: 'number' }, title: { type: 'string', minLength: 1, maxLength: 100 }, kind: { enum: ['jpg', 'png'] }, size: { type: 'number' } }, required: ['id', 'title', 'kind', 'size'] }"
  const schema = (n) => `{ type: 'object', properties: { id: { type: 'number' }, title: { type: 'string', minLength: 1, maxLength: ${100 + n} }, price: { type: 'number', minimum: 1, maximum: 10000 }, tags: { type: 'array', items: { type: 'string', minLength: 1 } }, images: { type: 'array', items: ${image} }, ratings: { type: 'array', items: { type: 'object', properties: { stars: { type: 'number', minimum: 1, maximum: 5 }, images: { type: 'array', items: ${image} } }, required: ['stars', 'images'] } } }, required: ['id', 'title', 'price', 'tags', 'images', 'ratings'] }`
  let code = "import { Validator } from 'ata-validator'\n"
  for (let i = 0; i < 6; i++) code += `const v${i} = new Validator(${schema(i)})\nexport const check${i} = (d) => v${i}.validate(d)\n`
  await fsp.writeFile(entry, code)
})
after(async () => { if (dir) await fsp.rm(dir, { recursive: true, force: true }) })

const byEsbuild = async (platform, options) => {
  const r = await esbuild.build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', platform, logLevel: 'silent', plugins: [ataEsbuild({ root: dir, report: false, ...options })] })
  return r.outputFiles[0].text
}
const byRolldown = async (options) => {
  const b = await rolldown({ input: entry, cwd: dir, logLevel: 'silent', plugins: [ataRolldown({ root: dir, report: false, ...options })] })
  return (await b.generate({ format: 'esm' })).output[0].code
}
let n = 0
const answers = async (code) => {
  const file = path.join(dir, `out-${n++}.mjs`)
  await fsp.writeFile(file, code)
  const { check0 } = await import(pathToFileURL(file).href)
  const image = { id: 1, title: 't', kind: 'jpg', size: 1 }
  const good = { id: 1, title: 't', price: 5, tags: ['a'], images: [image], ratings: [{ stars: 5, images: [image] }] }
  const bad = { ...good, price: 0, images: [{ ...image, kind: 'gif' }] }
  return [check0(good).valid, check0(bad).errors.map((e) => [e.instancePath, e.message])]
}

describe('table plans are for a page', () => {
  it('a browser build takes them, a server build does not, and both answer alike', async () => {
    const page = await byEsbuild('browser')
    const server = await byEsbuild('node')
    assert.match(page, PLAN)
    assert.doesNotMatch(server, PLAN)
    assert.deepEqual(await answers(server), await answers(page))
  })
  it("prefer: 'speed' takes none on any target", async () => {
    assert.doesNotMatch(await byEsbuild('browser', { prefer: 'speed' }), PLAN)
    assert.doesNotMatch(await byRolldown({ prefer: 'speed' }), PLAN)
  })
  it('a build whose target is not known takes them as before', async () => {
    assert.match(await byRolldown({}), PLAN)
  })
  it('table: true takes them on a server too', async () => {
    assert.match(await byEsbuild('node', { table: true }), PLAN)
  })
})
