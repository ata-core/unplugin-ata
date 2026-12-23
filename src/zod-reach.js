// Which modules keep zod on a page, by the names the page reads of them. A
// file's imports alone say too much: a module of an application often holds
// zod for a function or a schema this page never asks for, and a bundler
// leaves that out. Read here from the text, the way bundlers judge: what a
// module runs when it is loaded always stays, a declaration stays where
// something that stays reads its name. Where the text does not settle it the
// answer is that zod stays, which leaves a call as it was written.

import fs from 'node:fs'
import path from 'node:path'
import { parse } from '@babel/parser'
import { pureSchemas } from './zod-pure.js'

export const ZOD_SPEC = /^(?:zod(?:\/.*)?|@hookform\/resolvers\/zod)$/
const SKIP = new Set(['loc', 'start', 'end', 'range', 'extra', 'leadingComments', 'trailingComments', 'innerComments', 'typeAnnotation', 'returnType', 'typeParameters', 'typeArguments', 'superTypeParameters', 'implements'])
// The TypeScript nodes that have a value in them.
const RUN = /^TS(?:AsExpression|SatisfiesExpression|NonNullExpression|TypeAssertion|InstantiationExpression|ParameterProperty|Enum)/
const CAST = /^(?:TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|TSTypeAssertion|ParenthesizedExpression)$/
const uncast = (n) => { while (n && CAST.test(n.type)) n = n.expression; return n }
export const nameOf = (n) => n.name !== undefined ? n.name : n.value

// The names a node reads as values, its own parameters included: a name too
// many only keeps more.
export function reads (node, out, atLoad = false) {
  const go = (n, up, key) => {
    if (n.type.startsWith('TS') && !RUN.test(n.type)) return
    if (n.type === 'Identifier' || n.type === 'JSXIdentifier') {
      const member = up && (up.type === 'MemberExpression' || up.type === 'OptionalMemberExpression' || up.type === 'JSXMemberExpression') && key === 'property' && !up.computed
      const named = up && /^(?:Object|Class)(?:Property|Method)$/.test(up.type) && key === 'key' && !up.computed && !up.shorthand
      if (!member && !named && !(up && up.type === 'JSXAttribute')) out.add(n.name)
      return
    }
    // `atLoad`: only what making the value reads, not what a function in it
    // reads once it is called.
    if (atLoad && /^(?:ArrowFunction|Function)Expression$|^ObjectMethod$/.test(n.type)) return
    for (const k of Object.keys(n)) {
      if (SKIP.has(k) || k[0] === '_') continue
      const v = n[k]
      if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') go(c, n, k) } else if (v && typeof v.type === 'string') go(v, n, k)
    }
  }
  go(node, null, null)
  return out
}

