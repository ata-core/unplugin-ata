// createEnv() of @t3-oss/env in a build for a browser. The env module is read
// by most pages of an application, and its zod schemas keep zod on all of
// them. createEnv itself asks each schema through the Standard Schema
// interface, one field at a time, and in a browser asks only `client` and
// `shared`: `server` is never looked at there. So in that build the fields of
// `client` and `shared` are written as checks compiled here, `server` is left
// out, and createEnv runs as it did.
//
// A field is taken apart on the schema the application's own zod built:
// optional, nullable, default, transform and preprocess around leaves, and
// the leaves become one zod object whose safeParse the build compiles as it
// does any other (src/compile-away.js). Every field is then held to the real
// schema on the texts an environment can hold. One field the build cannot
// carry leaves the file as it was, with the reason.

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { parse } from '@babel/parser'
import MagicString from 'magic-string'
import { closesOver } from './zod.js'
import { pureSchemas } from './zod-pure.js'
import { planZod, readModule, readZodFile, schemaSource, usesOf, zodFor, fnText } from './zod-resolver.js'

const ENV = /^@t3-oss\/env-(?:core|nextjs|nuxt)$/
export const mayHoldEnv = (code) => code.includes('@t3-oss/env-') && code.includes('createEnv')
class Refused extends Error {}
const no = (why) => { throw new Refused(why) }

// The version of a package a file resolves, and where its code is.
function installed (file, spec) {
  try {
    const entry = fs.realpathSync(createRequire(file).resolve(spec))
    let dir = path.dirname(entry)
    for (let i = 0; i < 6; i++, dir = path.dirname(dir)) {
      const p = path.join(dir, 'package.json')
      if (fs.existsSync(p)) { const j = JSON.parse(fs.readFileSync(p, 'utf8')); if (j.name === spec) return { entry, version: j.version } }
    }
  } catch {}
  return null
}
// From 0.12 createEnv asks schemas through the Standard Schema interface
// alone. Before it, it built one zod object of them and brought zod itself:
// its code is the same from 0.10.1 to 0.11.1, and is written out here.
const CORE = '@t3-oss/env-core'
const BEFORE = new Set(['0.10.1', '0.11.0', '0.11.1'])
const PREFIX = { nextjs: 'NEXT_PUBLIC_', nuxt: 'NUXT_PUBLIC_' }

// What that createEnv does with `client`, `shared` and `runtimeEnv` where the
// fields are checks: an answer key by key as a zod object gives it (a name
// that holds undefined stays a name), and the texts of flatten().fieldErrors.
const OLD_PARSE = `(fields, env) => {
  const data = {}, errors = {}; let bad = false
  for (const k of Object.keys(fields)) {
    const r = fields[k]['~standard'].validate(env[k])
    if (r.issues) { bad = true; errors[k] = r.issues.map((i) => i.message) } else if (r.value !== undefined || k in env) data[k] = r.value
  }
  return { bad, data, errors }
}`
const oldCreate = (env, prefix) => `(opts) => {
  const env = ${env}
  if (opts.emptyStringAsUndefined ?? false) for (const [k, v] of Object.entries(env)) if (v === '') delete env[k]
  if (opts.skipValidation) return env
  const server = typeof window === 'undefined' || 'Deno' in window
  const shared = opts.shared || {}
  const r = __ataEnv_parse(server ? { ...shared, ...opts.client } : { ...opts.client, ...shared }, env)
  if (r.bad) { console.error('❌ Invalid environment variables:', r.errors); throw new Error('Invalid environment variables') }
  const denied = opts.onInvalidAccess ?? (() => { throw new Error('❌ Attempted to access a server-side environment variable on the client') })
  const prefix = ${prefix}
  return new Proxy(r.data, {
    get (target, prop) {
      if (typeof prop !== 'string' || prop === '__esModule' || prop === '$$typeof') return undefined
      if (!server && prefix && !prop.startsWith(prefix) && !(prop in shared)) return denied(prop)
      return Reflect.get(target, prop)
    }
  })
}`

