// The plain values a page reads of a zod constant, written as they are
// (src/zod-reads.js): an enum's names and a route's strings. A value that
// could be another one at run time has to stay a read.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { transform } from 'esbuild'

import { markPure } from '../src/zod-pure.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const loader = createRequire(import.meta.url)('../src/turbopack.cjs')
const API = `import { z } from 'zod'
const Note = z.object({ id: z.string() })
export const role = z.enum(['admin', 'member'])
export const level = z.enum({ LOW: 1, HIGH: 2 })
export const user = z.object({ name: z.string(), role })
export const api = { notes: { get: { method: 'GET', path: '/notes', secure: true, responses: { 200: z.array(Note) } } }, limit: 5 }
export const ROLES = role.options
export const FIELD = user.shape.role.enum
`
const CALL = `const send = (base: string, route: any) => [base + route.path, route.method]\n`

describe('plain reads of a zod constant in a build for a page', () => {
  let dir; let n = 0
  before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-reads-')) })
  after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })
  const run = async (use, files = {}, { mode = 'production', page = true } = {}) => {
    const root = path.join(dir, 'p' + n++)
    const all = { 'app/page.tsx': `import * as all from './use'\nexport default () => all\n`, 'api.ts': API, 'app/use.tsx': `'use client'\n${use}`, ...files }
    for (const [name, text] of Object.entries(all)) { await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true }); await fs.writeFile(path.join(root, name), text) }
    const file = path.join(root, 'app/use.tsx')
    const code = await new Promise((resolve, reject) => loader.call({ async: () => (e, code) => e ? reject(e) : resolve(code), getOptions: () => ({ report: false, verify: false, ataDir: root, ataPage: page }), resourcePath: file, resourceQuery: '', rootContext: root, target: 'web', mode, addDependency () {} }, all['app/use.tsx']))
    return { code, root }
  }
  // What the module exports, as built and as written.
  const load = async (code, root, name) => {
    const js = async (t) => (await transform(t, { loader: 'tsx', format: 'esm' })).code
    await fs.writeFile(path.join(root, 'api.mjs'), await js(API))
    const out = path.join(root, 'app', name + '.mjs')
    await fs.writeFile(out, (await js(code)).replace(/(["'])\.\.\/api\1/g, "'../api.mjs'"))
    return import(pathToFileURL(out).href)
  }
  const written = async (use) => {
    const { code, root } = await run(use)
    const js = (await transform(code, { loader: 'tsx', format: 'esm' })).code
    assert.doesNotMatch(js, /\bfrom\b/, code)
    assert.deepEqual({ ...await load(code, root, 'built') }, { ...await load(`'use client'\n${use}`, root, 'plain') })
    assert.equal(code.split('\n').length, `'use client'\n${use}`.split('\n').length, 'the lines stay where they were')
    return code
  }
  const left = async (use, files, options) => { const { code } = await run(use, files, options); assert.doesNotMatch(code, /__ataRead|"\/notes"|"admin"/); assert.match(code, /from ['"]\.\.\/api['"]/) }

  it('writes an enum\'s names, the whole of them once', async () => {
    const code = await written(`import { role, level } from '../api'\nexport const a = role.options.map((r) => r + '!')\nexport const b = Object.keys(role.enum)\nexport const c = [role.enum.admin, level.enum.HIGH, level.enum.LOW.toFixed(1)]\nexport const same = role.options === role.options\nexport const first = role.options[0]\n`)
    assert.equal(code.match(/\["admin","member"\]/g).length, 1)
  })

  it('writes the names of a field\'s enum, and reads under a cast or a type', async () => {
    await written(`import { user, role as r } from '../api'\ntype R = typeof r\nexport const a = user.shape.role.options\nexport const b = (r as any).options\nexport const c: R[] = [r!.enum.member as any]\n`)
  })

  it('writes a constant that is an enum\'s names', async () => {
    const code = await written(`import { ROLES, FIELD } from '../api'\nconst last = (l: readonly string[]) => l[l.length - 1]\nexport const a = ROLES.map((r) => r + '!')\nexport const b = last(ROLES)\nexport const c = [FIELD.admin, FIELD]\n`)
    assert.equal(code.match(/\["admin","member"\]/g).length, 1)
    for (const use of ['ROLES.push("x")', 'ROLES[0] = "x"', '({ ROLES })']) await left(`import { ROLES } from '../api'\nexport const a = ${use}\n`)
    await left(`import { ROLES } from '../api'\nexport const a = ROLES\n`, { 'app/other.ts': `import { ROLES } from '../api'\nROLES.reverse()\n` })
    await left(`import { ROLES } from '../api'\nexport const a = ROLES\n`, { 'api.ts': API + 'ROLES.sort()\n' })
  })

  it('writes a route\'s strings where a function of the file reads only those', async () => {
    const code = await written(`import { api } from '../api'\n${CALL}export const a = send('/x', api.notes.get)\nexport const b = api.notes.get.path.length\nexport const c = api.limit + 1\nexport const d = api['notes'].get.secure\n`)
    assert.match(code, /\{"path":"\/notes","method":"GET"\}/)
  })

  it('leaves the import where more than such values is read', async () => {
    for (const use of [
      `import { api } from '../api'\nexport const a = api.notes.get\n`,
      `import { api } from '../api'\nexport const a = api.notes.get.responses\n`,
      `import { api } from '../api'\nexport const a = (k: 'notes') => api[k]\n`,
      `import { api } from '../api'\nexport const { limit } = api\n`,
      `import { api } from '../api'\nexport const a = (api as any).nope\n`,
      `import { role } from '../api'\nexport const a = (v: string) => role.safeParseAsync(v)\nexport const b = role.options\n`,
      `import { user } from '../api'\nexport const a = Object.keys(user.shape)\n`,
      `import { role } from '../api'\nexport const a = (role: any) => role.options\nexport const b = role.options\n`,
      `import { role } from '../api'\nexport const a = role\n`,
    ]) await left(use)
  })

  it('leaves the import where a function does more with the route than read it', async () => {
    for (const body of [
      `(base: string, route: any) => [route.path, route]`,
      `(base: string, route: any) => { route.path = 'x'; return route.path }`,
      `(base: string, route: any) => [route.path, route.responses]`,
      `(base: string, route: any) => [route.path, route.extra]`,
      `(base: string, route: any) => ((route: any) => route.path)({ path: 1 })`,
      `(base: string, { path }: any) => path`,
      `(base: string, route: any = {}) => route.path`,
      `function (base: string, route: any) { return [route.path, arguments[1]] }`,
      `(base: string, route: any) => { delete route.path; return route.path }`,
      `(base: string, route: any) => { for (const k in route) return k }`,
    ]) await left(`import { api } from '../api'\nconst send = ${body}\nexport const a = send('/x', api.notes.get)\n`)
    await left(`import { api } from '../api'\nlet send = (b: string, route: any) => route.path\nexport const a = send('/x', api.notes.get)\n`)
    await left(`import { api } from '../api'\n${CALL}const args = [1, 2]\nexport const a = (send as any)(...args, api.notes.get)\n`)
    await left(`import { api } from '../api'\nimport { send } from './send'\nexport const a = send('/x', api.notes.get)\n`, { 'app/send.ts': `export const send = (b: string, r: any) => r.path\n` })
  })

  it('leaves it where another module may change the value', async () => {
    const use = `import { api } from '../api'\nexport const a = api.notes.get.path\n`
    for (const other of [
      `import { api } from '../api'\n;(api as any).notes.get.path = '/other'\n`,
      `import { api } from '../api'\nObject.assign(api, {})\n`,
      `import * as all from '../api'\nexport const x = all\n`,
      `export { api } from '../api'\n`,
      `export * from '../api'\n`,
      `export const x = () => import('../api')\n`,
    ]) await left(use, { 'app/other.ts': other })
    await left(use, { 'api.ts': API + `api.notes.get.path = '/other'\n` })
    await left(use, { 'api.ts': API + `export const change = () => { api.limit++ }\n` })
    await left(use, { 'api.ts': API.replace('export const api', 'export let api') })
    await left(`import { role } from '../api'\nexport const a = role.options\n`, { 'app/other.ts': `import { role } from '../api'\nrole.options.reverse()\n` })
    await left(`import { role } from '../api'\nexport const a = role.options.sort()\n`)
    // One that reads it, or names its type, changes nothing.
    const { code } = await run(use, { 'app/other.ts': `import { api } from '../api'\nexport const x = api.limit\n`, 'app/kind.ts': `import type { api } from '../api'\nexport type A = typeof api\n` })
    assert.match(code, /a = "\/notes"/)
  })

  it('leaves it where the text does not settle the value, or loading the module does something', async () => {
    const use = `import { api } from '../api'\nexport const a = api.notes.get.path\n`
    for (const [from, to] of [["path: '/notes'", 'path: base()'], ["path: '/notes'", "path: '/notes', ...more"], ["path: '/notes'", "path: '/notes', path: '/b'"], ["path: '/notes'", "get path () { return '/notes' }"], ["path: '/notes'", "['path']: '/notes'"]]) await left(use, { 'api.ts': API.replace(from, to) + `function base () { return '/notes' }\nconst more = {}\n` })
    await left(use, { 'api.ts': API + `console.log('loaded')\n` })
    await left(use, { 'api.ts': `import './setup'\n` + API, 'setup.ts': `globalThis.ready = true\n` })
  })

  it('is for a production build for a page', async () => {
    const use = `import { role } from '../api'\nexport const a = role.options\n`
    await left(use, {}, { mode: 'development' }); await left(use, {}, { page: false })
  })

  it('takes the enum out of a file whose form is compiled with it', async () => {
    const { code } = await run(`import { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\nimport { role } from '../api'\nconst schema = z.object({ role })\nexport const resolver = zodResolver(schema)\nexport const a = role.options\n`)
    assert.match(code, /__ataZodResolver\(/)
    assert.doesNotMatch((await transform(code, { loader: 'tsx', format: 'esm' })).code, /from ['"](?:zod|\.\.\/api)['"]/)
  })
})

describe('plain reads under other bundlers', () => {
  let root
  before(async () => {
    root = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-reads-b-'))
    await fs.mkdir(path.join(root, 'src'))
    await fs.writeFile(path.join(root, 'src/api.ts'), API)
    await fs.writeFile(path.join(root, 'src/main.ts'), `import { role, api } from './api'\n${CALL}globalThis.OUT = [role.options, role.enum.admin, send('/x', api.notes.get)]\n`)
    await fs.writeFile(path.join(root, 'ts.cjs'), "const { transform } = require('esbuild')\nmodule.exports = function (s) { const d = this.async(); transform(s, { loader: 'ts' }).then((r) => d(null, r.code), d) }\n")
  })
  after(async () => { if (root) await fs.rm(root, { recursive: true, force: true }) })
  const holds = (code) => {
    const g = {}; g.globalThis = g; vm.runInNewContext(code, g)
    assert.equal(JSON.stringify(g.OUT), '[["admin","member"],"admin",["/x/notes","GET"]]')
    assert.doesNotMatch(code, /_zod/); assert.ok(code.length < 1000)
  }
  it('Vite', async () => {
    const { build } = await import('vite'); const plugin = (await import('../src/vite.js')).default
    const r = await build({ root, logLevel: 'silent', configFile: false, plugins: [plugin({ report: false })], build: { write: false, lib: { entry: path.join(root, 'src/main.ts'), formats: ['iife'], name: 'x' } } })
    holds([].concat(r)[0].output[0].code)
  })
  it('webpack', async () => {
    const webpack = (await import('webpack')).default; const plugin = (await import('../src/webpack.js')).default
    await new Promise((resolve, reject) => webpack({ mode: 'production', context: root, entry: path.join(root, 'src/main.ts'), output: { path: path.join(root, 'out'), filename: 'a.js' }, resolve: { extensions: ['.ts', '.js'] }, module: { rules: [{ test: /\.ts$/, use: [{ loader: path.join(root, 'ts.cjs') }] }] }, infrastructureLogging: { level: 'none' }, plugins: [plugin({ report: false })] }, (e, s) => e || s.hasErrors() ? reject(e || new Error(s.toString())) : resolve()))
    holds(await fs.readFile(path.join(root, 'out/a.js'), 'utf8'))
  })
})

describe('schemas that only build', () => {
  const marks = (code, ask) => { const r = markPure(code, ask); return r ? r.marked : 0 }
  const Z = "import { z } from 'zod'\n"
  it('marks an object of schemas, and one spread of it', () => {
    assert.equal(marks(Z + 'const a = { id: z.string() }\nexport const b = z.object({ ...a, x: z.number() })\nexport const c = { ...a }\n'), 3)
    assert.equal(marks(Z + 'const a = { id: z.string() }\nexport default { ...a }\n'), 2)
  })
  it('leaves an object that calls, reads or computes anything else', () => {
    for (const x of ['{ id: z.string(), n: make() }', '{ id: z.string(), get n () { return 1 } }', '{ id: z.string(), [key()]: 1 }', '{ id: z.string(), n: other.value }', '{ id: z.string(), ...other }', '[z.string(), ...other]', '{ id: z.config({}) }']) assert.equal(marks(Z + `export const a = ${x}\n`), 0, x)
    assert.equal(marks(Z + 'const a = { make: (x) => x, id: z.string() }\nexport const b = a.make(1)\n'), 1)
  })
  it('marks what is made of another module\'s schema, where that is what it is', () => {
    const code = "import { status } from './schema'\nexport const a = status.optional().catch('x')\n"
    assert.equal(marks(code), 0)
    assert.equal(marks(code, () => false), 0)
    assert.equal(marks(code, (s, n) => s === './schema' && n === 'status'), 1)
    assert.equal(marks(code.replace('.optional()', '.parse(1)'), () => true), 0)
  })
})
