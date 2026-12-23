// A package of the same repository that uses zod and does not depend on
// ata-validator: with a package manager that keeps each package to its own
// dependencies (pnpm), what the build writes into its files is found through
// the application, not from the package.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { resolvedAta, ataSpecifier } from '../src/feature-core.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const installed = path.join(here, '..', 'node_modules')
const SHARED = `import { z } from 'zod'
const part = z.object({ type: z.literal('text'), text: z.string().min(2), tags: z.array(z.string()).optional() })
export const isPart = (v: unknown) => part.safeParse(v).success
export const issuesOf = (v: unknown) => { const r = part.safeParse(v); return r.success ? [] : r.error.issues.map((i) => i.path.join('.') + ': ' + i.message) }
`

describe('a linked package without ata-validator of its own', () => {
  let repo; let app; let file; let entry
  before(() => {
    // Outside this repository, whose node_modules would be found from anywhere in it.
    repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ata-linked-')))
    const write = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f }
    const link = (to, at) => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.symlinkSync(to, at, 'junction') }
    app = path.join(repo, 'apps', 'web')
    const shared = path.join(repo, 'packages', 'shared')
    write(path.join(shared, 'package.json'), JSON.stringify({ name: '@acme/shared', type: 'module', exports: './src/index.ts' }))
    file = write(path.join(shared, 'src', 'index.ts'), SHARED)
    link(path.join(installed, 'zod'), path.join(shared, 'node_modules', 'zod'))
    write(path.join(app, 'package.json'), JSON.stringify({ name: 'web', type: 'module' }))
    entry = write(path.join(app, 'main.ts'), `export { isPart, issuesOf } from '@acme/shared'\n`)
    link(path.join(installed, 'ata-validator'), path.join(app, 'node_modules', 'ata-validator'))
    link(shared, path.join(app, 'node_modules', '@acme', 'shared'))
  })
  after(() => { if (repo) fs.rmSync(repo, { recursive: true, force: true }) })

  const check = async (out) => {
    const text = fs.readFileSync(out, 'utf8')
    assert.doesNotMatch(text, /\$ZodType/)
    const m = await import(pathToFileURL(out).href)
    assert.equal(m.isPart({ type: 'text', text: 'ab' }), true)
    assert.equal(m.isPart({ type: 'text', text: 'a' }), false)
    assert.deepEqual(m.issuesOf({ type: 'text', text: 'ab', tags: [1] }), ['tags.0: Invalid input: expected string, received number'])
  }
  const dist = (name) => path.join(app, 'dist', name)

  it('has none to find', () => {
    assert.equal(resolvedAta(file), null)
    assert.notEqual(resolvedAta(entry), null)
  })
  it('keeps the name where the file finds the package, and where there is no file', () => {
    assert.equal(ataSpecifier('ata-validator/kernels', entry), 'ata-validator/kernels')
    assert.equal(ataSpecifier('ata-validator/kernels', path.join(repo, 'packages', 'shared', 'virtual.ts')), 'ata-validator/kernels')
    const spec = ataSpecifier('ata-validator/kernels', file)
    assert.match(spec, /^\.\.?\/.*\.mjs$/)
    assert.ok(fs.existsSync(path.resolve(path.dirname(file), spec)))
  })
  it('builds with esbuild', async () => {
    const { build } = await import('esbuild')
    const plugin = (await import('../src/esbuild.js')).default
    await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: dist('esbuild.mjs'), logLevel: 'silent', absWorkingDir: app, plugins: [plugin({ root: app, report: false })] })
    await check(dist('esbuild.mjs'))
  })
  it('builds with Vite', async () => {
    const { build } = await import('vite')
    const plugin = (await import('../src/vite.js')).default
    await build({ root: app, configFile: false, logLevel: 'silent', plugins: [plugin({ report: false })], build: { outDir: 'dist/vite', minify: false, lib: { entry, formats: ['es'], fileName: () => 'vite.mjs' } } })
    await check(path.join(app, 'dist', 'vite', 'vite.mjs'))
  })
  it('builds with webpack', async () => {
    const webpack = (await import('webpack')).default
    const plugin = (await import('../src/webpack.js')).default
    // No TypeScript loader: the plugin runs before one, so the types go first.
    fs.writeFileSync(file, SHARED.replace(/: unknown/g, ''))
    try {
      const stats = await new Promise((resolve, reject) => webpack({ mode: 'production', context: app, target: 'web', entry, resolve: { extensions: ['.ts', '.js', '.mjs'] }, module: { rules: [{ test: /\.ts$/, type: 'javascript/esm' }] }, experiments: { outputModule: true }, output: { path: path.join(app, 'dist', 'webpack'), filename: 'webpack.mjs', library: { type: 'module' } }, plugins: [plugin({ root: app, report: false })] }, (e, s) => e ? reject(e) : resolve(s)))
      assert.equal(stats.hasErrors(), false, stats.toString({ all: false, errors: true }))
      await check(path.join(app, 'dist', 'webpack', 'webpack.mjs'))
    } finally { fs.writeFileSync(file, SHARED) }
  })
})
