// A page often reads one plain value of a constant made with zod: the names
// of an enum (`roleSchema.options`), or the path of a route whose object also
// holds the schemas of its answers (`contract.notifications.get`). The import
// then brings the schema, and all of zod, for a few strings. In a build for a
// page such a read is written as the value it gives, and the import leaves
// the file where nothing else of it is read.
//
// `export const ROLES = roleSchema.options` is read the same way.
//
// It is done only where the value can be read from the text and nothing in
// the project changes it: an enum's names come from the application's own
// zod, an object is a literal of its module that every module of the project
// that imports it only reads by name. Anything else is left as written.

import MagicString from 'magic-string'
import { parse } from '@babel/parser'
import { changedByImporter, readModule, readZodFile, schemaSource, zodFor } from './zod-resolver.js'
import { reads, nameOf } from './zod-reach.js'

const parseModule = (code) => { try { return parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: false }) } catch { return null } }
const CAST = /^(?:TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|TSTypeAssertion|ParenthesizedExpression)$/
const uncast = (n) => { while (n && CAST.test(n.type)) n = n.expression; return n }
const isMember = (n) => n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression'
const CHANGES = /^(?:push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin)$/
const MOST = 4096
const isFn = (n) => !!n && /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(n.type)

// Each node with the nodes above it, types left out.
function each (root, f) {
  const go = (n, up) => {
    if (n.type.startsWith('TS') && !CAST.test(n.type) && !/^TS(?:Enum|ParameterProperty|InstantiationExpression|ExportAssignment|ModuleDeclaration|ModuleBlock|ImportEqualsDeclaration)/.test(n.type)) return
    f(n, up)
    for (const k of Object.keys(n)) {
      if (k === 'loc' || k === 'extra' || k === 'typeAnnotation' || k === 'returnType' || k === 'typeParameters' || k === 'typeArguments' || k === 'superTypeParameters' || k === 'implements' || /Comments$/.test(k)) continue
      const v = n[k]
      if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') go(c, [n, k, up]) } else if (v && typeof v.type === 'string') go(v, [n, k, up])
    }
  }
  go(root, null)
}
// Whether the name is given to something else anywhere under `root`.
function declared (root, name, but = null) {
  let hit = false
  const has = (p) => { if (p && reads(p, new Set()).has(name)) hit = true }
  each(root, (n) => {
    if (n === but) return
    if (n.type === 'VariableDeclarator') has(n.id)
    else if (isFn(n) || /^(?:Object|Class|ClassPrivate)Method$/.test(n.type)) { for (const p of n.params) has(p.type === 'TSParameterProperty' ? p.parameter : p); if (isFn(n) && n.id) has(n.id) } else if (/^Class(?:Declaration|Expression)$/.test(n.type) || n.type === 'TSEnumDeclaration' || n.type === 'TSModuleDeclaration') has(n.id && n.id.type === 'Identifier' ? n.id : null)
    else if (n.type === 'CatchClause') has(n.param)
  })
  return hit
}
// The declarator of a name at the top of a module.
function declaratorOf (ast, name) {
  for (const st of ast.program.body) { const d = st.type === 'ExportNamedDeclaration' && st.declaration ? st.declaration : st; if (d.type === 'VariableDeclaration') for (const x of d.declarations) if (x.id.type === 'Identifier' && x.id.name === name) return x }
  return null
}
// The value uses of a name, an import or export list left out.
function usesIn (root, name) {
  const out = []
  each(root, (n, up) => {
    if ((n.type !== 'Identifier' && n.type !== 'JSXIdentifier') || n.name !== name || !up) return
    const [p, k] = up
    if ((isMember(p) || p.type === 'JSXMemberExpression') && k === 'property' && !p.computed) return
    if (/^(?:Object|Class)(?:Property|Method)$/.test(p.type) && k === 'key' && !p.computed && !p.shorthand) return
    if (/^Import/.test(p.type) || p.type === 'JSXAttribute' || (/^(?:Labeled|Break|Continue)/.test(p.type) && k === 'label')) return
    // A shorthand property has its name twice in the tree.
    if (p.type === 'ObjectProperty' && p.shorthand && k === 'key') return
    out.push([n, up])
  })
  return out
}
// The names read one after the other from a use, each with its node.
function pathOf (n, up) {
  const out = []
  for (;;) {
    while (up && CAST.test(up[0].type)) { n = up[0]; up = up[2] }
    if (!up || !isMember(up[0]) || up[1] !== 'object') break
    const m = up[0]
    const key = !m.computed ? (m.property.type === 'Identifier' ? m.property.name : null) : m.property.type === 'StringLiteral' ? m.property.value : null
    if (key === null) break
    n = m; up = up[2]; out.push({ key, node: n, up })
  }
  return out
}
// Whether what stands at a node is written to, or handed to a method that
// changes it.
function changed (n, up) {
  while (up && CAST.test(up[0].type)) { n = up[0]; up = up[2] }
  if (!up) return false
  const [p, k] = up
  if ((p.type === 'AssignmentExpression' && k === 'left') || p.type === 'UpdateExpression' || (p.type === 'UnaryExpression' && p.operator === 'delete') || (/^For(?:In|Of)Statement$/.test(p.type) && k === 'left')) return true
  if (/^(?:Array|Object|Assignment)Pattern$/.test(p.type) || p.type === 'RestElement') return true
  if (!isMember(p) || k !== 'object') return false
  if (!p.computed && CHANGES.test(p.property.name)) return true
  return changed(p, up[2])
}

