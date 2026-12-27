// A module that exports zod schemas beside plain values keeps all of zod on a
// page that reads only the values: a bundler cannot know that z.object() has
// no effect, so it keeps the schemas nothing uses, and zod with them. Here a
// constant at the top of a module that is made of zod's builders alone is
// marked as free of side effects, which is how a bundler is told it may leave
// it out where nothing reads it. What a schema does is not changed.

import MagicString from 'magic-string'
import { parse } from '@babel/parser'

const ZOD = /^zod(?:\/(?:v4|mini|v4-mini|v4\/mini))?$/
// What is not only building: the application's configuration, registries, a
// parse, and `meta`, which can name a schema for all to see.
const EFFECT = /^(?:config|setErrorMap|register|registry|globalRegistry|meta|compile|parse|parseAsync|safeParse|safeParseAsync|spa|encode|decode|encodeAsync|decodeAsync|safeEncode|safeDecode|safeEncodeAsync|safeDecodeAsync|validate|toJSONSchema|fromJSONSchema|constructor|prototype|__proto__|call|apply|bind)$/
const uncast = (n) => { while (/^(?:TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|ParenthesizedExpression)$/.test(n.type)) n = n.expression; return n }

// The constants of a parsed module that only build a schema: [statement,
// declarator, holder], `holder` for a list or an object that has schemas in
// it, or the names of an enum, and is not one. `ask(spec, name)` says whether what another module
// exports under a name is a schema.
export function pureSchemas (ast, ask = null) {
  const zod = new Set(); const taken = new Map()
  for (const st of ast.program.body) {
    if (st.type === 'ImportDeclaration') {
      for (const sp of st.specifiers) {
        if (st.importKind !== 'type' && sp.importKind !== 'type' && ZOD.test(st.source.value) && (sp.type !== 'ImportSpecifier' || (sp.imported.name || sp.imported.value) === 'z')) zod.add(sp.local.name)
        else if (ask && st.importKind !== 'type' && sp.importKind !== 'type' && sp.type === 'ImportSpecifier') taken.set(sp.local.name, [st.source.value, sp.imported.name || sp.imported.value])
      }
    }
  }
  if (!zod.size && !taken.size) return []
  // Objects of the file written as names and literals: Object.values() of one,
  // and keys() and entries(), read it and do nothing else.
  const tables = new Set(); let shadowed = false
  for (const st of ast.program.body) {
    const d = st.type === 'ExportNamedDeclaration' && st.declaration ? st.declaration : st
    if (d.id?.name === 'Object' || (d.specifiers || d.declarations || []).some((x) => (x.local || x.id)?.name === 'Object')) shadowed = true
    if (d.type !== 'VariableDeclaration' || d.kind !== 'const') continue
    for (const x of d.declarations) if (x.id.type === 'Identifier' && x.init && uncast(x.init).type === 'ObjectExpression' && uncast(x.init).properties.every((p) => p.type === 'ObjectProperty' && !p.computed && /^(?:String|Numeric|Boolean|Null)Literal$/.test(uncast(p.value).type))) tables.add(x.id.name)
  }
  const reads = (n) => {
    const c = n.callee
    if (shadowed || c.type !== 'MemberExpression' || c.computed || c.object.type !== 'Identifier' || c.object.name !== 'Object' || !/^(?:values|keys|entries)$/.test(c.property.name) || n.arguments.length !== 1) return false
    const of = uncast(n.arguments[0])
    return of.type === 'Identifier' && tables.has(of.name)
  }
  // Constants already found to be schemas: a call on one builds another.
  const schemas = new Set()
  // The value of an expression made of nothing but builders, literals, names
  // and functions that are only written down.
  const plain = (n) => {
    if (!n) return true
    n = uncast(n)
    switch (n.type) {
      case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral': case 'NullLiteral': case 'BigIntLiteral': case 'RegExpLiteral':
      case 'Identifier': case 'ArrowFunctionExpression': case 'FunctionExpression': return true
      case 'TemplateLiteral': return n.expressions.every((x) => uncast(x).type === 'Identifier')
      case 'UnaryExpression': return n.operator !== 'delete' && plain(n.argument)
      // 60 * 24 * 7: numbers alone, which call nothing.
      case 'BinaryExpression': return sum(n)
      case 'ArrayExpression': return n.elements.every((x) => !x || (x.type === 'SpreadElement' ? uncast(x.argument).type === 'Identifier' : plain(x)))
      case 'ObjectExpression': return n.properties.every((p) => p.type === 'SpreadElement' ? plain(p.argument) : (!p.computed || uncast(p.key).type === 'Identifier') && (p.type === 'ObjectMethod' || plain(p.value)))
      case 'MemberExpression': return !n.computed && plain(n.object)
      case 'CallExpression': return reads(n) || builds(n)
      default: return false
    }
  }
  const sum = (n) => { n = uncast(n); return n.type === 'NumericLiteral' || (n.type === 'BinaryExpression' && /^(?:[-+*/%]|\*\*)$/.test(n.operator) && sum(n.left) && sum(n.right)) }
  const builds = (n) => {
    n = uncast(n)
    if (n.type === 'Identifier') {
      if (taken.has(n.name)) { const [s, i] = taken.get(n.name); taken.delete(n.name); if (ask(s, i)) schemas.add(n.name) }
      return zod.has(n.name) || schemas.has(n.name)
    }
    if (n.type === 'MemberExpression') return !n.computed && n.property.type === 'Identifier' && !EFFECT.test(n.property.name) && builds(n.object)
    if (n.type === 'CallExpression') return uncast(n.callee).type === 'MemberExpression' && builds(n.callee) && n.arguments.every((x) => x.type !== 'SpreadElement' && plain(x))
    return false
  }
  // A list or an object written with a schema made in it. Nothing is called
  // on one: a method of it may be anything.
  const holds = (n) => {
    n = uncast(n)
    if (n.type !== 'ObjectExpression' && n.type !== 'ArrayExpression') return false
    let made = false
    const look = (x) => {
      x = x && uncast(x)
      if (!x) return true
      if (x.type === 'ObjectExpression') return x.properties.every((p) => p.type === 'SpreadElement' ? uncast(p.argument).type === 'Identifier' && held.has(uncast(p.argument).name) : p.type === 'ObjectProperty' && !p.computed && look(p.value))
      if (x.type === 'ArrayExpression') return x.elements.every((e) => !e || (e.type !== 'SpreadElement' && look(e)))
      if (x.type === 'CallExpression') { if (!builds(x)) return false; made = true; return true }
      return /Literal$/.test(x.type) ? plain(x) : /^(?:Identifier|ArrowFunctionExpression|FunctionExpression)$/.test(x.type)
    }
    return look(n) && (made || n.properties?.some((p) => p.type === 'SpreadElement'))
  }
  // `role.options`, `user.shape.role.enum`: the names of an enum, which
  // reading does nothing.
  const lists = (n) => { n = uncast(n); return n.type === 'MemberExpression' && !n.computed && /^(?:options|enum)$/.test(n.property.name) && builds(n.object) }
  const held = new Set()
  const out = []; const named = []; out.named = named
  for (const st of ast.program.body) {
    if (st.type === 'ExportDefaultDeclaration') { if (holds(st.declaration)) out.push([st, { id: { type: 'Identifier', name: '*default*' }, init: st.declaration }, true]); continue }
    const d = st.type === 'ExportNamedDeclaration' && st.declaration ? st.declaration : st
    if (d.type !== 'VariableDeclaration' || d.kind !== 'const' || d.declare) continue
    for (const x of d.declarations) {
      if (x.id.type !== 'Identifier' || !x.init) continue
      if (holds(x.init)) { held.add(x.id.name); out.push([st, x, true]); continue }
      if (lists(x.init)) { out.push([st, x, true]); continue }
      // Another name for a schema: nothing to mark, and a call on it builds.
      if (uncast(x.init).type === 'Identifier') { if (!zod.has(uncast(x.init).name) && builds(x.init)) { schemas.add(x.id.name); named.push(x.id.name) } continue }
      if (uncast(x.init).type !== 'CallExpression' || !builds(x.init)) continue
      schemas.add(x.id.name)
      out.push([st, x])
    }
  }
  return out
}

