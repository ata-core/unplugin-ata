// The build-start probe for ata-validator's build options (formats as calls
// to the caller's functions, schemas, assertFormat; build.compiledBuildOptions).
// An ata-validator without them keeps every call that passes one on the
// runtime, and the build says so once at its start, naming the copy it
// resolved and the version that has them, and again in the report beside each
// call. A copy with them gets no warning: ATA_V2_TEST names a checkout of the
// 2.0 core, and the plugin is run in a child process with that checkout as its
// ata-validator. Without ATA_V2_TEST that half is skipped.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { unpluginFactory } from '../src/index.js'
import { __internal } from '../src/core.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const pluginRoot = path.join(here, '..')
const V2 = process.env.ATA_V2_TEST || null
const needsV2 = V2 && fs.existsSync(path.join(V2, 'build.js')) ? false : 'set ATA_V2_TEST to an ata-validator checkout with compiledBuildOptions'

const FILE = `import { Validator } from 'ata-validator'
const v = new Validator({ type: 'object', properties: { tint: { type: 'string', format: 'color' } } }, { formats: { color: (s) => /^#[0-9a-f]{6}$/i.test(s) } })
export const ok = (d) => v.isValidObject(d)
`

// buildStart, one transform and buildEnd, as a bundler drives them; every
// line the plugin logs.
const RUN = `
const [plugin, file] = process.argv.slice(1)
const { unpluginFactory } = await import(plugin)
const fs = await import('node:fs')
const lines = []
const logger = { info: (m) => lines.push(m), warn: (m) => lines.push(m) }
const hooks = unpluginFactory({ root: process.cwd(), verify: false, report: true, logger })
await hooks.buildStart.call({})
await hooks.transform.call({}, fs.readFileSync(file, 'utf8'), file)
await hooks.buildEnd.call({})
process.stdout.write(JSON.stringify(lines))
`

let dir
before(async () => { dir = await fsp.mkdtemp(path.join(here, 'fixtures', 'tmp-probe-')) })
after(async () => { if (dir) await fsp.rm(dir, { recursive: true, force: true }) })

async function drive () {
  const root = await fsp.mkdtemp(path.join(dir, 'b-'))
  const file = path.join(root, 'page.js')
  await fsp.writeFile(file, FILE)
  const lines = []
  const logger = { info: (m) => lines.push(m), warn: (m) => lines.push(m) }
  const hooks = unpluginFactory({ root, verify: false, report: true, logger })
  await hooks.buildStart.call({})
  await hooks.transform.call({}, FILE, file)
  await hooks.buildEnd.call({})
  return lines
}

describe('the build options probe', () => {
  it('warns once at build start where the resolved ata-validator has no build options, and the report says why the call stays', async (t) => {
    const api = await __internal.loadAta()
    if (Array.isArray(api.compiledBuildOptions) && api.compiledBuildOptions.length === 3) { t.skip('the installed ata-validator has the build options'); return }
    const lines = await drive()
    const warnings = lines.filter((l) => /cannot write .* into a compiled module/.test(l))
    assert.equal(warnings.length, 1, lines.join('\n'))
    assert.ok(warnings[0].includes(`ata-validator ${api.ataVersion} at ${api.ataDir} `), warnings[0])
    assert.ok(warnings[0].includes(`That needs ata-validator ${__internal.BUILD_OPTIONS_MIN} or later.`), warnings[0])
    assert.doesNotMatch(warnings[0], /—/)
    const kept = lines.filter((l) => /kept on the runtime: .*page\.js:2 /.test(l))
    assert.equal(kept.length, 1, lines.join('\n'))
    assert.ok(kept[0].includes(`the formats option is written into a compiled module only from ata-validator ${__internal.BUILD_OPTIONS_MIN} on, and this build resolves ${api.ataVersion}`), kept[0])
    // A second build of the same plugin does not repeat it.
    const hooksLines = []
    const hooks = unpluginFactory({ root: dir, verify: false, logger: { info: (m) => hooksLines.push(m), warn: (m) => hooksLines.push(m) } })
    await hooks.buildStart.call({}); await hooks.buildStart.call({})
    assert.equal(hooksLines.filter((l) => /cannot write .* into a compiled module/.test(l)).length, 1)
  })

  it('names what is missing, and is quiet for a copy that has all three or none of compile-away', () => {
    const base = { compiledModuleFor: () => '', ataVersion: '1.2.3', ataDir: '/x/ata-validator' }
    assert.equal(__internal.buildOptionsWarning({ ...base, compiledBuildOptions: ['assertFormat', 'formats', 'schemas'] }), null)
    assert.equal(__internal.buildOptionsWarning({ compiledModuleFor: null, compiledBuildOptions: [] }), null)
    assert.match(__internal.buildOptionsWarning({ ...base, compiledBuildOptions: ['formats'] }), /^\[unplugin-ata\] ata-validator 1\.2\.3 at \/x\/ata-validator cannot write assertFormat, schemas into a compiled module, so a validator that passes them stays on the runtime\. That needs ata-validator \S+ or later\.$/)
  })

  it('does not warn where the resolved ata-validator is the 2.0 core', { skip: needsV2 }, async () => {
    // The plugin's own files, with node_modules where every package is the
    // plugin's except ata-validator, which is the checkout.
    const copy = await fsp.mkdtemp(path.join(dir, 'plugin-'))
    fs.cpSync(path.join(pluginRoot, 'src'), path.join(copy, 'src'), { recursive: true })
    fs.copyFileSync(path.join(pluginRoot, 'package.json'), path.join(copy, 'package.json'))
    const nm = path.join(copy, 'node_modules')
    fs.mkdirSync(nm)
    for (const e of fs.readdirSync(path.join(pluginRoot, 'node_modules'))) {
      if (e === 'ata-validator' || e === '.bin') continue
      fs.symlinkSync(path.join(pluginRoot, 'node_modules', e), path.join(nm, e))
    }
    fs.symlinkSync(path.resolve(V2), path.join(nm, 'ata-validator'), 'dir')
    const root = await fsp.mkdtemp(path.join(dir, 'b-'))
    const file = path.join(root, 'page.js')
    await fsp.writeFile(file, FILE)
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', RUN, path.join(copy, 'src', 'index.js'), file], { cwd: root, encoding: 'utf8', env: { ...process.env, ATA_NO_NATIVE: '1' } })
    const lines = JSON.parse(out)
    assert.ok(lines.length > 0)
    assert.equal(lines.filter((l) => /cannot write .* into a compiled module/.test(l)).length, 0, lines.join('\n'))
    assert.equal(lines.filter((l) => /only from ata-validator/.test(l)).length, 0, lines.join('\n'))
    assert.ok(lines.some((l) => /compileAway: 1 validator compiled at build time/.test(l)), lines.join('\n'))
  })
})
