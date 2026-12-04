// Every zod string and number API the plugin maps, on its three paths: the
// `zod` option (compileZod, the written .validators.mjs on the runtime and
// compiled for a page), zodResolver(schema) compiled away, and
// schema.safeParse(value) compiled away. On each path an API is either
// declined (zod keeps the schema) or answers as zod's own safeParse on every
// input here, valid and invalid, chosen at each API's edges. A path that
// takes an API and answers differently is a page that accepts what the zod
// schema rejects, or the reverse.
//
// ZOD_APIS_REPORT=1 prints the table: per API and path, carried or declined.

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { z } from 'zod'
import * as zodCore from 'zod/v4/core'

import { compileZod } from '../src/zod.js'
import { compileAway } from '../src/compile-away.js'
import { __internal, unpluginFactory } from '../src/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))

const S = [
  '', ' ', 'a', 'A', 'abc', 'ABC', 'aBc', 'hello world', 'abcdef', 'xabcx', 'bca', ' abc ', '0', '123', '-1', '1.5', 'x'.repeat(30), '😀', 'a😀', '😀😀', 'ab\n', '\u0000',
  // email
  'a@b.co', 'a@b.c', 'a.b@c.de', 'a+b@c.de', 'A@B.CO', '"a b"@e.com', 'a@[127.0.0.1]', 'a@münchen.de', 'ä@e.com', 'a@e', 'a..b@e.com', '.a@e.com', 'a.@e.com', 'a@-e.com', 'a@e.com ', ' a@e.com', 'a@e_x.com', 'a@xn--mnchen-3ya.de',
  // url
  'https://e.com', 'https://e.com/a?b#c', 'http://e.com', 'ftp://e.com', 'mailto:a@b.co', 'http:e.com', 'https:/e.com', ' https://e.com ', 'https://exa\nmple.com', 'http://[::1]/', 'http://localhost', 'http://a_b.com', 'javascript:alert(1)', 'e.com', '//e.com', 'http://e.com/a b', 'urn:isbn:0', 'https://xn--mnchen-3ya.de', 'https://münchen.de', 'HTTPS://E.COM', 'file:///etc/passwd', 'data:,a', 'https://e.com:99999', 'http://1.2.3.4', 'http://-e.com',
  // ids
  '123e4567-e89b-12d3-a456-426614174000', '123e4567-e89b-42d3-a456-426614174000', '123e4567-e89b-62d3-a456-426614174000', '123e4567-e89b-72d3-a456-426614174000', '123e4567-e89b-82d3-a456-426614174000', '123e4567-e89b-92d3-a456-426614174000', '123e4567-e89b-42d3-c456-426614174000', '123E4567-E89B-42D3-A456-426614174000', '00000000-0000-0000-0000-000000000000', 'ffffffff-ffff-ffff-ffff-ffffffffffff', '123e4567e89b12d3a456426614174000', '{123e4567-e89b-12d3-a456-426614174000}',
  'cjld2cjxh0000qzrmn831i7rn', 'tz4a98xxat96iws9zmbrgj3a', '01ARZ3NDEKTSV4RRFFQ69G5FAV', '81ARZ3NDEKTSV4RRFFQ69G5FAV', 'V1StGXR8_Z5jdHi6B-myT', '9m4e2mr0ui3e8a215n4g', '0ujtsYcgvSTl8PAuAdqWYSMnLOv',
  // ip
  '10.0.0.1', '256.1.1.1', '01.1.1.1', '1.2.3', '::1', '2001:db8::1', '::ffff:1.2.3.4', '2001:db8::1%eth0', '1.2.3.4/24', '1.2.3.4/33', '2001:db8::/32', '2001:db8::/129', '00:1a:2b:3c:4d:5e', '00-1a-2b-3c-4d-5e', '00:1A:2B:3C:4D:5E',
  // iso
  '2026-12-04', '2023-02-29', '2024-02-29', '2026-13-01', '2026-12-04T10:00:00Z', '2026-12-04T10:00:00.123Z', '2026-12-04T10:00:00+03:00', '2026-12-04T10:00:00', '2026-12-04T10:00Z', '2026-12-04t10:00:00z', '2026-12-04 10:00:00Z', '2016-12-31T23:59:60Z', '10:00:00', '10:00', '10:00:00.5', '10:00:00Z', '23:59:60', '24:00:00', 'P1D', 'PT1H', 'P1W', 'P1Y2M3DT4H5M6S', 'P', 'PT', 'P1.5D', '-P1D',
  // encodings
  'aGVsbG8=', 'aGVsbG8', 'aGVs+G8/', 'aGVs-G8_', '====', 'YQ==', 'YQ',
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.c2ln', 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln', 'a.b.c', 'eyJhbGciOiJIUzI1NiJ9.e30.',
  '+14155552671', '14155552671', '+0123', '+1', 'deadbeef', 'DEADBEEF', 'xyz', '0x1', 'd41d8cd98f00b204e9800998ecf8427e', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', '47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=', '47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU',
  '1ec9414c-232a-6b00-b3c8-9e6bdeced846', '017f22e2-79b0-7cc3-98c4-dc0c0c07398f', 'c123abc', 'C1234567', '01BX5ZZKBKACTAV9WEVGEMMVRZ', 'abcdefghijklmnopqrstu', 'abcdefghijklmnopqrst', 'cv37img5tppgl4002kb0',
  '192.168.1.255', '0.0.0.0', '10.0.0.0/8', '0.0.0.0/0', '2001:db8:0:0:0:0:2:1', 'fe80::1/64', '01:23:45:67:89:ab', '01:23:45:67:89', '23:59:59.999', '2026-12-04T10:00:00.123+03:00', '2026-12-04T10:00:00.1234Z', '👍🏽', '⚡', 'D41D8CD98F00B204E9800998ECF8427E', '1B2M2Y8AsgTpgAmY7PhCfg==', '1B2M2Y8AsgTpgAmY7PhCfg',
  // hostnames
  'pL', '{L}', 'e.com', 'a-b.e.com', '-e.com', 'e-.com', 'a'.repeat(64) + '.com', 'localhost', 'e.com.', 'münchen.de', '1.2.3.4',
]
const N = [0, 1, -1, 1.5, -0, NaN, Infinity, -Infinity, 2 ** 31, 2 ** 31 - 1, -(2 ** 31), -(2 ** 31) - 1, 2 ** 32, 2 ** 32 - 1, 2 ** 53, 2 ** 53 - 1, -(2 ** 53), 1e300, 3.4e38, 3.5e38, 1e-50, 5, 10, 0.1, 0.3, 6, 9, 4, 0.30000000000000004]
const OTHER = [null, true, 1, 'a', [], {}]

