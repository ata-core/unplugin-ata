// createEnv() of @t3-oss/env in a build for a page: its browser fields are
// compiled and zod leaves the env module (src/zod-env.js). The built module
// is held to the same module bundled without the plugin.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import plugins from '../src/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const HELPERS = {
  'helpers.ts': `import { z } from 'zod'
export const optionalEnvValue = (value: unknown): string | undefined => { if (typeof value !== 'string') return; const trimmed = value.trim(); return trimmed || undefined }
export const booleanString = z.preprocess((val) => {
  if (!val) return
  if (String(val).toLowerCase() === 'false') return false
  return true
}, z.boolean().optional())
`,
}
const CLIENT = `
    NEXT_PUBLIC_NAME: z.string(),
    NEXT_PUBLIC_KEY: z.string().min(3, 'too short').optional(),
    NEXT_PUBLIC_STORE: z.string().nullish().default('inbox'),
    NEXT_PUBLIC_VARIANT: z.coerce.number().default(0),
    NEXT_PUBLIC_CREDITS: z.preprocess(optionalEnvValue, z.coerce.number().int().nonnegative().default(5)),
    NEXT_PUBLIC_SITE: z.string().url().optional(),
    NEXT_PUBLIC_ON: booleanString.optional().default(false),
    NEXT_PUBLIC_OFF: booleanString.default(true),
    NEXT_PUBLIC_MAYBE: booleanString.optional(),
    NEXT_PUBLIC_BRAND: z.string().trim().min(1).default('Zero'),
    NEXT_PUBLIC_SCOPES: z.string().optional().transform((value) => { if (!value) return; return value.split(',') }),
    NEXT_PUBLIC_REGION: z.enum(['US', 'EU']).optional(),
    NEXT_PUBLIC_ORIGIN: z.url().refine((value) => { try { return new URL(value).pathname === '/' } catch { return true } }, { message: 'an origin with no path' }).optional(),
    NEXT_PUBLIC_SINCE: z.iso.datetime().optional(),
    NEXT_PUBLIC_FLAG: z.enum(['true', 'false']).default('false').transform((v) => v === 'true').optional(),`
