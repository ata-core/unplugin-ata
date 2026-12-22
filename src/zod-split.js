// Turbopack keeps zod on a page that loads a module with an import of zod,
// also where only code nothing reads used it, so a constant beside a schema
// costs the page all of zod. In a build for a page such a module is written
// in two: the part that does not need zod, at `<file>?ata-clean`, and the
// module itself, which takes that part from there. An importer that reads
// only names of the first part is pointed at it. Nothing is written twice:
// each declaration has one home, so state and identity stay as they were.
// What a module runs when it is loaded stays in the first part, in its order;
// where that needs zod, or the text does not settle it, the module is left
// whole.

import path from 'node:path'
import MagicString from 'magic-string'
import { parse } from '@babel/parser'
import { pureSchemas } from './zod-pure.js'
import { reads, still, quietClass, nameOf, ZOD_SPEC } from './zod-reach.js'

export const CLEAN = '?ata-clean'
const readModule = (code) => { try { return parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: false }) } catch { return null } }
const isType = (st) => (st.type.startsWith('TS') && st.type !== 'TSEnumDeclaration') || st.declare === true || st.exportKind === 'type'

// The names a node assigns to, a shadowed one included.
function writes (node, out) {
  const go = (n) => {
    if (n.type === 'AssignmentExpression') reads(n.left, out)
    else if (n.type === 'UpdateExpression') reads(n.argument, out)
    else if ((n.type === 'ForInStatement' || n.type === 'ForOfStatement') && n.left.type !== 'VariableDeclaration') reads(n.left, out)
    for (const k of Object.keys(n)) {
      if (k === 'loc' || k === 'extra' || /Comments$/.test(k)) continue
      const v = n[k]
      if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') go(c) } else if (v && typeof v.type === 'string') go(v)
    }
  }
  go(node)
  return out
}

const quote = (s) => JSON.stringify(s)
const spec = (i) => i.name === '*' ? `* as ${i.local}` : i.name === i.local ? i.local : `${/^[\w$]+$/.test(i.name) ? i.name : quote(i.name)} as ${i.local}`
// Values of the platform a schema is made from.
const KNOWN = /^(?:undefined|NaN|Infinity|process|File|FileList|Blob|FormData|Date|Map|Set|URL|RegExp)$/
// Whether a constant's value cannot change: a primitive, a function, a list
// or an object written `as const`, a schema. `name` answers for a name in it.
function fixedValue (x, kind, schema, name) {
  if (!x.init) return false
  if (schema) return [...reads(x.init, new Set(), true)].every(name)
  const go = (n, frozen) => {
    if (n.type === 'TSAsExpression' && n.typeAnnotation.type === 'TSTypeReference' && n.typeAnnotation.typeName.name === 'const') return go(n.expression, true)
    if (/^(?:TS(?:As|Satisfies|NonNull)Expression|ParenthesizedExpression)$/.test(n.type)) return go(n.expression, frozen)
    if (/^(?:String|Numeric|Boolean|Null|BigInt)Literal$/.test(n.type) || /^(?:ArrowFunction|Function)Expression$/.test(n.type)) return true
    if (n.type === 'Identifier') return kind === 'const' && name(n.name)
    if (n.type === 'TemplateLiteral') return n.expressions.every((e) => go(e, frozen))
    if (n.type === 'UnaryExpression') return n.operator !== 'delete' && go(n.argument, frozen)
    if (n.type === 'BinaryExpression') return go(n.left, frozen) && go(n.right, frozen)
    if (!frozen) return false
    if (n.type === 'ArrayExpression') return n.elements.every((e) => e && (e.type === 'SpreadElement' ? go(e.argument, true) : go(e, true)))
    if (n.type === 'ObjectExpression') return n.properties.every((p) => p.type === 'ObjectProperty' && !p.computed && go(p.value, true))
    return false
  }
  return go(x.init, false)
}
// The same for what a module exports under a name; `next(spec, name)` for one
// it takes from another.
export function fixedExport (code, name, next) {
  const ast = readModule(code)
  if (!ast) return false
  // An object with schemas in it is one other code could change.
  const pure = new Set(pureSchemas(ast).filter((p) => !p[2]).map(([, x]) => x))
  const all = new Set(); const decls = new Map(); const from = new Map(); let local = null
  for (const st of ast.program.body) {
    writes(st, all)
    if (st.type === 'ImportDeclaration') { for (const sp of st.specifiers) from.set(sp.local.name, [st.source.value, sp.type === 'ImportSpecifier' ? nameOf(sp.imported) : sp.type === 'ImportDefaultSpecifier' ? 'default' : '*']); continue }
    if (st.type === 'ExportNamedDeclaration' && !st.declaration) { for (const sp of st.specifiers) if (nameOf(sp.exported) === name) { if (st.source) return sp.type === 'ExportSpecifier' && next(st.source.value, nameOf(sp.local)); local = nameOf(sp.local) } continue }
    const d = st.type === 'ExportNamedDeclaration' ? st.declaration : st
    if (d.type === 'FunctionDeclaration' || d.type === 'TSEnumDeclaration') { decls.set(d.id.name, true) } else if (d.type === 'VariableDeclaration') for (const x of d.declarations) if (x.id.type === 'Identifier') decls.set(x.id.name, [x, d.kind])
    if (d !== st && d.id && d.id.name === name) local = name
    if (d !== st && d.type === 'VariableDeclaration' && d.declarations.some((x) => x.id.name === name)) local = name
  }
  if (local === null) return false
  const seen = new Set()
  const of = (n) => {
    if (seen.has(n)) return true
    seen.add(n)
    if (from.has(n)) { const [s, i] = from.get(n); return ZOD_SPEC.test(s) || (i !== '*' && next(s, i)) }
    if (!decls.has(n)) return KNOWN.test(n)
    if (all.has(n)) return false
    const d = decls.get(n)
    return d === true || fixedValue(d[0], d[1], pure.has(d[0]), of)
  }
  return of(local)
}
// Import statements for these bindings of one module.
const importText = (from, list) => {
  const out = []
  const named = list.filter((i) => i.name !== '*')
  for (const i of list) if (i.name === '*') out.push(`import ${spec(i)} from ${quote(from)}`)
  if (named.length) out.push(`import { ${named.map(spec).join(', ')} } from ${quote(from)}`)
  return out
}

