// A copy of ata-validator the plugin does not rewrite for: one whose root
// import a browser build takes is still the 1.x entry, and one without the
// 2.0 plugin core or browser entry (every 1.x release). The pieces of the
// 2.0 browser entry are test/web-entry.test.js's. ATA_V2_TEST names a 2.0
// checkout, which is copied into the fixture's node_modules (a symlink takes
// the package out of node_modules for Vite, which then treats it as
// application source).

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

import { featureCoreFor } from '../src/feature-core.js'
import { webEntryFor } from '../src/web-entry.js'
import esbuildPlugin from '../src/esbuild.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const V2 = process.env.ATA_V2_TEST || null
const needsV2 = V2 && fs.existsSync(path.join(V2, 'index.v2.core.mjs')) ? false : 'set ATA_V2_TEST to an ata-validator checkout with ./v2/plugin-core'

// The files of the package as a project installs them, from a checkout or
// from a packed copy. With `rootV2` the root export a browser build takes
// is the 2.0 browser entry, as it is from 2.0.0; without it, the 1.x entry,
// as on the branches before the release, which the plugin does not rewrite.
function copyAta(dest, rootV2 = true) {
  fs.mkdirSync(dest, { recursive: true })
  for (const e of fs.readdirSync(V2, { withFileTypes: true })) {
    if (e.isDirectory() ? !['lib', 'bin', 'features'].includes(e.name) : !/^(package\.json|.*\.(m?js|cjs|d\.ts))$/.test(e.name)) continue
    fs.cpSync(path.join(V2, e.name), path.join(dest, e.name), { recursive: true })
  }
  const pj = path.join(dest, 'package.json')
  const pkg = JSON.parse(fs.readFileSync(pj, 'utf8'))
  pkg.exports['.'].browser = rootV2 ? { import: './index.v2.browser.mjs', require: pkg.exports['.'].browser.require } : { import: './index.browser.mjs', require: './index.js' }
  fs.writeFileSync(pj, JSON.stringify(pkg, null, 2))
}

const SCHEMA = { type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' }, tags: { type: 'array', items: { type: 'string' }, uniqueItems: true }, site: { type: 'string', format: 'uri' } } }
const KEPT = (schema, opts) => `import { Validator } from 'ata-validator'
const schema = ${JSON.stringify(schema)}
const v = new Validator(schema, ${opts})
export const check = (d) => v.validate(d)
`

describe('an ata-validator whose root is still 1.x', { skip: needsV2 }, () => {
  it('has the plugin core and is left as it is', async () => {
    const root = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-core-root1x-'))
    try {
      copyAta(path.join(root, 'node_modules', 'ata-validator'), false)
      assert.ok(JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'ata-validator', 'package.json'), 'utf8')).exports['./v2/plugin-core'])
      const f = path.join(root, 'b.js')
      assert.equal(await featureCoreFor(f), null)
      fs.writeFileSync(f, KEPT(SCHEMA, "{ abortEarly: false, formats: { color: (s) => s[0] === '#' } }"))
      const { build } = await import('esbuild')
      const out = async (features) => (await build({ entryPoints: [f], absWorkingDir: root, bundle: true, format: 'esm', platform: 'browser', outdir: root + '-out', write: false, logLevel: 'silent', plugins: [esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false, features })] })).outputFiles.map((o) => o.text).join('\n')
      const on = await out(undefined)
      assert.equal(on, await out(false))
      assert.doesNotMatch(on, /plugin-core|validator-small/)
    } finally { await fsp.rm(root, { recursive: true, force: true }) }
  })
})

describe('an ata-validator without the 2.0 core', () => {
  it('is left as it is: the same bundle with the option on and off', async () => {
    // The fixture resolves a copy of this package's own ata-validator. A 1.x
    // release has no core; a 2.0 one is given the exports of 1.x here, without
    // ./v2/plugin-core, which is what the plugin reads.
    const root = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-core1x-'))
    try {
      const own = path.dirname(createRequire(import.meta.url).resolve('ata-validator/package.json'))
      const dest = path.join(root, 'node_modules', 'ata-validator')
      fs.mkdirSync(dest, { recursive: true })
      fs.cpSync(own, dest, { recursive: true, dereference: true })
      const pkg = JSON.parse(fs.readFileSync(path.join(dest, 'package.json'), 'utf8'))
      delete pkg.exports['./v2/plugin-core']
      // and the root a browser build takes is the 1.x entry, as in a 1.x
      // release: no 2.0 browser entry to register pieces on either.
      if (pkg.exports['.'].browser) pkg.exports['.'].browser = { import: './index.browser.mjs', require: './index.js' }
      fs.writeFileSync(path.join(dest, 'package.json'), JSON.stringify(pkg, null, 2))
      const f = path.join(root, 'b.js')
      assert.equal(await featureCoreFor(f), null)
      assert.equal(webEntryFor(f), null)
      fs.writeFileSync(f, KEPT(SCHEMA, "{ abortEarly: false, formats: { color: (s) => s[0] === '#' } }"))
      fs.writeFileSync(path.join(root, 'r.js'), "import { ataResolver } from '@hookform/resolvers/ata-validator'\nexport const r = ataResolver({ type: 'object', properties: { e: { type: 'string', format: 'email' } } }, { formats: { x: (s) => true } })\n")
      const { build } = await import('esbuild')
      const out = async (features) => (await build({ entryPoints: [f, path.join(root, 'r.js')], absWorkingDir: root, bundle: true, format: 'esm', platform: 'browser', outdir: root + '-out', write: false, logLevel: 'silent', plugins: [esbuildPlugin({ schemas: 'none/*.json', verify: false, report: false, features })] })).outputFiles.map((o) => o.text).join('\n')
      const on = await out(undefined)
      assert.equal(on, await out(false))
      assert.doesNotMatch(on, /plugin-core|validator-small/)
    } finally { await fsp.rm(root, { recursive: true, force: true }) }
  })
})

// The copy installed beside the plugin, where its root is the 2.0 browser
// entry: the build asks it which options its Validator refuses by name. The
// answer is whether the copy's featuresFor() throws for the key, never what
// its message says.
const INSTALLED = path.join(here, '..', 'node_modules', 'ata-validator')
const installedPkg = JSON.parse(fs.readFileSync(path.join(INSTALLED, 'package.json'), 'utf8'))
const installedV2 = ((n) => { while (n && typeof n === 'object') n = n.browser ?? n.import ?? n.default; return n })(installedPkg.exports && installedPkg.exports['.']) === './index.v2.browser.mjs'
describe('the installed 2.0 ata-validator', { skip: installedV2 ? false : `the installed ata-validator ${installedPkg.version} has no 2.0 browser entry at its root` }, () => {
  it('has a plugin core, and refuses exactly the options its Validator does not know', async () => {
    const core = await featureCoreFor(path.join(here, 'probe.js'))
    assert.ok(core, 'featureCoreFor() answers for the installed copy')
    assert.equal(core.version, installedPkg.version)
    for (const k of ['coerceTypes', 'removeAdditional', 'useDefaults', 'richErrors', 'verbose', 'abortEarly', 'schemas', 'baseURI', 'assertFormat', 'formats']) assert.equal(core.refuses(k), false, k)
    for (const k of ['engine', 'strictSchema', 'bogus', 'allErrors']) assert.equal(core.refuses(k), true, k)
  })
})
