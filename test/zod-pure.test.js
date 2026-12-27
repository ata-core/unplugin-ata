// A page that reads a constant from a module of zod schemas does not load zod
// for the schemas nothing reads (src/zod-pure.js).

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import plugins from '../src/index.js'
import { markPure } from '../src/zod-pure.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const MODULE = `import { z } from 'zod'
export const ROLES = ['admin', 'user'] as const
export const MAX = 40
const base = z.object({ id: z.string().min(1) }).describe('an id')
export const user = base.extend({ name: z.string().max(MAX), role: z.enum(ROLES), tags: z.array(z.string()).default([]) }).refine((v) => v.name !== v.id, { message: \`not over \${MAX}\` })
export const either = z.union([user, z.literal('none')]).optional() satisfies z.ZodType
export type User = z.infer<typeof user>
`
describe('schemas nothing reads', () => {
  let dir
  before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-pure-')) })
  after(async () => { await fs.rm(dir, { recursive: true, force: true }) })
  const files = async (name, page) => {
    const root = path.join(dir, name); await fs.mkdir(root, { recursive: true })
    await fs.writeFile(path.join(root, 'schemas.ts'), MODULE); await fs.writeFile(path.join(root, 'page.ts'), page)
    return root
  }
  const bundlers = {
    esbuild: async (root, on) => { const { build } = await import('esbuild'); const r = await build({ absWorkingDir: root, entryPoints: ['page.ts'], bundle: true, minify: true, format: 'esm', write: false, logLevel: 'silent', plugins: on ? [plugins.esbuild({ report: false })] : [] }); return r.outputFiles[0].text },
    vite: async (root, on) => { const { build } = await import('vite'); const r = await build({ root, logLevel: 'silent', configFile: false, plugins: on ? [plugins.vite({ report: false })] : [], build: { write: false, lib: { entry: 'page.ts', formats: ['es'] } } }); return [].concat(r)[0].output[0].code },
    webpack: async (root, on) => {
      const webpack = (await import('webpack')).default
      await fs.writeFile(path.join(root, 'ts.cjs'), "module.exports = function (c) { return require('esbuild').transformSync(c, { loader: 'ts' }).code }")
      await new Promise((resolve, reject) => webpack({ mode: 'production', context: root, entry: './page.ts', output: { path: path.join(root, 'w'), filename: 'out.js' }, resolve: { extensions: ['.ts', '.js'] }, module: { rules: [{ test: /\.ts$/, use: path.join(root, 'ts.cjs') }] }, plugins: on ? [plugins.webpack({ report: false })] : [] }, (e, st) => e || st.hasErrors() ? reject(e || new Error(st.toString())) : resolve()))
      return fs.readFile(path.join(root, 'w', 'out.js'), 'utf8')
    },
  }
  for (const [name, bundle] of Object.entries(bundlers)) {
    it(`${name}: a constant of the module comes without zod, a schema with it`, async () => {
      const page = await files(name + '-value', "import { ROLES, MAX } from './schemas'\nconsole.log(ROLES.length + MAX)\n")
      const plain = gzipSync(await bundle(page, false)).length; const text = await bundle(page, true)
      assert.ok(plain > 10000, `without the plugin zod is there (${plain})`)
      assert.ok(gzipSync(text).length < 1000, `${gzipSync(text).length} bytes`)
      const used = await files(name + '-schema', "import { user } from './schemas'\nglobalThis.__pure = user\n")
      const out = path.join(used, 'out.mjs'); await fs.writeFile(out, await bundle(used, true)); await import(pathToFileURL(out).href)
      const u = globalThis.__pure
      assert.deepEqual(u.parse({ id: 'a', name: 'b', role: 'user' }), { id: 'a', name: 'b', role: 'user', tags: [] })
      assert.equal(u.safeParse({ id: 'a', name: 'a', role: 'user' }).error.issues[0].message, 'not over 40')
    })
  }
  it('marks a schema that reads a table of the file, a computed name, a sum or another name of a schema', () => {
    const head = "import { z } from 'zod'\nimport { KEY } from './key'\nconst T = { A: 'a', B: 'b' } as const\nexport const base = z.object({ a: z.string() })\nexport const again = base\n"
    for (const init of ['z.enum(Object.values(T))', 'z.enum(Object.keys(T))', 'z.object({ [KEY]: z.string() })', 'z.number().max(60 * 24 * 7)', 'again.extend({ b: z.string() })']) assert.equal(markPure(head + `export const s = ${init}\n`)?.marked, 2, init)
    for (const init of ['z.enum(Object.values(KEY))', 'z.enum(Object.values(make()))', 'z.object({ [make()]: z.string() })', 'z.number().max(60 * KEY)', 'z.enum(Object.freeze(T))']) assert.equal(markPure(head + `export const s = ${init}\n`)?.marked, 1, init)
    assert.equal(markPure("import { z } from 'zod'\nimport { Object } from './o'\nconst T = { A: 'a' }\nexport const s = z.enum(Object.values(T))\n"), null)
    assert.equal(markPure("import { z } from 'zod'\nconst T = { get A () { return stop() } }\nexport const s = z.enum(Object.values(T))\n"), null)
  })
  it('marks nothing that does more than build', () => {
    for (const init of ["z.string().meta({ id: 'x' })", 'z.config({})', "z.string().parse('a')", 'make(z.string())', 'z.object({ a: make() })', 'z.string().register(reg, {})', 'z.toJSONSchema(z.string())', 'z.literal(count++)', 'z[name]()', 'other.string()', 'z.enum(Object.keys(await load()))']) assert.equal(markPure(`import { z } from 'zod'\nimport { other, make, reg, name } from './o'\nlet count = 0\nexport const a = ${init}\n`), null, init)
    assert.equal(markPure("import { z } from './zod'\nexport const a = z.string()\n"), null)
    assert.equal(markPure("import { z } from 'zod'\nexport let a = z.string()\n"), null)
    assert.equal(markPure("import type { z } from 'zod'\nexport const a = z.string()\n"), null)
  })
})