// The two parts of a module, or null where it stays whole. `ask` answers for
// what it imports: `needs(spec, name)`, whether that name brings zod;
// `run(spec)`, for a module no name of which is read: 'drop' where loading it
// does nothing, 'keep' where it has to be loaded and brings no zod, 'zod'
// where it has to be and does; `names(spec)`, the names of it that come
// without zod.
export function splitModule (code, file, ask) {
  const ast = readModule(code)
  if (!ast) return null
  const directives = (ast.program.directives || []).map((d) => d.value.value)
  if (directives.includes('use server')) return null
  const ts = /\.[cm]?tsx?$/.test(file)
  const pure = new Set(pureSchemas(ast, ask.schema).map(([, x]) => x))
  const imports = []; const units = []; const order = []; const locals = new Map(); const exported = []
  for (const st of ast.program.body) {
    if (st.type === 'ImportDeclaration') {
      if (st.importKind === 'type') continue
      if ((st.attributes || []).length || (st.assertions || []).length || st.phase) return null
      const list = st.specifiers.filter((sp) => sp.importKind !== 'type').map((sp) => ({ local: sp.local.name, name: sp.type === 'ImportSpecifier' ? nameOf(sp.imported) : sp.type === 'ImportDefaultSpecifier' ? 'default' : '*' }))
      if (st.specifiers.length && !list.length) continue
      imports.push({ from: st.source.value, list, bare: !st.specifiers.length }); order.push(imports.at(-1))
      continue
    }
    if (st.type === 'ExportAllDeclaration') { if (st.exportKind !== 'type') { if ((st.attributes || []).length) return null; order.push({ from: st.source.value, star: true, out: true }) } continue }
    if (st.type === 'ExportNamedDeclaration' && st.source) {
      if ((st.attributes || []).length) return null
      if (st.exportKind !== 'type') order.push({ out: true, from: st.source.value, list: st.specifiers.filter((sp) => sp.exportKind !== 'type').map((sp) => ({ name: sp.type === 'ExportSpecifier' ? nameOf(sp.local) : '*', as: nameOf(sp.exported) })) })
      continue
    }
    if (st.type === 'ExportNamedDeclaration' && !st.declaration) { if (st.exportKind !== 'type') for (const sp of st.specifiers) if (sp.exportKind !== 'type') exported.push({ local: nameOf(sp.local), as: nameOf(sp.exported) }); continue }
    if (/^(?:TSModuleDeclaration|TSImportEqualsDeclaration|TSExportAssignment)$/.test(st.type) && !st.declare && st.importKind !== 'type') return null
    const d = (st.type === 'ExportNamedDeclaration' || st.type === 'ExportDefaultDeclaration') ? st.declaration : st
    if (d.type === 'TSModuleDeclaration' && !d.declare) return null
    if (isType(st) || isType(d) || d.type === 'EmptyStatement') continue
    const u = { st, names: new Set(), reads: reads(d, new Set()), writes: writes(d, new Set()), value: false, zod: false }
    if (d.type === 'FunctionDeclaration' || d.type === 'ClassDeclaration' || d.type === 'TSEnumDeclaration') {
      if (d.id) u.names.add(d.id.name)
      u.quiet = d.type === 'FunctionDeclaration' || (d.type === 'ClassDeclaration' && quietClass(d))
      if (st.type === 'ExportNamedDeclaration') exported.push({ local: d.id.name, as: d.id.name })
    } else if (d.type === 'VariableDeclaration') {
      for (const x of d.declarations) for (const n of reads(x.id, new Set())) { u.names.add(n); if (st.type === 'ExportNamedDeclaration') exported.push({ local: n, as: n }) }
      u.d = d; u.quiet = d.declarations.every((x) => x.id.type === 'Identifier' && (!x.init || pure.has(x) || still(x.init)))
      u.value = true
      // A call the text marks as pure may still call what it is given.
      u.made = new Set()
      for (const x of d.declarations) if (x.init) reads(x.init, u.made, pure.has(x) || /^(?:ArrowFunction|Function)Expression$/.test(x.init.type))
    } else { u.quiet = st.type === 'ExportDefaultDeclaration' && still(d); u.value = true }
    if (st.type === 'ExportDefaultDeclaration') { u.isDefault = true; exported.push({ unit: u, as: 'default' }) }
    for (const n of u.names) { if (locals.has(n)) return null; locals.set(n, u) }
    units.push(u)
  }
  const bound = new Map()
  for (const i of imports) for (const b of i.list) { b.from = i.from; bound.set(b.local, b) }
  // A name both imported and declared is a type beside a value.
  for (const n of bound.keys()) if (locals.has(n)) return null
  const zodName = new Map()
  const bringsZod = (n) => {
    const b = bound.get(n)
    if (!b) return false
    if (!zodName.has(n)) zodName.set(n, ask.needs(b.from, b.name))
    return zodName.get(n)
  }
  const assigned = new Set()
  for (const u of units) for (const n of u.writes) if (locals.has(n)) assigned.add(n)
  // What needs zod, what reads it, and a variable with whatever assigns it:
  // a module cannot assign to what it imports.
  for (let more = true; more;) {
    more = false
    const mark = (u) => { if (!u.zod) { u.zod = true; more = true } }
    for (const u of units) {
      if (!u.zod) for (const n of u.reads) if (bringsZod(n) || (locals.has(n) && locals.get(n).zod)) { mark(u); break }
      if (u.zod) for (const n of u.writes) if (locals.has(n)) mark(locals.get(n))
    }
  }
  const later = units.filter((u) => u.zod)
  if (later.some((u) => !u.quiet)) return null
  // The second part runs after all of the first, and maybe much later: a
  // value made there is the same only if nothing it is made from can change.
  const seen = new Set()
  const fixed = (n) => {
    if (seen.has(n)) return true
    seen.add(n)
    const b = bound.get(n)
    if (b) return ZOD_SPEC.test(b.from) || (b.name !== '*' && ask.fixed(b.from, b.name))
    const u = locals.get(n)
    if (!u) return KNOWN.test(n)
    if (assigned.has(n)) return false
    if (!u.made) return true
    const x = u.d.declarations.find((v) => v.id.type === 'Identifier' && v.id.name === n)
    return !!x && fixedValue(x, u.d.kind, pure.has(x), fixed)
  }
  for (const u of later) if (u.made && ![...u.made].every(fixed)) return null

  const used = (list) => { const s = new Set(); for (const u of list) for (const n of u.reads) s.add(n); return s }
  const cleanUnits = units.filter((u) => !u.zod)
  const inClean = used(cleanUnits); const inZod = used(later)
  const cleanOut = []; const zodOut = []; const names = new Set()
  const cleanHead = []; const zodHead = []
  for (const e of exported) {
    if (e.unit) { if (!e.unit.zod) names.add('default'); continue }
    const u = locals.get(e.local); const b = bound.get(e.local)
    if (!u && !b) { if (ts) continue; return null }
    if (u ? u.zod : bringsZod(e.local)) { zodOut.push(e); inZod.add(e.local) } else { cleanOut.push(e); names.add(e.as); inClean.add(e.local) }
  }
  const load = (from) => { const how = ask.run(from); if (how === 'zod') return false; if (how === 'keep') cleanHead.push(`import ${quote(from)}`); return true }
  const everywhere = new Set([...inClean, ...inZod])
  let unknown = false
  const reexport = (list) => list.map((x) => x.name === x.as ? x.name : `${/^[\w$]+$/.test(x.name) ? x.name : quote(x.name)} as ${/^[\w$]+$/.test(x.as) ? x.as : quote(x.as)}`).join(', ')
  let moved = later.length > 0 || zodOut.length > 0
  // In the order the module names them, which is the order they run in.
  for (const i of order) {
    if (!i.out) {
      if (i.bare) { if (!load(i.from)) return null; continue }
      const value = i.list.filter((b) => everywhere.has(b.local))
      // TypeScript erases an import no value is read from.
      if (!value.length && ts) continue
      const a = value.filter((b) => inClean.has(b.local)); const b = value.filter((x) => inZod.has(x.local))
      if (a.some((x) => bringsZod(x.local))) return null
      if (a.length) cleanHead.push(...importText(i.from, a)); else if (!load(i.from)) return null
      if (b.length) zodHead.push(...importText(i.from, b))
      continue
    }
    const f = i
    if (f.star) {
      if (!ask.needs(f.from, '*')) { cleanHead.push(`export * from ${quote(f.from)}`); zodHead.push(`export * from ${quote(f.from)}`); for (const n of ask.names(f.from) || []) if (n !== 'default') names.add(n); unknown = true; continue }
      moved = true
      const some = [...(ask.names(f.from) || [])].filter((n) => n !== 'default' && /^[\w$]+$/.test(n) && !names.has(n))
      if (some.length) { cleanHead.push(`export { ${some.join(', ')} } from ${quote(f.from)}`); for (const n of some) names.add(n) } else if (!load(f.from)) return null
      zodHead.push(`export * from ${quote(f.from)}`)
      continue
    }
    const a = []; const b = []
    for (const x of f.list) (x.name === '*' ? ask.needs(f.from, '*') : ask.needs(f.from, x.name)) ? b.push(x) : a.push(x)
    if (f.list.some((x) => x.name === '*')) { if (f.list.length > 1) return null; const t = `export * as ${f.list[0].as} from ${quote(f.from)}`; if (a.length) { cleanHead.push(t); names.add(a[0].as) } else { moved = true; zodHead.push(t); if (!load(f.from)) return null } continue }
    if (a.length) { cleanHead.push(`export { ${reexport(a)} } from ${quote(f.from)}`); for (const x of a) names.add(x.as) } else if (!load(f.from)) return null
    if (b.length) { moved = true; zodHead.push(`export { ${reexport(b)} } from ${quote(f.from)}`) }
  }
  if (!moved || names.size === 0) return null

  const self = quote('./' + path.basename(file) + CLEAN)
  const listOf = (l) => l.map((e) => e.local === e.as ? e.as : `${e.local} as ${/^[\w$]+$/.test(e.as) ? e.as : quote(e.as)}`).join(', ')
  // A declaration keeps its own `export`; the lists are written again.
  const written = (u) => u.st.type === 'ExportNamedDeclaration'
  const build = (mine, head, tail) => {
    const s = new MagicString(code)
    const keep = new Set(mine.map((u) => u.st))
    for (const st of ast.program.body) if (!keep.has(st)) s.remove(st.start, st.end)
    for (const d of ast.program.directives || []) s.remove(d.start, d.end)
    s.prepend(head.length ? head.join('; ') + ';' : '')
    if (tail.length) s.append('\n' + tail.join(';\n') + ';\n')
    return { code: s.toString(), map: s.generateMap({ hires: true, source: file, includeContent: true }) }
  }
  const lists = (l) => l.filter((e) => !(locals.has(e.local) && e.local === e.as && written(locals.get(e.local))))
  const tail = (l) => { const x = lists(l); return x.length ? [`export { ${listOf(x)} }`] : [] }
  // What the second part reads of the first, by names of its own there.
  const across = [...inZod].filter((n) => locals.has(n) && !locals.get(n).zod)
  const own = across.map((n) => `${n} as __ata_${n}`)
  const known = [...names].map((n) => /^[\w$]+$/.test(n) ? n : quote(n))
  return {
    names,
    unknown,
    clean: build(cleanUnits, cleanHead, [...tail(cleanOut), ...(own.length ? [`export { ${own.join(', ')} }`] : [])]),
    whole: build(later, [...directives.map(quote), `export { ${known.join(', ')} } from ${self}`, ...(across.length ? [`import { ${across.map((n) => `__ata_${n} as ${n}`).join(', ')} } from ${self}`] : []), ...zodHead], tail(zodOut)),
  }
}