// [name, the zod expression as written in a file]: string APIs are given S,
// number APIs N, each with OTHER.
const STRINGS = [
  'z.string()', 'z.string().min(3)', 'z.string().max(3)', 'z.string().length(2)', 'z.string().regex(/^a/)', 'z.string().regex(/b/i)', 'z.string().regex(/^.$/)', 'z.string().regex(/^.$/u)',
  // Patterns the u flag would read otherwise: a property escape and a code
  // point escape in a class, a low surrogate, a surrogate pair, a class
  // reaching past U+D7FF.
  'z.string().regex(/^[\\p{L}]+$/)', 'z.string().regex(/^[\\u{1F600}]$/)', 'z.string().regex(/\\uDE00/)', 'z.string().regex(/^[\\uD800-\\uDBFF][\\uDC00-\\uDFFF]$/)', 'z.string().regex(/^[\\u00C0-\\uFFFF]+$/)',
  "z.string().startsWith('ab')", "z.string().endsWith('c')", "z.string().includes('b')", "z.string().includes('b', { position: 2 })", 'z.string().lowercase()', 'z.string().uppercase()',
  'z.email()', 'z.string().email()', 'z.email({ pattern: z.regexes.html5Email })', 'z.email({ pattern: z.regexes.rfc5322Email })', 'z.email({ pattern: z.regexes.unicodeEmail })', 'z.email({ pattern: z.regexes.browserEmail })',
  'z.uuid()', "z.uuid({ version: 'v4' })", 'z.uuidv4()', 'z.uuidv6()', 'z.uuidv7()', 'z.guid()', 'z.string().uuid()',
  'z.url()', 'z.string().url()', 'z.httpUrl()', 'z.url({ protocol: /^https$/ })', 'z.url({ hostname: /^e\\.com$/ })', 'z.url({ protocol: /^https?$/, hostname: z.regexes.domain })', 'z.url({ normalize: true })',
  'z.cuid()', 'z.cuid2()', 'z.ulid()', 'z.nanoid()', 'z.xid()', 'z.ksuid()',
  'z.ipv4()', 'z.ipv6()', 'z.cidrv4()', 'z.cidrv6()', 'z.mac()', "z.mac({ delimiter: '-' })",
  'z.base64()', 'z.base64url()', 'z.jwt()', "z.jwt({ alg: 'HS256' })", 'z.emoji()', 'z.e164()', 'z.hex()', "z.hash('md5')", "z.hash('sha256')", "z.hash('sha256', { enc: 'base64' })", "z.hash('sha256', { enc: 'base64url' })",
  'z.iso.date()', 'z.iso.time()', 'z.iso.time({ precision: 0 })', 'z.iso.datetime()', 'z.iso.datetime({ offset: true })', 'z.iso.datetime({ local: true })', 'z.iso.datetime({ precision: 3 })', 'z.iso.duration()', 'z.string().datetime()', 'z.string().date()',
  'z.hostname()',
]
const NUMBERS = [
  'z.number()', 'z.int()', 'z.int32()', 'z.uint32()', 'z.float32()', 'z.float64()', 'z.number().int()', 'z.number().finite()', 'z.number().safe()',
  'z.number().positive()', 'z.number().nonnegative()', 'z.number().negative()', 'z.number().nonpositive()', 'z.number().min(5)', 'z.number().max(5)', 'z.number().gt(5)', 'z.number().lt(5)',
  'z.number().multipleOf(0.1)', 'z.number().multipleOf(3)', 'z.number().step(2)', 'z.int().min(0).max(10)',
]
const ROWS = [...STRINGS.map((e) => [e, S]), ...NUMBERS.map((e) => [e, N])]