// What a module exports under a name: true for a schema, [spec, name] for
// what another module has, undefined for anything else.
export function schemaExports (code, ask) {
  const out = new Map(); const stars = []
  let ast
  try { ast = parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: false }) } catch { return { out, stars } }
  const found = pureSchemas(ast, ask)
  const made = new Set([...found.filter((x) => !x[2]).map(([, x]) => x.id.name), ...(found.named || [])])
  for (const st of ast.program.body) {
    if (st.type === 'ExportAllDeclaration' && st.exportKind !== 'type' && !st.exported) stars.push(st.source.value)
    if (st.type !== 'ExportNamedDeclaration' || st.exportKind === 'type') continue
    if (st.declaration && st.declaration.type === 'VariableDeclaration') for (const x of st.declaration.declarations) { if (x.id.type === 'Identifier' && made.has(x.id.name)) out.set(x.id.name, true) }
    for (const sp of st.specifiers || []) {
      if (sp.type !== 'ExportSpecifier' || sp.exportKind === 'type') continue
      const local = sp.local.name || sp.local.value; const as = sp.exported.name || sp.exported.value
      if (st.source) out.set(as, [st.source.value, local]); else if (made.has(local)) out.set(as, true)
    }
  }
  return { out, stars }
}

export function markPure (code, ask = null) {
  // A schema made of another module's needs no zod of its own.
  if (!/['"]zod(?:\/[\w/-]+)?['"]/.test(code) && !(ask && /\bimport\b[^;]*[Ss]chema/.test(code))) return null
  let ast
  try { ast = parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: false }) } catch { return null }
  const found = pureSchemas(ast, ask)
  if (!found.length) return null
  const s = new MagicString(code)
  for (const [, x] of found) {
    s.appendRight(x.init.start, '/* @__PURE__ */ (() => (')
    s.appendLeft(x.init.end, '))()')
  }
  return { code: s.toString(), map: s.generateMap({ hires: true }), marked: found.length }
}