const primitive = (n) => {
  n = uncast(n)
  if (!n) return undefined
  if (n.type === 'StringLiteral' || n.type === 'NumericLiteral' || n.type === 'BooleanLiteral') return { value: n.value }
  if (n.type === 'NullLiteral') return { value: null }
  if (n.type === 'TemplateLiteral' && !n.expressions.length) return { value: n.quasis[0].value.cooked }
  return undefined
}
// A property of an object written in the text, null where the text does not
// settle it.
function property (o, key) {
  let hit = null
  for (const p of o.properties) {
    if (p.type !== 'ObjectProperty' || p.computed) return null
    const k = p.key.type === 'Identifier' ? p.key.name : p.key.value
    if (k === '__proto__') return null
    if (String(k) === key) { if (hit) return null; hit = p.value }
  }
  return hit
}
// The object of a module's exported constant, where the module itself never
// reads it again.
function literalOf (ast, name) {
  let init = null; let local = null
  for (const st of ast.program.body) {
    if (st.type === 'ExportNamedDeclaration' && !st.source && !st.declaration) for (const sp of st.specifiers) if (nameOf(sp.exported) === name) local = nameOf(sp.local)
    if (st.type === 'ExportNamedDeclaration' && st.declaration && st.declaration.type === 'VariableDeclaration') for (const x of st.declaration.declarations) if (x.id.name === name) local = name
  }
  if (local === null) return null
  // Exported under another name too, it can be changed through that one.
  let ways = 0
  for (const st of ast.program.body) {
    if (st.type === 'ExportNamedDeclaration' && !st.source) { for (const sp of st.specifiers) if (nameOf(sp.local) === local) ways++; if (st.declaration && st.declaration.type === 'VariableDeclaration') for (const x of st.declaration.declarations) if (x.id.name === local) ways++ }
    if (st.type === 'ExportDefaultDeclaration' && uncast(st.declaration).name === local) ways++
  }
  if (ways > 1) return null
  for (const st of ast.program.body) {
    const d = st.type === 'ExportNamedDeclaration' && st.declaration ? st.declaration : st
    if (d.type === 'VariableDeclaration' && d.kind === 'const') for (const x of d.declarations) if (x.id.type === 'Identifier' && x.id.name === local) init = uncast(x.init)
  }
  if (!init || init.type !== 'ObjectExpression') return null
  const used = usesIn(ast.program, local).filter(([, up]) => !(up[0].type === 'VariableDeclarator' && up[1] === 'id') && !/^Export/.test(up[0].type))
  return used.length ? null : init
}

