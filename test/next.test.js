// Next.js: withAta() wires the webpack plugin and the Turbopack loader, and
// keeps the rest of the config. The loader, run as Turbopack runs a webpack
// loader, rewrites a file the way the plugin's transform does, and leaves a
// file outside the application or without a validator unchanged.

import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import withAta from '../src/next.js'

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

const require = createRequire(import.meta.url)
const loader = require('../src/turbopack.cjs')
const here = path.dirname(fileURLToPath(import.meta.url))

const run = (source, resourcePath, options = {}, target = undefined, rootContext = here) => new Promise((resolve, reject) => {
  loader.call({ async: () => (err, code) => (err ? reject(err) : resolve(code)), getOptions: () => options, resourcePath, rootContext, target }, source)
})

const FORM = "import { Validator } from 'ata-validator'\nconst v = new Validator({ type: 'object', properties: { email: { type: 'string', format: 'email' } }, required: ['email'] })\nexport const check = (d) => v.validate(d)\n"

describe('withAta', () => {
  it('adds the Turbopack rule and the webpack plugin, keeping the config', () => {
    let ran = false
    const cfg = withAta({ reactStrictMode: true, turbopack: { rules: { '*.svg': { loaders: ['svg'] } } }, webpack: (c) => { ran = true; return c } })
    assert.equal(cfg.reactStrictMode, true)
    assert.deepEqual(cfg.turbopack.rules['*.svg'], { loaders: ['svg'] })
    const rule = cfg.turbopack.rules['*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}']
    assert.equal(rule.loaders[0].loader, require.resolve('../src/turbopack.cjs'))
    const webpackConfig = { plugins: [] }
    assert.equal(cfg.webpack(webpackConfig, {}), webpackConfig)
    assert.equal(webpackConfig.plugins.length, 1)
    assert.ok(ran, 'the config\'s own webpack function did not run')
  })
  it('Next.js 16: one rule for what a page runs, one for the rest; an earlier Next.js, one rule', () => {
    const cwd = process.cwd()
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-next-'))
    fs.mkdirSync(path.join(root, 'node_modules', 'next'), { recursive: true })
    const at = (version) => {
      fs.writeFileSync(path.join(root, 'node_modules', 'next', 'package.json'), JSON.stringify({ name: 'next', version }))
      process.chdir(root)
      try { return withAta({ distDir: 'out-x' }, { report: false }).turbopack.rules['*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'] } finally { process.chdir(cwd) }
    }
    try {
      const [page, rest] = at('16.0.0')
      const [browser, own] = page.condition.all; const [server, same, { content }] = rest.condition.all
      assert.equal(browser, 'browser'); assert.deepEqual(server, { not: 'browser' }); assert.deepEqual(own, same)
      const installed = own.not.path
      for (const f of ['node_modules/zod/index.js', 'apps/web/node_modules/a/b.ts', 'a\\node_modules\\b.js']) assert.ok(installed.test(f), f)
      for (const f of ['src/form.tsx', 'packages/node_modules_like/a.ts']) assert.ok(!installed.test(f), f)
      // What the transform may change in code no page runs, and nothing else.
      for (const text of ["import { Validator } from 'ata-validator'", "from '@rjsf/validator-ata'", "from '@hookform/resolvers/zod'", 'x.safeParse(y)']) assert.ok(content.test(text), text)
      for (const text of ["import { z } from 'zod'\nz.string().parse(x)", 'export const a = 1']) assert.ok(!content.test(text), text)
      assert.deepEqual(page.loaders[0].options, { report: false, outDir: 'out-x', ataDir: fs.realpathSync(root), ataPlugin: VERSION, ataPage: true })
      assert.deepEqual(rest.loaders[0].options, { report: false, outDir: 'out-x', ataDir: fs.realpathSync(root), ataPlugin: VERSION })
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
  it('refuses to overwrite a rule of the same pattern', () => {
    assert.throws(() => withAta({ turbopack: { rules: { '*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}': { loaders: [] } } } }), /already has/)
  })
})

describe('the Turbopack loader', () => {
  it('compiles a validator away', async () => {
    const out = await run(FORM, path.join(here, 'fixtures', 'form.js'))
    assert.notEqual(out, FORM)
    assert.doesNotMatch(out, /new Validator\(/)
  })
  it('takes the server fields out of createEnv for a page, and never for the edge, which is `web` too', async () => {
    const env = "import { createEnv } from '@t3-oss/env-nextjs'\nimport { z } from 'zod'\nexport const env = createEnv({ server: { SECRET: z.string() }, client: { NEXT_PUBLIC_A: z.string() }, runtimeEnv: {} })\n"
    // A folder of its own: a zod setting anywhere under the root counts, and
    // other tests write one while this runs.
    const root = fs.mkdtempSync(path.join(here, 'fixtures', 'env-next-'))
    after(() => fs.rmSync(root, { recursive: true, force: true }))
    const file = path.join(root, 'env-next.ts')
    const page = await run(env, file, { ataPage: true }, 'web', root)
    assert.doesNotMatch(page, /SECRET|from 'zod'/)
    for (const [options, target] of [[{}, 'web'], [{ zodEnv: true }, 'web'], [{ ataPage: true }, 'node'], [{}, 'node']]) assert.match(await run(env, file, options, target, root), /SECRET/, `${JSON.stringify(options)} ${target}`)
  })
  it('names the file in every map it gives: Turbopack reads it', async () => {
    const file = path.join(here, 'fixtures', 'schemas-map.ts')
    const pure = "import { z } from 'zod'\nexport const A = 1\nexport const s = z.object({ a: z.string() })\n"
    for (const [source, mode, query] of [[pure, 'development', ''], [FORM, 'production', '']]) {
      const map = await new Promise((resolve, reject) => loader.call({ async: () => (e, code, map) => e ? reject(e) : resolve(map), getOptions: () => ({ report: false, ataPage: true }), resourcePath: file, resourceQuery: query, rootContext: here, target: 'web', mode, addDependency () {} }, source))
      assert.deepEqual([map.version, map.sources, map.sourcesContent], [3, [file], [source]])
    }
  })
  it('leaves node_modules and files without ata-validator alone', async () => {
    assert.equal(await run(FORM, path.join(here, 'node_modules', 'x', 'form.js')), FORM)
    const plain = 'export const x = 1\n'
    assert.equal(await run(plain, path.join(here, 'fixtures', 'plain.js')), plain)
  })
  it('passes options to the plugin', async () => {
    assert.equal(await run(FORM, path.join(here, 'fixtures', 'off.js'), { compileAway: false, features: false }), FORM)
    // compileAway: false alone compiles nothing; on the 2.0 browser entry the
    // kept validator gets its pieces.
    const kept = await run(FORM, path.join(here, 'fixtures', 'off.js'), { compileAway: false })
    assert.ok(kept === FORM || kept.endsWith(FORM.slice(FORM.indexOf('\n') + 1)), kept)
    assert.match(kept, /new Validator\(/)
  })
})