// Node 20 and 22 answer URL.canParse(), which zod's url() calls, with false
// for a non-ASCII URL (`https://münchen.de`) once a call to it has been
// optimized, where new URL() and the URL standard take it; Node 24 does not.
// zod's own verdict then depends on how warm the process is, and no page
// can match it. The carried check answers by the standard (new URL()), and
// a url() input the platform's two parsers split on is left out of the
// comparison and counted.
const parses = (t) => { try { new URL(t); return true } catch { return false } }
const urlApi = (expr) => /url|Url/.test(expr)
// The split is asked of zod's own canParseURL where this zod exports it, the
// call whose warmth decides zod's verdict, and of URL.canParse otherwise.
const zodCanParse = typeof zodCore.canParseURL === 'function' ? zodCore.canParseURL : (t) => URL.canParse(t)
const platformSplit = (expr, v) => urlApi(expr) && typeof v === 'string' && zodCanParse(v.trim()) !== parses(v.trim())
let split = 0

const zodOf = (expr) => new Function('z', `return ${expr}`)(z)
const show = (v) => typeof v === 'string' ? JSON.stringify(v) : Object.is(v, -0) ? '-0' : String(v)

let dir
let ata
let hooks
before(async () => {
  dir = await fs.mkdtemp(path.join(here, 'fixtures', 'tmp-zod-apis-'))
  ata = await __internal.loadAta()
  hooks = unpluginFactory({ root: dir, schemas: 'none/*.json', verify: false, report: false })
  await hooks.buildStart.call({})
})
after(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }) })