// What a function of the file reads of its parameter `at`: the names, or null
// where it does anything else with it.
function readsOfParameter (ast, call, at) {
  if (call.callee.type !== 'Identifier' || call.arguments.slice(0, at).some((a) => a.type === 'SpreadElement')) return null
  const name = call.callee.name
  let fn = null; let own = null
  for (const st of ast.program.body) {
    const d = (st.type === 'ExportNamedDeclaration' || st.type === 'ExportDefaultDeclaration') && st.declaration ? st.declaration : st
    if (d.type === 'FunctionDeclaration' && d.id && d.id.name === name) { fn = d; own = d }
    if (d.type === 'VariableDeclaration' && d.kind === 'const') for (const x of d.declarations) if (x.id.type === 'Identifier' && x.id.name === name && isFn(x.init)) { fn = x.init; own = x }
  }
  if (!fn || !fn.body || declared(ast.program, name, own)) return null
  if (usesIn(ast.program, name).some(([n, up]) => changed(n, up) && !(up[0] === own))) return null
  const p = fn.params[at]
  if (!p || p.type !== 'Identifier' || fn.params.slice(0, at).some((q) => q.type === 'RestElement')) return null
  if (fn.params.some((q, i) => i !== at && reads(q, new Set()).has(p.name)) || declared(fn.body, p.name)) return null
  let whole = false
  each(fn.body, (n) => { if (n.type === 'Identifier' && (n.name === 'arguments' || n.name === 'eval')) whole = true })
  if (whole) return null
  const keys = new Set()
  for (const [n, up] of usesIn(fn.body, p.name)) {
    const first = pathOf(n, up)[0]
    if (!first || changed(first.node, first.up) || (first.up && /^(?:Optional)?CallExpression$/.test(first.up[0].type) && first.up[1] === 'callee')) return null
    keys.add(first.key)
  }
  return keys
}

// The reads of an object's plain values in a module, as [start, end, value]
// (`whole` for an object of them), null where the module does anything else
// with it.
function plainReads (ast, name, object) {
  const out = []
  for (const [n, up] of usesIn(ast.program, name)) {
    const path = pathOf(n, up)
    let at = object; let hit = null; let last = null
    for (const step of path) {
      const v = uncast(property(at, step.key))
      if (!v) return null
      last = step
      const p = primitive(v)
      if (p) { hit = p; break }
      if (v.type !== 'ObjectExpression') return null
      at = v
    }
    if (!last) return null
    if (hit) { if (changed(last.node, last.up)) return null; out.push([last.node, hit.value, last.up]); continue }
    const [p, k] = last.up || []
    if (!p || p.type !== 'CallExpression' || k !== 'arguments') return null
    const keys = readsOfParameter(ast, p, p.arguments.indexOf(last.node))
    if (!keys) return null
    const value = {}
    for (const key of keys) { const v = primitive(property(at, key)); if (!v) return null; value[key] = v.value }
    out.push([last.node, value])
  }
  return out
}

const plainEnum = (v) => v !== null && typeof v === 'object' && Object.keys(v).length > 0 && !Object.keys(v).includes('__proto__') && Object.values(v).every((x) => typeof x === 'string' || (typeof x === 'number' && Number.isFinite(x) && !Object.is(x, -0)))

// Whether a module makes schemas, or may hand on what another makes.
export const kindOf = (code) => ({ zod: /['"]zod(?:\/[\w/-]+)?['"]/.test(code), hands: /\bexport\b[^;'"]*\bfrom\b/.test(code) })