const LITERAL = /^(?:String|Numeric|Boolean|Null|BigInt|RegExp)Literal$/
const marked = (n) => (n.leadingComments || []).some((c) => /[@#]__PURE__/.test(c.value))
// Whether a value can be left out where nothing reads it. An operator that
// may call a valueOf, a member that may be a getter and a call that is not
// marked are taken to do something.
const number = (n) => { n = uncast(n); return n.type === 'NumericLiteral' || (n.type === 'BinaryExpression' && /^(?:[-+*/%]|\*\*)$/.test(n.operator) && number(n.left) && number(n.right)) }
export function still (n) {
  n = uncast(n)
  if (!n || LITERAL.test(n.type)) return true
  switch (n.type) {
    case 'Identifier': case 'ArrowFunctionExpression': case 'FunctionExpression': return true
    case 'TemplateLiteral': return n.expressions.every((x) => LITERAL.test(uncast(x).type))
    case 'UnaryExpression': return /^(?:!|typeof|void)$/.test(n.operator) ? still(n.argument) : LITERAL.test(uncast(n.argument).type)
    case 'BinaryExpression': return /^[!=]==$/.test(n.operator) ? still(n.left) && still(n.right) : number(n) || (LITERAL.test(uncast(n.left).type) && LITERAL.test(uncast(n.right).type))
    case 'LogicalExpression': return still(n.left) && still(n.right)
    case 'ConditionalExpression': return still(n.test) && still(n.consequent) && still(n.alternate)
    case 'ArrayExpression': return n.elements.every((x) => !x || (x.type !== 'SpreadElement' && still(x)))
    case 'ObjectExpression': return n.properties.every((p) => !p.computed && (p.type === 'ObjectMethod' || (p.type === 'ObjectProperty' && still(p.value))))
    case 'CallExpression': case 'NewExpression':
      if (n.type === 'NewExpression' && n.arguments.length === 0 && n.callee.type === 'Identifier' && /^(?:Set|Map|WeakMap|WeakSet)$/.test(n.callee.name)) return true
      return marked(n) && n.arguments.every((x) => x.type !== 'SpreadElement' && still(x))
    default: return false
  }
}
export const quietClass = (c) => !c.superClass && !(c.decorators || []).length && c.body.body.every((m) => !m.static && !m.computed && !(m.decorators || []).length && m.type !== 'StaticBlock')

// What a module declares, imports, exports and runs. `schemasLeave`: the
// build marks this module's schemas as free of effects (src/zod-pure.js).
// null where the text does not parse.
export function moduleParts (code, schemasLeave, ask = null) {
  let ast
  try { ast = parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: false }) } catch { return null }
  const imports = new Map(); const decls = new Map(); const exports = new Map(); const stars = []; const roots = new Set()
  // A module written in a way that is not read here stays whole.
  let whole = false
  // Whether loading it runs a statement, one that reads no name included.
  let runs = false
  const pure = new Set(schemasLeave ? pureSchemas(ast, ask).flatMap(([, x]) => [x, x.init]) : [])
  const add = (name, node) => { if (!decls.has(name)) decls.set(name, new Set()); if (node) reads(node, decls.get(name)) }
  const declare = (st, out) => {
    switch (st.type) {
      case 'FunctionDeclaration': case 'ClassDeclaration': {
        const name = st.id ? st.id.name : '*default*'
        add(name, st); out(name)
        if (st.type === 'ClassDeclaration' && !quietClass(st)) { reads(st, roots); runs = true }
        return
      }
      case 'VariableDeclaration':
        if (st.declare) return
        for (const x of st.declarations) {
          for (const name of reads(x.id, new Set())) { add(name, x.init); add(name, x.id.type === 'Identifier' ? null : x.id); out(name) }
          if (x.init && !(x.id.type === 'Identifier' && (pure.has(x) || still(x.init)))) { runs = true; reads(x.init, roots); if (x.id.type !== 'Identifier') reads(x.id, roots) }
        }
        return
      case 'TSEnumDeclaration': if (!st.declare) { add(st.id.name, st); reads(st, roots); out(st.id.name) } return
      case 'TSModuleDeclaration': case 'TSImportEqualsDeclaration': case 'TSExportAssignment': if (!st.declare && st.importKind !== 'type') whole = true; return
      case 'EmptyStatement': return
      default: if (!/^(?:TS|Declare)/.test(st.type)) { reads(st, roots); runs = true }
    }
  }
  for (const st of ast.program.body) {
    if (st.type === 'ImportDeclaration') {
      if (st.importKind === 'type') continue
      for (const sp of st.specifiers) if (sp.importKind !== 'type') imports.set(sp.local.name, [st.source.value, sp.type === 'ImportSpecifier' ? nameOf(sp.imported) : sp.type === 'ImportDefaultSpecifier' ? 'default' : '*'])
    } else if (st.type === 'ExportAllDeclaration') {
      if (st.exportKind !== 'type') stars.push(st.source.value)
    } else if (st.type === 'ExportNamedDeclaration') {
      if (st.exportKind === 'type') continue
      if (st.declaration) declare(st.declaration, (n) => exports.set(n, { local: n }))
      for (const sp of st.specifiers || []) {
        if (sp.exportKind === 'type') continue
        exports.set(nameOf(sp.exported), st.source ? { from: [st.source.value, sp.type === 'ExportSpecifier' ? nameOf(sp.local) : '*'] } : { local: sp.local.name })
      }
    } else if (st.type === 'ExportDefaultDeclaration') {
      const d = st.declaration
      if (d.type === 'FunctionDeclaration' || d.type === 'ClassDeclaration') declare(d, (n) => exports.set('default', { local: n }))
      else if (!/^TS(?!As|Satisfies|NonNull|Type|Instantiation)/.test(d.type)) { add('*default*', d); exports.set('default', { local: '*default*' }); if (!pure.has(d) && !still(d)) { reads(d, roots); runs = true } }
    } else declare(st, () => {})
  }
  return { imports, decls, exports, stars, roots, whole, runs, asked: new Map() }
}

// What of its imports a module uses when `name` is read of it: [specifier,
// name] pairs. `null` is a module that is only run, '*' all of it.
export function usedOf (m, name) {
  const had = m.asked.get(name)
  if (had) return had
  const out = []; const seen = new Set(); const todo = [...m.roots]
  const wants = name === '*' || (m.whole && name !== null) ? [...m.exports.keys()] : name === null ? [] : [name]
  if (m.whole) todo.push(...m.imports.keys(), ...m.decls.keys())
  for (const w of wants) {
    const e = m.exports.get(w)
    if (!e) for (const s of m.stars) out.push([s, w])
    else if (e.from) out.push(e.from)
    else todo.push(e.local)
  }
  if (name === '*') for (const s of m.stars) out.push([s, '*'])
  while (todo.length) {
    const n = todo.pop()
    if (seen.has(n)) continue
    seen.add(n)
    if (m.decls.has(n)) todo.push(...m.decls.get(n))
    else if (m.imports.has(n)) out.push(m.imports.get(n))
  }
  m.asked.set(name, out)
  return out
}

