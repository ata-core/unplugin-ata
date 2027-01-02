// Compile-away: `new Validator(schema)` from ata-validator, with a schema the
// build can read, becomes a validator compiled at build time, so the runtime
// compiler stays out of the bundle. The source is left as the author wrote it;
// only the emitted module changes.
//
// A call is replaced only when every one of these holds, and left alone
// otherwise, so turning this on can cost a saving but not change behaviour:
//   - `Validator` is a named import from 'ata-validator', declared once;
//   - the call has exactly one argument, and that argument is a value the
//     build can read without running code: an object literal, a top-level
//     `const` bound to one, the default import of a relative `.json` file, or
//     `defineSchema(...)` around any of those;
//   - the result is assigned to a `const` declared once in the file, not
//     exported, and every other use of that name calls validate(),
//     isValidObject(), validateJSON() or isValidJSON() on it, or hands it
//     over as a value (`body: check` in a route's options, `resolver(check)`),
//     where the wrapper carries Standard Schema (ata-validator 1.60.0) and
//     answers a consumer that reads `~standard` as the runtime does. Such a
//     consumer calling anything else on it gets a TypeError, not a wrong
//     answer; a use that reads a property of the instance keeps the runtime;
//   - ata-validator's compiledModuleFor() returns a module for the schema. It
//     declines schemas the replacement would not answer exactly as the runtime
//     does (custom error messages, shapes its error generator cannot express),
//     and ata's own test suite holds the rest to the runtime's results. The
//     wrapper gets the schema as the runtime reads it, compiledSchemaFor(), so
//     it fills defaults and orders errors the same way.
// The compiled module is inlined as a function scope next to the imports; it
// imports nothing, so no virtual module or extra file is involved.
//
// `ataResolver(schema)` from @hookform/resolvers/ata-validator becomes
// `ataCompiledResolver(module)` the same way, where the installed resolvers
// have it and ata-validator writes modules in the runtime's error order:
//   - the schema is a value the build can read, as above, and the call passes
//     no validator options (nothing reproduces coerceTypes or the like in a
//     module), or passes `undefined` or `{}` for them and a literal
//     `{ raw: <boolean> }` for the resolver's own options;
//   - compiledModuleFor() returns a module for the schema, written with
//     `order: true`, so its errors come in the runtime's order, and it exports
//     applyDefaults where the schema has a default, which the compiled resolver
//     calls first where the runtime fills defaults (unasked in ata-validator
//     1.x, under `useDefaults: true` from 2.0). The resolver then answers as
//     ataResolver does; the resolvers' own tests hold the two to each other.
//
// `<Form schema={schema} validator={validator} />`, where `validator` is the
// default import of @rjsf/validator-ata and Form comes from an rjsf form
// package, gets a precompiled validator for that schema the same way, written
// by rjsf's own compileSchemaValidatorsCode from the installed copy:
//   - the element has no spread attributes, and `schema` is a value the build
//     can read, as above;
//   - the module is written in the runtime's error order and fills defaults
//     before the check, as rjsf's runtime validator does (core.js rjsfCompiler).
// rjsf's tests hold the precompiled validator to the runtime one.
//
// `schemaOf<T>()` from ata-validator, with `T` a named type, stands for the
// JSON Schema of that type, read with the TypeScript checker (`typeSchema` in
// the options, from core.js): the call is replaced by the schema as a literal,
// and `new Validator(schemaOf<T>())` then compiles like any static schema. A
// call the generator cannot answer (an inline type literal, a name it does
// not find, the generator not installed) is a build error: the function has
// no run-time form, so leaving the call in place would throw on load.

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'
import { parse } from '@babel/parser'
import MagicString from 'magic-string'
import { plainFieldsRead, readsOnlyPlainFields, readsOnlyIssueFields, readsOnlySuccess, readsOnlyValid, readsOnlyNodeFields } from './error-use.js'
import { needsIdna, IDNA_SPECIFIER, ataSpecifier } from './feature-core.js'
import { closesOver } from './zod.js'
import { keywordsFor, keywordsModule, keywordsPlaces } from './keywords.js'
import { ownKernel } from './nodes-kernel.js'
import { directModule } from './direct.js'
import { workspaceResolve, relativeResolve } from './workspace-resolve.js'
import { planObject, piecesText } from './zod-object.js'
import { DIRECT_IMPORT, directForm, directRuntime, namesInside, usesDefaults } from './zod-direct.js'
import { ZOD_RESOLVERS, issueCodesAsText, changedByImporter, platformRead, zodRuntimeFor, opsOf, ZOD_RUNTIME_IMPORTS, planZod, planThrow, resolverUnions, ZOD_THROWS, ZOD_TAKE, takeShape, zodObjectFor, parseRefusal, selfCheck, zodFor, fnText, readZodFile, readModule, readWhole, schemaSource, usesOf, liveSchema, liveText, givenFn, givenText, superFn, MARK } from './zod-resolver.js'

// How `file` names what `from` imports as `spec`: a path is written from
// `file`, and any other name is good for both only within one package.
const packageOf = (file) => { let dir = path.dirname(file); for (;;) { if (fs.existsSync(path.join(dir, 'package.json'))) return dir; const up = path.dirname(dir); if (up === dir) return null; dir = up } }
const specifierFrom = (spec, from, file) => {
  if (!/^\.\.?(?:\/|$)/.test(spec)) return packageOf(from) === packageOf(file) ? spec : null
  const at = path.relative(path.dirname(file), path.resolve(path.dirname(from), spec)).split(path.sep).join('/')
  return at.startsWith('../') ? at : './' + at
}

const METHODS = new Set(['validate', 'isValidObject', 'validateJSON', 'isValidJSON'])
const NOT_STATIC = Symbol('not static')
// The builders of ata-validator/t that take only values. refine and
// recursive take a function and stay on the runtime.
const T_PURE = new Set(['string', 'number', 'integer', 'boolean', 'null', 'literal', 'const', 'enum', 'array', 'tuple', 'record', 'object', 'optional', 'union', 'intersect', 'ref', 'any', 'unknown', 'never', 'pick', 'omit', 'partial', 'required', 'composite'])

// Keys that hold child nodes. Types are left out on purpose: they are erased
// before anything runs, so a name used in a type annotation says nothing about
// how the value is used.
function children(node) {
  const out = []
  for (const key in node) {
    if (key === '__parent' || key === 'loc' || key === 'start' || key === 'end' || key === 'extra' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments') continue
    if (key === 'typeAnnotation' || key === 'returnType' || key === 'typeParameters' || key === 'superTypeParameters' || key === 'implements') continue
    const v = node[key]
    if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') out.push([c, key]) }
    else if (v && typeof v.type === 'string') out.push([v, key])
  }
  return out
}

function isTypeOnly(node) {
  return node.type.startsWith('TS') && !['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'TSParameterProperty'].includes(node.type)
}

// Every binding a pattern introduces.
function bindingNames(pattern, out) {
  if (!pattern) return out
  switch (pattern.type) {
    case 'Identifier': out.push(pattern.name); break
    case 'ObjectPattern': for (const p of pattern.properties) bindingNames(p.type === 'RestElement' ? p.argument : p.value, out); break
    case 'ArrayPattern': for (const e of pattern.elements) bindingNames(e, out); break
    case 'AssignmentPattern': bindingNames(pattern.left, out); break
    case 'RestElement': bindingNames(pattern.argument, out); break
    case 'TSParameterProperty': bindingNames(pattern.parameter, out); break
  }
  return out
}

// One walk: how many times each name is declared anywhere in the file, and
// every identifier in a value position together with its parent.
function scan(ast) {
  const declared = new Map()
  const refs = []
  const declare = (name) => declared.set(name, (declared.get(name) || 0) + 1)
  const visit = (node, parent, key) => {
    if (isTypeOnly(node)) return
    switch (node.type) {
      case 'VariableDeclarator': for (const n of bindingNames(node.id, [])) declare(n); break
      case 'FunctionDeclaration': case 'FunctionExpression': case 'ArrowFunctionExpression': case 'ObjectMethod': case 'ClassMethod': case 'ClassPrivateMethod':
        if (node.id && node.type !== 'FunctionExpression') declare(node.id.name)
        if (node.type === 'FunctionExpression' && node.id) declare(node.id.name)
        for (const p of node.params) for (const n of bindingNames(p, [])) declare(n)
        break
      case 'ClassDeclaration': case 'ClassExpression': if (node.id) declare(node.id.name); break
      case 'ImportSpecifier': case 'ImportDefaultSpecifier': case 'ImportNamespaceSpecifier': declare(node.local.name); break
      case 'CatchClause': for (const n of bindingNames(node.param, [])) declare(n); break
      case 'Identifier': {
        const binding = parent && ((parent.type === 'VariableDeclarator' && key === 'id') || (key === 'params') || ((parent.type === 'ImportSpecifier' || parent.type === 'ImportDefaultSpecifier' || parent.type === 'ImportNamespaceSpecifier')) || ((parent.type === 'FunctionDeclaration' || parent.type === 'FunctionExpression' || parent.type === 'ClassDeclaration' || parent.type === 'ClassExpression') && key === 'id'))
        const propertyName = parent && (((parent.type === 'MemberExpression' || parent.type === 'OptionalMemberExpression') && key === 'property' && !parent.computed) || ((parent.type === 'ObjectProperty' || parent.type === 'ObjectMethod' || parent.type === 'ClassProperty' || parent.type === 'ClassMethod') && key === 'key' && !parent.computed && !parent.shorthand) || parent.type === 'LabeledStatement' || parent.type === 'BreakStatement' || parent.type === 'ContinueStatement' || (parent.type === 'ImportSpecifier' && key === 'imported') || (parent.type === 'ExportSpecifier' && key === 'exported'))
        if (!binding && !propertyName) refs.push({ node, parent, key })
        return
      }
    }
    for (const [child, k] of children(node)) { child.__parent = node; visit(child, node, k) }
  }
  visit(ast.program, null, null)
  return { declared, refs }
}

// Whether every use of the constant `name` in its file leaves its value as
// written, so that the value read at build time is the one the runtime gets:
// an argument (the schema or the options) of `new Validator(...)` or
// `ataResolver(...)`, possibly through `defineSchema(...)`, the t builder and
// object or array literals, or the value of another top-level constant that
// passes the same test, or an export. Anything else, a
// write such as `schema.required = [...]`, a call that could change it, or a
// second name for it, keeps the call on the runtime: a schema changed after it
// was written was compiled as written and accepted what the runtime rejects.
function readOnly(name, ctx, seen = new Set()) {
  if (!ctx.refs) return false
  if (seen.has(name)) return true
  seen.add(name)
  for (const r of ctx.refs) {
    if (r.node.name !== name) continue
    if (!readOnlyUse(r, ctx, seen)) return false
  }
  return true
}

function readOnlyUse(r, ctx, seen) {
  if (r.parent && r.parent.type === 'ExportSpecifier') return true
  let node = r.node
  let up = r.parent
  for (;;) {
    if (!up) return false
    if (up.type === 'JSXExpressionContainer') {
      return ctx.rjsfSchemaAttrs !== undefined && ctx.rjsfSchemaAttrs.has(up)
    } else if (up.type === 'ObjectProperty') {
      if (up.value !== node) return false
    } else if (up.type === 'NewExpression' || up.type === 'CallExpression') {
      if (!up.arguments.includes(node)) return false
      const c = up.callee
      // `new Validator(...)` and `ataResolver(...)` take the value and end here.
      if (c.type === 'Identifier' && ctx.consumers && ctx.consumers.has(c.name)) return true
      // `v.addSchema(doc)` on a validator whose documents the build reads (planWeb).
      if (ctx.addSchemaOf && c.type === 'MemberExpression' && !c.computed && c.object.type === 'Identifier' && ctx.addSchemaOf.has(c.object.name) && c.property.type === 'Identifier' && c.property.name === 'addSchema') return true
      // `defineSchema(...)` and the t builder hand it on: follow where the call goes.
      const passes = (c.type === 'Identifier' && c.name === ctx.defineSchema) ||
        (ctx.tName && c.type === 'MemberExpression' && !c.computed && c.object.type === 'Identifier' && c.object.name === ctx.tName)
      if (!passes) return false
    } else if (up.type === 'VariableDeclarator') {
      if (up.init !== node || up.id.type !== 'Identifier') return false
      const list = up.__parent
      const top = list && list.type === 'VariableDeclaration' && list.kind === 'const' && list.__parent &&
        (list.__parent.type === 'Program' || list.__parent.type === 'ExportNamedDeclaration')
      return top ? readOnly(up.id.name, ctx, seen) : false
    } else if (up.type === 'ExportDefaultDeclaration') {
      return true
    } else if (!(up.type === 'ObjectExpression' || up.type === 'ArrayExpression' || up.type === 'TSAsExpression' ||
        up.type === 'TSSatisfiesExpression' || up.type === 'TSNonNullExpression' || up.type === 'ParenthesizedExpression')) {
      return false
    }
    node = up
    up = up.__parent
  }
}

// The value an expression stands for, when reading it needs no code to run.
function staticValue(node, ctx, seen = new Set()) {
  switch (node.type) {
    case 'TSAsExpression': case 'TSSatisfiesExpression': case 'TSNonNullExpression': case 'TSTypeAssertion': case 'ParenthesizedExpression':
      return staticValue(node.expression, ctx, seen)
    case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral': return node.value
    case 'NullLiteral': return null
    case 'TemplateLiteral': return node.expressions.length === 0 ? node.quasis[0].value.cooked : NOT_STATIC
    case 'UnaryExpression': return node.operator === '-' && node.argument.type === 'NumericLiteral' ? -node.argument.value : NOT_STATIC
    case 'ArrayExpression': {
      const out = []
      for (const el of node.elements) {
        if (!el || el.type === 'SpreadElement') return NOT_STATIC
        const v = staticValue(el, ctx, seen)
        if (v === NOT_STATIC) return NOT_STATIC
        out.push(v)
      }
      return out
    }
    case 'ObjectExpression': {
      const out = {}
      for (const p of node.properties) {
        if (p.type !== 'ObjectProperty' || p.computed) return NOT_STATIC
        const k = p.key.type === 'Identifier' ? p.key.name : (p.key.type === 'StringLiteral' || p.key.type === 'NumericLiteral') ? String(p.key.value) : null
        if (k === null || k === '__proto__') return NOT_STATIC
        const v = staticValue(p.value, ctx, seen)
        if (v === NOT_STATIC) return NOT_STATIC
        out[k] = v
      }
      return out
    }
    case 'Identifier': {
      if (seen.has(node.name) || ctx.declared.get(node.name) !== 1) return NOT_STATIC
      const source = ctx.constants.get(node.name)
      if (!source || !readOnly(node.name, ctx)) return NOT_STATIC
      seen.add(node.name)
      const v = source.json !== undefined ? source.json() : staticValue(source.init, ctx, seen)
      seen.delete(node.name)
      return v
    }
    case 'CallExpression': {
      if (node.callee.type === 'Identifier' && node.callee.name === ctx.defineSchema && node.arguments.length === 1) return staticValue(node.arguments[0], ctx, seen)
      if (ctx.typeSchemas && ctx.typeSchemas.has(node)) return ctx.typeSchemas.get(node)
      // `t.object(...)` and the rest of the builder from ata-validator/t. It
      // returns plain JSON Schema and holds no state, so a call whose
      // arguments the build can read gives here what it gives at run time.
      // The builders that take a function are left out.
      const c = node.callee
      if (ctx.t && ctx.tName && c.type === 'MemberExpression' && !c.computed && c.object.type === 'Identifier' &&
          c.object.name === ctx.tName && ctx.declared.get(ctx.tName) === 1 && c.property.type === 'Identifier' && T_PURE.has(c.property.name) &&
          typeof ctx.t[c.property.name] === 'function') {
        const args = []
        for (const a of node.arguments) {
          if (a.type === 'SpreadElement') return NOT_STATIC
          const v = staticValue(a, ctx, seen)
          if (v === NOT_STATIC) return NOT_STATIC
          args.push(v)
        }
        let v
        try { v = ctx.t[c.property.name](...args) } catch { return NOT_STATIC }
        ctx.tCalls.add(node)
        return v
      }
      return NOT_STATIC
    }
  }
  return NOT_STATIC
}

// Top level `const NAME = <expr>`, `import NAME from './x.json'`, and names
// imported from a relative JavaScript or TypeScript module, read from that
// module's exports by the same rules (see moduleExport).
function constantsOf(ast, id, seen = new Set()) {
  const constants = new Map()
  for (const stmt of ast.program.body) {
    const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt
    if (decl && decl.type === 'VariableDeclaration' && decl.kind === 'const') {
      for (const d of decl.declarations) if (d.id.type === 'Identifier' && d.init) constants.set(d.id.name, { init: d.init })
    }
    if (stmt.type !== 'ImportDeclaration' || stmt.importKind === 'type' || !/^\.{1,2}\//.test(stmt.source.value)) continue
    if (/\.json$/.test(stmt.source.value)) {
      const def = stmt.specifiers.find((s) => s.type === 'ImportDefaultSpecifier')
      if (def) {
        const file = path.resolve(path.dirname(id), stmt.source.value)
        constants.set(def.local.name, { json: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return NOT_STATIC } } })
      }
      continue
    }
    for (const sp of stmt.specifiers) {
      if (sp.type === 'ImportNamespaceSpecifier' || sp.importKind === 'type') continue
      const name = sp.type === 'ImportDefaultSpecifier' ? 'default' : sp.imported.type === 'Identifier' ? sp.imported.name : sp.imported.value
      const source = stmt.source.value
      constants.set(sp.local.name, { json: () => moduleExport(resolveModule(id, source), name, seen) })
    }
  }
  return constants
}

const MODULE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']

// The file a relative import names, as TypeScript and the bundlers find it:
// as written, with an extension added, as a folder's index, or with `.js`
// standing for `.ts` (and `.mjs` for `.mts`).
function resolveModule(from, spec) {
  const base = path.resolve(path.dirname(from), spec)
  const candidates = [base, ...MODULE_EXTENSIONS.map((e) => base + e), ...MODULE_EXTENSIONS.map((e) => path.join(base, 'index' + e))]
  const swapped = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] }[path.extname(base)]
  if (swapped) candidates.push(...swapped.map((e) => base.slice(0, -path.extname(base).length) + e))
  for (const c of candidates) {
    try { if (fs.statSync(c).isFile()) return c } catch {}
  }
  return null
}

// The value module `file` exports as `name`, read without running it: an
// exported `const`, `export default <value>`, `export { local as name }`, or
// `export { x as name } from './other'`, followed through other modules up to
// a few levels. NOT_STATIC for anything else, or when a module is reached
// again on the way (a cycle).
function moduleExport(file, name, seen) {
  if (!file || seen.size > 8) return NOT_STATIC
  const key = file + '\0' + name
  if (seen.has(key)) return NOT_STATIC
  let ast
  try {
    ast = parse(fs.readFileSync(file, 'utf8'), { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: false })
  } catch {
    return NOT_STATIC
  }
  const next = new Set(seen).add(key)
  let defineSchema = null
  const consumers = new Set()
  for (const stmt of ast.program.body) {
    if (stmt.type !== 'ImportDeclaration' || stmt.source.value !== 'ata-validator' || stmt.importKind === 'type') continue
    for (const sp of stmt.specifiers) {
      if (sp.type !== 'ImportSpecifier') continue
      const imported = sp.imported.name || sp.imported.value
      if (imported === 'defineSchema') defineSchema = sp.local.name
      if (imported === 'Validator') consumers.add(sp.local.name)
    }
  }
  const { declared, refs } = scan(ast)
  const ctx = { declared, refs, consumers, constants: constantsOf(ast, file, next), defineSchema, t: null, tName: null, tCalls: new Set() }
  for (const stmt of ast.program.body) {
    if (stmt.type === 'ExportDefaultDeclaration' && name === 'default') {
      return stmt.declaration.type.endsWith('Declaration') ? NOT_STATIC : staticValue(stmt.declaration, ctx)
    }
    if (stmt.type !== 'ExportNamedDeclaration' || stmt.exportKind === 'type') continue
    if (stmt.declaration) {
      const d = stmt.declaration
      if (d.type === 'VariableDeclaration' && d.kind === 'const') {
        for (const v of d.declarations) {
          if (v.id.type === 'Identifier' && v.id.name === name && v.init) return readOnly(name, ctx) ? staticValue(v.init, ctx) : NOT_STATIC
        }
      }
      continue
    }
    for (const sp of stmt.specifiers) {
      if (sp.type !== 'ExportSpecifier' || sp.exportKind === 'type') continue
      const exported = sp.exported.type === 'Identifier' ? sp.exported.name : sp.exported.value
      if (exported !== name) continue
      const local = sp.local.type === 'Identifier' ? sp.local.name : sp.local.value
      if (stmt.source) return moduleExport(resolveModule(file, stmt.source.value), local, next)
      return staticValue({ type: 'Identifier', name: local }, ctx)
    }
  }
  return NOT_STATIC
}

// The root entry registers pieces by itself. A second copy of one, from a file
// of its own, only adds to the page (about 2 KB gzipped for the eight common
// formats), so a file that keeps that entry gets the pieces it lacks and no
// other. `registered` is the entry's own list (src/web-entry.js); a copy with
// none has every piece but the one an option asks for and no schema does.
//
// featuresFor() answers a schema of several formats with their group, where
// that is the smaller file. The entry has most of the group already, so what
// is added is the piece of each format the schemas name and the entry lacks.
function lackedPieces(names, registered, formats, files) {
  if (registered === null) return names.filter((n) => n === 'patternFallback')
  const out = new Set()
  for (const n of names) {
    if (n !== 'formats' && n !== 'uri') { if (!registered.has(n)) out.add(n); continue }
    for (const f of formats) {
      const piece = 'format' + f.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('')
      if (!registered.has(piece) && files.has(piece)) out.add(piece)
    }
  }
  return [...out].sort()
}