// The imports of a module pointed at the first part of what they name, where
// it has every name they read. `partOf(spec)` gives { names, spec } or null.
export function redirectImports (code, file, partOf) {
  if (!/\bfrom\b/.test(code)) return null
  const ast = readModule(code)
  if (!ast || (ast.program.directives || []).some((d) => d.value.value === 'use server')) return null
  const s = new MagicString(code)
  const ts = /\.[cm]?tsx?$/.test(file)
  let values = null; let hit = false
  const read = () => {
    if (values) return values
    values = new Set()
    for (const st of ast.program.body) {
      if (st.type === 'ImportDeclaration' || (st.source && /^Export/.test(st.type)) || isType(st)) continue
      if (st.type === 'ExportNamedDeclaration' && !st.declaration) { for (const sp of st.specifiers) if (sp.exportKind !== 'type') values.add(nameOf(sp.local)) } else if (/^TS(?:ImportEquals|Module|ExportAssignment)/.test(st.type)) reads(st.moduleReference || st.expression || st, values)
      else reads(st, values)
    }
    return values
  }
  for (const st of ast.program.body) {
    if (!st.source || !st.specifiers || !st.specifiers.length || st.importKind === 'type' || st.exportKind === 'type' || (st.attributes || []).length) continue
    if (st.source.value.includes('?')) continue
    const part = partOf(st.source.value)
    if (!part) continue
    let list
    if (st.type === 'ImportDeclaration') {
      list = st.specifiers.filter((sp) => sp.importKind !== 'type' && (!ts || read().has(sp.local.name))).map((sp) => sp.type === 'ImportSpecifier' ? nameOf(sp.imported) : sp.type === 'ImportDefaultSpecifier' ? 'default' : '*')
    } else list = st.specifiers.filter((sp) => sp.exportKind !== 'type').map((sp) => sp.type === 'ExportSpecifier' ? nameOf(sp.local) : '*')
    if (!list.length || !list.every((n) => part.names.has(n))) continue
    s.overwrite(st.source.start, st.source.end, quote(part.spec)); hit = true
  }
  return hit ? { code: s.toString() } : null
}