let n = 0
const load = (f) => import(pathToFileURL(f).href + `?t=${n++}`)
const write = async (f, s) => { await fs.writeFile(f, s); return true }
const files = (globs, root) => __internal.resolveSchemaFiles(globs, root)

// Each path: null where declined, or a function value -> accepted.
async function viaZodOption(expr, i) {
  const file = path.join(dir, `m${i}.mjs`)
  await fs.writeFile(file, `import { z } from 'zod'\nexport const s = z.object({ v: ${expr} })\n`)
  try { await compileZod(path.basename(file), dir, write, files, load, null) } catch (e) { if (/unplugin-ata/.test(String(e && e.message))) return null; throw e }
  const written = path.join(dir, `m${i}.validators.mjs`)
  const server = await load(written)
  const out = compileAway(await fs.readFile(written, 'utf8'), written, ata, {})
  // A schema the compiler declines stays on the runtime on the page too,
  // which the server row already answers for.
  // The same module as a page's build transforms it.
  const built = await hooks.transform.call({}, await fs.readFile(written, 'utf8'), written)
  const viaBuild = []
  if (built) {
    const builtFile = path.join(dir, `m${i}.built.mjs`)
    await fs.writeFile(builtFile, built.code)
    const b = await load(builtFile)
    viaBuild.push(['zod option, page build', (v) => b.s.isValidObject({ v })])
  }
  if (!out || out.code.includes('new Validator(')) return [['zod option, server', (v) => server.s.isValidObject({ v })], ...viaBuild]
  const pageFile = path.join(dir, `m${i}.page.mjs`)
  await fs.writeFile(pageFile, out.code)
  const page = await load(pageFile)
  return [['zod option, server', (v) => server.s.isValidObject({ v })], ['zod option, page', (v) => page.s.isValidObject({ v })], ['zod option, page validate', (v) => page.s.validate({ v }).valid], ...viaBuild]
}
async function viaResolver(expr, i) {
  const file = path.join(dir, `r${i}.js`)
  const out = await hooks.transform.call({}, `import { zodResolver } from '@hookform/resolvers/zod'\nimport { z } from 'zod'\nconst schema = z.object({ v: ${expr} })\nexport const resolver = zodResolver(schema)\n`, file)
  if (!out || !out.code.includes('__ataZodResolver(')) return null
  await fs.writeFile(file, out.code)
  const m = await load(file)
  return [['zodResolver', async (v) => Object.keys((await m.resolver({ v }, undefined, { fields: {}, criteriaMode: 'all', shouldUseNativeValidation: false })).errors).length === 0]]
}
async function viaParse(expr, i) {
  const file = path.join(dir, `p${i}.js`)
  const out = await hooks.transform.call({}, `import { z } from 'zod'\nconst schema = z.object({ v: ${expr} })\nexport const ok = (v) => schema.safeParse({ v }).success\n`, file)
  if (!out || /from ['"]zod['"]/.test(out.code)) return null
  await fs.writeFile(file, out.code)
  const m = await load(file)
  return [['safeParse', (v) => m.ok(v)]]
}

describe('zod APIs on every path: declined, or zod\'s answer on every input', () => {
  it('each API, valid and invalid inputs', async (t) => {
    const table = []
    const wrong = []
    split = 0
    let compared = 0
    for (let i = 0; i < ROWS.length; i++) {
      const [expr, pool] = ROWS[i]
      const schema = zodOf(expr)
      const inputs = [...pool, ...OTHER]
      const valid = inputs.filter((v) => schema.safeParse(v).success).length
      const row = { api: expr, valid, invalid: inputs.length - valid }
      for (const [label, via] of [['zod', viaZodOption], ['resolver', viaResolver], ['parse', viaParse]]) {
        const checks = await via(expr, i)
        row[label] = checks === null ? 'declined' : 'carried'
        if (checks === null) continue
        for (const [where, check] of checks) {
          for (const v of inputs) {
            if (platformSplit(expr, v)) { split++; continue }
            const want = schema.safeParse(v).success
            let got
            try { got = await check(v) } catch (e) { got = 'threw ' + String(e && e.message).slice(0, 60) }
            compared++
            if (got !== want) { wrong.push(`${expr} on ${where}: ${show(v)} zod ${want ? 'accepts' : 'rejects'}, the plugin ${got === true ? 'accepts' : got === false ? 'rejects' : got}`); row[label] = 'MISMATCH' }
          }
        }
      }
      table.push(row)
    }
    if (process.env.ZOD_APIS_REPORT) {
      console.log(table.map((r) => `| \`${r.api}\` | ${r.valid}/${r.invalid} | ${r.zod} | ${r.resolver} | ${r.parse} |`).join('\n'))
      console.log(wrong.join('\n'))
    }
    t.diagnostic(`${ROWS.length} APIs, ${compared} answers compared, ${wrong.length} disagreements, ${split} url() answers left out where this platform's URL.canParse and new URL() split`)
    assert.deepEqual(wrong.slice(0, 40), [])
    // Every API has valid and invalid inputs here.
    for (const r of table) assert.ok(r.valid > 0 && r.invalid > 0, `${r.api}: ${r.valid} valid, ${r.invalid} invalid`)
  })
})

describe('the zod option: carried checks at every place', () => {
  // One url() used at two places, one of them nullable, and a multipleOf
  // on the items of an array: each place gets zod's check, and the JSON
  // Schema keyword beside it is taken out at each.
  it('a schema used twice, nullable, and in an array answers as zod', async () => {
    const file = path.join(dir, 'places.mjs')
    await fs.writeFile(file, "import { z } from 'zod'\nconst u = z.url()\nexport const s = z.object({ a: u, b: u.nullable().optional(), c: z.array(z.number().multipleOf(0.1)) })\n")
    await compileZod('places.mjs', dir, write, files, load, null)
    const text = await fs.readFile(path.join(dir, 'places.validators.mjs'), 'utf8')
    assert.doesNotMatch(text, /"format"|"multipleOf"/)
    const server = await load(path.join(dir, 'places.validators.mjs'))
    const zs = (await load(file)).s
    const docs = []
    for (const a of ['https://e.com', ' https://e.com ', 'https://e.com:99999', 'nope']) for (const b of [undefined, null, 'https://e.com', 'https://e.com:99999']) for (const c of [[], [0.3], [0.35], [1e300, 0.2]]) docs.push(b === undefined ? { a, c } : { a, b, c })
    for (const d of docs) assert.equal(server.s.isValidObject(structuredClone(d)), zs.safeParse(d).success, JSON.stringify(d))
    // validate() hands back what zod's parse does: the trimmed url.
    assert.deepEqual(server.s.validate({ a: ' https://e.com ', c: [] }).data, zs.parse({ a: ' https://e.com ', c: [] }))
  })

  // The carried check asks new URL(), so a warm URL.canParse on Node 20 or
  // 22 (see platformSplit) does not turn it against a URL the standard takes.
  it('a carried url() takes a non-ASCII URL after the parser is warm', async (t) => {
    const file = path.join(dir, 'warm.mjs')
    await fs.writeFile(file, "import { z } from 'zod'\nexport const s = z.object({ a: z.url() })\n")
    await compileZod('warm.mjs', dir, write, files, load, null)
    const server = await load(path.join(dir, 'warm.validators.mjs'))
    const warm = (v) => URL.canParse(v)
    for (let i = 0; i < 20000; i++) warm('https://e.com/' + i)
    for (let i = 0; i < 2000; i++) server.s.isValidObject({ a: 'https://e.com/' + i })
    t.diagnostic(`URL.canParse on this platform, warm: ${URL.canParse('https://münchen.de')}`)
    assert.equal(server.s.isValidObject({ a: 'https://münchen.de' }), true)
    assert.equal(server.s.isValidObject({ a: 'https://exa mple.com' }), false)
  })

  it('url() inside a union, or with a check after it, is declined', async () => {
    for (const [i, expr] of ['z.union([z.url(), z.number()])', 'z.url().max(30)'].entries()) {
      const file = path.join(dir, `declined${i}.mjs`)
      await fs.writeFile(file, `import { z } from 'zod'\nexport const s = z.object({ a: ${expr} })\n`)
      await assert.rejects(() => compileZod(path.basename(file), dir, write, files, load, null), /url\(\)/)
    }
  })
})

// The checks that are carried or refused, at every place a schema can stand:
// in each the `zod` option either stops the build or answers as zod.
describe('the zod option: each check at every place', () => {
  const CHECKS = [['z.httpUrl()', S], ['z.jwt()', S], ['z.string().regex(/b/i)', S], ['z.ipv6()', S], ['z.string().regex(/^.$/)', S], ['z.url()', S], ['z.number().multipleOf(3)', N]]
  const PLACES = [
    ['item', (x) => `z.array(${x})`, (v) => [v]],
    ['nullable', (x) => `${x}.nullable()`, (v) => v],
    ['optional', (x) => `${x}.optional()`, (v) => v],
    ['union', (x) => `z.union([${x}, z.boolean()])`, (v) => v],
    ['record', (x) => `z.record(z.string(), ${x})`, (v) => ({ k: v })],
    ['tuple', (x) => `z.tuple([${x}])`, (v) => [v]],
    ['catchall', (x) => `z.object({}).catchall(${x})`, (v) => ({ k: v })],
    ['intersection', (x) => `z.intersection(${x}, ${x})`, (v) => v],
  ]
  it('declined, or zod\'s answer on every input', async (t) => {
    const wrong = []
    split = 0
    const tally = { declined: 0, carried: 0 }
    let k = 0
    for (const [check, pool] of CHECKS) {
      for (const [place, wrap, value] of PLACES) {
        const expr = `z.object({ v: ${wrap(check)} })`
        const file = path.join(dir, `pl${k++}.mjs`)
        await fs.writeFile(file, `import { z } from 'zod'\nexport const s = ${expr}\n`)
        try { await compileZod(path.basename(file), dir, write, files, load, null) } catch (e) { if (/unplugin-ata/.test(String(e && e.message))) { tally.declined++; continue } throw e }
        tally.carried++
        const server = await load(file.replace(/\.mjs$/, '.validators.mjs'))
        const zs = (await load(file)).s
        for (const v of [...pool, ...OTHER]) {
          const d = { v: value(v) }
          if (platformSplit(check, v)) { split++; continue }
          const want = zs.safeParse(structuredClone(d)).success
          let got
          try { got = server.s.isValidObject(structuredClone(d)) } catch (e) { got = 'threw' }
          if (got !== want) wrong.push(`${check} as ${place}: ${show(v)} zod ${want ? 'accepts' : 'rejects'}, the page ${got}`)
        }
      }
    }
    t.diagnostic(`${CHECKS.length * PLACES.length} places: ${tally.carried} carried, ${tally.declined} declined, ${wrong.length} disagreements, ${split} url() answers left out where URL.canParse and new URL() split`)
    assert.deepEqual(wrong.slice(0, 30), [])
  })

  it('dropRefinements does not take out a check written with another meaning', async () => {
    const file = path.join(dir, 'dropped.mjs')
    await fs.writeFile(file, "import { z } from 'zod'\nexport const s = z.object({ ip: z.ipv6(), n: z.string().refine((v) => v.length > 1) })\n")
    await assert.rejects(() => compileZod({ files: 'dropped.mjs', dropRefinements: true }, dir, write, files, load, null), /ipv6\(\) is not carried .*dropRefinements does not take them out/s)
  })
})