// The pieces the page is given, each only where a field uses it. A field is a
// function of the value that says { value } or { issues }.
const PIECES = {
  leaf: '(k, u) => (v) => { if (v === undefined) return u; const r = __ataEnvSchema.safeParse({ [k]: v }); return r.success ? { value: r.data[k] } : { issues: r.error.issues.map((i) => ({ code: i.code, path: i.path.slice(1), message: i.message })) } }',
  opt: '(f) => (v) => v === undefined ? { value: v } : f(v)',
  sub: '(f) => (v) => { const r = f(v); return v === undefined && r.issues ? { value: v } : r }',
  nul: '(f) => (v) => v === null ? { value: v } : f(v)',
  def: '(f, d) => (v) => { if (v === undefined) return { value: d }; const r = f(v); return !r.issues && r.value === undefined ? { value: d } : r }',
  pipe: '(a, b) => (v) => { const r = a(v); return r.issues ? r : b(r.value) }',
  fn: '(f) => (v) => ({ value: f(v) })',
}
const NAME = (k) => `__ataEnv_${k}`
const TEXTS = [undefined, '', ' ', '0', '1', '5', '-1', '1.5', 'abc', 'true', 'false', 'TRUE', 'yes', 'no', 'null', 'a,b', 'a, b ,', ' x ', 'US', 'development', 'production', 'test', 'https://a.co', 'https://a.co/b', ' https://a.co ', 'a@b.co', '2024-01-01', '2024-01-01T00:00:00Z', '{"a":1}', '1e3', 'NaN', 'x'.repeat(300)]
const show = (r) => JSON.stringify(r.issues ? { issues: r.issues.map((i) => [i.code, i.path || [], i.message]) } : { value: r.value }, (k, v) => v === undefined ? '~undefined' : typeof v === 'number' && !Number.isFinite(v) ? `~${v}` : v)