// The names under a `format` keyword, and any other string so keyed: one too
// many is a piece the page would not have needed, never a wrong answer.
function addNamedFormats(value, out) {
  let text
  try { text = JSON.stringify(value) } catch { return }
  for (const m of (text || '').matchAll(/"format":("(?:[^"\\]|\\.)*")/g)) out.add(JSON.parse(m[1]))
}

// `const name = new Validator(...)`, declared once, not exported, and used only
// as `name.<method>(...)` with a supported method.
function replaceableBinding(newExpr, ctx) {
  let decl = newExpr.__parent
  // `withKeywords(new Validator(schema))` from @ata-project/keywords: the
  // wrapper takes the keywords' check the way a Validator does, so the inner
  // call is replaced and withKeywords stays to register the check on it.
  if (decl && decl.type === 'CallExpression' && ctx.withKeywords && ctx.extendChecks &&
      decl.callee.type === 'Identifier' && decl.callee.name === ctx.withKeywords &&
      ctx.declared.get(ctx.withKeywords) === 1 && decl.arguments.length === 1 && decl.arguments[0] === newExpr) {
    decl = decl.__parent
    if (!decl || decl.type !== 'VariableDeclarator' || decl.init !== newExpr.__parent) return null
  }
  if (!decl || decl.type !== 'VariableDeclarator' || decl.id.type !== 'Identifier') return null
  if (decl.init !== newExpr && decl.init !== newExpr.__parent) return null
  const list = decl.__parent
  if (!list || list.type !== 'VariableDeclaration' || list.kind !== 'const') return null
  if (list.__parent && list.__parent.type === 'ExportNamedDeclaration') return null
  const name = decl.id.name
  if (ctx.declared.get(name) !== 1) return null
  const methods = new Set()
  // Each validate() call, for src/error-use.js to follow its result.
  const validateCalls = []
  let handed = false
  // Handed only to Standard Schema consumers the build knows (ctx.standardConsumers).
  let handedStandard = false
  for (const r of ctx.refs) {
    if (r.node.name !== name) continue
    if (r.node === decl.id) continue
    const p = r.parent
    const member = p && (p.type === 'MemberExpression' || p.type === 'OptionalMemberExpression') && r.key === 'object' && !p.computed && p.property.type === 'Identifier' && METHODS.has(p.property.name)
    const called = member && p.__parent && (p.__parent.type === 'CallExpression' || p.__parent.type === 'OptionalCallExpression') && p.__parent.callee === p
    if (called) { methods.add(p.property.name); if (p.property.name === 'validate') validateCalls.push(p.__parent); continue }
    if (ctx.compiledStandard) {
      const call = handedTo(r)
      if (call !== null) {
        if (isStandardConsumer(call.callee, ctx)) handedStandard = true
        else handed = true
        continue
      }
    }
    return null
  }
  // Through withKeywords the wrapper is handed over too: the keywords register
  // their check on it with _extendChecks, which only the full wrappers have.
  const wrapped = decl.init !== newExpr
  // What the file's own code does with a wrapped one, before the handover
  // below: where it only calls it, the keywords can be written in with the
  // module (src/keywords.js).
  const calls = wrapped && !handed && !handedStandard ? new Set(methods) : null
  if (wrapped) handed = true
  // A validator handed over needs the full wrapper: the consumer reads
  // `~standard`, which gives errors. One handed only to known Standard Schema
  // consumers, and never called by its own code, can take the wrapper that
  // carries `~standard` alone (ata.compiledStandardWrapper); otherwise a handover to
  // such a consumer counts like any other.
  const standardOnly = handedStandard && !handed && methods.size === 0 && ctx.standardWrapper === true
  if (handed || (handedStandard && !standardOnly)) { handed = true; methods.add('validate') }
  return { name, methods, handed, standardOnly, validateCalls, calls }
}

// Whether a callee belongs to a package that takes a Standard Schema and reads
// only its `~standard`: the call chain's root is a binding imported from such
// a package. The root is found through members, calls and constructions, and
// through top-level constants of the file: `sValidator`, `sv.sValidator`,
// `new Elysia().post`, `app.post` with `const app = new Elysia()`,
// `publicProcedure.input` with `const t = initTRPC.create()` and
// `const publicProcedure = t.procedure`.
function isStandardConsumer (callee, ctx) {
  const c = ctx.standardConsumers
  if (!c || c.size === 0) return false
  const root = (node, depth) => {
    if (!node || depth > 24) return false
    switch (node.type) {
      case 'Identifier': {
        if (ctx.declared.get(node.name) !== 1) return false
        if (c.has(node.name)) return true
        const k = ctx.constants.get(node.name)
        return !!(k && k.init) && root(k.init, depth + 1)
      }
      case 'MemberExpression': case 'OptionalMemberExpression': return root(node.object, depth + 1)
      case 'CallExpression': case 'OptionalCallExpression': case 'NewExpression': return root(node.callee, depth + 1)
      case 'TSAsExpression': case 'TSSatisfiesExpression': case 'TSNonNullExpression': case 'ParenthesizedExpression': return root(node.expression, depth + 1)
      case 'AwaitExpression': return root(node.argument, depth + 1)
      default: return false
    }
  }
  return root(callee, 0)
}

// Packages whose functions take a Standard Schema and read nothing of it but
// `~standard`: a router's validator middleware (`sValidator('json', v)`,
// `validator('json', v)`), a form library (`useForm({ validators: { onChange:
// v } })`), an RPC layer (`os.input(v)`, `publicProcedure.input(v)`) and
// Elysia's hooks (`app.post(path, handler, { body: v })`). A package goes on
// the list only when every function of it that takes a schema reads
// `~standard` alone. `standardConsumers` in the plugin options adds packages.
const STANDARD_CONSUMERS = [
  '@hono/standard-validator', 'hono-openapi',
  '@tanstack/form-core', '@tanstack/react-form', '@tanstack/vue-form', '@tanstack/solid-form', '@tanstack/angular-form',
  '@orpc/server', '@orpc/contract',
  '@trpc/server',
  'elysia',
]

// Whether a use of the validator hands it to something else as a value: an
// argument of a call, directly or inside object and array literals (`{ body:
// v }`, `[v]`), through TypeScript wrappers and parentheses. The call itself
// is not read (it may be any function); only the shape of the use is. A
// member read, an assignment, an export or a return keeps the runtime.
function handedOver (r) { return handedTo(r) !== null }
// The call or construction a use hands the validator to, or null.
function handedTo (r) {
  let node = r.node
  let up = r.parent
  for (;;) {
    if (!up) return null
    if (up.type === 'CallExpression' || up.type === 'OptionalCallExpression' || up.type === 'NewExpression') {
      return up.arguments.includes(node) ? up : null
    }
    if (up.type === 'ObjectProperty') { if (up.value !== node) return null }
    else if (!(up.type === 'ObjectExpression' || up.type === 'ArrayExpression' || up.type === 'TSAsExpression' || up.type === 'TSSatisfiesExpression' || up.type === 'TSNonNullExpression' || up.type === 'ParenthesizedExpression')) return null
    node = up
    up = up.__parent
  }
}

// Code that only asks for a boolean never reads an error.
const VERDICT_METHODS = new Set(['isValidObject', 'isValidJSON'])
const verdictOnly = (methods) => [...methods].every((m) => VERDICT_METHODS.has(m))
// Code that never validates JSON text: validate(), isValidObject() and a
// Standard Schema handover all go through the object wrapper.
const JSON_METHODS = new Set(['validateJSON', 'isValidJSON'])
const noJson = (methods) => ![...methods].some((m) => JSON_METHODS.has(m))

// A verdict-only module hands out isValid alone, so the error function inside
// it is unreferenced and the bundler drops it.
// A compact module takes its errors from this runtime, which a bundle holds
// once. A module is written compact only when it alone saves more than the
// runtime adds, so the choice never makes a bundle bigger, whatever else the
// bundle holds and in whatever order files are transformed. The bar is the
// module's gzipped saving as this transform sees it (unminified source), set
// from minified esbuild bundles of one schema each, for a browser and for a
// Node target, of two kinds of schema: fields described at length, and bare
// fields. Where the runtime starts to pay differs by kind and target: between
// 37481 and 42436 for described fields in a browser, between 56147 and 74091
// for bare ones in Node, which carries the IDNA tables the browser build
// leaves out. The bar is above every loss measured. It was 24000, set when the runtime was smaller; by ata-validator
// 1.63.1 that wrote compact modules 4 to 7 KB larger than the self-contained
// ones for schemas between the two figures. test/shared-errors-cost.test.js
// holds the bar to real bundles. Below it, a schema stays self-contained;
// `sharedErrors: true` writes every module compact, for an application with
// many schemas.
const ERROR_RUNTIME = 'ata-validator/error-runtime'
const ERROR_RUNTIME_COST = 65000
const RUNTIME_IMPORT = /^import \{ createErrors as _ataCreateErrors(?:, compileSafe as _ataCompileSafe)? \} from [^\n]*\n/m

// The scan and the transform weigh the same modules, and the module sources
// come back as the same strings from the session's compile cache: each is
// gzipped once per build (clearSizes runs at build start).
const sizes = new Map()
// The scan parses every source the transform parses again: once per build.
const asts = new Map()
function gzipSize(src) {
  let n = sizes.get(src)
  if (n === undefined) { n = zlib.gzipSync(src).length; if (sizes.size > 4096) sizes.clear(); sizes.set(src, n) }
  return n
}
export function clearSizes() { sizes.clear(); asts.clear() }

// The compact module when it is the choice for `mode`, else null:
//   true      wherever the schema allows it
//   'smaller' where it is smaller than the self-contained module (the build
//             scan found that the application as a whole pays for the runtime)
//   'auto'    where this module alone pays for the runtime
//   false     never
// With `collect`, nothing is chosen: the saving is recorded for the scan.
function compactModuleFor(schema, full, ata, mode, collect) {
  if (mode === false || !ata.compiledSharedErrors) return null
  let src = null
  try { src = ata.compiledModuleFor(schema, { format: 'esm', errorRuntime: ERROR_RUNTIME }) } catch { src = null }
  if (!src || !RUNTIME_IMPORT.test(src)) return null
  if (mode === true) return src
  // The scan collects the pairs and weighs them all at once, in parallel
  // (sharedErrorsPay); the transform finds the sizes cached.
  if (collect) { collect.push([full, src]); return null }
  const saving = gzipSize(full) - gzipSize(src)
  if (mode === 'smaller') return saving > 0 ? src : null
  return saving > ERROR_RUNTIME_COST ? src : null
}

// Whether an application pays for the shared runtime: the saving of every
// replaceable call in its sources, against the runtime's cost. `sources` is a
// list of [code, id]. A call the transform would not replace adds nothing.
// Gzipping a module of a hundred kilobytes is the scan's largest cost; the
// asynchronous zlib runs on libuv's thread pool, so the modules of a build
// are weighed in parallel rather than one after the other.
function gzipSizeAsync(src) {
  const n = sizes.get(src)
  if (n !== undefined) return Promise.resolve(n)
  return new Promise((resolve, reject) => zlib.gzip(src, (err, out) => {
    if (err) { reject(err); return }
    if (sizes.size > 4096) sizes.clear()
    sizes.set(src, out.length)
    resolve(out.length)
  }))
}

// What each scanned file saves by taking its errors from the shared runtime:
// a Map of file -> { saving, calls }, the files with no replaceable call left
// out.
export async function sharedSavings(sources, ata, errorFields) {
  const out = new Map()
  for (const [code, id] of sources) {
    const collect = []
    try { compileAway(code, id, ata, { sharedErrors: 'auto', collect, errorFields }) } catch {}
    if (!collect.length) continue
    const savings = await Promise.all(collect.map(async ([full, compact]) => (await gzipSizeAsync(full)) - (await gzipSizeAsync(compact))))
    let saving = 0
    for (const x of savings) if (x > 0) saving += x
    out.set(id, { saving, calls: collect.length })
  }
  return out
}
// Whether files that load together pay for the runtime: `files` names the
// ones to count, all of them when left out.
export function sharedPays(savings, files) {
  let saving = 0; let calls = 0
  for (const id of files || savings.keys()) { const r = savings.get(id); if (r) { saving += r.saving; calls += r.calls } }
  return { saving, pays: saving > ERROR_RUNTIME_COST, calls }
}
export async function sharedErrorsPay(sources, ata) {
  return sharedPays(await sharedSavings(sources, ata))
}

// Whether the application's IR validators are smaller as table plans: every
// scanned file rewritten both ways, as the transform would rewrite it, and
// the two outputs compared gzipped, all files together, against
// TABLE_RUNTIME_COST, what the table interpreter costs a bundle over the
// helpers written modules use. The plugin asks this of the files one page
// loads together (src/first-load.js), not of the project. Set from Vite + React builds of 1 to 10 form
// validators, plain and rich, with and without format checks, 24 in all: the
// saving computed here was at most 1694 bytes wherever plans made the larger
// first load (every single-form build) and at least 2182 wherever they made
// the smaller one (two forms on), so a choice of plans is never the larger
// bundle on those.
export const TABLE_RUNTIME_COST = 1900
// Each scanned file the table changes, rewritten both ways: a Map of file ->
// { modules, plans, calls }.
// The validators written as plans: each plan, and each call site that
// shares one (`const __ataCompiled3 = __ataCompiled1;`).
function planCalls(code) {
  const plans = new Set()
  let n = 0
  const parts = code.split(/^(?=const __ataCompiled\d+ = )/m)
  for (const p of parts) {
    const m = /^const __ataCompiled(\d+) = (?:__ataCompiled(\d+);(?:\n|$))?/.exec(p)
    if (!m) continue
    if (m[2] !== undefined) { if (plans.has(m[2])) n++; continue }
    const k = (p.match(/__ataK_table(?:Plain|Rich)\(/g) || []).length
    if (k) { plans.add(m[1]); n += k }
  }
  return n
}
export function tableForms(sources, ata, errorFields, smallFormats = false) {
  const out = new Map()
  for (const [code, id] of sources) {
    let m = null; let t = null
    try { m = compileAway(code, id, ata, { sharedErrors: false, ir: true, table: false, errorFields, smallFormats }) } catch {}
    try { t = compileAway(code, id, ata, { sharedErrors: false, ir: true, table: true, errorFields }) } catch {}
    if (!m || !t || m.code === t.code) continue
    out.set(id, { modules: m.code, plans: t.code, calls: planCalls(t.code) })
  }
  return out
}
// Whether files that load together are smaller as plans: `files` names the
// ones to count, all of them when left out.
export async function tableFormsPay(forms, files, cost = TABLE_RUNTIME_COST) {
  const modules = []; const plans = []; let calls = 0
  for (const id of files || forms.keys()) { const f = forms.get(id); if (f) { modules.push(f.modules); plans.push(f.plans); calls += f.calls } }
  if (calls === 0) return { pays: false, saving: 0, calls: 0 }
  const saving = (await gzipSizeAsync(modules.join('\n'))) - (await gzipSizeAsync(plans.join('\n')))
  return { pays: saving > cost, saving, calls }
}
// Whether the application's IR validators are smaller as the nodes form
// (ata-validator/ir nodeModule): each scanned file rewritten as today and
// with the nodes form, and the two compared gzipped for the files a page
// loads together. `today` is what the transform writes otherwise: plans for
// the files in `tableFiles`, written modules for the rest, so a page that
// took plans is held to plans and their interpreter. The nodes form is
// taken only where it saves more than its kernel costs a bundle,
// NODES_RUNTIME_COST: the kernel's four node functions from
// ata-validator/nodes, every check on, minified and gzipped (2,784 bytes,
// esbuild 0.28, gzip level 9, on ata perf/nodes-coverage), and a
// margin of 250 bytes for the difference between gzipping the sources and
// gzipping the bundle, so a near tie stays on today's output.
export const NODES_RUNTIME_COST = 2784 + 250
// Each scanned file the nodes form changes: a Map of file -> { today,
// nodes, calls, plans }, `plans` whether today's text has table plans.
export function nodesForms(sources, ata, errorFields, smallFormats = false, tableFiles = null) {
  const out = new Map()
  if (!ata.ir || typeof ata.ir.nodeModule !== 'function') return out
  for (const [code, id] of sources) {
    const plans = !!(tableFiles && tableFiles.has(path.resolve(id)))
    let m = null; let n = null
    try { m = compileAway(code, id, ata, { sharedErrors: false, ir: true, table: plans, errorFields, smallFormats }) } catch {}
    try { n = compileAway(code, id, ata, { sharedErrors: false, ir: true, table: false, nodes: true, errorFields, smallFormats }) } catch {}
    if (!m || !n || m.code === n.code) continue
    const calls = (n.code.match(/^const __ataCompiled\d+ = \(\(\) => \{\nconst [^\n]*__ataN_R\b/gm) || []).length
    if (calls === 0) continue
    out.set(id, { today: m.code, nodes: n.code, calls, plans: plans && /__ataK_table(?:Plain|Rich)\(/.test(m.code) })
  }
  return out
}
// Whether files that load together are smaller with the nodes form. Where
// today's text has plans, the interpreter they run on is not counted as
// saved: another file of the same load may keep plans and with them the
// interpreter, so the saving is the texts' alone and never overstated.
export async function nodesFormsPay(forms, files, cost = NODES_RUNTIME_COST) {
  const today = []; const nodes = []; let calls = 0
  for (const id of files || forms.keys()) { const f = forms.get(id); if (f) { today.push(f.today); nodes.push(f.nodes); calls += f.calls } }
  if (calls === 0) return { pays: false, saving: 0, calls: 0 }
  const saving = (await gzipSizeAsync(today.join('\n'))) - (await gzipSizeAsync(nodes.join('\n')))
  return { pays: saving > cost, saving, calls }
}
// Each scanned file whose validators are written in the direct form
// (src/direct.js), or, for a schema that one refuses, as nodes with a kernel of
// the file's own: a Map of file -> { today, own }. What a page needs is in
// `own`, but for the format checks, so nothing is added to it.
export function ownNodesForms(sources, ata, errorFields, smallFormats = false, tableFiles = null) {
  const out = new Map()
  if (!ata.ir || typeof ata.ir.nodeModule !== 'function' || typeof ata.ir.nodesKernel !== 'function') return out
  for (const [code, id] of sources) {
    const plans = !!(tableFiles && tableFiles.has(path.resolve(id)))
    let m = null; let n = null
    try { m = compileAway(code, id, ata, { sharedErrors: false, ir: true, table: plans, errorFields, smallFormats }) } catch {}
    try { n = compileAway(code, id, ata, { sharedErrors: false, ir: true, table: false, nodes: 'own', errorFields, smallFormats: true }) } catch {}
    if (m && n && n.small) out.set(id, { today: m.code, own: n.code })
  }
  return out
}
// Whether files that load together are smaller with a kernel in each than as
// they are written today, and than with one shared kernel. The margin is for
// the difference between gzipping the sources and gzipping the bundle.
// `lastPlans`: no other file of these loads has plans, so the interpreter the
// plans of today's text run on leaves the page with them.
const OWN_MARGIN = 100
export async function ownNodesPay(own, forms, files, lastPlans = false) {
  const gz = (l) => gzipSizeAsync(l.join('\n'))
  const today = await gz(files.map((id) => own.get(id).today)) + (lastPlans && files.some((id) => /__ataK_table(?:Plain|Rich)\(/.test(own.get(id).today)) ? TABLE_RUNTIME_COST : 0)
  const mine = await gz(files.map((id) => own.get(id).own)) + OWN_MARGIN
  if (mine >= today) return false
  const shared = files.every((id) => forms.has(id)) ? await gz(files.map((id) => forms.get(id).nodes)) + NODES_RUNTIME_COST : Infinity
  return mine < shared
}
export async function tablePays(sources, ata, cost = TABLE_RUNTIME_COST) {
  return tableFormsPay(tableForms(sources, ata), null, cost)
}

// The module's version stamp and, when its schema has a default, its own
// defaults pass go out with it: the wrappers fill defaults with that pass and
// read the stamp to know they can (lib/compiled-common.js in ata-validator),
// so the defaults engine stays out of the bundle.
const DEFAULTS_EXPORT = /^export \{[^}]*\bapplyDefaults\b/m
const VERSION_EXPORT = /^export \{[^}]*\bataVersion\b/m
// Whether the installed ata-validator fills `default` without being asked
// (1.x) or only under `useDefaults: true` (2.x), as src/core.js loadAta reads
// it once from the major version. An api object made without it (the build
// entry handed in directly) is read from its version, or else from the
// ata-validator this package resolves, once; a version that cannot be read
// is taken as 2.x, where filling unasked would accept what the runtime
// refuses.
let installedMajor
function fillsUnaskedOf(ata) {
  if (typeof ata.fillsUnasked === 'boolean') return ata.fillsUnasked
  const m = typeof ata.ataVersion === 'string' ? /^(\d+)\./.exec(ata.ataVersion) : null
  if (m !== null) return Number(m[1]) < 2
  if (installedMajor === undefined) {
    try { installedMajor = Number(String(createRequire(import.meta.url)('ata-validator/package.json').version).split('.')[0]) } catch { installedMajor = null }
  }
  return Number.isInteger(installedMajor) && installedMajor < 2
}
// Whether ata-validator/ir writes a module of one export (`only`, 2.0 on),
// asked once of each copy: a copy without it writes both exports and ignores
// the option, which the placement below would then misread.
const irOnly = new WeakMap()
function irWritesOnly(ir) {
  if (!ir || typeof ir.specialize !== 'function') return false
  let ok = irOnly.get(ir)
  if (ok === undefined) {
    try {
      const v = ir.specialize({ type: 'string', minLength: 1 }, { only: 'validate', richErrors: false, fields: ['keyword'] })
      const i = ir.specialize({ type: 'string', minLength: 1 }, { only: 'isValid' })
      ok = /export function validate\(/.test(v) && !/\bisValid\b/.test(v) && !/\bmessage\b/.test(v) && !/function validate\(/.test(i) && /\bisValid\b/.test(i)
    } catch { ok = false }
    irOnly.set(ir, ok)
  }
  return ok
}
// Whether its modules can give the name of a missing property as a field, and
// the path of an error as a number (`schemaPaths`), asked once of each copy:
// one without the field refuses it by an error.
const irNamed = new WeakMap()
function irNamesMissing(ir) {
  let ok = irNamed.get(ir)
  if (ok === undefined) {
    try { ok = /\{schemaPath:1,missingProperty:"a"\}/.test(ir.specialize({ type: 'object', required: ['a'] }, { richErrors: false, fields: ['schemaPath', 'missingProperty'], schemaPaths: ['#/type', '#/required'] })) } catch { ok = false }
    irNamed.set(ir, ok)
  }
  return ok
}
// Whether a call fills its defaults: `useDefaults` as the call wrote it
// (undefined where it did not), read the way the installed Validator reads it.
const fillsFor = (unasked, useDefaults) => unasked ? useDefaults !== false : useDefaults === true
function inlineModule(src, index, verdict, names, noFill = false) {
  const body = src.replace(RUNTIME_IMPORT, '').split('\n').filter((l) => !/^export\s/.test(l)).join('\n')
  // A caller that names its own exports (a form resolver) gets those only.
  // A module whose wrapper does not fill (2.x without useDefaults: true)
  // leaves its defaults pass out.
  const base = verdict ? '{ isValid }' : '{ validate, isValid }'
  const add = [DEFAULTS_EXPORT.test(src) && !noFill && 'applyDefaults', VERSION_EXPORT.test(src) && 'ataVersion'].filter(Boolean)
  const out = names || (add.length ? base.replace(/\s*\}$/, ', ' + add.join(', ') + ' }') : base)
  return `const __ataCompiled${index} = (() => {\n${pruneModule(body, out.replace(/[{}\s]/g, '').split(','))}\nreturn ${out};\n})();\n`
}

// The module's top-level declarations that nothing returned reaches, cut
// before it is inlined. Inside the function that holds an inlined module a
// bundler removes nothing, so the schema hash, a helper the schema never
// called, or a verdict-only module's validate() all shipped. A declaration is
// cut only when its value has no side effect to lose (a function, a literal,
// an Object.freeze of those, a property read off a global); anything else
// stays, and so does everything it names. A name shadowed in an inner scope
// counts as a use, which can only keep more.
const PURE_CALLS = new Set(['Object.freeze', 'Object.create', 'Object.getPrototypeOf'])
const PURE_NEW = new Set(['RegExp', 'Set', 'Map'])
function pruneModule(body, keep) {
  let ast
  try { ast = parse(body, { sourceType: 'script', errorRecovery: false }) } catch { return body }
  const calleeName = (c) => c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' && !c.computed && c.object.type === 'Identifier' && c.property.type === 'Identifier' ? `${c.object.name}.${c.property.name}` : null
  const pure = (n) => {
    if (!n) return true
    switch (n.type) {
      case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral': case 'NullLiteral': case 'RegExpLiteral': case 'BigIntLiteral':
      case 'Identifier': case 'FunctionExpression': case 'ArrowFunctionExpression': case 'ThisExpression':
        return true
      case 'TemplateLiteral': return n.expressions.every(pure)
      case 'MemberExpression': return pure(n.object) && (!n.computed || pure(n.property))
      case 'ObjectExpression': return n.properties.every((p) => p.type === 'ObjectProperty' && (!p.computed || pure(p.key)) && pure(p.value))
      case 'ArrayExpression': return n.elements.every((e) => e === null || pure(e))
      case 'UnaryExpression': return n.operator !== 'delete' && pure(n.argument)
      case 'BinaryExpression': case 'LogicalExpression': return pure(n.left) && pure(n.right)
      case 'ConditionalExpression': return pure(n.test) && pure(n.consequent) && pure(n.alternate)
      case 'ParenthesizedExpression': return pure(n.expression)
      case 'CallExpression': return PURE_CALLS.has(calleeName(n.callee)) && n.arguments.every(pure)
      case 'NewExpression': return n.callee.type === 'Identifier' && PURE_NEW.has(n.callee.name) && n.arguments.every(pure)
      default: return false
    }
  }
  // Every identifier a node reads, skipping property names and object keys.
  const reads = (node, out) => {
    const walk = (n, parent, key) => {
      if (!n || typeof n.type !== 'string') return
      if (n.type === 'Identifier') {
        if (parent && (parent.type === 'MemberExpression' || parent.type === 'OptionalMemberExpression') && key === 'property' && !parent.computed) return
        if (parent && (parent.type === 'ObjectProperty' || parent.type === 'ObjectMethod') && key === 'key' && !parent.computed) return
        out.add(n.name)
        return
      }
      for (const k of Object.keys(n)) {
        if (k === 'loc' || k === 'start' || k === 'end' || k === 'extra' || k === 'leadingComments' || k === 'trailingComments' || k === 'innerComments') continue
        const v = n[k]
        if (Array.isArray(v)) for (const x of v) walk(x, n, k)
        else if (v && typeof v === 'object') walk(v, n, k)
      }
    }
    walk(node, null, null)
    return out
  }
  const stmts = ast.program.body.map((st) => {
    let name = null
    let removable = false
    if (st.type === 'FunctionDeclaration' && st.id) { name = st.id.name; removable = true }
    else if (st.type === 'VariableDeclaration' && st.declarations.length === 1 && st.declarations[0].id.type === 'Identifier') {
      name = st.declarations[0].id.name; removable = pure(st.declarations[0].init)
    }
    const r = reads(st, new Set())
    if (name) r.delete(name)
    return { st, name, removable, reads: r }
  })
  const byName = new Map()
  for (const x of stmts) if (x.name) byName.set(x.name, x)
  const alive = new Set()
  const work = []
  const mark = (x) => { if (!alive.has(x)) { alive.add(x); work.push(x) } }
  for (const x of stmts) if (!x.removable) mark(x)
  for (const k of keep) { const x = byName.get(k); if (x) mark(x) }
  while (work.length) for (const n of work.pop().reads) { const x = byName.get(n); if (x) mark(x) }
  if (alive.size === stmts.length) return body
  let outText = ''
  let at = 0
  for (const x of stmts) {
    if (alive.has(x)) continue
    outText += body.slice(at, x.st.start)
    at = x.st.end
  }
  return outText + body.slice(at)
}

const RESOLVERS = '@hookform/resolvers/ata-validator'
// The zod runtime (src/zod-resolver-rt.js __ataZRun) calls validate() alone
// and reads instancePath and schemaPath of each error, and of a `required` one
// the name of the missing property. An ata-validator whose ata-validator/ir
// has no field for that name is asked for keyword and params, which hold it.
const ZOD_USE = { fields: ['instancePath', 'schemaPath', 'missingProperty'], named: true, alone: true }
const ZOD_USE_WHOLE = { fields: ['keyword', 'instancePath', 'schemaPath', 'params'], alone: true }
// rjsf's form packages: core and the themes.
const RJSF_FORMS = /^@rjsf\/(core|mui|antd|chakra-ui|fluentui-rc|semantic-ui|daisyui|shadcn|primereact|react-bootstrap|mantine)$/

// The compiled resolver, written into a file whose @hookform/resolvers has
// none. It is ataResolver of @hookform/resolvers/ata-validator with the
// Validator taken out: the same field errors from the same error list (the
// first error of a field, every one under criteriaMode 'all', a missing
// property reported at the property, its name as it is while the rest of the
// path is a JSON Pointer), the browser told of no error only where there is
// none, through the resolvers' own
// toNestErrors, and defaults filled first where it is handed the module's
// defaults pass, which is where the Validator would fill them.
const OWN_RESOLVER = `import { toNestErrors as __ataNest, validateFieldsNatively as __ataNative } from '@hookform/resolvers';
import { appendErrors as __ataAppend } from 'react-hook-form';
const __ataFieldErrors = (errs, all) => { const out = Object.create(null); for (let i = 0; i < errs.length; i += 1) { const e = errs[i]; const s = e.instancePath.split('/').slice(1).map((x) => x.replace(/~1/g, '/').replace(/~0/g, '~')); if (e.keyword === 'required') s.push(e.params.missingProperty); const p = s.join('.'); if (!out[p]) out[p] = { message: e.message, type: e.keyword }; if (all) { const t = out[p].types; const m = t && t[e.keyword]; out[p] = __ataAppend(p, all, out, e.keyword, m ? [].concat(m, e.message || '') : e.message) } } return out };
const __ataCompiledResolver = (c, ro = {}) => async (values, _, o) => { if (c.applyDefaults) c.applyDefaults(values); const r = c.validate(values); r.valid && o.shouldUseNativeValidation && __ataNative({}, o); return r.valid ? { values: ro.raw ? Object.assign({}, values) : values, errors: {} } : { values: {}, errors: __ataNest(__ataFieldErrors(r.errors, !o.shouldUseNativeValidation && o.criteriaMode === 'all'), o) } };
`

// The resolver's options as source for ataCompiledResolver's second argument:
// '' for none, the literal's text for `{ raw: <boolean> }`, NOT_STATIC for
// anything else, which keeps the call on the runtime.
// `schemaOptionsRead`: the second argument is options buildOptionsOf took.
// `unasked` false (ata-validator 2.x): the Validator's options may also be
// `{ useDefaults: <boolean> }`, which the module writes (resolverUseDefaults).
// In 1.x filling is what the resolver does unasked, and an option about it
// keeps the call on the runtime as before.
function resolverOptionsArg(args, code, ctx, schemaOptionsRead = false, unasked = true) {
  if (args.length === 1) return ''
  const isUndefined = (n) => n.type === 'Identifier' && n.name === 'undefined' && !ctx.declared.has('undefined')
  const schemaOptions = args[1]
  if (!schemaOptionsRead && !isUndefined(schemaOptions)) {
    const v = staticValue(schemaOptions, ctx)
    if (v === NOT_STATIC || v === null || typeof v !== 'object' || Array.isArray(v)) return NOT_STATIC
    for (const [k, x] of Object.entries(v)) if (unasked || k !== 'useDefaults' || typeof x !== 'boolean') return NOT_STATIC
  }
  if (args.length === 2) return ''
  if (args.length !== 3 || isUndefined(args[2])) return args.length === 3 ? '' : NOT_STATIC
  const v = staticValue(args[2], ctx)
  if (v === NOT_STATIC || v === null || typeof v !== 'object' || Array.isArray(v)) return NOT_STATIC
  for (const [k, x] of Object.entries(v)) if (k !== 'raw' || typeof x !== 'boolean') return NOT_STATIC
  return ', ' + JSON.stringify(v)
}
// `useDefaults` as an ataResolver call writes it in the Validator's options,
// or undefined.
function resolverUseDefaults(args, ctx) {
  if (args.length < 2) return undefined
  const v = staticValue(args[1], ctx)
  return v !== NOT_STATIC && v !== null && typeof v === 'object' && !Array.isArray(v) ? v.useDefaults : undefined
}

// The options of `new Validator(schema, options)` as a third argument for
// fromCompiled(), or NOT_STATIC when the call has to stay on the runtime: options
// that are not a literal the build can read, or that name anything this
// ata-validator's wrapper does not reproduce. `useDefaults: true` is the default
// and needs no argument.
// `plain` (ata-validator 1.61.1 on, `ata.compiledPlain`): `richErrors: false`
// is read too, and the call is marked for the plain wrapper.
function compiledOptionsArg(node, ctx, supported, plainOk, out, unasked = true) {
  const opts = staticValue(node, ctx)
  if (opts === NOT_STATIC || opts === null || typeof opts !== 'object' || Array.isArray(opts)) return NOT_STATIC
  for (const [key, value] of Object.entries(opts)) {
    if (key === 'richErrors' && plainOk && value === false) { out.plain = true; continue }
    if (!supported.includes(key)) return NOT_STATIC
    if (key === 'useDefaults' && typeof value !== 'boolean') return NOT_STATIC
  }
  const parts = []
  if (out.plain) parts.push('"richErrors":false')
  // 1.x fills unless told not to; 2.x only when told to.
  if (unasked ? opts.useDefaults === false : opts.useDefaults === true) parts.push(`"useDefaults":${!unasked}`)
  return parts.length ? `{${parts.join(',')}}` : ''
}

// Options a module of ata-validator/ir reproduces at build time
// (ata.compiledBuildOptions): `formats`, `schemas` and `assertFormat`.
//   - `formats` has to be an object literal whose every value is a function
//     written there (an arrow, a function expression or a method). The module
//     calls each one where the runtime calls it: the literal stays where it
//     is written and is handed to the module there, so a function keeps
//     every name it closes over and the build never reads its body. Anything
//     else (a name, a spread, a regular expression, a getter) keeps the
//     runtime.
//   - `schemas` has to be documents the build reads; they are resolved while
//     compiling, with the same base-URI rules, and a reference that resolves
//     to nothing keeps the runtime (strictRefs).
//   - `assertFormat` has to be true or false as written.
// null when the options name none of them, { keep } with the reason the call
// stays on the runtime, or what the IR is given: { optionsArg, ir, formats,
// holes }.
const BUILD_KEYS = new Set(['assertFormat', 'formats', 'schemas'])
function buildOptionsOf(node, ctx, ata, plainOk, out, consumers) {
  const n = unwrapTS(node)
  if (!n || n.type !== 'ObjectExpression') return null
  const named = n.properties.some((p) => (p.type === 'ObjectProperty' || p.type === 'ObjectMethod') && !p.computed && BUILD_KEYS.has(keyName(p.key)))
  if (!named) return null
  const keep = (reason) => ({ keep: reason })
  const can = Array.isArray(ata.compiledBuildOptions) ? ata.compiledBuildOptions : []
  const rest = {}
  const ir = {}
  let formats = null
  const holes = []
  for (const p of n.properties) {
    if (p.type !== 'ObjectProperty' || p.computed) return keep('the options are not a literal the build can read')
    const k = keyName(p.key)
    if (k === null || k === '__proto__') return keep('the options are not a literal the build can read')
    if (!BUILD_KEYS.has(k)) {
      const v = staticValue(p.value, ctx)
      if (v === NOT_STATIC) return keep(`the ${k} option is not a value the build can read`)
      rest[k] = v
      continue
    }
    if (!can.includes(k)) return keep(`the ${k} option is written into a compiled module only from ata-validator ${ata.buildOptionsMin || 'a later version'} on, and this build resolves ${ata.ataVersion || 'an older one'}`)
    if (k === 'assertFormat') {
      const v = staticValue(p.value, ctx)
      if (typeof v !== 'boolean') return keep('assertFormat is not true or false as written')
      ir.assertFormat = v
    } else if (k === 'schemas') {
      const v = staticValue(p.value, ctx)
      if (v === NOT_STATIC || v === null || typeof v !== 'object') return keep('the schemas option is not a list or a map of documents the build can read')
      const docs = Array.isArray(v) ? v : Object.values(v)
      // A list names each document by its own $id, as the runtime registers it.
      if (Array.isArray(v) && !docs.every((d) => d !== null && typeof d === 'object' && !Array.isArray(d) && typeof d.$id === 'string')) return keep('a document in the schemas list has no $id to be found by')
      if (!docs.every((d) => typeof d === 'boolean' || (d !== null && typeof d === 'object' && !Array.isArray(d)))) return keep('a document in the schemas option is not a schema')
      // A meta-schema with $vocabulary turns keywords off, which the 2.0
      // runtime refuses; the module would not.
      if (JSON.stringify(v).includes('"$vocabulary"')) return keep('a document in the schemas option declares $vocabulary')
      ir.schemas = v
    } else {
      const f = unwrapTS(p.value)
      if (f.type !== 'ObjectExpression') {
        const v = staticValue(p.value, ctx)
        if (v !== NOT_STATIC && v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) continue
        return keep('the formats option is not an object literal whose values are functions written in it')
      }
      for (const q of f.properties) {
        const name = (q.type === 'ObjectProperty' || q.type === 'ObjectMethod') && !q.computed ? keyName(q.key) : null
        if (name === null || name === '__proto__') return keep('the formats option is not an object literal whose values are functions written in it')
        if (q.type === 'ObjectMethod') { if (q.kind !== 'method') return keep(`format "${name}" is a getter or setter, not a function written in the options`) }
        else { const v = unwrapTS(q.value); if (v.type !== 'ArrowFunctionExpression' && v.type !== 'FunctionExpression') return keep(`format "${name}" is not a function written in the options`) }
        if (!holes.includes(name)) holes.push(name)
      }
      // The literal stays in the file; code in it that names the validator
      // or a consumer would be read as part of the replaced call.
      if (ctx.refs.some((r) => r.node.start >= f.start && r.node.end <= f.end && consumers.has(r.node.name))) return keep('a format function names the validator or the resolver')
      if (holes.length) formats = p.value
    }
  }
  for (const [key, value] of Object.entries(rest)) {
    if (key === 'richErrors' && plainOk && value === false) { out.plain = true; continue }
    if (!ata.compiledOptions.includes(key)) return keep(`the ${key} option has no compiled form`)
    if (key === 'useDefaults' && typeof value !== 'boolean') return keep('useDefaults is not true or false as written')
  }
  const parts = []
  if (out.plain) parts.push('"richErrors":false')
  const unasked = fillsUnaskedOf(ata)
  if (unasked ? rest.useDefaults === false : rest.useDefaults === true) parts.push(`"useDefaults":${!unasked}`)
  return { optionsArg: parts.length ? `{${parts.join(',')}}` : '', ir, formats, holes, useDefaults: rest.useDefaults }
}

// What specialize() is given for build options: the names of the formats
// with a stand-in each (the IR reads only which names are functions; the
// module calls the caller's own), the documents, assertFormat, and
// strictRefs, so a reference that resolves to nothing declines.
const STAND_IN = () => true
function buildIR(built) {
  if (!built) return {}
  const o = { strictRefs: true }
  if (built.ir.schemas !== undefined) o.schemas = built.ir.schemas
  if (built.ir.assertFormat !== undefined) o.assertFormat = built.ir.assertFormat
  if (built.holes.length) { o.formats = Object.fromEntries(built.holes.map((h) => [h, STAND_IN])); o.holes = true }
  return o
}
// The function `verify` gives every format hole, on the module and on the
// runtime alike: odd-length strings fail, which no built-in check decides.
const VERIFY_STAND_IN = (v) => typeof v === 'string' && v.length % 2 === 0
// Why a call with build options stays on the runtime.
function buildKeepReason(options, ata, virtual, notOnlyCalled = false) {
  if (!(options && options.ir) || !ata.ir) return 'formats, schemas and assertFormat are written into a module by ata-validator/ir, which this build does not use (the ir option)'
  if (virtual) return 'formats, schemas and assertFormat are not written into a virtual module (a Bun ahead-of-time build)'
  if (notOnlyCalled) return 'formats, schemas and assertFormat are written into a module only for a validator called through validate() or isValidObject() and not handed over'
  return 'ata-validator/ir declines the schema with these options (a reference that resolves to nothing, or a keyword it does not cover)'
}

// Whether the options literal says `richErrors` itself: then it is the
// author's choice, not the build's.
function namesRichErrors(node, ctx) {
  if (!node) return false
  // An object literal by its keys: options with format functions are not a
  // value the build reads, but whether they name richErrors is.
  const lit = unwrapTS(node)
  if (lit.type === 'ObjectExpression') return lit.properties.some((p) => p.type !== 'ObjectProperty' || p.computed || keyName(p.key) === null || keyName(p.key) === 'richErrors')
  const opts = staticValue(node, ctx)
  return opts === NOT_STATIC || opts === null || typeof opts !== 'object' || Object.prototype.hasOwnProperty.call(opts, 'richErrors')
}

const unwrapTS = (n) => { while (n && (n.type === 'TSAsExpression' || n.type === 'TSSatisfiesExpression' || n.type === 'TSNonNullExpression' || n.type === 'TSTypeAssertion' || n.type === 'ParenthesizedExpression')) n = n.expression; return n }
const keyName = (k) => k.type === 'Identifier' ? k.name : (k.type === 'StringLiteral' || k.type === 'NumericLiteral') ? String(k.value) : null

// The resolver ataResolver returns, around the Validator it builds (planWeb
// writes it where the resolver's package resolves another ata-validator than
// the file): the same field errors from the same error list as src/compile-away.js OWN_RESOLVER,
// which is ataResolver with the Validator taken out. validate() fills defaults
// itself, as the resolver's Validator does.
const CORE_RESOLVER = OWN_RESOLVER.replace(/__ataCompiledResolver/g, '__ataCoreResolver').replace(/__ata(Nest|Native|Append|FieldErrors)\b/g, '__ataR$1')

// The `formats` option as featuresFor() reads it: the names, each with a
// stand-in check, where every value is a function written in the literal.
function formatNames(node, ctx) {
  const n = unwrapTS(node)
  if (n.type !== 'ObjectExpression') {
    const v = staticValue(node, ctx)
    return v !== NOT_STATIC && v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0 ? {} : NOT_STATIC
  }
  const out = {}
  for (const p of n.properties) {
    const k = (p.type === 'ObjectProperty' || p.type === 'ObjectMethod') && !p.computed ? keyName(p.key) : null
    if (k === null || k === '__proto__') return NOT_STATIC
    if (p.type === 'ObjectMethod') { if (p.kind !== 'method') return NOT_STATIC }
    else { const v = unwrapTS(p.value); if (v.type !== 'ArrowFunctionExpression' && v.type !== 'FunctionExpression') return NOT_STATIC }
    out[k] = () => true
  }
  return out
}

// Validator options as featuresFor() reads them, undefined for none, or
// NOT_STATIC.
function coreOptions(node, ctx) {
  if (!node) return undefined
  if (node.type === 'Identifier' && node.name === 'undefined' && !ctx.declared.has('undefined')) return undefined
  const n = unwrapTS(node)
  if (n.type === 'ObjectExpression') {
    const out = {}
    for (const p of n.properties) {
      if (p.type !== 'ObjectProperty' || p.computed) return NOT_STATIC
      const k = keyName(p.key)
      if (k === null || k === '__proto__') return NOT_STATIC
      const v = k === 'formats' ? formatNames(p.value, ctx) : staticValue(p.value, ctx)
      if (v === NOT_STATIC) return NOT_STATIC
      out[k] = v
    }
    return out
  }
  const v = staticValue(node, ctx)
  return v === NOT_STATIC || v === null || typeof v !== 'object' || Array.isArray(v) ? NOT_STATIC : v
}

// Whether an expression builds a Validator outside a function of its own.
const holdsNew = (n, name) => !!name && !/Function/.test(n.type) && ((n.type === 'NewExpression' && n.callee.type === 'Identifier' && n.callee.name === name) || children(n).some(([c]) => holdsNew(c, name)))

// The pieces the validators a module leaves on the runtime need from the 2.0
// browser and worker entry (src/web-entry.js), which a browser build resolves
// `ata-validator` to: every `new Validator(schema, options?)` and
// `ataResolver(schema, options?)` compile-away left, however the instance is
// used, where the schema, the options and the documents the file gives a
// const instance through addSchema() are values the build reads. A piece
// registered answers nothing for a schema that does not name it, so nothing
// here has to prove an instance stays in the module: what this misses is a
// loud refusal on the first call, never another answer. A site the build
// cannot read is reported (`unread`) and left to the page.
// { names, idna, resolvers, unread, refused }, with `resolvers` the
// ataResolver calls whose package resolves another ata-validator than the
// file (their Validator would not see what the file registers), `kept` every
// ataResolver call read, `sites` how many validators were read, `open` whether
// the file uses the Validator in another way or exports an instance, and `branches` whether a schema
// has an anyOf or oneOf.
function planWeb(ast, ctx, refs, validatorName, replaced, web, id) {
  let resolverName = null
  for (const stmt of ast.program.body) {
    if (stmt.type !== 'ImportDeclaration' || stmt.source.value !== RESOLVERS || stmt.importKind === 'type') continue
    for (const sp of stmt.specifiers) if (sp.type === 'ImportSpecifier' && sp.importKind !== 'type' && (sp.imported.type === 'Identifier' ? sp.imported.name : sp.imported.value) === 'ataResolver') resolverName = sp.local.name
  }
  const instances = new Set()
  for (const r of refs) {
    const up = validatorName && r.node.name === validatorName && r.parent && r.parent.type === 'NewExpression' && r.key === 'callee' ? r.parent.__parent : null
    if (up && up.type === 'VariableDeclarator' && up.init === r.parent && up.id.type === 'Identifier' && ctx.declared.get(up.id.name) === 1) instances.add(up.id.name)
  }
  const vctx = { ...ctx, addSchemaOf: instances }
  const need = new Set()
  const formats = new Set()
  const registered = web.whole ? web.registered() : null
  const idna = new Set()
  const unread = []
  const refused = []
  const resolvers = []
  const all = []
  let sites = 0
  let open = false
  let branches = false
  const foreign = resolverName ? !web.sameAta(id, RESOLVERS) : false
  for (const r of refs) {
    if (replaced(r.node)) continue
    const isValidator = validatorName && r.node.name === validatorName && r.parent && r.parent.type === 'NewExpression' && r.key === 'callee'
    const isResolver = resolverName && r.node.name === resolverName && r.parent && r.parent.type === 'CallExpression' && r.key === 'callee'
    if (validatorName && r.node.name === validatorName && !isValidator) open = true
    if (!isValidator && !isResolver) continue
    const expr = r.parent
    const line = expr.loc ? expr.loc.start.line : null
    const args = expr.arguments
    if (args.length < 1 || args.some((a) => a.type === 'SpreadElement')) { unread.push({ line, reason: 'the call has no schema the build reads' }); continue }
    const schema = staticValue(args[0], vctx)
    if (schema === NOT_STATIC) { unread.push({ line, reason: 'the schema is not a value the build reads' }); continue }
    const opts = coreOptions(args[1], vctx)
    if (opts === NOT_STATIC) { unread.push({ line, reason: 'the options are not values the build reads' }); continue }
    const docs = []
    const up = expr.__parent
    if (isValidator && up && up.type === 'VariableDeclarator' && up.init === expr && up.id.type === 'Identifier' && instances.has(up.id.name)) {
      let all = true
      for (const u of refs) {
        if (u.node.name !== up.id.name) continue
        const p = u.parent
        const call = p && (p.type === 'MemberExpression' || p.type === 'OptionalMemberExpression') && u.key === 'object' && !p.computed && p.property.type === 'Identifier' && p.property.name === 'addSchema' && p.__parent && (p.__parent.type === 'CallExpression' || p.__parent.type === 'OptionalCallExpression') && p.__parent.callee === p ? p.__parent : null
        if (!call) continue
        const doc = call.arguments.length === 1 && call.arguments[0].type !== 'SpreadElement' ? staticValue(call.arguments[0], vctx) : NOT_STATIC
        if (doc === NOT_STATIC) { all = false; break }
        docs.push(doc)
      }
      if (!all) { unread.push({ line, reason: 'a document given to addSchema() is not a value the build reads' }); continue }
    }
    // The errors of an entry with pieces registered, the rich ones or the code
    // alone, can need a piece the verdict does not (draft7, for an older
    // spelling): asked for with the rich ones, which are then left out where
    // the entry does not give them and the file did not ask.
    const unsaid = web.whole && (!opts || opts.richErrors === undefined)
    const asked = unsaid ? { ...opts, richErrors: true } : opts
    const got = web.needs(schema, asked, docs)
    if (got.refused !== undefined) { refused.push({ line, reason: got.refused }); continue }
    const plain = unsaid && registered !== null && !registered.has('richErrors')
    for (const n of got.names) if (!plain || n !== 'richErrors') need.add(n)
    addNamedFormats([schema, docs, opts && opts.schemas], formats)
    for (const n of got.idna) idna.add(n)
    sites++
    if (!branches) { try { branches = /"(?:anyOf|oneOf)":/.test(JSON.stringify([schema, docs, opts && opts.schemas])) } catch { branches = true } }
    if (isResolver) all.push(expr)
    if (isResolver && foreign) resolvers.push(expr)
  }
  // An instance another module holds may be given documents there.
  for (const stmt of ast.program.body) {
    if (stmt.type === 'ExportNamedDeclaration' && !stmt.source) {
      for (const d of (stmt.declaration && stmt.declaration.declarations) || []) if (d.init && (holdsNew(d.init, validatorName) || (d.init.type === 'Identifier' && instances.has(d.init.name)))) open = true
      for (const sp of stmt.specifiers || []) if (sp.local && instances.has(sp.local.name)) open = true
    } else if (stmt.type === 'ExportDefaultDeclaration' && (holdsNew(stmt.declaration, validatorName) || (stmt.declaration.type === 'Identifier' && instances.has(stmt.declaration.name)))) open = true
  }
  return { names: [...need].sort(), formats, registered, idna: idna.size > 0, resolvers, all, sites, open, branches, unread, refused }
}

// Whether a validator the module keeps on the full entry asks for IDNA2008:
// every `new Validator(schema, options?)` and `ataResolver(schema, options?)`
// compile-away left as written, where the schema is a value the build reads,
// with the documents the file gives a const instance through addSchema().
// Options it cannot read are taken as none, so the text decides, and a
// document it cannot read is left out. A schema it cannot read is not known
// to need it, and is refused at run time as before. ataResolver is read by
// its import alone, whether or not the build could compile it here.
function keptNeedsIdna(ast, ctx, refs, validatorName, replaced) {
  let resolverName = null
  for (const stmt of ast.program.body) {
    if (stmt.type !== 'ImportDeclaration' || stmt.source.value !== RESOLVERS || stmt.importKind === 'type') continue
    for (const sp of stmt.specifiers) if (sp.type === 'ImportSpecifier' && sp.importKind !== 'type' && (sp.imported.type === 'Identifier' ? sp.imported.name : sp.imported.value) === 'ataResolver') resolverName = sp.local.name
  }
  for (const r of refs) {
    if (replaced(r.node)) continue
    const isValidator = validatorName && r.node.name === validatorName && r.parent && r.parent.type === 'NewExpression' && r.key === 'callee'
    const isResolver = resolverName && r.node.name === resolverName && r.parent && r.parent.type === 'CallExpression' && r.key === 'callee'
    if (!isValidator && !isResolver) continue
    const args = r.parent.arguments
    if (args.length < 1 || args.some((a) => a.type === 'SpreadElement')) continue
    const schema = staticValue(args[0], ctx)
    if (schema === NOT_STATIC) continue
    const opts = coreOptions(args[1], ctx)
    const docs = []
    const up = r.parent.__parent
    if (isValidator && up && up.type === 'VariableDeclarator' && up.init === r.parent && up.id.type === 'Identifier' && ctx.declared.get(up.id.name) === 1) {
      for (const u of refs) {
        if (u.node.name !== up.id.name) continue
        const p = u.parent
        const call = p && (p.type === 'MemberExpression' || p.type === 'OptionalMemberExpression') && u.key === 'object' && !p.computed && p.property.type === 'Identifier' && p.property.name === 'addSchema' && p.__parent && (p.__parent.type === 'CallExpression' || p.__parent.type === 'OptionalCallExpression') && p.__parent.callee === p ? p.__parent : null
        if (!call || call.arguments.length !== 1 || call.arguments[0].type === 'SpreadElement') continue
        const doc = staticValue(call.arguments[0], ctx)
        if (doc !== NOT_STATIC) docs.push(doc)
      }
    }
    if (needsIdna(schema, opts === NOT_STATIC ? undefined : opts, docs)) return true
  }
  return false
}

// What a module loads with it once the build has had it: the specifiers of
// the imports and re-exports that are still there at run time, and whether
// one of them is zod. An import TypeScript erases is not one: `import type`,
// and in a TypeScript file an import none of whose names is read as a value.
// A module that starts with 'use server' is a reference on the client, so
// nothing of it loads there. null where the text does not parse.
const TS_FILE = /\.[cm]?tsx?$/
const ZOD_SPEC = /^(?:zod(?:\/.*)?|@hookform\/resolvers\/zod)$/
export function runtimeImports(code, file) {
  let ast
  try { ast = parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: false }) } catch { return null }
  if ((ast.program.directives || []).some((d) => d.value && d.value.value === 'use server')) return { s: [], zod: false, server: true }
  const ts = TS_FILE.test(file)
  const s = []; let zod = false
  const edge = (spec) => { if (typeof spec !== 'string') return; if (ZOD_SPEC.test(spec)) zod = true; else s.push(spec) }
  const named = []
  const locals = new Map()
  for (const stmt of ast.program.body) {
    if (stmt.type === 'ImportDeclaration') {
      if (stmt.importKind === 'type') continue
      if (!ts || stmt.specifiers.length === 0) { edge(stmt.source.value); continue }
      const entry = { spec: stmt.source.value, used: false }
      named.push(entry)
      for (const sp of stmt.specifiers) if (sp.importKind !== 'type') locals.set(sp.local.name, entry)
    } else if (stmt.type === 'ExportAllDeclaration') {
      if (stmt.exportKind !== 'type') edge(stmt.source.value)
    } else if (stmt.type === 'ExportNamedDeclaration' && stmt.source && stmt.exportKind !== 'type') {
      if (stmt.specifiers.length === 0 || stmt.specifiers.some((sp) => sp.exportKind !== 'type')) edge(stmt.source.value)
    }
  }
  if (locals.size) {
    const seen = new Set()
    const go = (n, parent, key, typed) => {
      if (seen.has(n)) return
      seen.add(n)
      if (n.type === 'ImportDeclaration') return
      if (n.type.startsWith('TS') && n.type !== 'TSAsExpression' && n.type !== 'TSSatisfiesExpression' && n.type !== 'TSNonNullExpression' && n.type !== 'TSTypeAssertion' && n.type !== 'TSInstantiationExpression' && n.type !== 'TSExportAssignment' && n.type !== 'TSParameterProperty') typed = true
      if (n.type === 'ExportNamedDeclaration' && n.exportKind === 'type') typed = true
      if (n.type === 'ExportSpecifier' && n.exportKind === 'type') typed = true
      if (!typed && (n.type === 'Identifier' || n.type === 'JSXIdentifier') && locals.has(n.name)) {
        const p = parent
        const notName = p && (((p.type === 'MemberExpression' || p.type === 'OptionalMemberExpression' || p.type === 'JSXMemberExpression') && key === 'property' && !p.computed) ||
          ((p.type === 'ObjectProperty' || p.type === 'ObjectMethod' || p.type === 'ClassProperty' || p.type === 'ClassMethod') && key === 'key' && !p.computed && !p.shorthand) ||
          p.type === 'JSXAttribute' || p.type === 'LabeledStatement' || p.type === 'BreakStatement' || p.type === 'ContinueStatement' ||
          (p.type === 'ExportSpecifier' && key === 'exported'))
        if (!notName) locals.get(n.name).used = true
      }
      for (const k of Object.keys(n)) {
        if (k === 'loc' || k === 'start' || k === 'end' || k === 'range' || k === 'extra' || k === 'leadingComments' || k === 'trailingComments' || k === 'innerComments' || k[0] === '_') continue
        const v = n[k]
        // The annotation on a name, the type arguments of a call and the
        // like are types wherever they hang.
        const t = typed || k === 'typeAnnotation' || k === 'returnType' || k === 'typeParameters' || k === 'typeArguments' || k === 'superTypeParameters' || k === 'implements'
        if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') go(c, n, k, t) } else if (v && typeof v.type === 'string') go(v, n, k, t)
      }
    }
    go(ast.program, null, null, false)
  }
  for (const e of named) if (e.used) edge(e.spec)
  return { s, zod, server: false }
}

// A top-level Validator.use(formats) registers the checks for the entire
// bundle. It can leave a standalone browser entry only if no other module
// can see that registry and all the entry's validators were replaced.
function privateFormats(ast, ctx, decl, name, done) {
  if (!decl || decl.specifiers.length !== 1 || ctx.declared.get(name) !== 1) return null
  let feature
  for (const stmt of ast.program.body) {
    if (stmt === decl || stmt.importKind === 'type') continue
    if (stmt.type.startsWith('Export') && stmt.source) return null
    if (stmt.type !== 'ImportDeclaration') continue
    if (feature || stmt.source.value !== 'ata-validator/features/formats' || stmt.specifiers.length !== 1) return null
    feature = stmt
  }
  const spec = feature?.specifiers[0]
  if (spec?.type !== 'ImportSpecifier' || spec.importKind === 'type' || spec.imported.name !== 'formats' || ctx.declared.get(spec.local.name) !== 1) return null
  const uses = ctx.refs.filter((r) => r.node.name === name && !done.has(r.parent))
  if (uses.length !== 1) return null
  const member = uses[0].parent
  if (member.type !== 'MemberExpression' || member.computed || member.property.name !== 'use') return null
  const call = member.__parent
  if (call.type !== 'CallExpression' || call.callee !== member || call.arguments.length !== 1) return null
  const arg = call.arguments[0]
  if (arg.type !== 'Identifier' || arg.name !== spec.local.name || ctx.refs.some((r) => r.node.name === arg.name && r.node !== arg)) return null
  const stmt = call.__parent
  if (stmt.type !== 'ExpressionStatement' || stmt.__parent !== ast.program) return null
  // Dynamic module edges, direct eval and generated JSX imports are outside
  // what the list of static imports proves.
  const open = (n) => n.type === 'Import' || n.type === 'ImportExpression' || n.type.startsWith('JSX') ||
    n.type === 'TSImportEqualsDeclaration' || (n.type === 'Identifier' && (n.name === 'require' || n.name === 'eval')) ||
    children(n).some(([c]) => open(c))
  return open(ast.program) ? null : { feature, stmt }
}

// Whether a file may call parse() on a schema: a name it imports or declares
// with const, and none of the platform's own. Read from the text, so that a
// file full of JSON.parse() is not parsed for it.
const PLATFORM = new Set(['JSON', 'Date', 'Number', 'path'])
export function mayCallParse (code) {
  if (!code.includes('.parse(')) return false
  for (const [, n] of code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\.parse\(/g)) if (!PLATFORM.has(n) && new RegExp(`\\bconst\\s+${n.replace(/\$/g, '\\$')}(?![\\w$])|\\bimport\\s[^;'"]*(?<![\\w$])${n.replace(/\$/g, '\\$')}(?![\\w$])`).test(code)) return true
  return false
}
// Whether a catch of the file reads one of these names from anything.
function catchesFor (ast, names) {
  let hit = false
  const go = (n, inside) => {
    if (!n || typeof n.type !== 'string' || hit) return
    const here = inside || n.type === 'CatchClause' || (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed && n.callee.property.name === 'catch')
    if (here && (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') && !n.computed && names.has(n.property.name)) { hit = true; return }
    for (const k of Object.keys(n)) { if (k === 'loc' || k === 'parent' || k[0] === '_' || /Comments$/.test(k)) continue; const v = n[k]; if (Array.isArray(v)) for (const c of v) go(c, here); else if (v && typeof v === 'object') go(v, here) }
  }
  go(ast.program, false)
  return hit
}
// The same in the text of another file; one that does not parse is taken to.
export function asksInCatch (code) {
  try { return catchesFor(parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: true }), new Set(['format', 'flatten'])) } catch { return true }
}
// What only zod's own error answers to.
const ERROR_METHODS = new Set(['format', 'flatten', 'addIssue', 'addIssues', 'isEmpty', 'errors'])

// The build with one rule over the rewrite below: a zodResolver or safeParse
// call is left as written where zod stays on the page anyway. The compiled
// form takes zod out of a file; where a module the file still imports brings
// zod with it (an env module, a registry of components, a module of schemas
// and constants), the page keeps zod and the compiled check comes on top.
// `options.zodStays(code)` is asked with the file as the rewrite leaves it
// and names the module zod stays through, or nothing. The file is then
// written again without the zod rewrites, and each call the first pass
// took is reported as kept, with that module.
export function compileAway(code, id, ata, options) {
  const skipped = !!(options && typeof options.zodSkip === 'function' && options.zodSkip(id))
  const stays = options && typeof options.zodStays === 'function' ? options.zodStays : null
  if (!stays && !skipped) return rewrite(code, id, ata, options)
  const kept = Array.isArray(options.kept) ? options.kept : null
  const keptAt = kept ? kept.length : 0
  const verifying = options.verifying instanceof Map ? options.verifying : null
  const verified = verifying ? new Set(verifying.keys()) : null
  const sites = []
  const out = rewrite(code, id, ata, { ...options, zodSites: sites })
  if (!out || (sites.length === 0 && !skipped)) return out
  // A file `zodSkip` names is written without the zod rewrites whatever else
  // the page loads, and read that way where another file of the page asks.
  const through = skipped ? null : stays(out.code)
  if (!through && !skipped) return out
  // Nothing of the first pass is left: its report lines and what it handed
  // to `verify`.
  const zodKept = kept ? kept.slice(keptAt).filter((k) => k.zod) : []
  if (kept) kept.length = keptAt
  if (verifying) for (const k of [...verifying.keys()]) if (!verified.has(k)) verifying.delete(k)
  const again = rewrite(code, id, ata, { ...options, zodResolver: false, zodSafeParse: false, zodParse: false })
  if (kept) {
    for (const k of zodKept) kept.push(k)
    for (const site of sites) kept.push({ line: site.line, reason: `${site.label}: ${skipped ? 'zodSkip names this file' : `compiled form would add bytes: zod stays through ${through}`}`, zod: true, ...(site.parse ? { parse: true } : {}), stays: true })
  }
  return again
}

function rewrite(code, id, ata, options) {
  const errorFields = options && options.errorFields === 'all' ? 'all' : 'auto'
  const sharedErrors = options && options.sharedErrors !== undefined ? options.sharedErrors : 'auto'
  const collect = options && Array.isArray(options.collect) ? options.collect : null
  // `table`: write IR validators as plans for ata-validator/kernels' table
  // interpreter (lib/ir/table.mjs) where one exists; decided for the whole
  // application by tablePays below.
  const table = options && options.table === true
  // `nodes`: write an IR validator whose errors are read through instancePath
  // and message alone (or not at all) as the nodes form, a line of calls to
  // the shared kernel of ata-validator/nodes (ata-validator/ir nodeModule);
  // decided for the files a page loads together by nodesFormsPay below.
  // With 'own' the validator is written in the direct form (src/direct.js), and
  // where that refuses a schema, as nodes with the kernel in the file, written
  // for the checks of its schemas alone. A validator only asked for its verdict
  // is written without errors. Decided by ownNodesPay.
  const nodesOwn = !!(options && options.nodes === 'own' && ata.ir && typeof ata.ir.nodesKernel === 'function')
  const nodes = nodesOwn || (options && options.nodes === true)
  // A written module names the smaller check of a format where ata-validator
  // has one (specialize's smallFormats, from 1.64.0; an older one ignores it).
  const smallFormats = !!(options && options.smallFormats === true)
  const typeSchema = options && typeof options.typeSchema === 'function' ? options.typeSchema : null
  // Under Bun's ahead-of-time compile a TypeScript file is type-checked with
  // the project's strictness, and a compiled module written into it as plain
  // JavaScript fails that check (TS7006 on its first untyped parameter). There
  // the module becomes a virtual `.js` module of its own, which the checker
  // does not read: `options.virtual(src)` registers the source and returns the
  // specifier to import it from.
  const virtual = options && typeof options.virtual === 'function' ? options.virtual : null
  const virtualImports = []
  const placeModule = (name, src, verdict, names, noFill = false) => {
    // The checker has no declaration for a virtual module (TS2307 under a
    // strict project); the one line is excused and the module is `any`, as
    // the inlined JavaScript was. The file's own code stays checked.
    if (virtual) virtualImports.push(`// @ts-ignore: a module @ata-project/unplugin wrote at build time\nimport * as ${name} from ${JSON.stringify(virtual(src))};\n`)
    else placeOnce(name.replace(/^__ataCompiled/, ''), inlineModule(src, name.replace(/^__ataCompiled/, ''), verdict, names, noFill))
  }
  const { compiledModuleFor, compiledSchemaFor } = ata
  const supportedOptions = Array.isArray(ata.compiledOptions) ? ata.compiledOptions : []
  const unasked = fillsUnaskedOf(ata)
  const mayParse = !!(options && options.zodSafeParse === true) && code.includes('.safeParse(')
  // `zodParse`: only where the caller reads the pages the file is on, since the
  // error is thrown to code this file does not show.
  const mayThrow = !!(options && options.zodParse === true) && mayCallParse(code)
  if (!code.includes('ata-validator') && !code.includes('@rjsf/validator-ata') && !code.includes(ZOD_RESOLVERS) && !mayParse && !mayThrow) return null
  code = issueCodesAsText(code, parse)
  // The scan keeps the tree it parsed for the transform, which takes it and
  // lets it go, so a long dev session holds no old versions of a file.
  let ast = asts.get(code)
  if (ast !== undefined) {
    if (!collect) asts.delete(code)
  } else {
    try {
      ast = parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: false })
    } catch {
      ast = null
    }
    if (collect) asts.set(code, ast)
  }
  if (ast === null) return null
  let validatorName = null
  let importDecl = null
  let defineSchema = null
  let schemaOfName = null
  // Where the imports a rewrite adds go: the top of the file, or after its
  // directives ('use client', 'use server', 'use strict'), which are
  // directives only while nothing stands before them.
  const directives = ast.program.directives || []
  const head = directives.length ? directives[directives.length - 1].end : 0
  let lastImportEnd = head
  for (const stmt of ast.program.body) {
    if (stmt.type !== 'ImportDeclaration') continue
    lastImportEnd = Math.max(lastImportEnd, stmt.end)
    if (stmt.source.value !== 'ata-validator' || stmt.importKind === 'type') continue
    for (const s of stmt.specifiers) {
      if (s.type !== 'ImportSpecifier' || s.importKind === 'type') continue
      const imported = s.imported.type === 'Identifier' ? s.imported.name : s.imported.value
      if (imported === 'Validator') { validatorName = s.local.name; importDecl = stmt }
      if (imported === 'defineSchema') defineSchema = s.local.name
      if (imported === 'schemaOf') { schemaOfName = s.local.name; if (!importDecl) importDecl = stmt }
    }
  }
  let resolverName = null
  let resolverImport = null
  // `registerOnly` (compileAway: false): nothing is compiled; the validators
  // all stay on the runtime and only get the pieces the 2.0 browser entry
  // asks for (planWeb) and IDNA2008, so the page is not refused.
  const registerOnly = !!(options && options.registerOnly)
  const resolverKind = registerOnly ? 'none' : ata.compiledResolver ? ata.compiledResolver(id) : false
  if (resolverKind) {
    for (const stmt of ast.program.body) {
      if (stmt.type !== 'ImportDeclaration' || stmt.source.value !== RESOLVERS || stmt.importKind === 'type') continue
      for (const sp of stmt.specifiers) {
        if (sp.type !== 'ImportSpecifier' || sp.importKind === 'type') continue
        const imported = sp.imported.type === 'Identifier' ? sp.imported.name : sp.imported.value
        if (imported === 'ataResolver') { resolverName = sp.local.name; resolverImport = stmt }
      }
    }
  }
  // rjsf: the default import of @rjsf/validator-ata, and the form components
  // of rjsf's packages (the default export, or `Form` by name).
  // The import is read whether or not a form can be compiled here: a use left
  // on the runtime is reported with the reason (rjsfWhy), since a file the
  // build passes over in silence reads as one it had nothing to do in.
  // customizeValidator() builds its validator at run time and is reported too.
  let rjsfName = null
  let rjsfImport = null
  let rjsfCustomize = null
  const formNames = new Set()
  for (const stmt of ast.program.body) {
    if (stmt.type !== 'ImportDeclaration' || stmt.importKind === 'type') continue
    const from = stmt.source.value
    if (from === '@rjsf/validator-ata') {
      for (const sp of stmt.specifiers) {
        if (sp.type === 'ImportDefaultSpecifier') { rjsfName = sp.local.name; rjsfImport = stmt }
        else if (sp.type === 'ImportSpecifier' && sp.importKind !== 'type' && (sp.imported.type === 'Identifier' ? sp.imported.name : sp.imported.value) === 'customizeValidator') rjsfCustomize = sp.local.name
      }
    } else if (RJSF_FORMS.test(from)) {
      for (const sp of stmt.specifiers) {
        if (sp.type === 'ImportDefaultSpecifier') formNames.add(sp.local.name)
        else if (sp.type === 'ImportSpecifier' && sp.importKind !== 'type' && (sp.imported.type === 'Identifier' ? sp.imported.name : sp.imported.value) === 'Form') formNames.add(sp.local.name)
      }
    }
  }
  if (registerOnly) { rjsfName = null; rjsfCustomize = null; schemaOfName = null }
  const rjsfCompile = rjsfName && formNames.size > 0 && ata.rjsfCompiler ? ata.rjsfCompiler(id) : null
  // Why no form of this file can be compiled, or null when one can.
  // A file with no Form is reported as such first: that holds whatever
  // @rjsf/validator-ata it resolves.
  const rjsfFileWhy = formNames.size === 0
    ? 'it is not given to a Form of @rjsf/core or an rjsf theme imported in this file, so the build does not see the schema it checks'
    : !rjsfCompile
      ? 'the @rjsf/validator-ata this file resolves cannot write a precompiled validator here (that needs its lib/createPrecompiledValidator.js, from 6.11.0, compiling with an ata-validator that writes errors in the runtime\'s order, from 1.59.0)'
      : null
  // zodResolver(schema) with zod under one name: read where the IR writes the
  // check and the file resolves what the written resolver imports.
  const zodOn = !!(options && options.ir && ata.ir && ata.Validator)
  const wantResolver = zodOn && options.zodResolver !== false && !!ata.zodResolverReady && ata.zodResolverReady(id)
  // schema.safeParse(value) on a zod schema the file can read: no resolver
  // and nothing of react-hook-form is needed for it.
  const wantParse = zodOn && mayParse
  const wantThrow = zodOn && mayThrow
  let zodFile = !registerOnly && (wantResolver || wantParse || wantThrow) ? readZodFile(ast, false) : null
  if (zodFile && !(wantResolver && zodFile.resolver) && !wantParse && !wantThrow) zodFile = null
  // A zodResolver call the build does not try is named in the report with
  // the reason, where the reason is not the caller's own `zodResolver: false`:
  // a call left on zod without a word reads as one compiled.
  if (!registerOnly && !wantResolver && options && Array.isArray(options.kept) && code.includes(ZOD_RESOLVERS)) {
    const why = typeof options.zodOff === 'string' ? options.zodOff
      : options.zodResolver === false ? null
        : !options.ir ? 'zodResolver is compiled with ata-validator/ir, which this build does not use (the ir option)'
          : !(ata.ir && ata.Validator) ? `the installed ata-validator ${ata.ataVersion || ''} has no ata-validator/ir`.replace('  ', ' ')
            : 'this file does not resolve @hookform/resolvers and react-hook-form, which the compiled resolver imports'
    const zf = why ? readZodFile(ast, false) : null
    if (zf && zf.resolver) {
      const { declared: d, refs: rr } = scan(ast)
      for (const r of rr) {
        if (r.node.name !== zf.resolver.local || d.get(zf.resolver.local) !== 1 || !r.parent || r.parent.type !== 'CallExpression' || r.key !== 'callee') continue
        const call = r.parent
        options.kept.push({ line: call.loc ? call.loc.start.line : null, reason: `zodResolver(${call.arguments[0] && call.arguments[0].type === 'Identifier' ? call.arguments[0].name : '...'}): ${why}`, zod: true })
      }
    }
  }
  if (!validatorName && !resolverName && !rjsfName && !rjsfCustomize && !schemaOfName && !zodFile) return null
  let tName = null
  for (const stmt of ast.program.body) {
    if (stmt.type !== 'ImportDeclaration' || stmt.source.value !== 'ata-validator/t' || stmt.importKind === 'type') continue
    for (const sp of stmt.specifiers) {
      if (sp.type !== 'ImportSpecifier' || sp.importKind === 'type') continue
      const imported = sp.imported.type === 'Identifier' ? sp.imported.name : sp.imported.value
      if (imported === 't') tName = sp.local.name
    }
  }
  let withKeywords = null
  // The import withKeywords comes from, and whether the file takes anything
  // else of the package: CONSTRUCTORS can change what a name stands for.
  let keywordsImport = null
  let keywordsOnly = true
  for (const stmt of ast.program.body) {
    if (stmt.type !== 'ImportDeclaration' || stmt.source.value !== '@ata-project/keywords' || stmt.importKind === 'type') continue
    for (const sp of stmt.specifiers) {
      if (sp.importKind === 'type') continue
      if (sp.type !== 'ImportSpecifier') { keywordsOnly = false; continue }
      const imported = sp.imported.type === 'Identifier' ? sp.imported.name : sp.imported.value
      if (imported === 'withKeywords') { withKeywords = sp.local.name; keywordsImport = stmt } else keywordsOnly = false
    }
  }

  // Local names imported from Standard Schema consumers (see STANDARD_CONSUMERS).
  const consumerSources = new Set(STANDARD_CONSUMERS.concat(Array.isArray(options && options.standardConsumers) ? options.standardConsumers : []))
  const standardConsumers = new Set()
  for (const stmt of ast.program.body) {
    if (stmt.type !== 'ImportDeclaration' || stmt.importKind === 'type' || !consumerSources.has(stmt.source.value)) continue
    for (const sp of stmt.specifiers) if (sp.importKind !== 'type') standardConsumers.add(sp.local.name)
  }

  const { declared, refs } = scan(ast)
  if (validatorName && declared.get(validatorName) !== 1) validatorName = null
  if (resolverName && declared.get(resolverName) !== 1) resolverName = null
  if (rjsfName && declared.get(rjsfName) !== 1) rjsfName = null
  if (rjsfCustomize && declared.get(rjsfCustomize) !== 1) rjsfCustomize = null
  if (schemaOfName && declared.get(schemaOfName) !== 1) schemaOfName = null
  // Every schemaOf<T>() call gets its schema now, or the build stops.
  const typeSchemas = new Map()
  if (schemaOfName) {
    for (const r of refs) {
      if (r.node.name !== schemaOfName) continue
      const call = r.parent
      const where = `${id}:${r.node.loc ? r.node.loc.start.line : '?'}`
      if (!call || call.type !== 'CallExpression' || r.key !== 'callee') throw new Error(`${where}: schemaOf is only replaced as a call, schemaOf<T>()`)
      const tp = call.typeParameters || call.typeArguments
      if (!tp || tp.params.length !== 1 || call.arguments.length !== 0) throw new Error(`${where}: schemaOf takes one type argument and no value: schemaOf<User>()`)
      const t = tp.params[0]
      if (t.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier' || t.typeParameters) throw new Error(`${where}: schemaOf<T>() needs a named type (interface or type alias); name the type and pass its name`)
      if (!typeSchema) throw new Error(`${where}: schemaOf<${t.typeName.name}>() needs ts-json-schema-generator and typescript installed beside @ata-project/unplugin`)
      typeSchemas.set(call, typeSchema(id, t.typeName.name))
    }
  }
  if (!validatorName && !resolverName && !rjsfName && !rjsfCustomize && typeSchemas.size === 0 && !zodFile) return null
  const consumers = new Set([validatorName, resolverName].filter(Boolean))
  // The rjsf forms that can take a precompiled validator: `validator={<the
  // import>}` and `schema={...}` on an rjsf form element without spread
  // attributes. Their schema attributes count as reading the schema: rjsf does
  // not change the schema it is given.
  const forms = []
  const rjsfSchemaAttrs = new Set()
  // Each use of the import left on the runtime, with the reason, for the
  // report (written out after the forms are compiled, below).
  const rjsfWhy = new Map()
  if (rjsfName && !rjsfFileWhy) {
    for (const r of refs) {
      if (r.node.name !== rjsfName) continue
      const container = r.parent
      const attr = container && container.type === 'JSXExpressionContainer' ? container.__parent : null
      if (!attr || attr.type !== 'JSXAttribute' || attr.name.type !== 'JSXIdentifier' || attr.name.name !== 'validator') { rjsfWhy.set(r.node, 'it is used other than as validator={...} on an rjsf Form, so the runtime validator stays'); continue }
      const el = attr.__parent
      if (!el || el.type !== 'JSXOpeningElement' || el.name.type !== 'JSXIdentifier' || !formNames.has(el.name.name) || declared.get(el.name.name) !== 1) { rjsfWhy.set(r.node, 'the element it is given to is not a Form of @rjsf/core or an rjsf theme imported in this file'); continue }
      if (el.attributes.some((a) => a.type === 'JSXSpreadAttribute')) { rjsfWhy.set(r.node, 'the Form has a spread attribute, which can set its schema'); continue }
      const schemaAttrs = el.attributes.filter((a) => a.name.type === 'JSXIdentifier' && a.name.name === 'schema')
      if (schemaAttrs.length !== 1 || !schemaAttrs[0].value || schemaAttrs[0].value.type !== 'JSXExpressionContainer' || schemaAttrs[0].value.expression.type === 'JSXEmptyExpression') { rjsfWhy.set(r.node, 'the Form does not have one schema={...} attribute'); continue }
      const schemaAttr = schemaAttrs[0].value
      forms.push({ container, schemaAttr, ref: r.node })
      rjsfSchemaAttrs.add(schemaAttr)
    }
  }
  const ctx = { declared, refs, consumers, rjsfSchemaAttrs, typeSchemas, constants: constantsOf(ast, id), defineSchema, withKeywords, extendChecks: ata.compiledExtendChecks === true, standardConsumers, standardWrapper: ata.compiledStandardWrapper === true, compiledStandard: ata.compiledStandard === true, t: ata.t || null, tName, tCalls: new Set() }

  const s = new MagicString(code)

  const addImport = (text) => { if (head === 0) s.prepend(text); else s.appendLeft(head, '\n' + text.replace(/\n$/, '')) }
  const modules = []
  // Call sites of this file whose modules come out the same text (one schema,
  // written the same way for the same use) share the first: the later one is
  // that module under its own name. A module holds no state a call site
  // changes (a wrapper or resolver around it keeps its own), and a module
  // with format holes is a function each call site calls with its formats.
  const written = new Map()
  const placeOnce = (index, text) => {
    const name = `__ataCompiled${index}`
    const key = text.split(name).join('\u0000')
    const first = written.get(key)
    if (first === undefined) { written.set(key, index); modules.push(text); return }
    modules.push(`const ${name} = __ataCompiled${first};\n`)
  }
  const done = new Set()
  const wrappers = { full: false, verdict: false, object: false, plain: false, bare: false, bareRich: false, standard: false }
  // How many calls took each wrapper, for the build report.
  const kinds = { standard: 0, verdict: 0, plain: 0, errors: 0 }
  let usesRuntime = false
  let usesSafeRe = false
  // Under the `ir` option: the helpers of ata-validator/kernels the file's IR
  // modules use, imported once under aliases.
  const irKernels = new Set()
  // The kernel of the nodes form the file's nodes modules call, imported once
  // under aliases from ata-validator/nodes.
  const nodeKernels = new Set()
  // With a kernel of the file's own, the checks its modules ask it for.
  const nodeFlags = {}
  let ownPlaced = false; let small = false
  // What `verify` holds of these modules, once the file's kernel is written.
  const holds = []
  // A module with format holes (ata-validator/ir `holes`) is a function of
  // the caller's formats object: it binds them with setFormats() and returns
  // the validator, and the call that replaces `new Validator(...)` hands it
  // the literal written there.
  // `validOnly`: validate() is called, and every result is read through
  // `valid` alone. The module is written without its error functions, as for
  // isValidObject, and validate() answers with the verdict in an object.
  // Both run the defaults pass and the same verdict function, so the answer
  // and what is written onto the document are what validate() gave.
  // `only`: 'isValid' where the module was written with the verdict alone
  // (irFor), which may be exported as another procedure's name
  // (`export{v17 as isValid}`). 'validate' where nothing calls the verdict,
  // which then is not named either.
  // `asked`: isValidObject() is called too; not written where it is not.
  const placeIR = (index, src, verdictOnly, validOnly, holes = false, only = null, asked = true) => {
    const m = /^import \{([^}]*)\} from "ata-validator\/kernels"\n/.exec(src)
    const text = (m ? src.slice(m[0].length) : src).replace(/^export\s*\{\s*([\w$]+)\s+as\s+isValid\s*\};?[ \t]*$/m, 'const isValid = $1;').replace(/^export (function|const) /gm, '$1 ')
    const body = pruneModule(text, (verdictOnly || only === 'isValid' ? ['isValid'] : only === 'validate' ? ['validate'] : ['validate', 'isValid']).concat(holes ? ['setFormats'] : []))
    // The helpers the pruned body still names (a verdict module drops the
    // error constructor with the error procedures).
    const names = (m ? m[1].split(',').filter(Boolean) : []).filter((n) => new RegExp(`(?<![\\w$.])${n}(?![\\w$])`).test(body))
    for (const n of names) irKernels.add(n)
    const alias = names.length ? `const ${names.map((n) => `${n} = __ataK_${n}`).join(', ')};\n` : ''
    const ret = validOnly ? `{ validate: (d) => ({ valid: isValid(d) })${asked ? ', isValidObject: isValid' : ''} }` : verdictOnly ? '{ isValidObject: isValid }' : only === 'validate' ? '{ validate }' : '{ validate, isValidObject: isValid }'
    if (holes) { placeOnce(index, `const __ataCompiled${index} = (F) => {\n${alias}${body}\nsetFormats(F);\nreturn ${ret};\n};\n`); return }
    placeOnce(index, `const __ataCompiled${index} = (() => {\n${alias}${body}\nreturn ${ret};\n})();\n`)
  }
  // A module of the nodes form: the kernel's names and the format checks it
  // takes from ata-validator/kernels, each the file's import under an alias.
  // `verdictOnly`: written without validate() (its kernel may have no errors).
  const placeNodes = (index, src, flags, verdictOnly = false, validOnly = false, asked = true) => {
    for (const f of Object.keys(flags)) if (flags[f]) nodeFlags[f] = true
    if (nodesOwn) ownPlaced = small = true
    const lines = src.split('\n')
    const own = /^import \{([^}]*)\} from "ata-validator\/nodes"$/.exec(lines[0])
    const k = lines[1] ? /^import \{([^}]*)\} from "ata-validator\/kernels"$/.exec(lines[1]) : null
    const names = own ? own[1].split(',').filter(Boolean) : []
    const fmts = k ? k[1].split(',').filter(Boolean) : []
    for (const n of names) nodeKernels.add(n)
    for (const n of fmts) irKernels.add(n)
    const body = lines.slice((own ? 1 : 0) + (k ? 1 : 0)).join('\n').replace(/^export const /m, 'const ')
    const alias = [...names.map((n) => `${n} = __ataN_${n}`), ...fmts.map((n) => `${n} = __ataK_${n}`)]
    placeOnce(index, `const __ataCompiled${index} = (() => {\n${alias.length ? `const ${alias.join(', ')};\n` : ''}${body}\nreturn ${!verdictOnly ? '{ validate, isValidObject: isValid }' : validOnly ? `{ validate: (d) => ({ valid: isValid(d) })${asked ? ', isValidObject: isValid' : ''} }` : '{ isValidObject: isValid }'};\n})();\n`)
  }
  // A module of the direct form: its functions, and the format checks it names.
  const placeDirect = (index, m, verdictOnly, validOnly = false, asked = true) => {
    small = true
    for (const n of m.uses) nodeKernels.add(n)
    for (const n of m.formats) irKernels.add(n)
    const alias = [...m.uses.map((n) => `${n} = __ataN_${n}`), ...m.formats.map((n) => `${n} = __ataK_${n}`)]
    const ret = !verdictOnly ? asked ? '{ validate, isValidObject: isValid }' : '{ validate }' : validOnly ? `{ validate: (d) => ({ valid: isValid(d) })${asked ? ', isValidObject: isValid' : ''} }` : '{ isValidObject: isValid }'
    const body = verdictOnly || asked ? m.source : pruneModule(m.source, ['validate'])
    placeOnce(index, `const __ataCompiled${index} = (() => {\n${alias.length ? `const ${alias.join(', ')};\n` : ''}${body}return ${ret};\n})();\n`)
  }
  // A table plan: data and the kernels it names, each read as the import the
  // file gets (__ataK_), outside string literals; no aliases to repeat per
  // validator.
  const placeTable = (index, src, verdictOnly) => {
    const m = /^import \{([^}]*)\} from "ata-validator\/kernels"\n/.exec(src)
    const names = new Set(m ? m[1].split(',').filter(Boolean) : [])
    let body = (m ? src.slice(m[0].length) : src).replace(/^export const\{isValid,validate\}=/m, 'const{isValid,validate}=')
    body = body.replace(/"(?:[^"\\]|\\.)*"|[A-Za-z_$][\w$]*/g, (t) => t[0] !== '"' && names.has(t) ? (irKernels.add(t), '__ataK_' + t) : t)
    // A plan and nothing else: the interpreter's object is the validator
    // (it answers isValidObject too), with no function around it.
    const bare = /^const P=(\[[^\n]*\])\nconst\{isValid,validate\}=(__ataK_table(?:Plain|Rich))\(P((?:,[^\n]*)?)\)\n?$/.exec(body)
    if (bare) { placeOnce(index, `const __ataCompiled${index} = ${bare[2]}(${bare[1]}${bare[3]});\n`); return }
    placeOnce(index, `const __ataCompiled${index} = (() => {\n${body}\nreturn ${verdictOnly ? '{ isValidObject: isValid }' : '{ validate, isValidObject: isValid }'};\n})();\n`)
  }
  // The IR's form of a validator: a table plan where the application chose
  // them and the schema is one the table takes, the module otherwise.
  // `verify` holds what ata-validator/ir writes for a schema against the
  // runtime: the written module under the Validator's default options, with
  // its errors, whichever of the IR's forms the build takes (a module with
  // other options, a verdict alone, a plan). They are written from the same
  // reading of the schema, so a reference the IR cannot follow or a keyword
  // it reads another way shows in this one. Before this the list was filled
  // on the standalone path only, and a build on the IR, the default from
  // ata-validator 1.63.1, verified nothing.
  // With build options (buildOptionsOf) the module is written with the same
  // ones, and verify builds the runtime with them too: each format hole is
  // given one stand-in function on both sides, which answers unlike any
  // built-in check, so a hole the module skips or binds to a built-in shows.
  // The module is written with the defaults rule the page's module is
  // written with (`fill`, what irFor was given), and the runtime is built
  // with the useDefaults the call wrote (`written`), so a page that fills
  // where the runtime does not, or the other way round, shows.
  const holdIR = (schema, at, built = null, fill = undefined, written = undefined) => {
    if (!(options && options.verifying instanceof Map) || !ata.kernelsUrl) return
    let full = null
    try { full = ata.ir.specialize(schema, { verdict: true, ...(fill !== undefined ? { useDefaults: fill } : {}), fillSource: ata.defaultsSource || undefined, ...buildIR(built) }) } catch { full = null }
    if (!full) return
    // Two validators written on one line keep an entry each.
    const base = `${id}:${at && at.loc ? at.loc.start.line : '?'}`
    let key = base
    for (let n = 2; options.verifying.has(key); n++) key = `${base}#${n}`
    const entry = { schema, src: full.replace(/(['"])ata-validator\/kernels\1/g, () => JSON.stringify(ata.kernelsUrl)) }
    if (built) {
      const o = {}
      if (built.ir.schemas !== undefined) o.schemas = built.ir.schemas
      if (built.ir.assertFormat !== undefined) o.assertFormat = built.ir.assertFormat
      if (built.holes.length) o.formats = Object.fromEntries(built.holes.map((h) => [h, VERIFY_STAND_IN]))
      entry.options = o
    }
    if (typeof written === 'boolean') entry.options = { ...(entry.options || {}), useDefaults: written }
    options.verifying.set(key, entry)
  }
  // `verify` holds a nodes module itself against the runtime: what the page
  // runs, compared on the fields the form gives (each error's instancePath
  // and message, in order), the verdict and the document afterwards.
  // `page`: under 'own', { source, uses, formats, verdict }, the text the file
  // carries. verify runs that text, on the kernel the file carries, so it is
  // put together once every module of the file is placed. A text with the
  // verdict alone has no validate(): the full nodes module gives that half.
  const holdNodes = (schema, at, src, written, page = null) => {
    if (!(options && options.verifying instanceof Map) || !ata.kernelsUrl || !ata.nodesUrl) return
    const base = `${id}:${at && at.loc ? at.loc.start.line : '?'}`
    let key = base
    for (let n = 2; options.verifying.has(key); n++) key = `${base}#${n}`
    const entry = { schema, fields: ['instancePath', 'message'], src: src.replace(/(['"])ata-validator\/kernels\1/g, () => JSON.stringify(ata.kernelsUrl)).replace(/(['"])ata-validator\/nodes\1/g, () => JSON.stringify(ata.nodesUrl)) }
    if (typeof written === 'boolean') entry.options = { useDefaults: written }
    options.verifying.set(key, entry)
    if (page) holds.push((kernel) => {
      const from = (names, url, as) => names.length ? `import { ${names.map((n) => `${n} as ${as}${n}`).join(', ')} } from ${JSON.stringify(url)};\n` : ''
      const alias = [...page.uses.map((n) => `${n} = __ataN_${n}`), ...page.formats.map((n) => `${n} = __ataK_${n}`)]
      const lines = page.source.split('\n').filter((l) => !/^import /.test(l)).join('\n').replace(/^export const /m, 'const ')
      const held = page.verdict ? 'isValid' : 'validate, isValid'
      const rest = page.verdict ? entry.src.replace(/^(export const validate=S0\.validate),.*$/m, '$1') : ''
      entry.src = `${from(page.formats, ata.kernelsUrl, '__ataK_')}${kernel || from(page.uses, ata.nodesUrl, '__ataN_')}${rest}\nexport const { ${held} } = (() => {\n${alias.length ? `const ${alias.join(', ')};\n` : ''}${lines}\nreturn { ${held} };\n})();\n`
    })
  }
  // `written`: the useDefaults the call wrote, for the runtime verify builds.
  // `use`: what the call site provably does with the module, passed to
  // specialize where this ata-validator writes such modules (irWritesOnly),
  // never to a table plan or a module with format holes:
  //   { only: 'isValid' }  the verdict alone, for a validator only asked for
  //                        it (placeIR);
  //   { fields }           with plain errors, only the error fields the code
  //                        reads: the file's own, the resolver's or the zod
  //                        runtime's, beside both exports.
  // `only: 'validate'` is not asked for: on a five-property form its
  // procedure answered a valid document more slowly than the verdict first
  // (plain errors 71.26 against 79.17 ns, rich 83.28 against 88.29, medians
  // of 11 processes, Node 25.2.1), so validate() keeps the verdict
  // functions. Through zodResolver an accepted form of five fields took 7 ns
  // more with it and one of 21 fields 50, in 700 and 1,300 (Node 24.19.0).
  // Without `use` the module has both exports and every error field.
  // How many call sites of this file compile each schema. Where one schema
  // is compiled at several, their modules share most of their text and
  // gzip takes the repeats almost free; a module written for its own use
  // breaks that, and on a file with four of one schema came out larger
  // (2314 B gzipped before, 2333 B after, esbuild minified), so `use` is
  // taken only for a schema compiled once in the file.
  let sites = null
  const siteCount = (schema) => {
    if (sites === null) {
      sites = new Map()
      for (const r of refs) {
        const isV = validatorName && r.node.name === validatorName && r.parent && r.parent.type === 'NewExpression' && r.key === 'callee'
        const isR = resolverName && r.node.name === resolverName && r.parent && r.parent.type === 'CallExpression' && r.key === 'callee'
        if ((!isV && !isR) || r.parent.arguments.length < 1 || r.parent.arguments[0].type === 'SpreadElement') continue
        const v = staticValue(r.parent.arguments[0], ctx)
        if (v === NOT_STATIC) continue
        let k
        try { k = JSON.stringify(v) } catch { continue }
        sites.set(k, (sites.get(k) || 0) + 1)
      }
    }
    let k
    try { k = JSON.stringify(schema) } catch { return 2 }
    return sites.get(k) || 0
  }
  const irFor = (schema, opts, verdictOnly, at, built = null, written = undefined, use = null, nodesOk = false) => {
    // The nodes form, where the file takes it and the call site reads of its
    // errors only what the form gives. A schema it refuses is written below.
    if (nodes && nodesOk && !built && typeof ata.ir.nodeModule === 'function') {
      const asks = { useDefaults: opts.useDefaults === true, assertFormat: opts.assertFormat !== false, ...(nodesOwn ? { smallFormats: true } : {}) }
      const only = !!use && use.only === 'isValid'
      let r = null; let v = null; let d = null
      try { r = ata.ir.nodeModule(schema, asks) } catch { r = null }
      if (r && r.source) {
        if (nodesOwn) d = directModule(ata.ir, schema, asks, !only)
        if (d) {
          holdNodes(schema, at, r.source, written, { ...d, verdict: only })
          return { src: d.source, nodes: true, verdict: only, place: (i, x, verdictOnly, validOnly, asked) => placeDirect(i, d, only, validOnly, asked) }
        }
        if (nodesOwn && only) { try { v = ata.ir.nodeModule(schema, { ...asks, only: 'isValid' }) } catch { v = null } }
        if (v && !v.source) v = null
        const m = v || r
        holdNodes(schema, at, r.source, written, nodesOwn ? { ...m, verdict: v !== null } : null)
        return { src: m.source, nodes: true, verdict: v !== null, place: (i, x, verdictOnly, validOnly, asked) => placeNodes(i, x, m.flags, v !== null, validOnly, asked) }
      }
    }
    const one = use && !built && irWritesOnly(ata.ir) && siteCount(schema) <= 1 ? use : null
    const fields = one && one.fields && opts && opts.richErrors === false ? { fields: one.fields } : {}
    const shape = one && one.only === 'isValid' ? { only: 'isValid' } : { verdict: true, ...fields }
    let irSrc = null; let named = !!fields.fields && one.named === true
    // The paths the caller has a table for, as numbers; refused for a schema
    // whose errors the module orders by their paths, which keeps them.
    if (named && one.schemaPaths) { try { irSrc = ata.ir.specialize(schema, { ...opts, ...shape, schemaPaths: one.schemaPaths, fillSource: ata.defaultsSource || undefined, smallFormats }) } catch { irSrc = null } }
    const numbered = irSrc !== null
    if (!irSrc) { try { irSrc = ata.ir.specialize(schema, { ...opts, ...shape, fillSource: ata.defaultsSource || undefined, smallFormats, ...buildIR(built) }) } catch { irSrc = null } }
    // Where the one-export form is refused, the module both pages took before.
    if (!irSrc && one) { named = false; try { irSrc = ata.ir.specialize(schema, { ...opts, verdict: true, fillSource: ata.defaultsSource || undefined, smallFormats, ...buildIR(built) }) } catch { irSrc = null } }
    // The verdict alone only where the text is that form: no validate().
    const only = one && one.only === 'isValid' && irSrc && !/function validate\(/.test(irSrc) ? 'isValid' : null
    if (!irSrc) return null
    holdIR(schema, at, built, opts ? opts.useDefaults : undefined, written)
    // A module with holes has setFormats(), and the formats object goes to it.
    if (built) { const holes = /^export function setFormats\(/m.test(irSrc); return { src: irSrc, holes, place: (i, x, v, valid, asked) => placeIR(i, x, v, valid, holes, null, asked) } }
    if (table && typeof ata.ir.tableModule === 'function') {
      let tab = null
      try { tab = ata.ir.tableModule(schema, opts) } catch { tab = null }
      if (tab) return { src: tab, place: placeTable }
    }
    return { src: irSrc, only, named, numbered, place: (i, x, v, valid, asked) => placeIR(i, x, v, valid, false, only || (use && use.alone ? 'validate' : null), asked) }
  }
  // Names a format function written in the options must not use (buildOptionsOf).
  const buildConsumers = new Set([validatorName, resolverName, defineSchema, schemaOfName].filter(Boolean))
  // An ataResolver call left as written, with the reason, in the report.
  const resolverKeep = (call, reason) => { if (options && Array.isArray(options.kept)) options.kept.push({ line: call.loc ? call.loc.start.line : null, reason: `ataResolver: ${reason}` }) }
  const resolverCalls = new Set()
  if (resolverName && !registerOnly) {
    for (const r of refs) {
      if (r.node.name !== resolverName) continue
      const call = r.parent
      if (!call || call.type !== 'CallExpression' || r.key !== 'callee' || call.arguments.length < 1 || call.arguments.length > 3) continue
      if (call.arguments.some((a) => a.type === 'SpreadElement')) continue
      // The Validator's options with `formats`, `schemas` or `assertFormat`:
      // only those, and only into a module of ata-validator/ir.
      const refused = call.arguments.length >= 2 ? refusedOption(call.arguments[1]) : null
      if (refused !== null) { resolverKeep(call, refused); continue }
      const built = call.arguments.length >= 2 ? buildOptionsOf(call.arguments[1], ctx, ata, false, { plain: false }, buildConsumers) : null
      if (built && built.keep) { resolverKeep(call, built.keep); continue }
      // With 2.x `useDefaults` beside them is written into the module too.
      if (built && built.optionsArg !== '' && (unasked || built.optionsArg !== '{"useDefaults":true}')) { resolverKeep(call, 'ataResolver options beside formats, schemas and assertFormat have no compiled form'); continue }
      const extra = resolverOptionsArg(call.arguments, code, ctx, built !== null, unasked)
      if (extra === NOT_STATIC) { resolverKeep(call, 'the options are not a literal the build can read, or name an option a compiled module cannot reproduce'); continue }
      // Whether this resolver's Validator fills defaults: unasked in 1.x, only
      // under `useDefaults: true` in 2.x.
      const fill = fillsFor(unasked, built ? built.useDefaults : resolverUseDefaults(call.arguments, ctx))
      const schema = staticValue(call.arguments[0], ctx)
      if (schema === NOT_STATIC || schema === null || typeof schema !== 'object' || Array.isArray(schema)) { resolverKeep(call, 'the schema is not a value the build can read'); continue }
      // With ata-validator/ir (the `ir` option): a module with plain errors. A
      // resolver reads keyword, instancePath, params and message of each
      // error, in order, and those are the same in the plain shape, which
      // leaves the error enrichment out of the bundle.
      if (options && options.ir && ata.ir && !virtual) {
        // The resolver the build writes (OWN_RESOLVER) calls validate() alone
        // and reads keyword, instancePath, params and message of each error;
        // a resolvers package's own ataCompiledResolver is not read here.
        const use = resolverKind === 'own' ? { fields: ['keyword', 'instancePath', 'params', 'message'] } : null
        const ir = irFor(schema, unasked ? { richErrors: false } : { richErrors: false, useDefaults: fill }, false, call, built, built ? built.useDefaults : resolverUseDefaults(call.arguments, ctx), use)
        if (ir) {
          const index = modules.length
          ir.place(index, ir.src, false)
          if (ir.holes) {
            s.overwrite(call.start, built.formats.start, `__ataCompiledResolver(__ataCompiled${index}(`)
            s.overwrite(built.formats.end, call.end, `)${extra})`)
          } else s.overwrite(call.start, call.end, `__ataCompiledResolver(__ataCompiled${index}${extra})`)
          resolverCalls.add(call)
          done.add(call)
          continue
        }
      }
      // Never the standalone module below: it is written without them.
      if (built) { resolverKeep(call, buildKeepReason(options, ata, virtual)); continue }
      let src = null
      try { src = compiledModuleFor(schema, { format: 'esm', order: true }) } catch { src = null }
      if (!src || !src.includes('function _ataOrder(')) { resolverKeep(call, src ? 'this ata-validator writes no module in the runtime\'s error order, which the form shows' : 'ata-validator declines to compile this schema standalone (a custom error message, or a shape its error generator cannot express exactly)'); continue }
      const index = modules.length
      // The resolver fills with the module's defaults pass where it is handed
      // one, so it is handed one only where the runtime resolver fills.
      const fills = fill && /\nfunction applyDefaults\(/.test(src)
      placeModule(`__ataCompiled${index}`, src, false, fills ? '{ validate, applyDefaults }' : '{ validate }')
      s.overwrite(call.start, call.end, `__ataCompiledResolver(__ataCompiled${index}${extra})`)
      resolverCalls.add(call)
      done.add(call)
    }
  }
  // zodResolver(schema): the schema is built here with the application's own
  // zod, a plan is made from it and held to zod on documents made for it
  // (src/zod-resolver.js), and only then is the call replaced. The constants
  // the schema is written in go with it, where nothing else in the file uses
  // them as values, so zod leaves the bundle; where something does, the call
  // stays as written.
  let zodDone = 0
  // Those written as one function per field (src/zod-direct.js), and whether
  // the errors of one of them have to be put in the order zodResolver lists them.
  const zodForms = []; let zodDirect = 0; const zodNeeds = { sorts: false, coerces: false, whole: false, deep: false, number: false }
  // Each zodResolver call left as written, with the reason, in the build's
  // report beside the validators kept on the runtime.
  const zodKeep = (call, reason) => { if (options && Array.isArray(options.kept)) options.kept.push({ line: call.loc ? call.loc.start.line : null, reason: `zodResolver(${call.arguments[0] && call.arguments[0].type === 'Identifier' ? call.arguments[0].name : '...'}): ${reason}`, zod: true }) }
  let zodRewrites = false
  let zodRefines = false
  let zodStrict = false
  // The kinds of field only some plans have (a nullable one, a default):
  // the run-time text carries their lines only for a file that has one.
  const zodKinds = { arrays: false, ops: new Set() }
  // A plan's table of messages by path is written as a list where the module
  // numbers the paths (`numbered`). Not one whose messages a call gives: that
  // table is written apart (liveText).
  const zodUse = (plan, live) => ata.ir && irNamesMissing(ata.ir) ? { ...ZOD_USE, schemaPaths: live ? null : Object.keys(plan.table) } : ZOD_USE_WHOLE
  const tableOf = (f) => f.ir.numbered ? Object.values(f.plan.table) : f.plan.table
  // Schemas whose safeParse the build answers, and the constants that stand
  // for them in the file, written after the compiled modules.
  let parseDone = 0
  let parseRuntime = false
  let zodFlat = false
  let zodThrows = false
  let zodTake = false
  // The pieces of the objects this file parses, where it does.
  let zodObjects = null; let zodEarly = false
  // A compiled refine calls zod: the file imports it once more for that.
  let zodBound = false
  let copies = 0; let copyText = ''
  const zodSchemas = []
  const parseKeep = (call, name, reason, method = 'safeParse') => { if (options && Array.isArray(options.kept)) options.kept.push({ line: call.loc ? call.loc.start.line : null, reason: `${name}.${method}(): ${reason}`, zod: true, parse: true }) }
  if (zodFile && !virtual) {
    const zHere = zodFile.zod ? zodFor(id, zodFile.zod.source, zodFile.zod.kind) : null
    // A schema the file imports by name is read from the module it comes
    // from, as text: the module is not run, so it costs the build nothing but
    // a parse and has no effect on it. It has to be a file of the project
    // the build's own resolver finds, with zod under one name, and the
    // schema has to be made of zod and constants of that module.
    const named = new Map()
    for (const stmt of ast.program.body) if (stmt.type === 'ImportDeclaration' && stmt.importKind !== 'type') for (const sp of stmt.specifiers) if (sp.type === 'ImportSpecifier' && sp.importKind !== 'type') named.set(sp.local.name, { stmt, sp, imported: sp.imported.name || sp.imported.value })
    const found = []
    // Where a schema's source comes from: the call itself, a constant of
    // the file, or a module the file imports it from by name; and the parts
    // any of those takes from other modules of the project, by name, read as
    // text through the build's resolver (src/zod-resolver.js schemaSource).
    // Every module on the way has to build with the same copy of zod.
    // `live`: takes the messages the expression `arg` gets from a call.
    const sourceOf = (name, arg, live = null) => {
      // A schema the build made itself, beside the application's zod it is
      // made of (src/zod-env.js).
      const given = name !== null && options.given ? options.given.get(name) : undefined
      if (given) return { from: { z: given.z, local: null, zodNames: new Set(), text: '', names: [name], copied: [], imp: null, parts: [], schema: given.schema } }
      const why = {}
      const ctx = options.resolveImport ? { resolve: (spec, from) => options.resolveImport(spec, from) || relativeResolve(spec, from) || workspaceResolve(spec, from), read: (file) => { if (typeof options.watch === 'function') options.watch(file); return readModule(file, parse) }, whole: (file) => { if (typeof options.watch === 'function') options.watch(file); return readWhole(file, parse) }, declared, only: (nm) => declared.get(nm) === 1 && usesOf(ast, new Set([nm]), new Set(), new Set()).get(nm).values === 1, specifier: (spec, from) => specifierFrom(spec, from, id), changed: options.importers ? (file, nm) => changedByImporter(file, nm, options.importers, (f) => readModule(f, parse)) : undefined, file: id, depth: 0, stack: new Set(), zods: [] } : null
      const known = name === null || zodFile.consts.has(name) || (ctx !== null && zodFile.imports.has(name))
      const src = known ? schemaSource(name === null ? arg : name, zodFile, code, false, why, ctx, live) : null
      // Whether zod had a part in what was read: a name that comes from a
      // module with no zod in it is not a schema to report on.
      const zodModule = !!ctx && ctx.zods.length > 0
      let from = null
      // A name a refine reads that the file declares twice could be either.
      const twice = src ? src.copied.find((n) => declared.get(n) !== 1) ?? src.enums.find((n) => declared.has(n)) : undefined
      if (twice !== undefined) why.why = `a refine reads \`${twice}\`, which the file declares more than once`
      else if (src) {
        let z = zHere
        let same = !zodFile.zod || zHere !== null
        for (const m of ctx ? ctx.zods : []) {
          const zm = zodFor(m.file, m.source, m.kind)
          if (!zm || (z && zm.object !== z.object)) { same = false; break }
          z = z || zm
        }
        if (!same) why.why = zodFile.zod && zHere === null ? 'zod was not found from this file' : 'the schema is put together from modules that do not share one copy of zod'
        else if (!z) why.why = 'zod was not found from this file'
        else {
          const imp = name !== null && !zodFile.consts.has(name) ? src.imports.find((x) => x.name === name) : null
          const zodNames = new Set([...(zodFile.zod ? [zodFile.zod.local] : []), ...(ctx ? ctx.zods.map((m) => m.local) : [])])
          from = { z, local: zodFile.zod ? zodFile.zod.local : null, zodNames, text: src.text, names: src.names, copied: src.copied, imp: imp || null, parts: src.imports.filter((x) => x !== imp) }
        }
      }
      return from ? { from } : {
        zodModule,
        why: why.why !== undefined ? why.why
          : name === null || zodFile.consts.has(name) ? (zodFile.zod ? 'zod was not found from this file' : 'zod is not imported under one name (`import { z } from \'zod\'`)')
            : named.has(name) ? 'the schema is imported and the build has no resolver for it here'
              : `\`${name}\` is not a constant the build can read (a \`const\` of one name, at the top of the file or in a function)`,
      }
    }
    // A refine that calls zod (`z.email().safeParse(v)`) is written into the
    // file with zod handed to it, from an import of the copy the file itself
    // imports and the build checked against (zodBound). Without that import
    // it is refused: the function would read a name nothing binds.
    const zodReadsOf = (plan) => new Set(plan.fns.flatMap((fn) => fn.given === undefined && !fn.page ? closesOver(String(fn)) : []))
    const zodRefusal = (plan, from) => {
      const reads = zodReadsOf(plan)
      if (reads.size === 0) return null
      if ([...reads].some((n) => !from.zodNames.has(n))) return `a refine reads ${[...reads].map((n) => '`' + n + '`').join(', ')} from outside its own argument, which the build does not carry`
      if (!zodFile.zod || zHere === null || zHere.object !== from.z.object) return `a refine calls zod (${[...reads].map((n) => '`' + n + '`').join(', ')}), and this file has no import of zod to hand it`
      return null
    }
    // The schema, built here from its source with the application's zod.
    const build = (from, say) => from.schema ? from.schema : new Function('__ataZ', '__ataH', '__ataS', (from.local ? `const ${from.local} = __ataZ;\n` : '') + from.text)(from.z, say, superFn)
    // `zodResolver(edit ? a : b)` is one call for each of the two, and is
    // replaced where both are.
    const sites = []
    for (const r of zodFile.resolver && wantResolver ? refs : []) {
      const c = r.parent; const arg = c && c.type === 'CallExpression' && r.key === 'callee' && c.arguments.length === 1 ? c.arguments[0] : null
      if (!arg || arg.type !== 'ConditionalExpression' || c.typeParameters || c.typeArguments) { sites.push(r); continue }
      const of = { call: c, whole: true }
      for (const side of [arg.consequent, arg.alternate]) sites.push({ node: r.node, key: 'callee', parent: { type: 'CallExpression', callee: c.callee, arguments: [side], start: side.start, end: side.end, loc: side.loc, of } })
    }
    // react-hook-form's useForm, by the name the file has for it.
    const useFormName = [...named].filter(([local, x]) => x.stmt.source.value === 'react-hook-form' && x.imported === 'useForm' && declared.get(local) === 1).map(([local]) => local)[0]
    for (const r of sites) {
      if (r.node.name !== zodFile.resolver.local || declared.get(zodFile.resolver.local) !== 1) continue
      const call = r.parent
      if (!call || call.type !== 'CallExpression' || r.key !== 'callee' || call.arguments.length < 1 || call.arguments[0].type === 'SpreadElement') continue
      if (call.arguments.length !== 1) { zodKeep(call, 'the call passes options, which have no compiled form'); continue }
      const arg = call.arguments[0]
      const name = arg.type === 'Identifier' ? arg.name : null
      if (name !== null && declared.get(name) !== 1) { zodKeep(call, `\`${name}\` is declared more than once`); continue }
      let { from, why } = sourceOf(name, arg)
      // A schema made while the page runs, for its messages: the expression
      // that makes it becomes the list of them, and all around it (the hook,
      // its useMemo, the calls that translate) stays as it is.
      let live = null; let made = null
      if (!from) {
        made = call.of ? null : liveSchema(arg, zodFile, ast, declared, true)
        if (made) {
          live = []
          const at = sourceOf(null, made, live)
          if (at.from && [...at.from.names, ...at.from.parts.map((x) => x.name)].some((n) => declared.get(n) !== 1)) { zodKeep(call, 'the schema reads a name the file declares more than once'); continue }
          from = at.from; why = at.why
        }
      }
      if (!from) { zodKeep(call, why); continue }
      let plan = null; let ir = null; let text = null; let direct = null
      // A union's errors are written as the application's own resolver does.
      const planned = (schema, texts = false) => {
        const p = planZod(schema, { zodNames: from.zodNames, texts })
        if (p.kinds.unions && (p.paths[''].v = resolverUnions(id)) === null) throw Object.assign(new Error('a union, and this version of @hookform/resolvers is not one the build knows'), { name: 'ZodRefused' })
        return p
      }
      try {
        const plans = []; let docs = null; let only = null; let differs = null; let zodNo = null; let not = false
        const given = (live && live.given) || new Set()
        const saying = (say) => given.size ? (i) => given.has(i) ? (live.texts && live.texts.has(i) ? givenText(i) : givenFn(i)) : say(i) : say
        for (const say of live && live.length ? [MARK, () => '', () => undefined] : [undefined]) {
          const schema = build(from, saying(say))
          if (!schema || !schema._zod) { not = true; break }
          plan = planned(schema)
          zodNo = say === MARK && JSON.stringify(plan.json).includes(MARK(0).slice(0, 14)) ? 'a value a call gives the schema is more than a message' : zodRefusal(plan, from)
          if (zodNo) break
          const check = new ata.Validator(plan.json, { richErrors: false })
          differs = selfCheck(schema, plan, (d) => check.validate(d), false, (l) => { docs = l })
          only = schema
          if (differs !== null) break
          plans.push(plan)
        }
        if (not) { zodKeep(call, 'the schema is not a zod 4 schema'); continue }
        if (zodNo) { zodKeep(call, zodNo); continue }
        if (plans.length > 1 && differs === null) text = liveText(live.length, (say) => planned(build(from, saying(say)), true), given)
        plan = plans[0] || plan
        if (differs !== null) { zodKeep(call, `the compiled check did not answer as zod (${differs.slice(0, 80)}); kept as written, and worth reporting`); continue }
        ir = irFor(plan.json, { richErrors: false }, false, undefined, null, undefined, zodUse(plan, made))
        if (ir && !call.of && usesDefaults(call, useFormName)) {
          // Messages the page gives: the schema and its plan with others.
          const make = (say) => { const schema = build(from, saying(say)); return { schema, plan: planned(schema) } }
          direct = directForm(only, plan, ata.ir, docs, id, live && live.length ? { count: live.length, given, make } : null, namesInside(code, plan.paths[''].k || []))
        }
      } catch (e) { zodKeep(call, e && e.name === 'ZodRefused' ? e.message : `the schema could not be built here (${String(e && e.message).slice(0, 80)})`); continue }
      if (!ir) { zodKeep(call, 'ata-validator wrote no module for the schema'); continue }
      found.push({ call, names: from.names, imp: from.imp, parts: [...from.parts, ...((live && live.pieces) || [])], plan, ir, made, live, text, direct })
    }
    // name.safeParse(value): every use of the schema in the file has to be
    // such a call, and what each returns has to be read only through the
    // fields the page can give (src/error-use.js). The plan is then held to
    // zod's own safeParse, paths as zod writes them.
    if (wantParse) {
      const byName = new Map()
      for (const r of refs) {
        const m = r.parent
        if (!m || m.type !== 'MemberExpression' || r.key !== 'object' || m.computed || m.property.name !== 'safeParse') continue
        const call = m.__parent
        if (!call || call.type !== 'CallExpression' || call.callee !== m) continue
        const name = r.node.name
        if (!zodFile.consts.has(name) && !named.has(name)) continue
        if (!byName.has(name)) byName.set(name, [])
        byName.get(name).push({ ref: r.node, member: m, call })
      }
      for (const [name, uses] of byName) {
        const first = uses[0].call
        if (declared.get(name) !== 1) { parseKeep(first, name, `\`${name}\` is declared more than once`); continue }
        if (uses.some((u) => u.call.arguments.length !== 1 || u.call.arguments[0].type === 'SpreadElement')) { parseKeep(first, name, 'safeParse is called with other than one argument'); continue }
        const { from, why, zodModule } = sourceOf(name, null)
        // A name that is not a schema the build reads (an import from a
        // package, a value made at run time) is not zod's to report on.
        if (!from) { if (zodFile.consts.has(name) ? (!!zodFile.zod || zodModule) && !/^(?:Object|Array|(?:Arrow)?Function|Class|New)Expression$|Literal$/.test(zodFile.consts.get(name).init.type) : zodModule) parseKeep(first, name, why); continue }
        const flat = readsOnlyIssueFields(uses.map((u) => u.call), scan, zodFile.zod && declared.get(zodFile.zod.local) === 1 ? zodFile.zod.local : null)
        if (flat === null) { parseKeep(first, name, 'what it returns is used in a way the build does not follow: read through more than `success`, `data`, the `code`, `path` and `message` of each of `error.issues` and `error.flatten()`, or returned, stored or handed to a call'); continue }
        let plan = null; let ir = null; let successOnly = false
        try {
          const schema = build(from)
          if (!schema || !schema._zod) { parseKeep(first, name, 'the schema is not a zod 4 schema'); continue }
          plan = planZod(schema, { zodNames: from.zodNames, parse: true })
          const refused = parseRefusal(plan) || zodRefusal(plan, from)
          if (refused) { parseKeep(first, name, refused); continue }
          const check = new ata.Validator(plan.json, { richErrors: false })
          // The safeParse mode alone: it makes the documents the resolver mode
          // makes and more, and compares each issue with its path, which holds
          // everything the other comparison does.
          const differs = selfCheck(schema, plan, (d) => check.validate(d), true)
          if (differs !== null) { parseKeep(first, name, `the compiled check did not answer as zod (${differs.slice(0, 80)}); kept as written, and worth reporting`); continue }
          // Strict keys, missing unknowns and refines can reject a value
          // that passed the JSON Schema. Rewrites can change the input.
          successOnly = !plan.strict && !plan.kinds.missing && !plan.refines && !plan.rewrites &&
            readsOnlySuccess(uses.map((u) => u.call), scan)
          ir = irFor(plan.json, { richErrors: false }, successOnly, undefined, null, undefined, successOnly ? { only: 'isValid' } : zodUse(plan))
        } catch (e) { parseKeep(first, name, e && e.name === 'ZodRefused' ? e.message : `the schema could not be built here (${String(e && e.message).slice(0, 80)})`); continue }
        if (!ir) { parseKeep(first, name, 'ata-validator wrote no module for the schema'); continue }
        found.push({ parse: true, name, uses, flat, successOnly, call: first, names: from.names, imp: from.imp, parts: from.parts, plan, ir })
      }
    }
    // name.parse(value): the value back or zod's error, whole (planThrow). A
    // catch of this file that asks the error for one of zod's methods keeps it.
    if (wantThrow) {
      const byName = new Map()
      for (const r of refs) {
        const m = r.parent
        if (!m || m.type !== 'MemberExpression' || r.key !== 'object' || m.computed || m.property.name !== 'parse') continue
        const call = m.__parent
        if (!call || call.type !== 'CallExpression' || call.callee !== m) continue
        const name = r.node.name
        if (!zodFile.consts.has(name) && !named.has(name)) continue
        if (!byName.has(name)) byName.set(name, [])
        byName.get(name).push({ ref: r.node, member: m, call })
      }
      const asksZod = byName.size > 0 && catchesFor(ast, ERROR_METHODS)
      for (const [name, uses] of byName) {
        const first = uses[0].call
        const keep = (reason) => parseKeep(first, name, reason, 'parse')
        if (declared.get(name) !== 1) continue
        const { from, why, zodModule } = sourceOf(name, null)
        if (!from) { if (zodModule) keep(why); continue }
        if (uses.some((u) => u.call.arguments.length !== 1 || u.call.arguments[0].type === 'SpreadElement')) { keep('parse is called with other than one argument'); continue }
        if (asksZod) { keep('a catch in this file calls a method only zod\'s error has'); continue }
        let plan = null
        try {
          const schema = build(from)
          if (!schema || !schema._zod) { keep('the schema is not a zod 4 schema'); continue }
          if (schema._zod.def.type === 'object') {
            // A default written as a function is asked again on each call.
            if (/\b(?:default|prefault|_default)\(\s*(?:async\b|function\b|[\w$]+\s*=>|\([^()]*\)\s*=>)/.test(from.text)) { keep('a default given as a function is not carried'); continue }
            plan = planObject(schema)
          } else plan = planThrow(schema)
        } catch (e) { keep(e && e.name === 'ZodRefused' ? e.message : `the schema could not be built here (${String(e && e.message).slice(0, 80)})`); continue }
        found.push({ throws: true, name, uses, flat: [], call: first, names: from.names, imp: from.imp, parts: from.parts, plan })
      }
    }
    // A constant or an import something else in the file uses as a value
    // cannot go, and neither can a call whose schema it is.
    // The text goes into this file, where a name of the platform's it reads
    // (`URL`, `Error`) may stand for something else.
    const bindings = [...new Set([...declared.keys(), ...zodFile.bound])]
    let take = found.filter((f) => {
      const own = platformRead(bindings, [...(f.plan.fns || []).map(String), f.plan.js || '', f.ir ? f.ir.src : '', f.direct ? f.direct.text + directRuntime({ sorts: true, coerces: true, whole: true }) + directRuntime({ deep: true }) : ''])
      if (own === undefined) return true
      const why = `this file has a \`${own}\` of its own, and the compiled check reads the platform's`
      if (f.parse || f.throws) parseKeep(f.call, f.name, why, f.throws ? 'parse' : 'safeParse'); else zodKeep(f.call, why)
      return false
    })
    const both = () => {
      const kept = take.filter((f) => !f.call.of || take.filter((g) => g.call.of === f.call.of).length === 2)
      for (const f of take) if (!kept.includes(f)) zodKeep(f.call, 'the other schema the call chooses from keeps zod')
      take = kept
    }
    both()
    const state = () => {
      const names = new Set(take.flatMap((f) => f.names))
      const removed = new Set([...names].map((n) => zodFile.consts.get(n).stmt))
      // A z.flattenError(...) the build rewrites no longer names zod.
      const calls = new Set(take.flatMap((f) => f.parse || f.throws ? [...f.uses.map((u) => u.member), ...f.flat.filter((x) => x.call.arguments.length === 1).map((x) => x.call.callee)] : f.made ? [f.call.callee, f.made, ...(f.live.pieces || []).map((x) => x.call.callee)] : f.call.of ? [f.call.callee, f.call.arguments[0]] : [f.call]))
      const stay = new Set(take.flatMap((f) => (f.live || []).filter(Boolean).map((n) => n.piece ? n.node : n)))
      return { names, removed, calls, uses: usesOf(ast, new Set([...names, ...take.filter((f) => f.imp).map((f) => f.imp.name), ...take.flatMap((f) => f.parts.map((x) => x.name))]), removed, calls, stay), stay }
    }
    for (;;) {
      const { uses } = state()
      const kept = take.filter((f) => f.names.every((n) => uses.get(n).values === 0 && declared.get(n) === 1) && (!f.imp || uses.get(f.imp.name).values === 0))
      if (kept.length === take.length) break
      for (const f of take) if (!kept.includes(f)) { if (f.parse || f.throws) parseKeep(f.call, f.name, 'the schema is also used elsewhere in this file as a value (handed to a call, exported, or read through another method), so zod stays', f.throws ? 'parse' : 'safeParse'); else zodKeep(f.call, 'the schema is also used as a value elsewhere in this file, so it cannot leave it') }
      take = kept
      both()
    }
    if (take.length) {
      const { removed, calls, uses, stay } = state()
      const lit = (v) => JSON.stringify(v).replace(/[\u2028\u2029]/g, (c) => c === '\u2028' ? '\\u2028' : '\\u2029')
      // A refine's function as it is written, and one that calls zod as a
      // function of the names it reads zod by, given the file's zod.
      const fnsOf = (fns) => `[${fns.map((fn) => {
        const text = fnText(fn)
        const reads = fn.given === undefined && !fn.page ? closesOver(String(fn)) : []
        if (reads.length === 0) return text
        zodBound = true
        return `((${reads.join(', ')}) => ${text})(${reads.map(() => '__ataZod').join(', ')})`
      }).join(', ')}]`
      // A schema made while the page runs becomes the list of what it gives,
      // and the call the resolver that reads it as `__ataM`.
      const givePage = (f, resolver) => {
        const arg = f.call.arguments[0]
        // Functions of other modules a part is made by: their copies.
        const copied = new Map()
        for (const x of f.live.pieces || []) { const { name, text } = x.write(copies++); copied.set(x, name); copyText += text; if (x.call.start < f.made.start || x.call.end > f.made.end) s.overwrite(x.call.callee.start, x.call.callee.end, name) }
        const called = (x) => copied.get(x) + code.slice(x.call.callee.end, x.call.end)
        const whole = (f.live.pieces || []).find((x) => x.call === f.made)
        s.overwrite(f.made.start, f.made.end, whole ? called(whole) : `[${f.live.filter(Boolean).map((n) => n.piece ? `...${n.piece.call === n.node ? called(n.piece) : code.slice(n.start, n.end)}` : code.slice(n.start, n.end)).join(', ')}]`)
        s.overwrite(f.call.start, f.call.callee.end, '')
        s.overwrite(f.call.callee.end, arg.start, `((__ataM) => ${resolver})(`)
      }
      for (const f of take) {
        if (f.throws) {
          const local = `__ataZP${zodSchemas.length}`
          if (f.plan.js) {
            zodObjects = new Set([...(zodObjects || []), ...f.plan.used]); zodEarly = zodEarly || f.plan.early; if (f.plan.early) zodKinds.number = true
            zodSchemas.push(`const ${local} = /*#__PURE__*/ ${f.plan.js};\n`)
          } else {
          const { values, issue, read } = f.plan
          // The issue names the values again: written once.
          const body = Object.entries(issue).map(([k, v]) => `${JSON.stringify(k)}: ${k === 'values' && lit(v) === lit(values) ? `${local}V.slice()` : lit(v)}`).join(', ')
          zodSchemas.push(`const ${local}V = ${lit(values)};\nconst ${local} = /*#__PURE__*/ __ataZThrower(${local}V, () => ({ ${body} })${read ? ', true' : ''});\n`)
          }
          for (const u of f.uses) s.overwrite(u.ref.start, u.ref.end, local)
          if (Array.isArray(options.zodSites)) options.zodSites.push({ line: f.call.loc ? f.call.loc.start.line : null, parse: true, label: `${f.name}.parse()` })
          zodThrows = true
          parseDone++
          continue
        }
        if (f.direct) {
          for (const k in zodNeeds) zodNeeds[k] = zodNeeds[k] || f.direct.needs[k]
          zodDirect++
          if (f.made) givePage(f, `__ataZForm(${f.direct.text})`)
          else {
            const local = `__ataZF${zodForms.length}`
            zodForms.push(`const ${local} = /*#__PURE__*/ __ataZForm(${f.direct.text});\n`)
            s.overwrite(f.call.start, f.call.end, local)
          }
          if (Array.isArray(options.zodSites)) options.zodSites.push({ line: f.call.loc ? f.call.loc.start.line : null, parse: false, label: `zodResolver(${f.call.arguments[0].type === 'Identifier' ? f.call.arguments[0].name : '...'})` })
          done.add(f.call)
          continue
        }
        const index = modules.length
        f.ir.place(index, f.ir.src, !!f.successOnly)
        if (Array.isArray(options.zodSites)) options.zodSites.push({ line: f.call.loc ? f.call.loc.start.line : null, parse: !!f.parse, label: f.parse ? `${f.name}.safeParse()` : `zodResolver(${f.call.arguments[0] && f.call.arguments[0].type === 'Identifier' ? f.call.arguments[0].name : '...'})` })
        if (f.successOnly) {
          const local = `__ataZS${index}`
          const shape = takeShape(f.plan.paths)
          if (shape) zodTake = true
          zodSchemas.push(`const ${local} = { safeParse: (v) => ({ success: __ataCompiled${index}.isValidObject(${shape ? `__ataZTake(${lit(shape)}, v)` : 'v'}) }) };\n`)
          for (const u of f.uses) s.overwrite(u.ref.start, u.ref.end, local)
          parseDone++
          continue
        }
        if (f.plan.rewrites) zodRewrites = true
        if (f.plan.refines) zodRefines = true
        if (f.plan.strict) zodStrict = true
        Object.assign(zodKinds, f.plan.kinds)
        if (!f.ir.named) zodKinds.whole = true
        for (const op of opsOf(f.plan)) zodKinds.ops.add(op)
        if (Object.values(f.plan.paths).some((n) => n.a)) zodKinds.arrays = true
        if (f.parse) {
          parseRuntime = true
          // The schema becomes a constant that answers safeParse, and each
          // use names it; a schema nothing calls any more leaves the bundle.
          const local = `__ataZS${index}`
          zodSchemas.push(`const ${local} = /*#__PURE__*/ __ataZSchema(__ataCompiled${index}, ${lit(tableOf(f))}, ${lit(f.plan.paths)}${f.plan.refines ? `, ${lit(f.plan.refines)}, ${fnsOf(f.plan.fns)}` : ''});\n`)
          for (const u of f.uses) s.overwrite(u.ref.start, u.ref.end, local)
          // error.flatten() and z.flattenError(error) become one call on the error.
          for (const x of f.flat) {
            if (x.call.arguments.length === 1) s.overwrite(x.call.callee.start, x.call.callee.end, '__ataZFlat')
            else { s.appendLeft(x.error.start, '__ataZFlat('); s.overwrite(x.error.end, x.call.end, ')') }
            zodFlat = true
          }
          parseDone++
          continue
        }
        // A refine's function goes into the file as it is written.
        if (f.made) {
          const t = f.text || { table: lit(tableOf(f)), paths: lit(f.plan.paths), refines: f.plan.refines ? lit(f.plan.refines) : null }
          givePage(f, `__ataZodResolver(__ataCompiled${index}, ${t.table}, ${t.paths}${t.refines ? `, undefined, ${t.refines}, ${fnsOf(f.plan.fns)}` : ''})`)
          done.add(f.call)
          zodDone++
          continue
        }
        if (f.call.of && f.call.of.whole) { f.call.of.whole = false; s.remove(f.call.callee.start, f.call.callee.end) }
        s.overwrite(f.call.start, f.call.end, `__ataZodResolver(__ataCompiled${index}, ${lit(tableOf(f))}, ${lit(f.plan.paths)}${f.plan.refines ? `, undefined, ${lit(f.plan.refines)}, ${fnsOf(f.plan.fns)}` : ''})`)
        done.add(f.call)
        zodDone++
      }
      for (const stmt of removed) s.remove(stmt.start, stmt.end)
      // An imported schema: its name leaves the import, or stays as a type
      // where the file still infers one from it. A statement left with only
      // types becomes a type import, so the module is not loaded for them.
      const byStmt = new Map()
      for (const f of take) if (f.imp) { if (!byStmt.has(f.imp.stmt)) byStmt.set(f.imp.stmt, new Map()); byStmt.get(f.imp.stmt).set(f.imp.sp, uses.get(f.imp.name).types > 0) }
      // A part a schema took from another module: its name leaves the import
      // too where nothing else in the file uses it as a value, or the module
      // it comes from, and zod with it, would stay on the page for a name
      // nothing reads.
      for (const f of take) for (const x of f.parts) if (uses.get(x.name).values === 0 && declared.get(x.name) === 1) { if (!byStmt.has(x.stmt)) byStmt.set(x.stmt, new Map()); byStmt.get(x.stmt).set(x.sp, uses.get(x.name).types > 0) }
      for (const [stmt, taken] of byStmt) {
        if (!stmt.specifiers.every((sp) => sp.type === 'ImportSpecifier')) continue
        const kept = stmt.specifiers.filter((sp) => !taken.has(sp) || taken.get(sp)).map((sp) => { const imported = sp.imported.name || JSON.stringify(sp.imported.value); return { type: taken.has(sp) || sp.importKind === 'type', text: imported === sp.local.name ? imported : `${imported} as ${sp.local.name}` } })
        if (kept.length === 0) { s.remove(stmt.start, stmt.end); continue }
        const allTypes = kept.every((k) => k.type)
        s.overwrite(stmt.start, stmt.end, `import ${allTypes ? 'type ' : ''}{ ${kept.map((k) => (k.type && !allTypes ? 'type ' : '') + k.text).join(', ')} } from ${code.slice(stmt.source.start, stmt.source.end)}`)
      }
      // zod's import: gone where the file no longer names it, a type import
      // where only types do.
      const left = usesOf(ast, new Set([...(zodFile.resolver ? [zodFile.resolver.local] : []), ...(zodFile.zod ? [zodFile.zod.local] : [])]), removed, calls, stay)
      if (zodFile.zod) {
        const zu = left.get(zodFile.zod.local)
        if (zu.values === 0 && declared.get(zodFile.zod.local) === 1) {
          if (zu.types === 0) s.remove(zodFile.zod.stmt.start, zodFile.zod.stmt.end)
          else s.overwrite(zodFile.zod.stmt.start, zodFile.zod.stmt.start + 6, 'import type')
        }
      }
      const ru = zodFile.resolver ? left.get(zodFile.resolver.local) : { values: 1, types: 0 }
      if (ru.values === 0 && ru.types === 0 && zodFile.resolver.stmt.specifiers.length === 1) s.remove(zodFile.resolver.stmt.start, zodFile.resolver.stmt.end)
    }
  }
  const rjsfDone = []
  for (const { container, schemaAttr, ref } of forms) {
    const schema = staticValue(schemaAttr.expression, ctx)
    if (schema === NOT_STATIC || schema === null || typeof schema !== 'object' || Array.isArray(schema)) { rjsfWhy.set(ref, 'the Form\'s schema is not an object the build can read, or it is changed after it is written'); continue }
    const text = JSON.stringify(schema)
    let src = null
    try { src = rjsfCompile(schema) } catch { src = null }
    if (typeof src !== 'string' || !src.includes('module.exports')) { rjsfWhy.set(ref, 'rjsf\'s compiler wrote no module for the Form\'s schema'); continue }
    const index = modules.length
    // rjsf's runtime validator checks a copy of the form data
    // (cloneForValidation), so filling defaults never touches the form's own
    // object; each function here gets a copy the same way, keeping the
    // `errors` rjsf reads off it.
    modules.push(`const __ataCompiled${index} = /*#__PURE__*/ (() => {\nconst module = { exports: {} };\n${src}\nconst fns = module.exports;\nfor (const key of Object.keys(fns)) {\n  const fn = fns[key];\n  const copy = function (data) { const r = fn(data !== null && typeof data === 'object' ? structuredClone(data) : data); copy.errors = fn.errors; return r };\n  fns[key] = copy;\n}\nreturn fns;\n})();\nconst __ataRjsf${index} = /*#__PURE__*/ __ataCreatePrecompiledValidator(__ataCompiled${index}, JSON.parse(${JSON.stringify(text)}));\n`)
    s.overwrite(container.expression.start, container.expression.end, `__ataRjsf${index}`)
    rjsfDone.push(container.expression)
    done.add(container.expression)
  }
  // The rjsf validators left on the runtime, in the report beside the
  // validators kept there.
  if (options && Array.isArray(options.kept)) {
    // A shorthand property's key and value are one use.
    const at = new Set()
    const rjsfKeep = (node, name, reason) => { if (at.has(node.start)) return; at.add(node.start); options.kept.push({ line: node.loc ? node.loc.start.line : null, reason: `rjsf validator \`${name}\`: ${reason}` }) }
    for (const r of refs) {
      if (rjsfName && r.node.name === rjsfName) {
        const why = rjsfFileWhy || rjsfWhy.get(r.node)
        if (why) rjsfKeep(r.node, rjsfName, why)
      } else if (rjsfCustomize && r.node.name === rjsfCustomize) {
        rjsfKeep(r.node, rjsfCustomize, 'customizeValidator() from @rjsf/validator-ata builds its validator at run time; only the default export given to an rjsf Form is compiled')
      }
    }
  }
  // Every `new Validator(...)` the file keeps on the runtime, with the reason,
  // for the build's report: the one place a reader learns why the runtime is
  // still in the bundle.
  // Reported through `options.kept`, an array the caller passes; the return
  // value stays null when nothing was replaced.
  const kept = options && Array.isArray(options.kept) ? options.kept : []
  const keep = (expr, reason) => kept.push({ line: expr.loc ? expr.loc.start.line : null, reason })
  // An option the Validator this page resolves refuses by name (the 2.0
  // entries of ata-validator, which a browser build takes from 2.0.0 on):
  // the call stays as written either way, and the reason says what the page
  // will do with it, where "kept on the runtime" alone read as working.
  function refusedOption(node) {
    const page = options && options.pageAta
    const n = unwrapTS(node)
    if (!page || typeof page.refuses !== 'function' || !n || n.type !== 'ObjectExpression') return null
    for (const p of n.properties) {
      if ((p.type !== 'ObjectProperty' && p.type !== 'ObjectMethod') || p.computed) continue
      const k = keyName(p.key)
      if (typeof k === 'string' && k !== '__proto__' && page.refuses(k)) return `the ${k} option is refused by the Validator a browser build of this page resolves (ata-validator ${page.version || '2.0'}), so the page would throw "ata2: option ${k}" where this validator is constructed; remove the option, or import the Validator from ata-validator/v1`
    }
    return null
  }
  // Whether the file uses withKeywords as a call and nothing else of the
  // package: `withKeywords.CONSTRUCTORS`, or the export of that name, can
  // change what a constructor's name stands for.
  let keywordsWritten = false
  const keywordsPlain = () => keywordsOnly && keywordsImport !== null && refs.every((r) => r.node.name !== withKeywords || (r.parent && ((r.parent.type === 'CallExpression' && r.key === 'callee') || r.parent.type === 'ImportSpecifier')))
  // The server form of a validator (ata-validator/build serverModuleFor), or
  // false. `keywords`: withKeywords() around it, whose check is written into the
  // module's own; the call to it goes with the one inside.
  const placeServer = (expr, binding, schema, optionsArg) => {
    if (!(options && options.server) || !ata.serverModuleFor || virtual || !noJson(binding.methods)) return false
    if (optionsArg !== '' && optionsArg !== '{"richErrors":false}' && optionsArg !== '{"richErrors":true}') return false
    // Defaults filled unasked (1.x) have no server form.
    if (unasked) return false
    const outer = expr.__parent
    const wrapped = outer && outer.type === 'CallExpression' && outer.arguments[0] === expr && outer.callee.type === 'Identifier' && outer.callee.name === withKeywords
    const handed = binding.standardOnly || (wrapped ? binding.calls === null : binding.handed)
    // Only isValidObject() is called, or validate() for `valid` alone: the
    // verdict, in a module that imports nothing. Without keywords the IR's.
    const calls = [...(wrapped && binding.calls ? binding.calls : binding.methods)]
    const callsOnly = !handed && calls.every((m) => m === 'isValidObject')
    const validOnly = !handed && !callsOnly && errorFields !== 'all' && binding.validateCalls.length > 0 && readsOnlyValid(binding.validateCalls, scan)
    const verdictOnly = callsOnly || validOnly
    if (verdictOnly && !wrapped) return false
    let opts = { plain: optionsArg === '{"richErrors":false}', verdictOnly, issues: handed }
    if (wrapped) {
      const src = keywordsPlain() ? keywordsFor(schema, id, declared) : null
      if (!src) return false
      if (!src.none) {
        const places = keywordsPlaces(schema, id, src)
        if (!places) return false
        opts = { ...opts, ...places }
      }
    }
    let src = null
    try { src = ata.serverModuleFor(schema, opts) } catch { src = null }
    const head = src ? /^import \{ server as _ataServer \} from 'ata-validator\/compiled-server';\n/m : null
    if (!src || (!verdictOnly && !head.test(src))) return false
    const index = modules.length
    if (!verdictOnly) wrappers.server = true
    if (handed) wrappers.serverObject = true
    const body = src.replace(head, '').replace(/^export const /gm, 'const ').replace(/^'use strict';\n/m, '')
    const asked = calls.includes('isValidObject') ? ', isValidObject: isValid' : ''
    const ret = callsOnly ? '{ isValidObject: isValid }' : validOnly ? `{ validate: (d) => ({ valid: isValid(d) })${asked} }` : handed ? `__ataServerObject({ validate, isValid }, ${JSON.stringify(compiledSchemaFor(schema))})` : '{ validate, isValidObject: isValid }'
    placeOnce(index, `const __ataCompiled${index} = /*#__PURE__*/ (() => {\n${verdictOnly ? '' : 'const _ataServer = __ataServer;\n'}${body}\nreturn ${ret};\n})();\n`)
    if (options.verifying instanceof Map && ata.serverUrl) {
      let key = `${id}:${expr.loc ? expr.loc.start.line : '?'}`
      for (let n = 2; options.verifying.has(key); n++) key = `${id}:${expr.loc ? expr.loc.start.line : '?'}#${n}`
      // The runtime it is held against has no keywords: the module without them.
      let held = src
      if (opts.checks || verdictOnly) { try { held = ata.serverModuleFor(schema, { plain: opts.plain }) } catch { held = null } }
      if (held) options.verifying.set(key, { schema, src: held.replace("'ata-validator/compiled-server'", JSON.stringify(ata.serverUrl)), ...(opts.plain ? { options: { richErrors: false } } : {}) })
    }
    const at = wrapped ? outer : expr
    s.overwrite(at.start, at.end, `__ataCompiled${index}`)
    if (wrapped) { keywordsWritten = true; done.add(outer) }
    done.add(expr)
    if (verdictOnly) kinds.verdict++; else if (opts.plain) kinds.plain++; else kinds.errors++
    return true
  }
  // A wrapped call whose module the IR does not write is taken again from the
  // start with withKeywords left in place: which wrapper it gets follows from
  // the handover, and one without _extendChecks would drop the keywords.
  const keywordsLeft = new Set()
  const calls = refs.slice()
  for (const r of calls) {
    if (registerOnly || !validatorName || r.node.name !== validatorName) continue
    const expr = r.parent
    if (!expr || expr.type !== 'NewExpression' || r.key !== 'callee') continue
    if (expr.arguments.length !== 1 && expr.arguments.length !== 2) { keep(expr, `the call has ${expr.arguments.length} arguments; one schema and at most one options object are replaced`); continue }
    let optionsArg = ''
    const shape = { plain: false }
    let built = null
    if (expr.arguments.length === 2) {
      const refused = refusedOption(expr.arguments[1])
      if (refused !== null) { keep(expr, refused); continue }
      built = buildOptionsOf(expr.arguments[1], ctx, ata, ata.compiledPlain === true, shape, buildConsumers)
      if (built && built.keep) { keep(expr, built.keep); continue }
      if (built) optionsArg = built.optionsArg
      else {
        optionsArg = compiledOptionsArg(expr.arguments[1], ctx, supportedOptions, ata.compiledPlain === true, shape, unasked)
        if (optionsArg === NOT_STATIC) { keep(expr, 'the options are not a literal the build can read, or name an option a compiled module cannot reproduce'); continue }
      }
    }
    let binding = replaceableBinding(expr, ctx)
    if (!binding) { keep(expr, 'the validator is not a const used only through validate(), isValidObject(), validateJSON(), isValidJSON() or handed over as a value; a property read, an export, a return or a reassignment keeps the runtime'); continue }
    const schema = staticValue(expr.arguments[0], ctx)
    if (schema === NOT_STATIC || schema === null || typeof schema !== 'object' || Array.isArray(schema)) { keep(expr, 'the schema is not a value the build can read: an object literal, a const bound to one, the default import of a relative .json file, or defineSchema(...) around one'); continue }
    if (!built && placeServer(expr, binding, schema, optionsArg)) continue
    // withKeywords(new Validator(schema)), only called, and only through the
    // two methods the module has: the keywords' check goes into the page with
    // it, and the call to withKeywords with the one inside it. A schema the IR
    // does not write takes the wrappers below, as before.
    let keywords = null
    if (binding.calls && !keywordsLeft.has(expr) && !built && options && options.ir && ata.ir && !virtual && keywordsPlain() &&
        [...binding.calls].every((m) => m === 'validate' || m === 'isValidObject')) {
      keywords = keywordsFor(schema, id, declared)
      if (keywords) binding = { ...binding, handed: false, methods: binding.calls }
    }
    // Handed only to Standard Schema consumers: a module with plain errors and
    // the wrapper that carries `~standard` alone (ata.compiledStandardWrapper, 1.61.3 on).
    const standardOnly = binding.standardOnly === true
    const verdict = !standardOnly && ata.compiledVerdict === true && verdictOnly(binding.methods)
    // `richErrors: false`: the module writes its errors in that plain shape
    // and the plain wrapper hands them out, with no error pipeline in the
    // bundle. The plain wrapper has no JSON entry points; code that calls
    // them keeps the runtime.
    // `errorFields: 'auto'`: no option asked for rich or plain errors, and
    // the code reads each error only through the fields a plain error has
    // (src/error-use.js). The validator is then written as if it had been
    // given `richErrors: false`: the same answers in those fields, without
    // the rich pipeline. validateJSON() has no plain wrapper, and a
    // validator handed over is read by code the build does not see.
    if (!shape.plain && errorFields !== 'all' && ata.compiledPlain === true && !verdict && !standardOnly && !binding.handed &&
        binding.validateCalls.length > 0 && noJson(binding.methods) && !namesRichErrors(expr.arguments[1], ctx) && readsOnlyPlainFields(binding.validateCalls, scan)) {
      shape.plain = true
      optionsArg = optionsArg === '' ? '{"richErrors":false}' : '{"richErrors":false,' + optionsArg.slice(1)
    }
    const plain = shape.plain && !verdict && !standardOnly
    if (plain && !noJson(binding.methods)) { keep(expr, 'richErrors: false with validateJSON() or isValidJSON(), which the plain compiled wrapper does not have'); continue }
    // The `ir` option: a validator only called, never handed over, with no
    // option but richErrors, useDefaults and assertFormat, becomes a module
    // of the IR compiler and an object with the same two methods. A schema
    // the IR does not cover ("ir: ...") takes the path below.
    if (options && options.ir && ata.ir && !virtual && !standardOnly && !binding.handed && [...binding.methods].every((m) => m === 'validate' || m === 'isValidObject')) {
      let opts = null
      try { opts = optionsArg ? JSON.parse(optionsArg) : {} } catch { opts = null }
      if (opts && Object.keys(opts).every((k) => (k === 'richErrors' || k === 'useDefaults' || k === 'assertFormat') && typeof opts[k] === 'boolean')) {
        const callsOnly = [...binding.methods].every((m) => m === 'isValidObject')
        const validOnly = !callsOnly && errorFields !== 'all' && binding.validateCalls.length > 0 && readsOnlyValid(binding.validateCalls, scan)
        // Verdict functions always: validate() answers a valid document with
        // them before it gathers any error, and without them that answer
        // runs the error-gathering functions with no list. On SchemaStore's
        // samples that made a valid validate() 1.46x the previous module at
        // the median and the first call 0.38 against 0.21 ms, for about 7%
        // more bytes (8.2 against 7.6 KB gzipped at the median).
        // fillSource: the runtime's generated defaults pass, written in where
        // the IR's own fill declines (on SchemaStore 0.56 of the time on the
        // 22 schemas it changes, slower on none).
        // The verdict alone for a validator only asked isValidObject() or read
        // through `valid` alone. With plain errors whose every use is
        // followed, the fields the file reads and no other (keyword where it
        // only counts them: an error is an object with something in it).
        const read = !callsOnly && !validOnly && opts.richErrors === false && errorFields !== 'all' && binding.validateCalls.length > 0 ? plainFieldsRead(binding.validateCalls, scan) : null
        const use = callsOnly || validOnly ? { only: 'isValid' } : read ? { fields: read.length > 0 ? read : ['keyword'] } : null
        // The nodes form gives each error's instancePath and message and
        // nothing else: a call site that reads more, or hands its results to
        // code the build does not follow, keeps the written module.
        const nodesOk = nodes && (callsOnly || validOnly || (errorFields !== 'all' && binding.validateCalls.length > 0 && readsOnlyNodeFields(binding.validateCalls, scan)))
        const ir = irFor(schema, { richErrors: opts.richErrors !== false, useDefaults: fillsFor(unasked, opts.useDefaults), assertFormat: opts.assertFormat !== false }, callsOnly, expr, built, opts.useDefaults, use, nodesOk)
        if (ir) {
          const index = modules.length
          // A table plan runs on one interpreter that has its errors anyway.
          const verdictOnly = (!ir.nodes || ir.verdict) && (callsOnly || (validOnly && ir.place !== placeTable))
          const asked = binding.methods.has('isValidObject')
          // Under the keywords' check the page never calls this object itself.
          const inside = keywords && !keywords.none
          ir.place(index, ir.src, verdictOnly, validOnly && !callsOnly && !(inside && verdictOnly), asked)
          if (keywords) {
            const outer = expr.__parent
            let name = `__ataCompiled${index}`
            if (!keywords.none) {
              name = `__ataCompiled${modules.length}`
              modules.push(keywordsModule(name, `__ataCompiled${index}`, keywords, callsOnly ? 'verdict' : validOnly ? 'valid' : 'errors', asked, nodesOwn))
            }
            if (verdictOnly) kinds.verdict++; else if (opts.richErrors === false) kinds.plain++; else kinds.errors++
            s.overwrite(outer.start, outer.end, name)
            keywordsWritten = true
            done.add(expr)
            done.add(outer)
            continue
          }
          if (verdictOnly) kinds.verdict++; else if (opts.richErrors === false) kinds.plain++; else kinds.errors++
          if (ir.holes) {
            s.overwrite(expr.start, built.formats.start, `__ataCompiled${index}(`)
            s.overwrite(built.formats.end, expr.end, ')')
          } else s.overwrite(expr.start, expr.end, `__ataCompiled${index}`)
          done.add(expr)
          continue
        }
      }
    }
    if (keywords) { keywordsLeft.add(expr); calls.push(r); continue }
    // formats, schemas and assertFormat are written into a module of
    // ata-validator/ir only: the standalone module below is written without
    // them, so a call that did not take the path above keeps the runtime.
    if (built) { keep(expr, buildKeepReason(options, ata, virtual, standardOnly || binding.handed || ![...binding.methods].every((m) => m === 'validate' || m === 'isValidObject'))); continue }
    let src = null
    // A verdict wrapper only ever calls isValid: the module is written without
    // its error collector (`verdictOnly`, 1.61.1 on; older versions ignore it).
    try { src = compiledModuleFor(schema, plain || standardOnly ? { format: 'esm', plainErrors: true } : verdict ? { format: 'esm', verdictOnly: true } : { format: 'esm' }) } catch { src = null }
    if (!src) { keep(expr, 'ata-validator declines to compile this schema standalone (a custom error message, or a shape its error generator cannot express exactly)'); continue }
    const index = modules.length
    // `verify` holds the self-contained module against the runtime; a compact
    // module shares its verdict function with it and imports the runtime.
    // verify compares errors too, so it gets the module with its collector.
    if (options && options.verifying instanceof Map) {
      let full = src
      if (verdict) { try { full = compiledModuleFor(schema, { format: 'esm' }) || src } catch { full = src } }
      // `fill`: the wrapper fills with the module's defaults pass before it
      // checks, which verify does the same way; `options`, the useDefaults
      // the call wrote, for the runtime.
      const written = /"useDefaults":(true|false)/.exec(optionsArg)
      const entry = { schema, src: full, fill: unasked ? !/"useDefaults":false/.test(optionsArg) : /"useDefaults":true/.test(optionsArg) }
      if (written) entry.options = { useDefaults: written[1] === 'true' }
      options.verifying.set(`${id}:${expr.loc ? expr.loc.start.line : '?'}`, entry)
    }
    // Code that never reads errors gets the verdict wrapper and no errors at
    // all, so a compact module would only add the runtime.
    // A virtual module cannot resolve the shared error runtime's bare import
    // from nowhere, so it stays self-contained.
    const compact = verdict || virtual || plain ? null : compactModuleFor(schema, src, ata, sharedErrors, collect)
    if (compact) { src = compact; usesRuntime = true; if (compact.includes('_ataCompileSafe')) usesSafeRe = true }
    const object = !verdict && !plain && ata.compiledObject === true && noJson(binding.methods)
    // Called only, never handed to other code (`ata.compiledBare`, 1.61.1 on):
    // nothing reads `~standard` or registers a check on it, so a bare wrapper
    // does, the verdict and the plain errors without that API surface. It
    // reads only these of the module, so the rest is cut.
    // Whether the wrapper fills: the call's useDefaults read as the installed
    // Validator reads it. The bare wrappers take it as their last argument,
    // `false` to stop a 1.x one, `true` to start a 2.x one.
    const fillsHere = unasked ? !/"useDefaults":false/.test(optionsArg) : /"useDefaults":true/.test(optionsArg)
    const useDefaults = unasked ? (fillsHere ? '' : ', false') : (fillsHere ? ', true' : '')
    if (standardOnly) {
      wrappers.standard = true
      kinds.standard++
      placeModule(`__ataCompiled${index}`, src, false, `{ validate, isValid${DEFAULTS_EXPORT.test(src) && fillsHere ? ', applyDefaults' : ''} }`)
      // The schema as written: `~standard.jsonSchema` hands it out as the runtime does.
      s.overwrite(expr.start, expr.end, `__ataBareStandard(__ataCompiled${index}, ${JSON.stringify(schema)}${useDefaults})`)
      done.add(expr)
      continue
    }
    const onlyCalled = !binding.handed && [...binding.methods].every((m) => m === 'validate' || m === 'isValidObject')
    const bare = ata.compiledBare === true && !binding.handed && (verdict || (plain && onlyCalled))
    // The same for a validator that reads ata's own errors (`ata.compiledBareRich`).
    const bareRich = !bare && !verdict && !plain && !compact && ata.compiledBareRich === true && onlyCalled
    const fills = DEFAULTS_EXPORT.test(src) && fillsHere
    placeModule(`__ataCompiled${index}`, src, verdict, bare || bareRich ? `{ ${verdict ? '' : 'validate, '}isValid${fills ? ', applyDefaults' : ''} }` : undefined, !unasked && !fillsHere)
    if (bareRich) {
      wrappers.bareRich = true
      kinds.errors++
      s.overwrite(expr.start, expr.end, `__ataBareRich(__ataCompiled${index}, ${JSON.stringify(compiledSchemaFor(schema))}${useDefaults})`)
      done.add(expr)
      continue
    }
    if (bare) {
      wrappers.bare = true
      if (verdict) kinds.verdict++; else kinds.plain++
      s.overwrite(expr.start, expr.end, `${verdict ? '__ataBareVerdict' : '__ataBarePlain'}(__ataCompiled${index}${useDefaults})`)
      done.add(expr)
      continue
    }
    const wrap = verdict ? '__ataFromCompiledVerdict' : plain ? '__ataFromCompiledPlain' : object ? '__ataFromCompiledObject' : '__ataFromCompiled'
    if (verdict) wrappers.verdict = true; else if (plain) wrappers.plain = true; else if (object) wrappers.object = true; else wrappers.full = true
    if (verdict) kinds.verdict++; else if (plain) kinds.plain++; else kinds.errors++
    // The verdict wrapper takes no richErrors option: errors are not read there.
    const arg = verdict && shape.plain ? optionsArg.replace(/"richErrors":false,?/, '').replace(/^\{\}$/, '') : optionsArg
    s.overwrite(expr.start, expr.end, `${wrap}(__ataCompiled${index}, ${JSON.stringify(compiledSchemaFor(schema))}${arg ? ', ' + arg : ''})`)
    done.add(expr)
  }
  // schemaOf<T>() calls left outside a replaced expression become the schema
  // as a literal (parsed from JSON text: a literal would make a "__proto__"
  // key the object's prototype).
  for (const [call, schema] of typeSchemas) {
    let inside = false
    for (const e of done) if (call.start >= e.start && call.end <= e.end) { inside = true; break }
    if (inside) continue
    s.overwrite(call.start, call.end, `JSON.parse(${JSON.stringify(JSON.stringify(schema))})`)
    done.add(call)
  }
  // The validators left on the runtime, on the 2.0 browser and worker entry
  // where the copy has it (options.webEntry, src/web-entry.js): the file keeps its own import of
  // the Validator, and gets the imports of the pieces its validators need
  // and one Validator.use() (planWeb).
  const web = options && options.webEntry && !virtual ? options.webEntry : null
  let webPlan = null
  let webSmall = false
  if (web) {
    const inDone = (node) => { for (const e of done) if (node.start >= e.start && node.end <= e.end) return true; return false }
    webPlan = planWeb(ast, ctx, refs, validatorName, inDone, web, id)
    // An entry with pieces registered (web.whole): a file that is read whole,
    // in a browser build, takes `ata-validator/v2` and its own pieces. They are
    // what its schemas name and what gives a rejection the errors that entry
    // reports: the rich fields, or the code where the entry leaves those out,
    // their order and an anyOf's branches. Any other file keeps that entry
    // and gets the pieces it lacks. A schema not read is a gap there only
    // where the entry lacks a piece a schema can name.
    const ready = !!(ata.zodResolverReady && ata.zodResolverReady(id))
    if (web.whole) {
      const registered = webPlan.registered
      const fields = registered === null || registered.has('richErrors') ? 'richErrors' : 'errorCode'
      const NAMES = new Set(['Validator', 'defineSchema'])
      webSmall = options.webSmall === true && webPlan.sites > 0 && !webPlan.open && !webPlan.unread.length && !webPlan.refused.length &&
        (webPlan.all.length === 0 || ready) && [...webPlan.names, 'order', 'branches', fields].every((n) => web.files.has(n)) &&
        (!importDecl || importDecl.specifiers.every((sp) => sp.type === 'ImportSpecifier' && (sp.importKind === 'type' || NAMES.has(sp.imported.type === 'Identifier' ? sp.imported.name : sp.imported.value))))
      if (webSmall) {
        webPlan.names = [...new Set([...webPlan.names, 'order', fields, ...(webPlan.branches ? ['branches'] : [])])].sort()
        webPlan.resolvers = webPlan.all
        // An A-label (`xn--`) in a hostname is checked by IDNA2008 and rejected
        // where it is missing. An entry with every piece has it; one with a
        // list of its pieces does not, and says so in the error.
        if (registered === null && webPlan.names.some((n) => n === 'formatHostname' || n === 'formats')) webPlan.idna = true
      } else webPlan.names = lackedPieces(webPlan.names, registered, webPlan.formats, web.files)
      if (registered === null) webPlan.unread = []
    }
    // richErrors registered would give every validator of the bundle the
    // rich error fields: left to the page, which is refused where it asks.
    if (!webSmall && webPlan.names.includes('richErrors')) { webPlan.names = webPlan.names.filter((n) => n !== 'richErrors'); webPlan.refused.push({ line: null, reason: 'richErrors, which registered would give every validator of the bundle the rich error fields' }) }
    // A piece the copy does not export cannot be imported: named in the
    // report, never dropped without a word, since the page is refused where
    // it asks for it.
    const missing = webPlan.names.filter((n) => !web.files.has(n))
    if (missing.length) {
      webPlan.names = webPlan.names.filter((n) => web.files.has(n))
      webPlan.refused.push({ line: null, reason: `${missing.map((n) => 'ata-validator/features/' + n).join(', ')}, which the ata-validator this file resolves does not export` })
    }
    // ataResolver from a package that resolves another ata-validator: the
    // resolver around a Validator of the file's own, as ataResolver builds
    // it, where @hookform/resolvers and react-hook-form resolve from here.
    if (!ready) webPlan.resolvers = []
    if (options.coreOut && typeof options.coreOut === 'object') { options.coreOut.names = webPlan.names; options.coreOut.web = true; if (webPlan.unread.length) options.coreOut.unread = webPlan.unread; if (webPlan.refused.length) options.coreOut.refused = webPlan.refused }
  }
  // IDNA2008 for the validators left on the runtime: `import 'ata-validator/idna'` where one of them asserts
  // idn-hostname or idn-email, which the 2.0 Validator of a browser or worker
  // build refuses without it. `options.idna` is the specifier, where the
  // ata-validator the file resolves is such a copy (src/feature-core.js
  // idnaFor). Not where the file imports it itself. A validator compiled
  // above holds its own checks and asks for nothing.
  let idna = false
  {
    const spec = options && typeof options.idna === 'string' ? options.idna : null
    if (spec === IDNA_SPECIFIER && !virtual && !ast.program.body.some((stmt) => stmt.type === 'ImportDeclaration' && stmt.source.value === IDNA_SPECIFIER)) {
      const inDone = (node) => { for (const e of done) if (node.start >= e.start && node.end <= e.end) return true; return false }
      idna = keptNeedsIdna(ast, ctx, refs, validatorName, inDone) || !!(webPlan && webPlan.idna)
    }
  }
  if (options && options.coreOut && typeof options.coreOut === 'object' && idna) options.coreOut.idna = true
  const webUse = webPlan !== null && (webPlan.names.length > 0 || webPlan.resolvers.length > 0)
  if (done.size === 0 && parseDone === 0 && !idna && !webUse) return null
  // ataResolver(schema, options, resolverOptions) from a package that
  // resolves another ata-validator becomes the resolver around a Validator of
  // the file's own, built from the same arguments, as ataResolver builds it.
  const coreDone = new Set()
  if (webUse) {
    for (const call of webPlan.resolvers) {
      s.overwrite(call.callee.start, call.callee.end, '__ataCoreResolver')
      s.appendLeft(call.arguments[0].start, 'new __ataWeb(')
      s.appendRight((call.arguments[1] || call.arguments[0]).end, ')')
      coreDone.add(call.callee)
    }
  }

  // `Validator`, and `defineSchema` when it only wrapped a replaced schema,
  // leave the import once nothing else uses them, and the import goes when it
  // is left empty, so no bundler has to prove the runtime unused.
  const inReplaced = (node) => { if (coreDone.has(node)) return true; for (const e of done) if (node.start >= e.start && node.end <= e.end) return true; return false }
  if (options?.standalone && web && !webUse && !idna && validatorName && web.files.has('formats')) {
    const local = privateFormats(ast, ctx, importDecl, validatorName, done)
    if (local) {
      s.overwrite(local.stmt.start, local.stmt.end, ';')
      s.remove(local.feature.start, local.feature.end)
      coreDone.add(local.stmt.expression.callee.object)
    }
  }
  const prune = (decl, names) => {
    const unused = new Set()
    for (const spec of decl.specifiers) {
      if (spec.type !== 'ImportSpecifier') continue
      const name = spec.local.name
      if (!names.includes(name)) continue
      if (ctx.declared.get(name) !== 1) continue
      if (!refs.some((r) => r.node.name === name && !inReplaced(r.node))) unused.add(spec)
    }
    const from = webSmall && decl === importDecl ? "'ata-validator/v2'" : code.slice(decl.source.start, decl.source.end)
    if (unused.size === decl.specifiers.length) s.remove(decl.start, decl.end)
    else if (unused.size) {
      const kept = decl.specifiers.filter((sp) => !unused.has(sp))
      const text = (sp) => code.slice(sp.start, sp.end)
      const def = kept.find((sp) => sp.type === 'ImportDefaultSpecifier')
      const named = kept.filter((sp) => sp.type === 'ImportSpecifier')
      const clause = [def ? text(def) : null, named.length ? `{ ${named.map(text).join(', ')} }` : null].filter(Boolean).join(', ')
      s.overwrite(decl.start, decl.end, `import ${clause} from ${from}`)
    } else if (webSmall && decl === importDecl) s.overwrite(decl.source.start, decl.source.end, from)
  }
  if (importDecl) prune(importDecl, [validatorName, defineSchema, schemaOfName].filter(Boolean))
  if (keywordsWritten) prune(keywordsImport, [withKeywords])
  // The resolvers' own import goes once no call is left on it: rewritten
  // around a Validator of the file, a package that resolves another
  // ata-validator would still bring that copy to the page.
  if (resolverImport && (resolverCalls.size || (webUse && webPlan.resolvers.length))) prune(resolverImport, [resolverName])
  // The default import of @rjsf/validator-ata goes when no use of it is left,
  // and with it the runtime validator.
  if (rjsfImport && rjsfDone.length) {
    if (!refs.some((r) => r.node.name === rjsfName && !inReplaced(r.node))) {
      if (rjsfImport.specifiers.length === 1) s.remove(rjsfImport.start, rjsfImport.end)
      else {
        const named = rjsfImport.specifiers.filter((sp) => sp.type === 'ImportSpecifier').map((sp) => code.slice(sp.start, sp.end))
        s.overwrite(rjsfImport.start, rjsfImport.end, named.length ? `import { ${named.join(', ')} } from ${code.slice(rjsfImport.source.start, rjsfImport.source.end)}` : '')
      }
    }
    addImport(`import __ataCreatePrecompiledValidator from '@rjsf/validator-ata/lib/createPrecompiledValidator.js';\n`)
  }
  // The builder calls read here are pure, and marked so: a schema constant
  // only the replaced call used, and the builder with it, can then leave the
  // bundle.
  for (const call of ctx.tCalls) s.appendLeft(call.start, '/*#__PURE__*/ ')
  if (resolverCalls.size) addImport(resolverKind === 'own' ? OWN_RESOLVER : `import { ataCompiledResolver as __ataCompiledResolver } from '${RESOLVERS}';\n`)
  if (zodBound) {
    const zs = JSON.stringify(zodFile.zod.source)
    addImport(zodFile.zod.kind === 'namespace' ? `import * as __ataZod from ${zs};\n` : zodFile.zod.kind === 'default' ? `import __ataZod from ${zs};\n` : `import { z as __ataZod } from ${zs};\n`)
  }
  if (zodDone || parseRuntime) addImport((zodDone ? ZOD_RUNTIME_IMPORTS : '') + zodRuntimeFor(zodRewrites, zodRefines, zodStrict, zodDone > 0, parseRuntime, zodFlat, zodKinds))
  if (zodDirect) addImport((zodNeeds.deep ? DIRECT_IMPORT : '') + directRuntime(zodNeeds))
  if (copyText) addImport(copyText)
  if (zodTake) addImport(ZOD_TAKE)
  if (zodThrows) addImport(ZOD_THROWS + (zodObjects ? zodObjectFor(!(zodDone || parseRuntime), zodEarly) + piecesText(zodObjects) : ''))
  const ataFrom = (spec) => { const at = ataSpecifier(spec, id); return at === spec ? `'${spec}'` : JSON.stringify(at) }
  if (wrappers.verdict) addImport(`import { fromCompiledVerdict as __ataFromCompiledVerdict } from ${ataFrom('ata-validator/compiled-verdict')};\n`)
  if (wrappers.full) addImport(`import { fromCompiled as __ataFromCompiled } from ${ataFrom('ata-validator/compiled')};\n`)
  if (wrappers.object) addImport(`import { fromCompiledObject as __ataFromCompiledObject } from ${ataFrom('ata-validator/compiled-object')};\n`)
  if (wrappers.plain) addImport(`import { fromCompiledPlain as __ataFromCompiledPlain } from ${ataFrom('ata-validator/compiled-plain')};\n`)
  if (wrappers.standard) addImport(`import { bareStandard as __ataBareStandard } from ${ataFrom('ata-validator/compiled-standard')};\n`)
  if (wrappers.server) addImport(`import { server as __ataServer } from ${ataFrom('ata-validator/compiled-server')};\n`)
  if (wrappers.serverObject) addImport(`import { serverObject as __ataServerObject } from ${ataFrom('ata-validator/compiled-server-object')};\n`)
  if (wrappers.bareRich) addImport(`import { bareRich as __ataBareRich } from ${ataFrom('ata-validator/compiled-bare-rich')};\n`)
  if (wrappers.bare) addImport(`import { bareVerdict as __ataBareVerdict, barePlain as __ataBarePlain } from ${ataFrom('ata-validator/compiled-bare')};\n`)
  // compileSafe is the pattern engine a compact module with a pattern the
  // platform RegExp does not run takes from the runtime instead of embedding.
  if (irKernels.size) addImport(`import { ${[...irKernels].sort().map((n) => `${n} as __ataK_${n}`).join(', ')} } from ${ataFrom('ata-validator/kernels')};\n`)
  const kernelText = ownPlaced ? ownKernel(ata.ir.nodesKernel, nodeFlags, nodeKernels, pruneModule) : ''
  for (const hold of holds) hold(kernelText)
  if (nodeKernels.size && !kernelText) addImport(`import { ${[...nodeKernels].sort().map((n) => `${n} as __ataN_${n}`).join(', ')} } from ${ataFrom('ata-validator/nodes')};\n`)
  if (usesRuntime) addImport(`import { createErrors as _ataCreateErrors${usesSafeRe ? ', compileSafe as _ataCompileSafe' : ''} } from ${ataFrom(ERROR_RUNTIME)};\n`)
  if (virtualImports.length) addImport(virtualImports.join(''))
  if (webUse) {
    // The pieces first, before any code of the module runs, on the Validator
    // the file's own import names.
    if (webPlan.resolvers.length) addImport(CORE_RESOLVER)
    const lines = [`import { Validator as __ataWeb } from 'ata-validator${webSmall ? '/v2' : ''}';`]
    webPlan.names.forEach((n, i) => lines.push(`import { ${n} as __ataP${i} } from 'ata-validator/features/${n}';`))
    if (webPlan.names.length) lines.push(`__ataWeb.use(${webPlan.names.map((_, i) => `__ataP${i}`).join(', ')});`)
    addImport(lines.join('\n') + '\n')
  }
  // Imports run in the order written and before the module's own code, so
  // the checks are there before any validator of the file is built.
  if (idna) addImport(`import ${ataFrom(IDNA_SPECIFIER)};\n`)
  s.appendLeft(lastImportEnd, '\n' + kernelText + modules.join('') + zodSchemas.join('') + zodForms.join(''))
  return { code: s.toString(), map: s.generateMap({ hires: true, source: id, includeContent: true }), replaced: done.size, kinds, zod: zodDone + zodDirect, zodParse: parseDone, zodBound, core: webUse ? webPlan.names : null, idna, small }
}
