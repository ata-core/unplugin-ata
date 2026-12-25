// `unplugin-ata try`: what it reads out of two builds, and that it leaves the
// project as it was. The build here is a script that writes the manifests a
// Next.js build leaves; no Next.js runs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { compare, readBuild, render } from '../src/try.js'

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url))
const ZOD = 'inst._zod = {}; const a = "$ZodType";'
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-try-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d }
const put = (dir, files) => { for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text) } }
const rsc = (route, m) => `globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});globalThis.__RSC_MANIFEST[${JSON.stringify(route)}]=${JSON.stringify(m)};`
const BUILD = {
  'build-manifest.json': JSON.stringify({ rootMainFiles: ['static/chunks/main.js'], pages: { '/_app': ['static/chunks/app.js'], '/_error': ['static/chunks/gone.js'], '/old': ['static/chunks/old.js', 'static/x.css'] } }),
  'static/chunks/main.js': 'main()',
  'static/chunks/app.js': 'app()',
  'static/chunks/old.js': ZOD,
  'static/chunks/[id].js': 'form()',
  'static/chunks/shared.js': ZOD,
  'server/app/[id]/page_client-reference-manifest.js': rsc('/[id]/page', { entryJSFiles: { a: ['static/chunks/%5Bid%5D.js'] }, clientModules: { x: { chunks: ['12', '/_next/static/chunks/shared.js', '/_next/static/chunks/main.js'] } } }),
  'server/app/page_client-reference-manifest.js': rsc('/page', { entryJSFiles: {}, clientModules: {} }),
}
const size = (...names) => names.reduce((s, n) => s + gzipSync(BUILD['static/chunks/' + n]).length, 0)

test('a page is what Next.js loads for it, each chunk once', (t) => {
  const dir = tmp(t); put(dir, BUILD)
  assert.deepEqual(readBuild(dir), {
    '/old': { gzip: size('app.js', 'old.js'), zod: true },
    '/[id]': { gzip: size('main.js', '[id].js', 'shared.js'), zod: true },
    '/': { gzip: size('main.js'), zod: false },
  })
})

test('zod 3 is seen, and a word that only looks like zod is not', (t) => {
  for (const [text, zod] of [['x({typeName:"ZodString"})', true], ["b='ZodString'", true], ['a._zodiac = 1', false], ['"my zod form"', false]]) {
    const dir = tmp(t); put(dir, { ...BUILD, 'static/chunks/main.js': text })
    assert.equal(readBuild(dir)['/'].zod, zod, text)
  }
})

test('a manifest of another form gives no figure', (t) => {
  for (const files of [
    { 'build-manifest.json': '{}' },
    { 'build-manifest.json': '{"pages":{}}', 'server/app/page_client-reference-manifest.js': 'export {}' },
    { 'server/app/page_client-reference-manifest.js': rsc('/page', { modules: {} }) },
    { 'server/app/page_client-reference-manifest.js': rsc('/page', { entryJSFiles: { a: ['static/chunks/nowhere.js'] }, clientModules: {} }) },
    { 'server/app/page_client-reference-manifest.js': rsc('/page', { entryJSFiles: { a: ['../../../etc/x.js'] }, clientModules: {} }) },
    { 'server/app/page_client-reference-manifest.js': rsc('/page', { entryJSFiles: { a: [{ path: 'static/chunks/main.js' }] }, clientModules: {} }) },
  ]) {
    const dir = tmp(t); put(dir, { ...BUILD, ...files })
    assert.throws(() => readBuild(dir), /not in the form this version knows/, JSON.stringify(files))
  }
})

test('the comparison counts what changed and says where zod was not found', () => {
  const p = (gzip, zod) => ({ gzip, zod })
  const r = compare({ '/a': p(90000, true), '/b': p(5000, true), '/c': p(1000, false) }, { '/a': p(20000, false), '/b': p(5400, true), '/c': p(1000, false) })
  assert.deepEqual([r.pages, r.zod, r.mean, r.grew], [3, [2, 1], [32000, 8800], 1])
  const text = render(r, { zod: { kept: [{ file: 'b.tsx', line: 3, reason: 'zodResolver(b): a reason' }] }, parse: { kept: [{ file: 's.ts', line: 1, reason: 'x' }] } })
  for (const s of ['Pages that load zod: 2 without the plugin, 1 with it, of 3.', '1 page grew', '/a  90,000 to 20,000 B, zod gone', '/b  5,000 to 5,400 B, zod stays', 'b.tsx:3  zodResolver(b): a reason', '1 safeParse() call is left to zod too']) assert.ok(text.includes(s), s + '\n' + text)
  assert.match(render(compare({ '/a': p(1, false) }, { '/a': p(1, false) })), /No page of the 1 was found to load zod/)
  assert.throws(() => compare({ '/a': p(1, true) }, { '/b': p(1, true) }), /same pages/)
})

