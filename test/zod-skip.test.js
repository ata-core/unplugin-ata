// `zodSkip`: the files whose zod calls the build leaves as written. A form on
// the same page as such a file is left too: zod stays there either way.
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { unpluginFactory } from '../src/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const loader = createRequire(import.meta.url)('../src/turbopack.cjs')
const form = (name) => `'use client'\nimport { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\nconst s = z.object({ a: z.string().min(2) })\nexport const ${name} = zodResolver(s)\n`
const FILES = {
  'app/signup/page.tsx': "import { A } from './form'\nexport default () => A\n", 'app/signup/form.tsx': form('A'),
  'app/admin/page.tsx': "import { B } from './form'\nimport { C } from './search'\nexport default () => [B, C]\n", 'app/admin/form.tsx': form('B'),
  'app/admin/search.tsx': "'use client'\nimport { z } from 'zod'\nconst q = z.object({ q: z.string().min(1) })\nexport const C = (v: unknown) => q.safeParse(v).success\n",
}
let top; let n = 0
before(async () => { top = await fs.mkdtemp(path.join(here, 'fixtures', 'zod-skip-')) })
after(async () => { await fs.rm(top, { recursive: true, force: true }) })
const build = async (options) => {
  const root = path.join(top, String(n++)); const out = {}
  for (const [k, t] of Object.entries(FILES)) { await fs.mkdir(path.dirname(path.join(root, k)), { recursive: true }); await fs.writeFile(path.join(root, k), t) }
  for (const f of ['app/signup/form.tsx', 'app/admin/form.tsx', 'app/admin/search.tsx']) {
    const text = await new Promise((resolve, reject) => loader.call({ async: () => (e, c) => e ? reject(e) : resolve(c), getOptions: () => ({ report: false, verify: false, ataDir: root, ataPage: true, ...options }), resourcePath: path.join(root, f), resourceQuery: '', rootContext: root, mode: 'production', target: 'web', context: root, addDependency () {}, addContextDependency () {}, addMissingDependency () {}, emitWarning () {}, emitError () {}, cacheable () {} }, FILES[f]))
    out[f.slice(4, -4)] = /from 'zod'/.test(text) ? 'zod' : 'compiled'
  }
  return out
}

describe('zodSkip', () => {
  it('leaves the zod calls of the files it names, and compiles the others', async () => {
    assert.deepEqual(await build({}), { 'signup/form': 'compiled', 'admin/form': 'compiled', 'admin/search': 'compiled' })
    assert.deepEqual(await build({ zodSkip: 'app/signup/form.tsx' }), { 'signup/form': 'zod', 'admin/form': 'compiled', 'admin/search': 'compiled' })
    assert.deepEqual(await build({ zodSkip: ['app/signup/**'] }), { 'signup/form': 'zod', 'admin/form': 'compiled', 'admin/search': 'compiled' })
    assert.deepEqual(await build({ zodSkip: './app/signup/form.tsx' }), { 'signup/form': 'zod', 'admin/form': 'compiled', 'admin/search': 'compiled' })
  })
  it('leaves the other calls of a page such a file is on', async () => {
    assert.deepEqual(await build({ zodSkip: ['app/admin/search.tsx'] }), { 'signup/form': 'compiled', 'admin/form': 'zod', 'admin/search': 'zod' })
  })
  it('compiles them all the same under zodAlways', async () => {
    assert.deepEqual(await build({ zodSkip: ['app/admin/search.tsx'], zodAlways: true }), { 'signup/form': 'compiled', 'admin/form': 'compiled', 'admin/search': 'zod' })
  })
  it('says in the report which calls it left, and takes nothing but paths', async () => {
    const root = path.join(top, 'report'); const file = path.join(root, 'form.tsx'); await fs.mkdir(root, { recursive: true }); await fs.writeFile(file, form('A'))
    const said = []; const logger = { info: (m) => said.push(m), warn: (m) => said.push(m) }
    const hooks = unpluginFactory({ root, verify: false, zodSkip: ['form.tsx'], logger })
    await hooks.buildStart.call({}); await hooks.transform.call({ addWatchFile () {} }, form('A'), file, { target: 'web' }); await hooks.buildEnd.call({})
    assert.match(said.join('\n'), /form\.tsx:5 [^\n]*zodSkip names this file/)
    assert.throws(() => unpluginFactory({ root, zodSkip: 5 }), /zodSkip takes a file or a glob/)
  })
})
