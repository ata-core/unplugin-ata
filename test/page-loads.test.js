// A form is compiled only where zod leaves the pages it is on
// (src/page-loads.js). Each project is a Next.js application on disk, and the
// form in it goes through the loader as Turbopack runs it for a page.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const loader = createRequire(import.meta.url)('../src/turbopack.cjs')

const FORM = `'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
const schema = z.object({ name: z.string().min(1) })
export const Form = () => zodResolver(schema)
`
const USES = `'use client'\nimport { z } from 'zod'\nexport const Bell = () => z.string().parse('x')\n`
const PLAIN = `'use client'\nexport const Bell = () => 1\n`
const layout = (from = './bell') => `import { Bell } from '${from}'\nexport default function L (p: any) { return [Bell, p.children] }\n`
const PAGE = `import { Form } from './form'\nexport default function P () { return Form }\n`

describe('a form by the pages it is on', () => {
  let dir; let n = 0
  before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'page-loads-')) })
  after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })
  const project = async (files) => {
    const root = path.join(dir, 'p' + n++)
    for (const [name, text] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true }); await fs.writeFile(path.join(root, name), text) }
    return root
  }
  // Whether the form is compiled, and the files its answer rests on.
  const run = async (files, { form = 'app/form.tsx', app = '', mode = 'production', root: at } = {}) => {
    const root = at || await project(files); const file = path.join(root, app, form); const deps = []
    const code = await new Promise((resolve, reject) => loader.call({
      async: () => (e, code) => e ? reject(e) : resolve(code), getOptions: () => ({ report: false, verify: false, ataDir: path.join(root, app), ataPage: true }),
      resourcePath: file, resourceQuery: '', rootContext: root, target: 'web', mode, addDependency: (f) => deps.push(path.relative(root, f)),
    }, files[path.join(app, form)]))
    return { compiled: !code.includes('@hookform/resolvers/zod'), deps }
  }
  const compiled = async (files, options) => (await run(files, options)).compiled

  it('a component of the layout that needs zod keeps the form as written; without it the form is compiled', async () => {
    const files = { 'app/page.tsx': PAGE, 'app/form.tsx': FORM, 'app/layout.tsx': layout() }
    assert.equal(await compiled({ ...files, 'app/bell.tsx': PLAIN }), true)
    const held = await run({ ...files, 'app/bell.tsx': USES })
    assert.equal(held.compiled, false)
    assert.ok(held.deps.includes('app/bell.tsx') && held.deps.includes('app/layout.tsx'), held.deps.join())
  })

  it('a page of its own is not held by zod on another page, a form on both is', async () => {
    const files = { 'app/form.tsx': FORM, 'app/page.tsx': PAGE, 'app/b/bell.tsx': USES }
    assert.equal(await compiled({ ...files, 'app/b/page.tsx': layout() }), true)
    assert.equal(await compiled({ ...files, 'app/b/page.tsx': `import { Form } from '../form'\nimport { Bell } from './bell'\nexport default () => [Form, Bell]\n` }), false)
  })

  it('in development the page is not asked', async () => {
    assert.equal(await compiled({ 'app/page.tsx': PAGE, 'app/form.tsx': FORM, 'app/layout.tsx': layout(), 'app/bell.tsx': USES }, { mode: 'development' }), true)
  })

  it('an installed package that brings zod holds it, one that only lists it does not', async () => {
    const files = { 'app/page.tsx': PAGE, 'app/form.tsx': FORM, 'app/layout.tsx': layout(), 'app/bell.tsx': `'use client'\nimport { x } from 'pk'\nexport const Bell = () => x\n`, 'node_modules/pk/package.json': '{"name":"pk","main":"i.js","dependencies":{"zod":"4"}}' }
    assert.equal(await compiled({ ...files, 'node_modules/pk/i.js': `export const x = 1\n` }), true)
    assert.equal(await compiled({ ...files, 'node_modules/pk/i.js': `export * from './b.js'\n`, 'node_modules/pk/b.js': `import{z}from"zod";export const x=z.string()\n` }), false)
    assert.equal(await compiled({ ...files, 'node_modules/pk/i.js': `const z = require("zod"); exports.x = z.string()\n` }), false)
    // From a server module only what is under the package's own 'use client'.
    const server = { ...files, 'app/layout.tsx': `import { x } from 'pk'\nexport default () => x\n` }
    assert.equal(await compiled({ ...server, 'node_modules/pk/i.js': `import { z } from 'zod'\nexport const x = z.string()\n` }), true)
    assert.equal(await compiled({ ...server, 'node_modules/pk/i.js': `export * from './b.js'\n`, 'node_modules/pk/b.js': `'use client'\nimport { z } from 'zod'\nexport const x = z.string()\n` }), false)
  })

  it('a form loaded on demand is held by the page above it, not the page by what it loads', async () => {
    const lazy = `'use client'\nexport const Bell = () => import('./form')\n`
    const page = `import { Bell } from './open'\nexport default () => Bell\n`
    assert.equal(await compiled({ 'app/page.tsx': page, 'app/open.tsx': lazy, 'app/form.tsx': FORM }), true)
    assert.equal(await compiled({ 'app/page.tsx': page, 'app/open.tsx': lazy, 'app/form.tsx': FORM, 'app/layout.tsx': layout(), 'app/bell.tsx': USES }), false)
    const other = { 'app/page.tsx': `import { Form } from './form'\nimport { Bell } from './open'\nexport default () => [Form, Bell]\n`, 'app/form.tsx': FORM, 'app/open.tsx': `'use client'\nexport const Bell = () => import('./bell')\n`, 'app/bell.tsx': USES }
    assert.equal(await compiled(other), true)
  })

  it('a slot of the layout is on the page with it', async () => {
    const files = { 'app/page.tsx': PAGE, 'app/form.tsx': FORM, 'app/layout.tsx': `export default (p: any) => [p.side, p.children]\n`, 'app/@side/page.tsx': layout('../bell') }
    assert.equal(await compiled({ ...files, 'app/bell.tsx': PLAIN }), true)
    assert.equal(await compiled({ ...files, 'app/bell.tsx': USES }), false)
  })

  it('the pages router: _app is on every page, and what only getServerSideProps reads is not', async () => {
    const form = 'form.tsx'; const page = `import { Form } from '../form'\nexport default () => Form\n`
    const files = { 'form.tsx': FORM, 'pages/_app.tsx': layout('../bell') }
    assert.equal(await compiled({ ...files, 'pages/index.tsx': page, 'bell.tsx': PLAIN }, { form }), true)
    assert.equal(await compiled({ ...files, 'pages/index.tsx': page, 'bell.tsx': USES }, { form }), false)
    assert.equal(await compiled({ ...files, 'bell.tsx': PLAIN, 'pages/index.tsx': page + `import { z } from 'zod'\nexport const getServerSideProps = async () => ({ props: { a: z.string().parse('a') } })\n` }, { form }), true)
  })

  it("the application's own paths are followed where the build's root is above it, in a linked package too", async () => {
    const web = { 'web/tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["./*"]}}}', 'web/app/page.tsx': PAGE, 'web/app/form.tsx': FORM, 'web/app/layout.tsx': layout('@/parts/bell') }
    assert.equal(await compiled({ ...web, 'web/parts/bell.tsx': PLAIN }, { app: 'web' }), true)
    assert.equal(await compiled({ ...web, 'web/parts/bell.tsx': USES }, { app: 'web' }), false)
  })

  it("a schema imported by the application's own paths is compiled where the build's root is above it", async () => {
    const form = FORM.replace(/import \{ z \}.*\nconst schema.*\n/, "import { schema } from '@/parts/schema'\n")
    assert.match(form, /@\/parts\/schema/)
    const files = { 'web/tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["./*"]}}}', 'web/app/page.tsx': PAGE, 'web/app/form.tsx': form, 'web/parts/schema.ts': `import { z } from 'zod'\nexport const schema = z.object({ name: z.string().min(1) })\n` }
    assert.equal(await compiled(files, { app: 'web' }), true)
  })

  it('a linked package that imports itself by its name is read', async () => {
    const files = { 'app/page.tsx': PAGE, 'app/form.tsx': FORM, 'app/layout.tsx': layout('@x/ui/bell'), 'packages/ui/package.json': '{"name":"@x/ui","exports":{".":"./index.ts","./bell":"./bell.tsx"}}', 'packages/ui/bell.tsx': `'use client'\nimport { one } from '@x/ui'\nexport const Bell = () => one\n` }
    const linked = async (index) => {
      const root = await project({ ...files, 'packages/ui/index.ts': index })
      await fs.mkdir(path.join(root, 'node_modules/@x'), { recursive: true }); await fs.symlink(path.join(root, 'packages/ui'), path.join(root, 'node_modules/@x/ui'), 'junction')
      return (await run(files, { root })).compiled
    }
    assert.equal(await linked(`export const one = 1\n`), true)
    assert.equal(await linked(`import { z } from 'zod'\nexport const one = z.string()\n`), false)
  })

  it('an import that is not found holds the form', async () => {
    const files = { 'app/page.tsx': PAGE, 'app/form.tsx': FORM, 'app/layout.tsx': layout() }
    assert.equal(await compiled({ ...files, 'app/bell.tsx': `'use client'\nimport { a } from '#made/a'\nexport const Bell = () => a\n` }), false)
    assert.equal(await compiled({ ...files, 'app/bell.tsx': `'use client'\nimport './a.css'\nimport 'server-only'\nexport const Bell = () => 1\n` }), true)
  })
})