// A build that writes the above to the folder withAta gives, zod out of it with
// the plugin, and tsconfig.json as Next.js does for a folder it has not seen.
const project = (t, build = '') => {
  const dir = tmp(t)
  put(dir, {
    'package.json': '{"name":"t","type":"module","scripts":{"build":"node build.mjs"}}',
    'tsconfig.json': '{ "include": ["a"] }\n',
    'next.config.mjs': `import withAta from '@ata-project/unplugin/next'\nexport default withAta({ distDir: 'mine' })\n`,
    'build.mjs': `import fs from 'node:fs'\nimport path from 'node:path'\nimport withAta from ${JSON.stringify(new URL('../src/next.js', import.meta.url).href)}
const config = withAta({ distDir: 'mine', own: 1 })
fs.writeFileSync('tsconfig.json', '{}'); fs.writeFileSync('next-env.d.ts', '')
fs.appendFileSync('ran.txt', process.env.ATA_TRY + ' ' + (typeof config.webpack) + ' ' + config.own + '\\n')
const files = ${JSON.stringify(BUILD)}
if (process.env.ATA_TRY === 'on') files['static/chunks/shared.js'] = 'check()'
${build}
for (const [f, text] of Object.entries(files)) { const p = path.join(config.distDir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text) }
`,
  })
  return dir
}
const run = (cwd, ...args) => spawnSync(process.execPath, [CLI, 'try', ...args], { cwd, encoding: 'utf8' })

test('two builds, the plugin off in the first, and the project as it was', (t) => {
  const dir = project(t)
  const r = run(dir, '--json')
  assert.equal(r.status, 0, r.stderr)
  const got = JSON.parse(r.stdout)
  assert.deepEqual([got.pages, got.zod], [3, [2, 1]])
  assert.equal(fs.readFileSync(path.join(dir, 'ran.txt'), 'utf8'), 'off undefined 1\non function 1\n')
  assert.equal(fs.readFileSync(path.join(dir, 'tsconfig.json'), 'utf8'), '{ "include": ["a"] }\n')
  for (const f of ['.next', 'next-env.d.ts', 'mine']) assert.ok(!fs.existsSync(path.join(dir, f)), f)
})

test('--keep leaves the builds, and a build of the project is not touched', (t) => {
  const dir = project(t); put(dir, { '.next/BUILD_ID': 'theirs' })
  assert.equal(run(dir).status, 0)
  assert.deepEqual(fs.readdirSync(path.join(dir, '.next')), ['BUILD_ID'])
  assert.equal(run(dir, '--keep', '--', 'node', 'build.mjs').status, 0)
  const own = fs.readdirSync(path.join(dir, '.next')).find((n) => n.startsWith('ata-try-'))
  assert.deepEqual(fs.readdirSync(path.join(dir, '.next', own)).sort(), ['off', 'off.log', 'on', 'on.log'])
})

test('a build that fails or goes elsewhere gives no figure and names its output', (t) => {
  for (const [build, said] of [["console.log('why it failed'); process.exit(3)", /failed \(exit 3\); its output is in (\S+)/], ["config.distDir = 'elsewhere'", /not measured: the build did not write to/]]) {
    const dir = project(t, build), r = run(dir)
    assert.equal(r.status, 1); assert.equal(r.stdout, ''); assert.match(r.stderr, said)
    assert.equal(fs.readFileSync(path.join(dir, 'tsconfig.json'), 'utf8'), '{ "include": ["a"] }\n')
    if (/failed/.test(r.stderr)) assert.match(fs.readFileSync(path.join(dir, said.exec(r.stderr)[1]), 'utf8'), /why it failed/)
  }
})

test('the stop of Next.js for a coding agent is passed once, and said', (t) => {
  const stop = (again) => `const seen = path.join(config.distDir, 'cache', 'next-agentic-upgrade-retries')
if (!fs.existsSync(seen) || ${again}) { fs.mkdirSync(seen, { recursive: true }); console.log('upgrade'); process.exit(1) }`
  const dir = project(t, stop(false)), r = run(dir)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr.match(/recommend an upgrade/g).length, 2)
  assert.equal(fs.readFileSync(path.join(dir, 'ran.txt'), 'utf8').split('\n').length - 1, 4)
  const never = project(t, stop(true)), n = run(never)
  assert.equal(n.status, 1); assert.match(n.stderr, /failed \(exit 1\)/)
  assert.equal(fs.readFileSync(path.join(never, 'ran.txt'), 'utf8').split('\n').length - 1, 2)
})

test('a project without the plugin, or of another kind, is told so and not built', (t) => {
  const plain = project(t); put(plain, { 'next.config.mjs': 'export default {}\n' })
  const other = tmp(t); put(other, { 'package.json': '{"name":"t"}' })
  for (const [dir, said] of [[plain, /does not use the plugin yet[\s\S]*withAta/], [other, /no next\.config file/]]) {
    const r = run(dir)
    assert.equal(r.status, 1); assert.match(r.stderr, said); assert.ok(!fs.existsSync(path.join(dir, 'ran.txt'))); assert.ok(!fs.existsSync(path.join(dir, '.next')))
  }
  for (const args of [['--kep'], ['.', 'src'], ['--']]) assert.equal(run(plain, ...args).status, 1, args.join(' '))
})