// `{ code, map, files }`, null where the file has no such read. `resolve`
// finds a module of the project, `text(file)` its source, `kind(file)` what
// kindOf says of it, `inert(file)` says that loading it does nothing,
// `importers(file)` gives every module of the
// project that names it with the specifiers it does so by, null where that is
// not known.
export function readsForPage (code, file, { resolve, text, kind, inert, importers }) {
  if (!/\bimport\b/.test(code)) return null
  // Asked of the text first: most files read nothing of the kind.
  const targets = new Map()
  for (const m of code.matchAll(/\bimport\s+(?!type\b)(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\2/g)) {
    if (/^zod(?:\/|$)/.test(m[3]) || targets.has(m[3])) continue
    const to = resolve(m[3], file)
    if (!to || to === file || to.split(/[\\/]/).includes('node_modules')) continue
    // Most modules have nothing to do with zod.
    const { zod, hands } = kind(to)
    if (!zod && !hands) continue
    for (const part of m[1].split(',')) {
      const [name, local = name] = part.trim().split(/\s+as\s+/)
      if (!/^[\w$]+$/.test(local) || !/^[\w$]+$/.test(name)) continue
      const at = `(?<![\\w$.])${local.replace(/\$/g, '\\$')}\\b[^\\w$;=]{0,40}?\\.\\s*`
      const names = new RegExp(at + '(?:enum|options|shape)\\b').test(code) || (zod && new RegExp(`\\bconst\\s+${name.replace(/\$/g, '\\$')}\\s*(?::[^=;]*)?=\\s*[\\w$]+(?:\\s*\\.\\s*[\\w$]+)*?\\s*\\.\\s*(?:enum|options)\\b`).test(text(to) || ''))
      if (!names && !new RegExp(at + '[\\w$]').test(code) && !new RegExp(at.replace(/\\\.\\s\*$/, '') + '\\[').test(code)) continue
      // An object is read where its module makes schemas; an enum may also
      // come through a module that hands on what another has.
      if (names || (zod && new RegExp(`\\b(?:const|let|var)\\s+${name.replace(/\$/g, '\\$')}\\b`).test(text(to) || '') && new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b[^=;]*=\\s*\\(?\\{`).test(text(to) || ''))) { targets.set(m[3], to); break }
    }
  }
  if (!targets.size) return null
  const ast = parseModule(code)
  if (!ast || (ast.program.directives || []).some((d) => d.value.value === 'use server')) return null
  const info = readZodFile(ast, false)
  if (!info) return null
  const s = new MagicString(code)
  const files = new Set(); const consts = []; const gone = new Map()
  // One place for one value: a component that is given an enum's names gets
  // the same list each time.
  const held = new Map()
  const hoist = (key, js) => { if (!held.has(key)) { const name = `__ataRead${held.size}`; held.set(key, name); consts.push(`const ${name} = ${js};`) } return held.get(key) }
  const write = (v) => JSON.stringify(v).replace(/[\u2028\u2029]/g, (c) => c === '\u2028' ? '\\u2028' : '\\u2029')
  if (code.includes('__ataRead')) return null

  for (const st of ast.program.body) {
    if (st.type !== 'ImportDeclaration' || st.importKind === 'type' || !targets.has(st.source.value) || (st.attributes || []).length) continue
    const to = targets.get(st.source.value)
    for (const sp of st.specifiers) {
      if (sp.type !== 'ImportSpecifier' || sp.importKind === 'type') continue
      const name = sp.local.name; const from = nameOf(sp.imported)
      const uses = usesIn(ast.program, name)
      if (!uses.length || declared(ast.program, name)) continue
      const edits = enumReads(to, from, name, uses) || namedReads(to, from, name, uses) || objectReads(to, from, name)
      if (!edits || (!edits.rest && !inert(to))) continue
      for (const [node, js, up] of edits) {
        // `{ name }` cannot hold a member read, so a value never lands in a
        // shorthand; a number needs its parentheses before a dot.
        const dot = up && isMember(up[0]) && up[1] === 'object'
        s.overwrite(node.start, node.end, dot && /^-?\d/.test(js) ? `(${js})` : js)
      }
      files.add(to)
      // Where the schema is also part of a form, the import leaves with it.
      if (!gone.has(st)) gone.set(st, new Set())
      if (!edits.rest) gone.get(st).add(sp)
    }
  }
  function enumReads (to, from, name, uses) {
    const steps = []; let rest = false
    const partly = /@hookform\/resolvers\/zod|\.(?:safeP|p)arse\(/.test(code)
    for (const [n, up] of uses) {
      const path = pathOf(n, up)
      // `schema.options`, or that of a field: `schema.shape.role.options`.
      let i = 0
      while (path[i] && path[i].key === 'shape' && path[i + 1]) i += 2
      if (!path[i] || (path[i].key !== 'enum' && path[i].key !== 'options')) { if (!partly) return null; rest = true; continue }
      if (changed(path[i].node, path[i].up)) return null
      steps.push([path[i], path.slice(0, i).map((p) => p.key)])
    }
    if (!steps.length) return null
    const schema = schemaOf(name, info, code, file)
    if (!schema) return null
    const out = []; out.rest = rest
    for (const [step, above] of steps) {
      const v = namesOf(schema, above, step.key)
      if (!v) return null
      // One name of the enum is written as it is.
      const next = pathOf(step.node, step.up)[0]
      if (step.key === 'enum' && next && Object.prototype.hasOwnProperty.call(v, next.key)) { out.push([next.node, write(v[next.key]), next.up]); continue }
      const js = write(v)
      if (js.length > MOST) return null
      out.push([step.node, hoist(to + '\0' + from + '\0' + [...above, step.key].join('.'), js), step.up])
    }
    return others(to, from, (ast, local) => usesIn(ast.program, local).every(([n, up]) => { const p = pathOf(n, up).find((p) => p.key === 'options' || p.key === 'enum'); return !p || !changed(p.node, p.up) })) ? out : null
  }
  // The schema a name of a module stands for, built with the application's zod.
  function schemaOf (name, of, code, file) {
    const ctx = { resolve, read: (f) => { files.add(f); return readModule(f, parse) }, changed: (f, name) => changedByImporter(f, name, importers, (g) => readModule(g, parse)), file, depth: 0, stack: new Set(), zods: [] }
    const src = schemaSource(name, { ...of, zod: of.zod }, code, true, {}, ctx)
    if (!src) return null
    const zods = ctx.zods.length ? ctx.zods : of.zod ? [{ file, source: of.zod.source, kind: of.zod.kind }] : []
    if (!zods.length) return null
    const z = zodFor(zods[0].file, zods[0].source, zods[0].kind)
    if (!z) return null
    for (const m of zods) { const other = zodFor(m.file, m.source, m.kind); if (!other || other.object !== z.object) return null }
    try { return new Function('__ataZ', (of.zod ? `const ${of.zod.local} = __ataZ;\n` : '') + src.text)(z) } catch { return null }
  }
  // The names of the enum at a place of a schema (`['shape', 'role']`).
  function namesOf (node, above, key) {
    for (let j = 0; j < above.length; j += 2) { const shape = node && node._zod && node._zod.def.type === 'object' ? node._zod.def.shape : null; node = shape && Object.prototype.hasOwnProperty.call(shape, above[j + 1]) ? shape[above[j + 1]] : null }
    if (!node || !node._zod || node._zod.def.type !== 'enum') return null
    const v = node[key]
    return (key === 'enum' ? plainEnum(v) : Array.isArray(v) && plainEnum({ ...v })) ? v : null
  }
  // `export const ROLES = roleSchema.options`: the constant is the list.
  function namedReads (to, from, name, uses) {
    const code = text(to)
    const ast = code && parseModule(code); const of = ast && readZodFile(ast, false)
    const local = of && of.exports.get(from); const c = local && of.consts.get(local)
    if (!c || c.local || declared(ast.program, local, declaratorOf(ast, local))) return null
    const init = uncast(c.init); let at = init; const keys = []
    while (at && isMember(at)) { if (at.computed || at.optional || at.property.type !== 'Identifier') return null; keys.unshift(at.property.name); at = uncast(at.object) }
    const key = keys.pop()
    if (!at || at.type !== 'Identifier' || (key !== 'options' && key !== 'enum') || keys.length % 2 || keys.some((k, i) => i % 2 === 0 && k !== 'shape')) return null
    const quiet = (list) => list.every(([n, up]) => !changed(n, up))
    if (!quiet(uses) || !quiet(usesIn(ast.program, local).filter(([, up]) => !(up[0].type === 'VariableDeclarator' && up[1] === 'id')))) return null
    const schema = schemaOf(at.name, of, code, to)
    const v = schema && namesOf(schema, keys, key); const js = v && write(v)
    if (!js || js.length > MOST) return null
    if (!others(to, from, (ast, local) => !declared(ast.program, local) && quiet(usesIn(ast.program, local)))) return null
    files.add(to)
    const out = []
    for (const [n, up] of uses) {
      const next = key === 'enum' ? pathOf(n, up)[0] : null
      if (next && Object.prototype.hasOwnProperty.call(v, next.key)) { out.push([next.node, write(v[next.key]), next.up]); continue }
      // `{ ROLES }` would lose its name, and a tag is not a list.
      if (n.type !== 'Identifier' || (up[0].type === 'ObjectProperty' && up[0].shorthand)) return null
      out.push([n, hoist(to + '\0' + from, js), up])
    }
    return out
  }
  function objectReads (to, from, name) {
    const other = parseModule(text(to) || '')
    const object = other && literalOf(other, from)
    if (!object) return null
    const own = plainReads(ast, name, object)
    if (!own) return null
    if (!others(to, from, (ast, local) => !declared(ast.program, local) && plainReads(ast, local, object) !== null)) return null
    return own.map(([node, v, up = null]) => {
      const js = write(v)
      return [node, v !== null && typeof v === 'object' ? hoist(to + '\0' + from + '\0' + js, js) : js, up]
    })
  }
  // Whether every other module that names this one passes `fits` for what it
  // imports of it under the name. One that hands it on, or takes all of it
  // under one name, does not.
  function others (to, from, fits) {
    const list = importers(to)
    if (!list) return false
    for (const [f, specs] of list) {
      if (f === file) { if (specs.size > 1) return false; continue }
      const t = text(f)
      if (t === null) return false
      files.add(f)
      if (!t.includes(from) && !/\*/.test(t)) continue
      const a = parseModule(t)
      if (!a) return false
      for (const st of a.program.body) {
        if (!st.source || !specs.has(st.source.value) || st.importKind === 'type' || st.exportKind === 'type') continue
        if (st.type === 'ExportAllDeclaration') return false
        for (const sp of st.specifiers) {
          if (sp.importKind === 'type' || sp.exportKind === 'type') continue
          if (sp.type === 'ImportNamespaceSpecifier' || sp.type === 'ExportNamespaceSpecifier') return false
          if (st.type === 'ExportNamedDeclaration') { if (nameOf(sp.local) === from) return false; continue }
          if (sp.type === 'ImportSpecifier' && nameOf(sp.imported) === from && !fits(a, sp.local.name)) return false
        }
      }
      // import() and require() give all of it.
      let all = false
      each(a.program, (n) => { if (/^(?:Optional)?CallExpression$/.test(n.type) && (n.callee.type === 'Import' || n.callee.name === 'require') && n.arguments[0] && specs.has(n.arguments[0].value)) all = true })
      if (all) return false
    }
    return true
  }

  if (!gone.size) return null
  const ts = /\.[cm]?tsx?$/.test(file)
  let first = true
  for (const [st, sps] of gone) {
    const left = st.specifiers.filter((sp) => !sps.has(sp))
    const said = (l) => l.map((sp) => code.slice(sp.start, sp.end)).join(', ')
    const src = code.slice(st.source.start, st.source.end)
    const out = []
    if (left.length || !sps.size) {
      const def = left.filter((sp) => sp.type === 'ImportDefaultSpecifier'); const named = left.filter((sp) => sp.type === 'ImportSpecifier')
      out.push(`import ${[...def.map((sp) => sp.local.name), ...(named.length ? [`{ ${said(named)} }`] : [])].join(', ')} from ${src};`)
    }
    // The file may still say `typeof schema` in a type.
    if (ts && sps.size) out.push(`import type { ${said([...sps])} } from ${src};`)
    if (first) { out.push(...consts); first = false }
    // The lines stay where they were.
    s.overwrite(st.start, st.end, out.join(' ') + '\n'.repeat(code.slice(st.start, st.end).split('\n').length - 1))
  }
  files.delete(file)
  return { code: s.toString(), map: s.generateMap({ hires: true, source: file, includeContent: true }), files: [...files] }
}
