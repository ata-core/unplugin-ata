// The plugin compiles with the ata-validator it loaded, and the module it
// writes runs on the ata-validator the page's file resolves, the copy the
// bundler puts in the bundle. Where the two state different versions the
// build stops (src/feature-core.js ataMismatch): one version's compiled
// module on another version's runtime is a difference nothing else reports.
//
// Each fixture gets a copy of this package's own ata-validator in its
// node_modules, as a project installs it, with the version in its
// package.json as the case needs it.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import { __internal } from '../src/core.js'
import { ataMismatch, resolvedAta } from '../src/feature-core.js'
import esbuildPlugin from '../src/esbuild.js'
import rollupPlugin from '../src/rollup.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const OWN = path.dirname(createRequire(import.meta.url).resolve('ata-validator/package.json'))
const OWN_VERSION = JSON.parse(fs.readFileSync(path.join(OWN, 'package.json'), 'utf8')).version
const OTHER = '0.0.1'

const PAGE = `import { Validator } from 'ata-validator'
const v = new Validator({ type: 'object', required: ['id'], properties: { id: { type: 'integer' } } })
export const check = (d) => v.validate(d)
`
// A file the build has nothing to rewrite in: the validator's schema is not
// known until run time.
const UNREAD = `import { Validator } from 'ata-validator'
export const make = (schema) => new Validator(schema)
`

let root
before(async () => { root = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-mismatch-')) })
after(async () => { if (root) await fsp.rm(root, { recursive: true, force: true }) })

// A project folder whose node_modules hold a copy of ata-validator that says
// `version`.
function project(name, version) {
  const dir = path.join(root, name)
  const dest = path.join(dir, 'node_modules', 'ata-validator')
  fs.mkdirSync(dest, { recursive: true })
  fs.cpSync(OWN, dest, { recursive: true, dereference: true })
  const pj = path.join(dest, 'package.json')
  const pkg = JSON.parse(fs.readFileSync(pj, 'utf8'))
  pkg.version = version
  fs.writeFileSync(pj, JSON.stringify(pkg, null, 2))
  return dir
}

async function esbuildOf(dir, src) {
  const f = path.join(dir, 'page.js')
  fs.writeFileSync(f, src)
  const { build } = await import('esbuild')
  return build({ entryPoints: [f], absWorkingDir: dir, bundle: true, format: 'esm', platform: 'browser', write: false, logLevel: 'silent', plugins: [esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false })] })
}

describe('the ata-validator the plugin compiles with and the one the page resolves', () => {
  it('the same version: the build finishes, and the validator is compiled away', async () => {
    const dir = project('same', OWN_VERSION)
    const out = await esbuildOf(dir, PAGE)
    const text = out.outputFiles.map((o) => o.text).join('\n')
    assert.doesNotMatch(text, /new Validator\(/, 'the validator was compiled away')
  })

  it('another version: the esbuild build stops, naming both versions and both folders', async () => {
    const dir = project('other-esbuild', OTHER)
    await assert.rejects(esbuildOf(dir, PAGE), (e) => {
      const m = String(e && e.message)
      assert.match(m, /\[unplugin-ata\]/)
      assert.ok(m.includes(`resolves ata-validator ${OTHER} at ${fs.realpathSync(path.join(dir, 'node_modules', 'ata-validator'))}`), m)
      assert.ok(m.includes(`compiles with ata-validator ${OWN_VERSION} at ${OWN}`), m)
      return true
    })
  })

  it('another version: the Rollup build stops with the same message', async () => {
    const dir = project('other-rollup', OTHER)
    const f = path.join(dir, 'page.js')
    fs.writeFileSync(f, PAGE)
    const { rollup } = await import('rollup')
    await assert.rejects(rollup({ input: f, external: [/^ata-validator/], onwarn() {}, plugins: [rollupPlugin({ schemas: 'none/*.json', verify: false, report: false })] }), (e) => {
      assert.ok(String(e && e.message).includes(`resolves ata-validator ${OTHER}`), String(e && e.message))
      return true
    })
  })

  it('another version, and a file the build leaves as written: nothing was compiled, so the build finishes', async () => {
    const dir = project('other-unread', OTHER)
    const out = await esbuildOf(dir, UNREAD)
    assert.match(out.outputFiles.map((o) => o.text).join('\n'), /new [A-Za-z_$][\w$]*\(schema\)/)
  })

  it('ataMismatch: null for the same version and for an api without a version, a message otherwise', async () => {
    const api = await __internal.loadAta()
    assert.equal(api.ataVersion, OWN_VERSION)
    const same = path.join(project('unit-same', OWN_VERSION), 'a.js')
    const other = path.join(project('unit-other', OTHER), 'a.js')
    assert.equal(resolvedAta(other).version, OTHER)
    assert.equal(ataMismatch(same, api), null)
    assert.match(ataMismatch(other, api), /resolves ata-validator 0\.0\.1/)
    assert.equal(ataMismatch(other, { ...api, ataVersion: null }), null)
    assert.equal(ataMismatch(other, { ...api, ataVersion: OTHER }), null)
    // A prerelease of the same number is another version.
    assert.match(ataMismatch(other, { ...api, ataVersion: OTHER + '-rc.1' }), /compiles with ata-validator 0\.0\.1-rc\.1/)
  })
})