// { code, map } where the file's createEnv no longer needs zod, { why, line }
// where it does and the reason, null where it has none. `compile(code, given)`
// compiles the leaves' safeParse in the text it is handed, or returns null.
export function envForPage (code, file, opts) {
  if (!mayHoldEnv(code)) return null
  let ast
  try { ast = parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: false }) } catch { return null }
  let imported = null
  for (const st of ast.program.body) if (st.type === 'ImportDeclaration' && st.importKind !== 'type' && ENV.test(st.source.value)) for (const sp of st.specifiers) if (sp.type === 'ImportSpecifier' && (sp.imported.name || sp.imported.value) === 'createEnv') imported = { local: sp.local.name, spec: st.source.value }
  if (!imported) return null
  const info = readZodFile(ast, false)
  if (!info) return null
  const calls = []
  for (const st of ast.program.body) {
    const d = st.type === 'ExportNamedDeclaration' && st.declaration ? st.declaration : st
    if (d.type === 'VariableDeclaration') for (const x of d.declarations) if (x.init && x.init.type === 'CallExpression' && x.init.callee.type === 'Identifier' && x.init.callee.name === imported.local) calls.push({ call: x.init, stmt: st })
  }
  if (calls.length !== 1) return calls.length ? { why: 'the file calls createEnv more than once', line: null } : null
  const { call, stmt } = calls[0]
  const line = call.loc ? call.loc.start.line : null
  try {
    const pkg = installed(file, imported.spec)
    const core = pkg && (imported.spec === CORE ? pkg : installed(pkg.entry, CORE))
    if (!core) no(`\`${imported.spec}\` was not found from this file`)
    const [major, minor] = core.version.split('.').map(Number)
    const old = major === 0 && minor < 12
    if (old && !BEFORE.has(core.version)) no(`\`${CORE}\` ${core.version} brings zod itself; with 0.10.1 or later the page can leave it out`)
    if (!info.zod) no('zod is not imported under one name (`import { z } from \'zod\'`)')
    const z = zodFor(file, info.zod.source, info.zod.kind)
    if (!z) no('zod was not found from this file')
    if (old) { const own = zodFor(core.entry, 'zod', 'module'); if (!own || own.object !== z.object) no(`\`${CORE}\` has another copy of zod than this file`) }
    const arg = call.arguments[0]
    if (call.arguments.length !== 1 || arg.type !== 'ObjectExpression') no('createEnv is not given an object written in the call')
    const props = new Map()
    for (const p of arg.properties) {
      if (p.type !== 'ObjectProperty' || p.computed) no('the options of createEnv are not all written as `name: value`')
      props.set(p.key.name || p.key.value, p)
    }
    for (const k of ['createFinalSchema', 'onValidationError', 'isServer']) if (props.has(k)) no(`createEnv is given \`${k}\``)
    if (props.has('extends') && !(props.get('extends').value.type === 'ArrayExpression' && props.get('extends').value.elements.length === 0)) no('createEnv extends a preset, which brings its own schemas')

    const leaves = new Map(); const shape = {}; const used = new Set()
    const piece = (k, ...args) => { used.add(k); return `${NAME(k)}(${args.join(', ')})` }
    const text = (fn) => {
      if (typeof fn !== 'function' || fn.length > 1) no('a transform that takes more than the value is not carried')
      const outside = closesOver(String(fn))
      if (outside.length) no(`a function reads ${outside.map((n) => '`' + n + '`').join(', ')} from outside its own argument`)
      return fnText(fn)
    }
    const constant = (v) => {
      if (v === undefined) return 'undefined'
      const s = JSON.stringify(v)
      if (s === undefined || (typeof v === 'object' && JSON.stringify(JSON.parse(s)) !== s) || (typeof v === 'number' && (!Number.isFinite(v) || Object.is(v, -0))) || v instanceof Date) no('a default the build cannot write')
      return s.replace(/[\u2028\u2029]/g, (c) => c === '\u2028' ? '\\u2028' : '\\u2029')
    }
    const field = (node) => {
      const def = node._zod.def
      const bare = () => { if ((def.checks || []).length) no(`a check written after ${def.type}()`) }
      switch (def.type) {
        case 'optional': bare(); return piece(def.innerType._zod.optin === 'defaulted' ? 'sub' : 'opt', field(def.innerType))
        case 'nullable': bare(); return piece('nul', field(def.innerType))
        case 'default': bare(); return piece('def', field(def.innerType), constant(def.defaultValue))
        case 'pipe': bare(); if (def.transform || def.reverseTransform) no('a codec is not carried'); return piece('pipe', field(def.in), field(def.out))
        case 'transform': bare(); return piece('fn', text(def.transform))
      }
      const plan = planZod(node, { parse: true })
      const key = JSON.stringify([plan.json, plan.table, plan.paths, plan.refines, plan.kinds, plan.fns.map(String)])
      if (!leaves.has(key)) { const k = `f${leaves.size}`; leaves.set(key, k); shape[k] = node.optional() }
      const missing = node.safeParse(undefined)
      return piece('leaf', `'${leaves.get(key)}'`, missing.success ? `{ value: ${constant(missing.data)} }` : JSON.stringify({ issues: missing.error.issues.map((i) => ({ code: i.code, path: i.path, message: i.message })) }))
    }
    const s = new MagicString(code)
    const fields = []; const gone = new Set()
    for (const part of ['client', 'shared']) {
      const p = props.get(part)
      if (!p) continue
      if (p.value.type !== 'ObjectExpression') no(`\`${part}\` is not an object written in the call`)
      for (const f of p.value.properties) {
        if (f.type !== 'ObjectProperty' || f.computed) no(`\`${part}\` has something other than \`NAME: schema\` in it`)
        const name = f.key.name || f.key.value
        const why = {}
        const ctx = { resolve: opts.resolve, read: (m) => { if (opts.watch) opts.watch(m); return readModule(m, parse) }, file, depth: 0, stack: new Set(), zods: [] }
        const src = schemaSource(f.value.type === 'Identifier' ? f.value.name : f.value, info, code, true, why, ctx)
        if (!src) no(`${name}: ${why.why || 'its schema cannot be read'}`)
        for (const m of ctx.zods) { const other = zodFor(m.file, m.source, m.kind); if (!other || other.object !== z.object) no(`${name}: its schema comes from a module with another copy of zod`) }
        let schema
        try { schema = new Function('__ataZ', `const ${info.zod.local} = __ataZ;\n${src.text}`)(z) } catch (e) { no(`${name}: ${String(e && e.message).slice(0, 80)}`) }
        if (!schema || !schema._zod) no(`${name}: not a zod 4 schema`)
        let js
        try { js = field(schema) } catch (e) { if (e instanceof Refused || (e && e.name === 'ZodRefused')) no(`${name}: ${e.message === 'the schema is not an object' ? `${schema._zod.def.type} is not carried` : e.message.replace(/^the schema: /, '')}`); no(`${name}: a function of its schema throws on a value it is given (${String(e && e.message).slice(0, 60)})`) }
        fields.push({ name, schema, js })
        s.overwrite(f.value.start, f.value.end, `{ '~standard': { validate: ${js} } }`)
      }
      gone.add(p.value)
    }
    if (!fields.length) no('createEnv has no field for the browser')
    const server = props.get('server')
    // A page has a window. Code that has none would ask for the server's
    // fields, which are not here: it is told so.
    if (server) { gone.add(server.value); s.overwrite(server.value.start, server.value.end, `typeof window === 'undefined' ? __ataEnvNoWindow() : {}`) }
    const head = [...used].map((k) => `const ${NAME(k)} = ${PIECES[k]};\n`)
    const swapped = new Set()
    if (old) {
      const kind = imported.spec.slice('@t3-oss/env-'.length)
      const env = kind === 'nuxt' ? 'opts.runtimeEnvStrict ?? process.env' : kind === 'nextjs' ? 'opts.runtimeEnvStrict ?? (opts.runtimeEnv ? opts.runtimeEnv : { ...process.env, ...opts.experimental__runtimeEnv })' : 'opts.runtimeEnvStrict ?? opts.runtimeEnv ?? process.env'
      head.push(`const __ataEnv_parse = ${OLD_PARSE};\n`, `const __ataEnv_create = ${oldCreate(env, PREFIX[kind] ? `'${PREFIX[kind]}'` : 'opts.clientPrefix')};\n`)
      swapped.add(call.callee); s.overwrite(call.callee.start, call.callee.end, '__ataEnv_create')
    }
    // The composition is held to the schemas, the leaves answered by zod
    // here; the leaves' own checks are held to zod where they are compiled.
    const real = z.object(shape)
    const mine = new Function('__ataEnvSchema', `${head.join('')}return [${fields.map((f) => f.js).join(',\n')}]`)(real)
    fields.forEach((f, i) => {
      for (const v of new Set([...TEXTS, process.env[f.name]])) {
        const run = (fn) => { try { return show(fn(v)) } catch (e) { if (e instanceof Refused) throw e; return `threw ${e && e.message}` } }
        // Where a function of the schema throws, a zod object throws too, and
        // the Standard Schema interface answers with a promise that fails,
        // which createEnv refuses in its own words.
        const theirs = run((x) => {
          if (old) { const r = f.schema.safeParse(x); return r.success ? { value: r.data } : { issues: r.error.issues } }
          const r = f.schema['~standard'].validate(x)
          if (r instanceof Promise) { r.catch(() => {}); let said = 'it answers later'; try { f.schema.safeParse(x) } catch (e) { said = String(e && e.message).slice(0, 60) } no(`${f.name}: a function of its schema throws on a value it is given (${said})`) }
          return r
        })
        if (run(mine[i]) !== theirs) no(`${f.name}: the compiled field did not answer as zod`)
      }
    })
    if (old) {
      // The object as a whole: which names the answer has, and the texts of
      // every field that fails.
      const parse = new Function(`return ${OLD_PARSE}`)()
      const checks = Object.fromEntries(fields.map((f, i) => [f.name, { '~standard': { validate: mine[i] } }]))
      const whole = z.object(Object.fromEntries(fields.map((f) => [f.name, f.schema])))
      const texts = [...TEXTS]
      for (let i = 0; i < texts.length * 2; i++) {
        const env = i ? {} : Object.fromEntries(fields.map((f) => [f.name, process.env[f.name]]))
        if (i) fields.forEach((f, j) => { if ((i + j) % 5) env[f.name] = texts[(i + j * 7) % texts.length] })
        const run = (fn) => { try { return JSON.stringify(fn(), (k, v) => v === undefined ? '~undefined' : typeof v === 'number' && !Number.isFinite(v) ? `~${v}` : v) } catch (e) { return `threw ${e && e.message}` } }
        const theirs = run(() => { const r = whole.safeParse(env); return r.success ? [r.data] : [null, r.error.flatten().fieldErrors] })
        if (run(() => { const r = parse(checks, env); return r.bad ? [null, r.errors] : [r.data] }) !== theirs) no('the compiled fields did not answer as the zod object of them')
      }
    }
    s.appendLeft(stmt.start, `${leaves.size ? 'const __ataEnvSchema = null;\n' : ''}${head.join('')}${server ? "const __ataEnvNoWindow = () => { throw new Error('[unplugin-ata] this env module was built for a page and runs without a window; build it for a server, or set zodEnv: false') };\n" : ''}`)

    // What only the replaced parts read leaves the file: names of imports,
    // functions, and constants that did nothing but build a schema.
    const removed = new Set(gone)
    const pure = new Set(pureSchemas(ast).map(([st]) => st))
    const nameOf = (st) => st.type === 'FunctionDeclaration' ? st.id.name : st.declarations[0].id.name
    const stmts = ast.program.body.filter((st) => st.type === 'FunctionDeclaration' || (st.type === 'VariableDeclaration' && st.kind === 'const' && st.declarations.length === 1 && st.declarations[0].id.type === 'Identifier' && (pure.has(st) || /^(?:Arrow)?FunctionExpression$/.test(st.declarations[0].init.type))))
    for (let again = true; again;) {
      again = false
      for (const st of stmts) {
        if (removed.has(st)) continue
        // A function that calls itself does not keep itself.
        const u = usesOf(ast, new Set([nameOf(st)]), new Set([...removed, st]), new Set()).get(nameOf(st))
        if (u.values + u.types === 0) { removed.add(st); s.remove(st.start, st.end); again = true }
      }
    }
    for (const st of ast.program.body) {
      if (st.type !== 'ImportDeclaration' || st.importKind === 'type' || !st.specifiers.length) continue
      const locals = st.specifiers.map((sp) => sp.local.name)
      const now = usesOf(ast, new Set(locals), removed, swapped); const before = usesOf(ast, new Set(locals), new Set(), new Set())
      const left = st.specifiers.filter((sp) => now.get(sp.local.name).values + now.get(sp.local.name).types > 0 || before.get(sp.local.name).values === 0)
      if (left.length === st.specifiers.length) continue
      if (!left.length) { s.remove(st.start, st.end); continue }
      if (!left.every((sp) => sp.type === 'ImportSpecifier')) continue
      s.overwrite(st.start, st.end, `import { ${left.map((sp) => code.slice(sp.start, sp.end)).join(', ')} } from ${code.slice(st.source.start, st.source.end)}`)
    }
    const first = s.toString()
    const map = () => s.generateMap({ hires: true, source: file, includeContent: true })
    if (!leaves.size) return { code: first, map: map() }
    const out = opts.compile(first, new Map([['__ataEnvSchema', { z, schema: real }]]))
    if (!out || out.code === undefined) no(out && out.why ? out.why : 'its checks could not be compiled')
    return { code: out.code, map: map() }
  } catch (e) {
    if (e instanceof Refused) return { why: e.message, line }
    return { why: `the build could not read it (${String(e && e.message).slice(0, 80)})`, line }
  }
}