// The nearest module that keeps zod for what the file `from` reads of it, or
// null. `facts(file)` gives { parts, s, server } for a module: its parts, and
// the specifiers it loads at run time (src/compile-away.js runtimeImports);
// null for one it cannot read, taken to load nothing as zodThrough takes it.
// A module that is loaded runs, whether or not a name of it is read, unless
// `quiet(file)` says its package has no side effects.
export function zodReach (from, own, facts, resolve, quiet) {
  return reach(from, own, [], facts, resolve, quiet)
}
// The same for one name of a module, `null` for running it. `told` keeps what
// earlier questions over the same facts settled: all that was walked under a
// name without meeting zod needs none either, and a name that led to zod ends
// the walk of whatever leads to it.
export function nameNeedsZod (file, name, facts, resolve, quiet, told = { free: new Set(), zod: new Set() }) {
  const key = file + '\0' + name
  if (told.zod.has(key)) return true
  if (told.free.has(key)) return false
  const seen = new Set()
  const out = reach(null, null, [[file, name]], facts, resolve, quiet, told, seen) !== null
  if (out) told.zod.add(key)
  else for (const k of seen) told.free.add(k)
  return out
}
// Whether loading a module does nothing a page could see: no module of the
// project under it runs anything, and no package is loaded that may.
const INERT = /^(?:react|react-dom|react\/jsx-runtime|next(?:\/.*)?|react-hook-form|@t3-oss\/env-(?:core|nextjs|nuxt))$/
export function loadsNothing (file, facts, resolve, quiet) {
  const seen = new Set([file]); const queue = [file]
  for (let i = 0; i < queue.length; i++) {
    // Its package says so: a bundler skips it with what it imports.
    if (quiet(queue[i])) continue
    const f = facts(queue[i])
    if (!f) return false
    if (f.server) continue
    if (!f.parts || f.parts.whole || f.parts.runs) return false
    for (const spec of f.s) {
      if (ZOD_SPEC.test(spec)) continue
      const to = resolve(spec, queue[i])
      if (to) { if (!seen.has(to)) { seen.add(to); queue.push(to) } } else if (!INERT.test(spec)) return false
    }
  }
  return true
}
function reach (from, own, start, facts, resolve, quiet, told, seen = new Set()) {
  const queue = []
  const ask = (spec, name, file) => {
    if (ZOD_SPEC.test(spec)) return name !== null
    const to = resolve(spec, file)
    if (!to || to === from) return false
    const key = to + '\0' + name
    if (told && told.free.has(key)) return false
    if (told && told.zod.has(key)) return true
    if (!seen.has(key)) { seen.add(key); queue.push([to, name]) }
    return false
  }
  const follow = (f, name, file) => {
    // A name the module's own text does not have an import for is not
    // followed; one TypeScript erases is not among `s`.
    const loaded = new Set(f.s)
    let zod = false
    for (const [spec, n] of usedOf(f.parts, name)) if (ZOD_SPEC.test(spec) || loaded.has(spec)) zod = ask(spec, n, file) || zod
    for (const spec of loaded) if (!ZOD_SPEC.test(spec)) zod = ask(spec, null, file) || zod
    return zod
  }
  if (own) follow(own, '*', from)
  for (const s of start) { seen.add(s[0] + '\0' + s[1]); queue.push(s) }
  for (let i = 0; i < queue.length; i++) {
    const [file, name] = queue[i]
    if (name === null && quiet(file)) continue
    const f = facts(file)
    if (!f || f.server) continue
    if (!f.parts || follow(f, name, file)) { if (f.parts || f.zod) return file }
  }
  return null
}

// Whether the package a file is in says none of its modules has side effects.
// The package.json files that answer was read from, for a file.
export function packageFiles (file) {
  const out = []
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    const at = path.join(dir, 'package.json')
    if (fs.existsSync(at)) { out.push(at); return out }
    if (path.dirname(dir) === dir) return out
  }
}
const packages = new Map()
export function withoutEffects (file) {
  const dir = path.dirname(file)
  if (packages.has(dir)) return packages.get(dir)
  let out = false
  const at = path.join(dir, 'package.json')
  let pkg
  try { pkg = JSON.parse(fs.readFileSync(at, 'utf8')) } catch { pkg = undefined }
  if (pkg && (pkg.name !== undefined || pkg.sideEffects !== undefined)) out = pkg.sideEffects === false
  else if (path.dirname(dir) !== dir) out = withoutEffects(dir)
  packages.set(dir, out)
  return out
}
