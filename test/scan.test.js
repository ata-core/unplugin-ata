// The scan (src/scan.js, `unplugin-ata scan`): what a build would do with a
// project, read without building it, and for every zodResolver call it would
// leave as written, a reason that names the schema, the field and the cause.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import { scanProject, render } from '../src/scan.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const HEAD = "import { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\n"

describe('scan', () => {
  let dir
  before(async () => {
    dir = await fs.mkdtemp(path.join(here, 'fixtures', 'scan-'))
    await fs.mkdir(path.join(dir, 'app'))
    await fs.mkdir(path.join(dir, 'lib'))
    await fs.writeFile(path.join(dir, 'lib', 'schemas.ts'), "import { z } from 'zod'\nexport const loginSchema = z.object({ email: z.email('Enter a valid email'), password: z.string().min(6) })\n")
    await fs.writeFile(path.join(dir, 'app', 'good.js'), `${HEAD}const formSchema = z.object({ name: z.string().trim().min(2, 'Too short'), role: z.enum(['a', 'b']) })\nexport const r = zodResolver(formSchema)\n`)
    await fs.writeFile(path.join(dir, 'app', 'mixed.ts'), `${HEAD}import { loginSchema } from '../lib/schemas'
let limit = (text: string) => text.length >= 8; limit = (text) => text.length > 9
const passwords = z.object({ password: z.string().min(8), confirm: z.string() }).refine((v) => limit(v.password))
const tags = z.object({ profile: z.object({ tags: z.record(z.string(), z.number()) }) })
const site = z.object({ site: z.string().url().max(200) })
export const make = (min: number) => { const schema = z.object({ name: z.string().min(min) }); return zodResolver(schema) }
export const a = zodResolver(passwords)
export const b = zodResolver(tags)
export const c = zodResolver(site)
export const d = zodResolver(loginSchema)
export const e = zodResolver(loginSchema, undefined, { raw: true })
`)
  })
  after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })

  it('counts what would be compiled and says why the rest would not', async () => {
    const r = await scanProject(dir)
    assert.equal(r.zod.compiled, 1, 'good.js; mixed.ts keeps loginSchema because one of its two calls passes options')
    const reasons = Object.fromEntries(r.zod.kept.map((k) => [/zodResolver\(([^)]*)\)/.exec(k.reason)[1] + '@' + k.line, k.reason]))
    assert.equal(r.zod.kept.length, 6)
    for (const k of r.zod.kept) assert.equal(k.file, path.join('app', 'mixed.ts'))
    assert.match(reasons['schema@8'], /the schema uses `min`, which is not zod, a constant of the file or a constant imported by name/)
    assert.match(reasons['passwords@9'], /a refine reads `limit`, which its module changes/)
    assert.match(reasons['tags@10'], /profile\.tags: a record is not carried/)
    assert.match(reasons['site@11'], /site: a check other than refine\(\) written after url\(\) is not carried/)
    assert.match(reasons['loginSchema@13'], /passes options/)
    assert.match(reasons['loginSchema@12'], /also used as a value elsewhere/)
    assert.deepEqual(r.failed, [])
    const text = render(r)
    assert.match(text, /^zodResolver: 1 of 7 calls would be compiled/)
    assert.match(text, /Nothing was written\.$/)
  })
  it('reads a Next.js application as its production build does', async () => {
    const own = await fs.mkdtemp(path.join(here, 'fixtures', 'scan-next-'))
    try {
      const form = (from) => `'use client'\n${HEAD}${from}const schema = z.object({ name: z.string().min(1) })\nexport const Form = () => zodResolver(schema)\n`
      const files = {
        'package.json': '{ "name": "a" }',
        'node_modules/next/package.json': '{ "name": "next", "version": "16.5.3" }',
        'app/layout.tsx': 'export default function L (p: any) { return p.children }\n',
        // A component beside the form asks an enum alone, which is compiled
        // where every page is read: zod leaves this one.
        'app/a/page.tsx': "import { Form } from './form'\nimport { Tier } from './tier'\nexport default function P () { return [Form, Tier] }\n",
        'app/a/tier.tsx': "'use client'\nimport { role } from '../../lib/roles'\nexport const Tier = (p: any) => role.parse(p.role)\n",
        'app/a/form.tsx': form(''),
        'lib/roles.ts': "import { z } from 'zod'\nexport const role = z.enum(['a', 'b'])\n",
        // Here a component beside the form runs zod itself.
        'app/b/page.tsx': "import { Form } from './form'\nimport { Bell } from './bell'\nexport default function P () { return [Form, Bell] }\n",
        'app/b/form.tsx': form(''),
        'app/b/bell.tsx': "'use client'\nimport { z } from 'zod'\nexport const Bell = () => z.string().parse('x')\n",
        // A route handler is no page's: zod stays there, and holds nothing back.
        'app/api/route.ts': "import { z } from 'zod'\nimport { other } from '../../lib/other'\nconst body = z.object({ a: z.string() })\nexport const POST = (x: unknown) => { const r = body.safeParse(x); return r.success ? r.data : other }\n",
        'lib/other.ts': "import { z } from 'zod'\nexport const other = z.string().parse('x')\n",
        'lib/form.test.ts': "import { z } from 'zod'\nconst s = z.object({ a: z.string() })\ns.safeParse({})\nexport { s }\n",
      }
      for (const [name, text] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(own, name)), { recursive: true }); await fs.writeFile(path.join(own, name), text) }
      const r = await scanProject(own)
      // What the build does with each of the two, through its own loader.
      const loader = createRequire(import.meta.url)('../src/turbopack.cjs')
      const built = (file) => new Promise((resolve, reject) => loader.call({
        async: () => (e, code) => e ? reject(e) : resolve(!code.includes('@hookform/resolvers/zod')), getOptions: () => ({ report: false, verify: false, ataDir: own, ataPage: true }),
        resourcePath: path.join(own, file), resourceQuery: '', rootContext: own, target: 'web', mode: 'production', addDependency: () => {},
      }, files[file]))
      assert.deepEqual([await built('app/a/form.tsx'), await built('app/b/form.tsx')], [true, false])
      assert.equal(r.zod.compiled, 1)
      assert.deepEqual(r.zod.kept.map((k) => k.file), [path.join('app', 'b', 'form.tsx')])
      assert.match(r.zod.kept[0].reason, /zod stays through app\/b\/bell\.tsx, on the page app\/b\/page\.tsx/)
      assert.deepEqual([r.parse.compiled, r.parse.kept, r.failed], [1, [], []])
    } finally { await fs.rm(own, { recursive: true, force: true }) }
  })
  it('lists the zod schemas whose safeParse would be compiled, and why the rest would not', async () => {
    const own = await fs.mkdtemp(path.join(here, 'fixtures', 'scan-parse-'))
    try {
      await fs.writeFile(path.join(own, 'a.ts'), "import { z } from 'zod'\nconst good = z.strictObject({ email: z.email() })\nconst sent = z.object({ a: z.string() })\nconst wide = z.object({ a: z.union([z.string(), z.number()]) })\nexport const f = (d: unknown) => good.safeParse(d).success\nexport const g = (d: unknown) => sent.safeParse(d)\nexport const h = (d: unknown) => wide.safeParse(d).success\n")
      const r = await scanProject(own)
      assert.equal(r.parse.compiled, 1)
      assert.equal(r.parse.kept.length, 2)
      assert.ok(r.parse.kept.some((k) => k.file === 'a.ts' && k.line === '6' && /^sent\.safeParse\(\): what it returns is used in a way the build does not follow/.test(k.reason)), JSON.stringify(r.parse.kept))
      assert.ok(r.parse.kept.some((k) => k.line === '7' && /^wide\.safeParse\(\): a union is not carried for safeParse/.test(k.reason)), JSON.stringify(r.parse.kept))
      const text = render(r)
      assert.match(text, /safeParse: 1 of 3 zod schemas would be compiled at build time/)
      assert.match(text, / {2}a\.ts:7 {2}wide\.safeParse\(\): a union/)
    } finally { await fs.rm(own, { recursive: true, force: true }) }
  })
  it('reads each application of a repository by its own paths, installed or not', async () => {
    const own = await fs.mkdtemp(path.join(here, 'fixtures', 'scan-repository-'))
    try {
      const form = (from) => `'use client'\n${HEAD}import { schema } from '${from}'\nexport const r = zodResolver(schema)\n`
      const schema = (min) => `import { z } from 'zod'\nexport const schema = z.object({ name: z.string().min(${min}) })\n`
      const files = {
        'package.json': '{ "name": "repository", "private": true }',
        'apps/a/package.json': '{ "name": "a", "dependencies": { "@acme/forms": "workspace:*", "react-hook-form": "*", "next": "*" } }',
        'apps/a/tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }',
        'apps/a/src/features/schema.ts': schema(1),
        'apps/a/src/form.ts': form('@/features/schema'),
        // The same name in another application, by another folder.
        'apps/b/package.json': '{ "name": "b" }',
        'apps/b/tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./*"] } } }',
        'apps/b/form.ts': form('@/features/schema'),
        'apps/b/features/schema.ts': `import { z } from 'zod'\nexport const schema = z.object({ site: z.string().url().max(200) })\n`,
        // A name only another application has is not found.
        'apps/b/other.ts': form('@/features/none'),
        'apps/a/src/features/none.ts': schema(2),
        // A package of the repository that was not built.
        'packages/forms/package.json': '{ "name": "@acme/forms", "exports": { ".": { "import": "./dist/src/index.js" }, "./login": "./dist/login.js", "./up": "./dist/../../../apps/a/src/features/schema.js" } }',
        'packages/forms/src/index.ts': schema(3),
        'packages/forms/src/login.ts': schema(4),
        'apps/a/src/packed.ts': form('@acme/forms'),
        'apps/a/src/login.ts': form('@acme/forms/login'),
        'apps/a/src/up.ts': form('@acme/forms/up'),
        'apps/a/src/memo.tsx': `${HEAD}import { useMemo } from 'react'\nconst base = z.object({ a: z.string() })\nexport const F = (p: any) => { const schema = useMemo(() => base.superRefine((d, ctx) => { if (!p.state) ctx.addIssue({ code: 'custom', path: ['a'], message: 'x' }) }), [p.state]); return zodResolver(schema) }\n`,
      }
      for (const [name, text] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(own, name)), { recursive: true }); await fs.writeFile(path.join(own, name), text) }
      const r = await scanProject(own)
      const kept = Object.fromEntries(r.zod.kept.map((k) => [k.file.split(path.sep).join('/'), k.reason]))
      assert.deepEqual(Object.keys(kept).sort(), ['apps/a/src/memo.tsx', 'apps/a/src/up.ts', 'apps/b/form.ts', 'apps/b/other.ts'])
      assert.equal(r.zod.compiled, 3)
      assert.match(kept['apps/b/form.ts'], /site: a check other than refine/)
      assert.match(kept['apps/b/other.ts'], /`@\/features\/none` was not found among the project's files/)
      assert.match(kept['apps/a/src/up.ts'], /`@acme\/forms\/up` was not found/)
      assert.match(kept['apps/a/src/memo.tsx'], /what a call of `useMemo` from `react` returns, which the build does not run/)
      assert.ok(r.missing.includes('next'), 'a package the application names and Node cannot find')
      assert.match(render(r), /Not installed here: .*next.*Install the project's dependencies/)
      // The application's own folder gives the same answer for its files.
      assert.equal((await scanProject(path.join(own, 'apps', 'b'))).zod.compiled, 0)
    } finally { await fs.rm(own, { recursive: true, force: true }) }
  })
  it('says one cause once, with the files under it, and why createEnv() keeps zod', () => {
    const text = render({ files: 9, zod: { compiled: 0, kept: [] }, parse: { compiled: 0, kept: [] }, validators: { compiled: 0, kept: [] }, zodStays: [], envs: [{ file: 'env.mjs', line: '4', reason: 'createEnv(): because' }], missing: [], failed: Array.from({ length: 7 }, (_, i) => ({ file: `f${i}.ts`, error: 'two versions' })) })
    assert.match(text, / {2}env\.mjs:4 {2}createEnv\(\): because/)
    assert.equal(text.match(/two versions/g).length, 1)
    assert.match(text, /^7 files could not be read, so the counts below leave them out\. The reason is at the end\.\n/)
    assert.match(text, /7 files could not be read: two versions\n {4}f0\.ts[\s\S]*and 2 more/)
    assert.doesNotMatch(text, /Not installed/)
  })
  it('writes nothing', async () => {
    const before = (await fs.readdir(dir, { recursive: true })).sort()
    await scanProject(dir)
    assert.deepEqual((await fs.readdir(dir, { recursive: true })).sort(), before)
  })
  it('runs as a command, with --json', () => {
    const cli = path.join(here, '..', 'src', 'cli.js')
    const out = JSON.parse(execFileSync(process.execPath, [cli, 'scan', dir, '--json'], { encoding: 'utf8' }))
    assert.equal(out.zod.compiled, 1)
    assert.equal(out.zod.kept.length, 6)
    assert.match(execFileSync(process.execPath, [cli, '--help'], { encoding: 'utf8' }), /Usage: unplugin-ata scan/)
  })
})