const env = (client = CLIENT, more = '') => `import { createEnv } from '@t3-oss/env-nextjs'
import { z } from 'zod'
import { optionalEnvValue, booleanString } from './helpers'
const provider = z.enum(['a', 'b'])
const named = (value: string) => z.string().default(value)
function again (n: number): any { return n ? again(n - 1) : named('x') }
const values = (globalThis as any).values as Record<string, string | undefined>
export const env = createEnv({
  server: { SECRET: z.string().min(1), PROVIDER: provider.default('a'), MODEL: again(2) },
  client: {${client}
  },
  shared: { NODE_ENV: z.enum(['development', 'production']).default('development') },
  runtimeEnv: { ...values } as any,${more}
})
;(globalThis as any).env = env
`
describe('createEnv in a build for a page', () => {
  let dir; let n = 0
  before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-env-')) })
  after(async () => { await fs.rm(dir, { recursive: true, force: true }) })
  const build = async (source, { on = true, options = {}, ssr = false, old = false } = {}) => {
    const root = path.join(dir, 'e' + n++); await fs.mkdir(root, { recursive: true })
    for (const [name, text] of Object.entries({ ...HELPERS, 'env.ts': source })) await fs.writeFile(path.join(root, name), text)
    if (old) await fs.cp(path.join(here, 'fixtures', 'env-0.11'), path.join(root, 'node_modules', '@t3-oss'), { recursive: true })
    const log = []; const say = (m) => log.push(m); const customLogger = { info: say, warn: say, warnOnce: say, error: say, clearScreen () {}, hasErrorLogged: () => false, hasWarned: false }
    const { build: vite } = await import('vite')
    const r = await vite({ root, customLogger, configFile: false, plugins: on ? [plugins.vite({ verify: false, ...options })] : [], build: { write: false, ssr: ssr && 'env.ts', minify: false, rollupOptions: { input: path.join(root, 'env.ts'), output: { format: ssr ? 'es' : 'iife' } } } })
    return { text: [].concat(r)[0].output[0].code, log }
  }
  const run = (text, values, window = true) => {
    const said = []
    const c = vm.createContext({ values, URL, console: { error: (...a) => said.push(JSON.stringify(a[1].map((i) => [i.code, i.path, i.message]))) }, ...(window ? { window: {} } : {}) })
    try { vm.runInContext(text, c) } catch (e) { return { threw: e.message, said } }
    const read = (k) => { try { return JSON.stringify(c.env[k]) } catch (e) { return `threw ${e.message}` } }
    return Object.fromEntries([...CLIENT.matchAll(/NEXT_PUBLIC_\w+/g)].map((m) => m[0]).concat('NODE_ENV', 'SECRET', 'other').map((k) => [k, read(k)]))
  }
  it('answers as the module with zod does, without zod', async () => {
    const a = await build(env()); const b = await build(env(), { on: false })
    assert.ok(a.log.some((l) => /createEnv: the browser fields of env\.ts compiled/.test(l)), a.log.join('\n'))
    assert.doesNotMatch(a.text, /ZodError|_zod\b/); assert.match(b.text, /ZodError|_zod\b/)
    assert.doesNotMatch(a.text, /SECRET/, 'the names of server fields are not in the page')
    const { transformSync } = await import('esbuild'); const size = (t) => gzipSync(transformSync(t, { minify: true }).code).length
    assert.ok(size(a.text) < 5000 && size(b.text) > 20000, `${size(a.text)} against ${size(b.text)} bytes`)
    const keys = [...CLIENT.matchAll(/NEXT_PUBLIC_\w+/g)].map((m) => m[0]).concat('NODE_ENV')
    const texts = [undefined, '', ' ', '0', '7', '-1', '1.5', 'x', 'abc', 'true', 'false', 'FALSE', 'a,b', 'US', 'production', 'https://a.co', 'https://a.co/b', ' https://a.co ', '2024-01-01T00:00:00Z']
    let good = 0; let bad = 0
    const same = (values) => { const x = run(a.text, values); assert.deepEqual(x, run(b.text, values), JSON.stringify(values)); if (x.threw) bad++; else good++ }
    same({ NEXT_PUBLIC_NAME: 'n' }); same({})
    for (const k of keys) for (const v of texts) same({ NEXT_PUBLIC_NAME: 'n', [k]: v })
    for (let i = 0; i < texts.length; i++) same(Object.fromEntries(keys.map((k, j) => [k, texts[(i + j * 5) % texts.length]])))
    assert.ok(good > 100 && bad > 50, `${good} ${bad}`)
    assert.match(run(a.text, { NEXT_PUBLIC_NAME: 'n' }, false).threw, /built for a page and runs without a window/)
  })
  // Before 0.12 createEnv built one zod object of the fields and brought zod
  // itself; the fixture is the code of 0.11.1.
  it('0.10.1 to 0.11.1: answers as the module with zod does, a refine that throws included, without zod', async () => {
    const client = CLIENT + "\n    NEXT_PUBLIC_CDN: z.url().refine((value) => new URL(value).pathname === '/', { message: 'no path' }).optional(),"
    for (const more of ['', ' emptyStringAsUndefined: true,', ' skipValidation: values.SKIP === "1",', " onInvalidAccess: (name) => { throw new Error('not for a page: ' + name) },"]) {
      const source = env(client, more)
      const a = await build(source, { old: true }); const b = await build(source, { on: false, old: true })
      assert.ok(a.log.some((l) => /createEnv: the browser fields of env\.ts compiled/.test(l)), a.log.join('\n'))
      assert.doesNotMatch(a.text, /ZodError|_zod\b|SECRET/); assert.match(b.text, /ZodError|_zod\b/)
      const keys = [...client.matchAll(/NEXT_PUBLIC_\w+/g)].map((m) => m[0]).concat('NODE_ENV')
      const texts = [undefined, '', ' ', '0', '7', '1.5', 'x', 'abc', 'true', 'false', 'a,b', 'US', 'production', 'https://a.co', 'https://a.co/b', '2024-01-01T00:00:00Z']
      const seen = (text, values) => {
        const said = []; const c = vm.createContext({ values: { ...values }, URL, window: {}, console: { error: (...x) => said.push(JSON.stringify(x)) } })
        try { vm.runInContext(text, c) } catch (e) { return { threw: e.message, said } }
        const read = (k) => { try { return String(JSON.stringify(c.env[k])) } catch (e) { return `threw ${e.message}` } }
        return { names: Object.keys(c.env), held: ['NEXT_PUBLIC_KEY' in c.env, 'nope' in c.env], values: [...keys, 'SECRET', 'other', 'NEXT_PUBLIC_other', '__esModule'].map(read) }
      }
      let good = 0; const threw = new Set()
      const same = (values) => { const x = seen(a.text, values); assert.deepEqual(x, seen(b.text, values), more + JSON.stringify(values)); if (x.threw) threw.add(x.threw); else good++ }
      same({}); same({ NEXT_PUBLIC_NAME: 'n', SKIP: '1', NEXT_PUBLIC_KEY: 'x' })
      for (const k of keys) for (const v of texts) same({ NEXT_PUBLIC_NAME: 'n', [k]: v })
      for (let i = 0; i < texts.length; i++) same(Object.fromEntries(keys.map((k, j) => [k, texts[(i + j * 5) % texts.length]])))
      assert.ok(good > 80 && threw.has('Invalid environment variables') && threw.has('Invalid URL'), `${good} ${[...threw]}`)
    }
  })
  it('leaves a server build, and `zodEnv: false`, as written', async () => {
    assert.match((await build(env(), { ssr: true })).text, /SECRET/)
    assert.match((await build(env(), { options: { zodEnv: false } })).text, /ZodError|_zod\b/)
  })
  it('leaves the file as written where a field or an option is not carried, and says why', async () => {
    for (const [source, why] of [
      [env("\n NEXT_PUBLIC_D: z.coerce.date(),"), /NEXT_PUBLIC_D: .*date is not carried/],
      [env("\n NEXT_PUBLIC_T: z.string().transform((v, ctx) => v),"), /takes more than the value/],
      [env("\n NEXT_PUBLIC_O: z.string().transform((v) => v + Object.keys(values)),"), /NEXT_PUBLIC_O: a refine reads `globalThis`/],
      [env("\n NEXT_PUBLIC_U: z.url().refine((v) => new URL(v).pathname === '/'),"), /NEXT_PUBLIC_U: a function of its schema throws/],
      [env("\n NEXT_PUBLIC_C: z.string().catch('x'),"), /NEXT_PUBLIC_C: /],
      [env(undefined, ' onValidationError: (i) => { throw i },'), /given `onValidationError`/],
      [env(undefined, ' isServer: false,'), /given `isServer`/],
      [env(undefined, ' extends: [values as any],'), /extends a preset/],
    ]) {
      const { text, log } = await build(source)
      assert.match(text, /ZodError|_zod\b/)
      assert.ok(log.some((l) => /left as written: env\.ts:\d+ createEnv\(\)/.test(l) && why.test(l)), `${why}\n${log.join('\n')}`)
    }
  })
  it('esbuild and Rollup, which do not say a build is for a page, need zodEnv: true', async () => {
    const root = path.join(dir, 'es'); await fs.mkdir(root); for (const [name, text] of Object.entries({ ...HELPERS, 'env.ts': env() })) await fs.writeFile(path.join(root, name), text)
    const { build: es } = await import('esbuild')
    const go = async (o) => (await es({ absWorkingDir: root, entryPoints: ['env.ts'], bundle: true, write: false, logLevel: 'silent', plugins: [plugins.esbuild({ report: false, ...o })] })).outputFiles[0].text
    assert.match(await go({}), /_zod\b/); assert.doesNotMatch(await go({ zodEnv: true }), /_zod\b/)
  })
  it("webpack: the client compiler takes it, Next's edge compiler and a Worker keep their server fields", async () => {
    const webpack = (await import('webpack')).default
    const root = path.join(dir, 'wp'); await fs.mkdir(root); for (const [name, text] of Object.entries({ ...HELPERS, 'env.ts': env() })) await fs.writeFile(path.join(root, name), text)
    await fs.writeFile(path.join(root, 'ts.cjs'), "module.exports = function (c) { return require('esbuild').transformSync(c, { loader: 'ts' }).code }")
    const go = async (name, target) => {
      const filename = `${name}.js`
      await new Promise((resolve, reject) => webpack({ name, target, mode: 'production', context: root, entry: './env.ts', output: { path: path.join(root, 'w'), filename }, resolve: { extensions: ['.ts', '.js'] }, module: { rules: [{ test: /\.ts$/, use: path.join(root, 'ts.cjs') }] }, plugins: [plugins.webpack({ report: false, verify: false, zodEnv: true })] }, (e, st) => e || st.hasErrors() ? reject(e || new Error(st.toString())) : resolve()))
      return fs.readFile(path.join(root, 'w', filename), 'utf8')
    }
    const [client, edge, worker] = await Promise.all([go('client', ['web', 'es2020']), go('edge-server', ['web', 'es2020']), go('app', 'webworker')])
    assert.doesNotMatch(client, /SECRET|_zod\b/)
    assert.match(edge, /SECRET/); assert.match(worker, /SECRET/)
  })
})
