// The build's scan reads the project's sources, not what an earlier build
// wrote. A bundle of an earlier build in a folder of the project (dist-lib,
// a library build beside the app's dist) carries zod's own code, whose
// `config(...)` reads as the application configuring zod's messages: every
// zodResolver call was then left as written, with no line in the report.
// Where the build does leave a call as written for a configured zod, the
// report says so and names the file.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import esbuildPlugin from '../src/esbuild.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const FORM = "import { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\nconst schema = z.object({ name: z.string().min(2), email: z.email() })\nexport const resolver = zodResolver(schema)\n"
// What a library build of the page leaves behind when zod stays in it:
// zod's locale module under the path comment Vite 8 writes before each
// module, and zod's own config().
const BUNDLE = "// node_modules/zod/v4/locales/en.js\nvar en = () => ({ localeError: () => '' });\n// node_modules/zod/v4/core/core.js\nconst globalConfig = {};\nfunction config(newConfig) { if (newConfig) Object.assign(globalConfig, newConfig); return globalConfig }\nconfig(en());\nexport { config };\n"

let dir
let n = 0
before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'tmp-scan-out-')) })
after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })

async function build (files, outdir = 'out-now') {
  const esbuild = await import('esbuild')
  const root = path.join(dir, 'p' + n++)
  for (const [name, text] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true }); await fs.writeFile(path.join(root, name), text) }
  const log = []
  const logger = { info: (m) => log.push(m), warn: (m) => log.push(m) }
  await esbuild.build({ absWorkingDir: root, entryPoints: ['src/form.js'], bundle: true, format: 'esm', platform: 'browser', write: false, outdir: path.join(root, outdir), logLevel: 'silent', external: ['react'], plugins: [esbuildPlugin({ verify: false, logger, root, schemas: 'none/*.json' })] })
  return log
}

describe('the scan and earlier build output', () => {
  for (const out of ['dist-lib', 'dist-esm', 'build-prod', 'out', 'lib-dist']) {
    it(`a bundle left in ${out}/ does not stop zodResolver from compiling`, async () => {
      const log = await build({ 'src/form.js': FORM, [`${out}/zod.js`]: BUNDLE })
      assert.ok(log.some((l) => /zodResolver: 1 of 1 call compiled at build time/.test(l)), log.join('\n'))
    })
  }

  // A route folder below the top whose name ends like output is read.
  it('a form under src/sign-out/ is still scanned, and its zod configuration counts', async () => {
    const log = await build({ 'src/form.js': FORM, 'src/sign-out/setup.js': "import { z } from 'zod'\nz.config(z.locales.de())\n" })
    assert.ok(log.some((l) => /src\/sign-out\/setup\.js/.test(l)), log.join('\n'))
  })

  // A minified bundle has no path comments; the folder the bundler writes
  // into is left out by its name in the bundler's options.
  it('a bundle in the folder the bundler writes into, whatever its name, is not read', async () => {
    const log = await build({ 'src/form.js': FORM, 'site-js/zod.js': 'var zod={};zod.config(en());' }, 'site-js')
    assert.ok(log.some((l) => /zodResolver: 1 of 1 call compiled at build time/.test(l)), log.join('\n'))
  })

  it('a zod the application configures leaves the call as written, and the report names the file', async () => {
    const log = await build({ 'src/form.js': FORM, 'src/setup.js': "import { z } from 'zod'\nz.config(z.locales.de())\n" })
    assert.ok(!log.some((l) => /zodResolver: 1 of 1 call compiled/.test(l)), log.join('\n'))
    assert.ok(log.some((l) => /src\/setup\.js/.test(l) && /zod/.test(l)), log.join('\n'))
    assert.ok(log.some((l) => /src\/form\.js:4/.test(l)), 'the call is named with its line\n' + log.join('\n'))
  })
})
