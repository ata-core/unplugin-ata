// Validator.use(formats) written by hand in a page of one file: the line goes
// when every validator of the file was compiled and nothing else can reach
// the registry. Each page is run and answers as the page built without the
// plugin.
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'
import esbuildPlugin from '../src/esbuild.js'

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'private-formats-'))
after(() => fs.rm(dir, { recursive: true, force: true }))
await fs.symlink(fileURLToPath(new URL('../node_modules', import.meta.url)), path.join(dir, 'node_modules'), 'dir')

let n = 0
const page = async (files, extra = {}) => {
  const root = path.join(dir, 'p' + n++)
  await fs.mkdir(root)
  for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(root, name), text)
  const out = {}
  for (const with_ of [false, true]) {
    const r = await esbuild.build({ absWorkingDir: root, entryPoints: ['page.js'], bundle: true, minify: true, write: false, platform: 'browser', logLevel: 'silent', plugins: with_ ? [esbuildPlugin({ verify: false, logger: { info () {}, warn () {} } })] : [], ...extra })
    const text = r.outputFiles[0].text
    const ctx = vm.createContext({ URL, TextEncoder, TextDecoder, console })
    vm.runInContext(text, ctx)
    out[with_ ? 'plugin' : 'plain'] = { size: text.length, answers: DOCS.map((d) => ctx.check(d)) }
  }
  assert.deepEqual(out.plugin.answers, out.plain.answers)
  return out
}
const DOCS = [{ email: 'a@b.co' }, { email: 'a@' }, { email: 3 }, {}, { email: 'a@b.co', on: '2026-02-30' }, { email: 'a@b.co', on: '2026-02-28' }]
const SCHEMA = "{ type: 'object', properties: { email: { type: 'string', format: 'email' }, on: { type: 'string', format: 'date' } }, required: ['email'] }"
const HEAD = "import { Validator } from 'ata-validator'\nimport { formats } from 'ata-validator/features/formats'\nValidator.use(formats)\n"
const CHECK = `const v = new Validator(${SCHEMA})\nglobalThis.check = (d) => v.validate(d).valid\n`

describe('formats registered by hand in a page of one file', () => {
  it('leaves with the engine when every validator is compiled', async () => {
    const { plain, plugin } = await page({ 'page.js': HEAD + CHECK })
    assert.ok(plugin.size * 3 < plain.size, `${plugin.size} of ${plain.size} bytes`)
  })
  it('stays where another module reaches the registry', async () => {
    const other = `import { Validator } from 'ata-validator'\nexport const late = (s) => new Validator(s)\n`
    await page({ 'other.js': other, 'page.js': HEAD + `import { late } from './other.js'\nconst v = new Validator(${SCHEMA})\nconst s = JSON.parse('{"type":"object","properties":{"email":{"format":"email"}}}')\nglobalThis.check = (d) => [v.validate(d).valid, late(s).validate(d).valid].join()\n` })
  })
  it('stays where a validator of the file is built at run time', async () => {
    await page({ 'page.js': HEAD + CHECK.replace('v.validate(d).valid', "[v.validate(d).valid, new Validator(JSON.parse('{\"type\":\"object\",\"properties\":{\"email\":{\"format\":\"email\"}}}')).validate(d).valid].join()") })
  })
  it('stays where the page is bundled for others to import', async () => {
    await page({ 'page.js': HEAD + CHECK }, { format: 'esm' })
  })
})
