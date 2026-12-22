// The `zod` option writes a schema of zod, valibot or TypeBox as JSON Schema,
// whose length keywords count characters. valibot, TypeBox and zod up to 4.4
// count code units, so an emoji is two: the page has to count as they do.
// ZOD_AT names a file that finds another copy of zod.
import { it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import * as v from 'valibot'
import { Value } from '@sinclair/typebox/value'
import unplugin from '../src/esbuild.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const from = process.env.ZOD_AT || fileURLToPath(import.meta.url)
const zodAt = path.dirname(createRequire(from).resolve('zod/package.json'))
let dir
before(async () => { dir = await fs.mkdtemp(path.join(here, 'fixtures', 'text-length-')) })
after(async () => { await fs.rm(dir, { recursive: true, force: true }) })

const TEXTS = ['', 'a', 'ab', 'abcd', 'abcde', '😀', '😀😀', '😀😀😀', '😀😀😀😀😀', 'ab👋👋', '\ud83d', '\ud83d\ud83d\ud83d', 'a\ude00b', '\n\n\n', '_____', 1, null]
const CASES = {
  zod: [`import { z } from 'zod'\nexport const s = z.object({ a: z.string().min(2).max(4), b: z.string().length(3).optional(), c: z.string().min(1).nullable(), d: z.array(z.string().max(4).regex(/^\\D*$/u)).min(1).max(2) })\n`, (m) => (d) => m.s.safeParse(d).success],
  valibot: [`import * as v from 'valibot'\nexport const s = v.object({ a: v.pipe(v.string(), v.minLength(2), v.maxLength(4)), b: v.optional(v.pipe(v.string(), v.length(3))), c: v.nullable(v.pipe(v.string(), v.nonEmpty())), d: v.pipe(v.array(v.pipe(v.string(), v.maxLength(4))), v.minLength(1), v.maxLength(2)) })\n`, (m) => (d) => v.safeParse(m.s, d).success],
  typebox: [`import { Type } from '@sinclair/typebox'\nexport const s = Type.Object({ a: Type.String({ minLength: 2, maxLength: 4 }), b: Type.Optional(Type.String({ minLength: 3, maxLength: 3 })), c: Type.Union([Type.String({ minLength: 1 }), Type.Null()]), d: Type.Array(Type.String({ maxLength: 4 }), { minItems: 1, maxItems: 2 }) })\n`, (m) => (d) => Value.Check(m.s, d)],
}
for (const [name, [text, asked]] of Object.entries(CASES)) {
  it(`${name}: a text is as long as the library says`, async () => {
    const root = path.join(dir, name)
    await fs.mkdir(path.join(root, 'node_modules'), { recursive: true })
    await fs.symlink(zodAt, path.join(root, 'node_modules', 'zod'))
    await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}')
    await fs.writeFile(path.join(root, 's.mjs'), text)
    const at = process.cwd(); process.chdir(root)
    try {
      await build({ entryPoints: [path.join(root, 's.mjs')], write: false, bundle: false, logLevel: 'silent', plugins: [unplugin({ [name === 'zod' ? 'zod' : 'from']: 's.mjs', schemas: 'none/**', report: false })] })
    } finally { process.chdir(at) }
    await build({ entryPoints: [path.join(root, 's.validators.mjs')], outfile: path.join(root, 'page.mjs'), bundle: true, format: 'esm', platform: 'browser', absWorkingDir: root, logLevel: 'silent', plugins: [unplugin({ report: false })] })
    const page = (await import(pathToFileURL(path.join(root, 'page.mjs')).href)).s
    const library = asked(await import(pathToFileURL(path.join(root, 's.mjs')).href))
    let taken = 0
    const base = { a: 'ab', b: 'abc', c: 'a', d: ['a'] }
    for (const t of TEXTS) for (const d of [{ ...base, a: t }, { ...base, b: t }, { ...base, c: t }, { ...base, d: [t] }, { ...base, d: ['a', t] }, { ...base, d: t }]) {
      const want = library(d); taken += want
      assert.equal(page.isValidObject(d), want, `${name} ${JSON.stringify(d)}`)
      assert.equal(page.validate(d).valid, want)
    }
    assert.ok(taken > 20)
  })
}
