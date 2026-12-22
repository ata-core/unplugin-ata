// The `zod` and `from` options: validators compiled from the schemas a
// module exports in zod, valibot or TypeBox, so a page keeps the library it
// writes schemas in and carries neither it nor a validator runtime. Each
// module the option names is loaded at build time (TypeScript through jiti),
// every export that is a schema of one of those libraries is turned into
// JSON Schema (zod's own `z.toJSONSchema`, valibot's `@valibot/to-json-schema`,
// TypeBox's schemas are JSON Schema as written), and the result is written
// beside the module as
// `<name>.validators.mjs` and `.d.mts`: plain source, one `new Validator(schema)`
// per export, which a page's build compiles away like any other
// (src/compile-away.js). A server can import the same file and run it on the
// runtime.
//
//   ata({ zod: 'src/events/*.ts' })
//   import { widgetEvent } from './events/widget.validators.mjs'
//   widgetEvent.validate(event)
//
// Two choices are made for the page to answer as zod does:
//
// - The schema is the input schema (`io: 'input'`). `z.object` strips unknown
//   keys and passes; its output schema says `additionalProperties: false`, which
//   would refuse them. The input schema leaves objects open, so the verdict is
//   zod's; the keys are left in place rather than stripped. `z.strictObject`
//   stays closed either way.
// - Errors come in the plain shape (`richErrors: false`): keyword, path,
//   schema path, params and message, which is what a log line or a form
//   needs, and which keeps a one-schema page at about 1.1 KB gzipped where
//   the rich shape's presentation runtime makes it 2.9. `validatorOptions:
//   { richErrors: true }` asks for the rich shape.
// - Where zod writes both its own regex (`pattern`) and a `format` name for a
//   string (email, uuid, ...), the pattern alone is kept: zod's verdict is
//   its regex, and ata's format check beside it would reject what zod
//   accepts and carry a second checker for nothing. Where zod checks with
//   more than the regex, or the regex reads otherwise on the page, the
//   schema is refused; url() and multipleOf are carried as zod's own checks
//   (exactChecks, src/zod-exact.js).
// - A `.refine(fn)` whose function reads nothing but its own parameter (and
//   the language's globals) is carried: its text is written into the module
//   and run on the value at its place after the compiled check, with zod's
//   message and path. Of 337 refine calls in 195 public TypeScript files,
//   258 are such functions (2026-11-06). A `.transform(fn)` of the same
//   kind is carried too, applied to the value in place once the check has
//   passed, so `validate(data).data` is what zod's `parse` gives (93 of 153
//   transforms in the same files). One that closes over an outside name, a
//   `superRefine` or a transform that takes `ctx` (zod exposes no function
//   for the first, and the second can raise issues), a `preprocess` (it runs
//   before the schema, which the compiled check cannot) or a `pipe` into a
//   second schema (the input schema does not carry it), has no form a page
//   can carry, and `z.toJSONSchema` drops
//   it without a word even with `unrepresentable: 'throw'`. The build refuses
//   such a schema by export and path, so a page never accepts what the zod
//   schema rejects. `dropRefinements: true` takes them out knowingly, and the
//   build says which ones; the server's zod still runs them.

import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { parseExpression } from '@babel/parser'
import { patternRefusal, urlCheckText, urlValueText, multipleOfText } from './zod-exact.js'

const pascal = (s) => s.replace(/(^|[^A-Za-z0-9])([a-z0-9])/g, (_, __, c) => c.toUpperCase()).replace(/[^A-Za-z0-9]/g, '')

export function entries(option) {
  const list = Array.isArray(option) ? option : [option]
  return list.filter(Boolean).map((e) => (typeof e === 'string' ? { files: e } : e))
}

// The `zod` option takes zod exports only; `from` takes every library's.
export function sourceEntries(options) {
  return [...entries(options.zod).map((e) => ({ ...e, vendor: 'zod' })), ...entries(options.from)]
}

const isZodSchema = (v) => v !== null && typeof v === 'object' && v._zod !== undefined && v._zod.def !== null && typeof v._zod.def === 'object'
const vendorOf = (v) => v !== null && typeof v === 'object' && v['~standard'] && typeof v['~standard'] === 'object' ? v['~standard'].vendor : undefined
const isValibotSchema = (v) => vendorOf(v) === 'valibot' && v.kind === 'schema'
const KIND = Symbol.for('TypeBox.Kind')
const TRANSFORM = Symbol.for('TypeBox.Transform')
const isTypeBoxSchema = (v) => v !== null && typeof v === 'object' && typeof v[KIND] === 'string'

// The formats the specification names; a page checks these as ata does, and
// a library's own registered format (TypeBox's FormatRegistry) would pass
// unchecked, so it is refused by name.
const SPEC_FORMATS = new Set(['date-time', 'date', 'time', 'duration', 'email', 'idn-email', 'hostname', 'idn-hostname', 'ipv4', 'ipv6', 'uri', 'uri-reference', 'iri', 'iri-reference', 'uuid', 'uri-template', 'json-pointer', 'relative-json-pointer', 'regex'])

// A library's package as the schema module resolves it, so the conversion is
// the project's own copy.
async function loadFrom(fromFile, pkg, need) {
  const req = createRequire(fromFile)
  let resolved
  try { resolved = req.resolve(pkg) } catch { throw new Error(`unplugin-ata: ${fromFile} needs "${pkg}" installed beside it (${need})`) }
  return import(pathToFileURL(resolved).href)
}

// Globals a refine may read; everything else it names is a closure.
export const GLOBALS = new Set(['Number', 'Date', 'Math', 'RegExp', 'JSON', 'Object', 'Array', 'String', 'Boolean', 'isNaN', 'isFinite', 'parseInt', 'parseFloat', 'Intl', 'Set', 'Map', 'URL', 'encodeURIComponent', 'decodeURIComponent', 'undefined', 'NaN', 'Infinity', 'Symbol', 'Error', 'BigInt', 'structuredClone', 'atob', 'btoa', 'Reflect'])

// Whether this zod counts characters where the check sets a length, or code
// units, as it did up to 4.4: asked of the check itself, with emoji. A bound
// both count alike answers true.
export const countsCharacters = (c) => {
  const d = c._zod.def
  if (d.check === 'min_length' ? d.minimum < 2 : (d.check === 'max_length' ? d.maximum : d.length) < 1) return true
  const asked = { value: '\u{1f600}'.repeat(d.check === 'min_length' ? d.minimum - 1 : d.check === 'max_length' ? d.maximum : d.length), issues: [] }
  c._zod.check(asked)
  return (asked.issues.length === 0) === (d.check !== 'min_length')
}
// The JSON Schema keywords count characters. Where a zod counts code units the
// bound is a pattern: `\\_` is not allowed under the u flag, so the check runs
// it without, and there a character is a code unit.
export const unitsPattern = (min, max) => max === undefined ? `^[\\s\\S\\_]{${min}}` : `^[\\s\\S\\_]{0,${max}}$`
// z.toJSONSchema's `override`: the bounds of a text this zod counts so.
const inUnits = ({ zodSchema, jsonSchema }) => {
  const d = zodSchema._zod.def
  if (d.type === 'string' && (d.checks || []).some((c) => /_length$|^length_/.test(c._zod.def.check) && !countsCharacters(c))) boundsInUnits(jsonSchema)
}
// The bounds of one node, counted in code units. A text without a surrogate is
// as long either way, so it keeps minLength and maxLength and their errors; one
// with a surrogate is held to the pattern. A bound both ways meet alike (at
// least one, at most none) stays as it is.
const SURROGATE = '(?:(?!)\\_)|[\\uD800-\\uDFFF]'
function boundsInUnits(node) {
  const plain = {}; const units = []
  if (node.minLength > 1) { plain.minLength = node.minLength; units.push({ pattern: unitsPattern(node.minLength) }); delete node.minLength }
  if (node.maxLength > 0) { plain.maxLength = node.maxLength; units.push({ pattern: unitsPattern(0, node.maxLength) }); delete node.maxLength }
  if (!units.length) return node
  const had = (node.allOf || []).find((b) => b.if && b.if.pattern === SURROGATE)
  if (had) { had.then.allOf.push(...units); Object.assign(had.else, plain) }
  else node.allOf = [...(node.allOf || []), { if: { pattern: SURROGATE }, then: { allOf: units }, else: plain }]
  return node
}
// valibot's length(), minLength() and maxLength() read `.length` of a text.
function valibotUnits(action, json) {
  if (json.type !== 'string' || !/^(?:min_length|max_length|length)$/.test(action.type) || typeof action.requirement !== 'number') return undefined
  const n = action.requirement; const bounds = {}
  if (action.type !== 'max_length') bounds.minLength = n
  if (action.type !== 'min_length') bounds.maxLength = n
  return boundsInUnits({ ...json, ...bounds })
}
// TypeBox's Value.Check counts code units too. The schema is JSON Schema
// already, so it is written again node by node: only a Type.String() is one.
const TB_KIND = Symbol.for('TypeBox.Kind')
function typeBoxUnits(node) {
  if (node === null || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(typeBoxUnits)
  const out = {}
  for (const k of Object.keys(node)) out[k] = typeBoxUnits(node[k])
  return node[TB_KIND] === 'String' ? boundsInUnits(out) : out
}

const TYPE_GUARD = { string: 's', number: 'n', int: 'n', bigint: 'n', object: 'o', array: 'a', boolean: 'b' }

// The names a function's text reads that it did not declare: none means the
// function can be written into another module as it is. A name in a type
// (`x as Record<string, unknown>`, a parameter's annotation) is not a read:
// the keys that hold types are not walked. Only the names a parameter or a
// declaration binds count as declared; a default value or a type beside them
// is walked as what it is. `allow` names a caller may bind itself (zod's
// local name, see src/zod-resolver.js).
const TYPE_KEYS = new Set(['typeAnnotation', 'returnType', 'typeParameters', 'typeArguments', 'superTypeParameters', 'predicate'])
export function closesOver(text, allow = null) {
  let fn
  try { fn = parseExpression(text, { plugins: ['typescript'] }) } catch { return ['(unparsed)'] }
  const declared = new Set(); const used = new Set(); const props = new Set()
  const walk = (n, cb) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach((x) => walk(x, cb)); return } cb(n); for (const k of Object.keys(n)) if (k !== 'loc' && k !== 'extra' && k !== 'leadingComments' && k !== 'trailingComments' && k !== 'innerComments' && !TYPE_KEYS.has(k)) walk(n[k], cb) }
  const bind = (p) => {
    if (!p) return
    switch (p.type) {
      case 'Identifier': declared.add(p.name); break
      case 'ObjectPattern': for (const q of p.properties) bind(q.type === 'RestElement' ? q.argument : q.value); break
      case 'ArrayPattern': for (const q of p.elements) bind(q); break
      case 'AssignmentPattern': bind(p.left); break
      case 'RestElement': bind(p.argument); break
      case 'TSParameterProperty': bind(p.parameter); break
    }
  }
  walk(fn, (n) => {
    if (n.type === 'VariableDeclarator') bind(n.id)
    if ((n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ClassDeclaration' || n.type === 'ClassExpression') && n.id) declared.add(n.id.name)
    if (/Function|Method/.test(n.type) && Array.isArray(n.params)) n.params.forEach(bind)
    if (n.type === 'CatchClause' && n.param) bind(n.param)
    if ((n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') && !n.computed && n.property.type === 'Identifier') props.add(n.property)
    if ((n.type === 'ObjectProperty' || n.type === 'ObjectMethod' || n.type === 'ClassProperty' || n.type === 'ClassMethod') && !n.computed && n.key.type === 'Identifier' && !n.shorthand) props.add(n.key)
    if ((n.type === 'LabeledStatement' || n.type === 'BreakStatement' || n.type === 'ContinueStatement') && n.label) props.add(n.label)
    if (n.type === 'ThisExpression') used.add('this')
  })
  walk(fn, (n) => { if (n.type === 'Identifier' && !props.has(n)) used.add(n.name) })
  return [...used].filter((u) => !declared.has(u) && !GLOBALS.has(u) && !(allow && allow.has(u)))
}

// One check of a node: a refine the page can carry goes to `refines` as an
// op at its location, in order; anything else is reported in `out`.
function refineCheck(c, at, out, refines, tokens, placed, guard) {
  const cd = c && c._zod && c._zod.def ? c._zod.def : null
  if (!cd || cd.check !== 'custom') return
  if (typeof cd.fn !== 'function') { out.push(`${at}: superRefine`); return }
  const text = cd.fn.toString()
  if (!placed) { out.push(`${at}: refine inside a union or record, which a page cannot place`); return }
  const outside = closesOver(text)
  if (outside.length) { out.push(`${at}: refine closes over ${outside.join(', ')}`); return }
  if (refines === null) return
  let message
  try { message = typeof cd.error === 'function' ? cd.error() : cd.error } catch { message = undefined }
  if (message !== null && typeof message === 'object') message = message.message
  if (message !== undefined && typeof message !== 'string') { out.push(`${at}: refine with a message that is not text`); return }
  const extra = Array.isArray(cd.path) ? cd.path : []
  if (!extra.every((p) => typeof p === 'string' || typeof p === 'number')) { out.push(`${at}: refine with a path that is not names`); return }
  refines.push({ at, tokens: tokens.slice(), kind: 'r', text, message, extra, guard })
}

// The checks whose JSON Schema says less, or other, than zod checks
// (src/zod-exact.js). A string format is carried as its pattern only where
// zod checks it with that pattern alone, and with the same meaning on the
// page; url() is carried as zod's own check, a function the page runs at the
// field's place, and the value it hands back, with the `format: uri` the
// conversion writes taken out; multipleOf as zod's own rounding, with the
// `multipleOf` taken out. Anything else is reported, so zod keeps it.
const messageOf = (d, fallback) => {
  let m
  try { m = typeof d.error === 'function' ? d.error({ code: 'invalid_format', input: undefined }) : d.error } catch { m = undefined }
  if (m !== null && typeof m === 'object') m = m.message
  return typeof m === 'string' ? m : fallback
}
function exactChecks(schema, def, at, out, refines, tokens, placed) {
  // Not a refinement dropRefinements could take out: the check is written
  // into the JSON Schema with another meaning, so these always stop the build.
  const refuse = (why) => { out.push(`${at}: ${why}`); (out.hard || (out.hard = [])).push(`${at}: ${why}`) }
  const list = []
  if (def.check === 'string_format' || def.check === 'multiple_of') list.push([schema, def])
  for (const c of def.checks || []) if (c && c._zod && c._zod.def) list.push([c, c._zod.def])
  list.forEach(([inst, d], k) => {
    if (d.check === 'string_format' && d.format === 'url' && !(d.pattern instanceof RegExp)) {
      if (k < list.length - 1) { refuse('a check written after url(), which zod runs on the value url() hands back'); return }
      if (!placed) { refuse('url() inside a union or record, which a page cannot place'); return }
      const text = urlCheckText(d)
      if (text === null) { refuse('url() with a hostname or protocol that is not a regex'); return }
      if (refines === null) return
      refines.push({ at, tokens: tokens.slice(), kind: 'r', text, message: messageOf(d, 'Invalid URL'), extra: [], guard: 's', drop: 'format' })
      refines.push({ at, tokens: tokens.slice(), kind: 't', text: urlValueText(d), guard: 's' })
      return
    }
    if (d.check === 'string_format') { const why = patternRefusal(inst, d); if (why) refuse(why); return }
    if (d.check === 'multiple_of') {
      if (!placed) { refuse('multipleOf inside a union or record, which a page cannot place'); return }
      const text = multipleOfText(d.value, inst)
      if (text === null) { refuse(`multipleOf(${String(d.value)}), whose rounding the build cannot match to this zod`); return }
      if (refines !== null) refines.push({ at, tokens: tokens.slice(), kind: 'r', text, message: messageOf(d, `Invalid number: must be a multiple of ${d.value}`), extra: [], guard: 'n', drop: 'multipleOf' })
    }
  })
}

// Takes `key` out of the node at `tokens` (property names, null for an
// array's items) and out of the branches beside it (nullable() writes an
// anyOf).
function dropAt(node, tokens, key) {
  if (node === null || typeof node !== 'object') return
  for (const b of ['anyOf', 'oneOf', 'allOf']) if (Array.isArray(node[b])) node[b].forEach((x) => dropAt(x, tokens, key))
  if (tokens.length === 0) { delete node[key]; return }
  const [t, ...rest] = tokens
  if (t === null) dropAt(node.items, rest, key)
  else if (node.properties && Object.prototype.hasOwnProperty.call(node.properties, t)) dropAt(node.properties[t], rest, key)
}

// Walks a zod 4 definition for what JSON Schema cannot carry: a refine (a
// `custom` check), a transform, a pipe or preprocess around it. Returns
// `path: kind` strings in `out`, and in `refines` the refines a page can
// carry: their place as tokens (a property name, or null for each array
// element), the function's text, the message, the issue path and a type
// guard. Inside a union, intersection, record, tuple or lazy schema a refine
// cannot be placed, so it is reported, never carried. Lazy schemas are
// followed once.
// `seen` holds the schemas on the way down, so a lazy schema stops where it
// meets itself, and a schema used at two places is walked at each: what it
// carries has to be placed at both.
export function unrepresentable(schema, at = '$', out = [], seen = new Set(), refines = null, tokens = [], placed = true) {
  if (!isZodSchema(schema) || seen.has(schema)) return out
  seen.add(schema)
  try { return walkZod(schema, at, out, seen, refines, tokens, placed) } finally { seen.delete(schema) }
}
function walkZod(schema, at, out, seen, refines, tokens, placed) {
  const def = schema._zod.def
  // A transform is a pipe whose out is the function: the in side first (its
  // own checks and any earlier transform), then the function, then the
  // checks written after it, which see the transformed value.
  if (def.type === 'pipe' && def.out && def.out._zod && def.out._zod.def.type === 'transform') {
    unrepresentable(def.in, at, out, seen, refines, tokens, placed)
    const fn = def.out._zod.def.transform
    const text = typeof fn === 'function' ? fn.toString() : ''
    if (typeof fn !== 'function') out.push(`${at}: transform`)
    else if (fn.length > 1) out.push(`${at}: transform takes ctx, which a page cannot answer`)
    else if (!placed) out.push(`${at}: transform inside a union or record, which a page cannot place`)
    else { const outside = closesOver(text); if (outside.length) out.push(`${at}: transform closes over ${outside.join(', ')}`); else if (refines !== null) refines.push({ at, tokens: tokens.slice(), kind: 't', text, guard: TYPE_GUARD[def.in._zod.def.type] || '' }) }
    for (const c of def.checks || []) refineCheck(c, at, out, refines, tokens, placed, '')
    return out
  }
  // zod converts the value before it checks it (`z.coerce.number()` takes
  // "5"), and a `.catch()` takes anything and puts its own value there. The
  // JSON Schema says the type alone, so the page would refuse what zod takes.
  if (def.coerce === true) out.push(`${at}: coerce, which converts the value before checking it`)
  if (def.type === 'catch') out.push(`${at}: catch, which takes any value`)
  // trim(), toLowerCase(), toUpperCase(), normalize(): the value is rewritten
  // where the call stands, and the checks written after it see the new one.
  // `z.string().trim().min(1)` rejects "  "; its JSON Schema says minLength 1
  // and accepts it. With nothing checked after it the verdict is the same,
  // and the rewrite is carried like a transform so `validate(data).data` is
  // what zod's parse gives.
  let rewritten = false
  for (const c of def.checks || []) {
    const cd = c && c._zod && c._zod.def ? c._zod.def : null
    if (cd && cd.check === 'overwrite') {
      const text = typeof cd.tx === 'function' ? cd.tx.toString() : ''
      const outside = text ? closesOver(text) : ['(no function)']
      if (!placed) out.push(`${at}: a rewrite of the value (trim, toLowerCase, normalize) inside a union or record, which a page cannot place`)
      else if (outside.length) out.push(`${at}: a rewrite of the value that closes over ${outside.join(', ')}`)
      else if (refines !== null) refines.push({ at, tokens: tokens.slice(), kind: 't', text, guard: TYPE_GUARD[def.type] || '' })
      rewritten = true
      continue
    }
    if (rewritten && cd && cd.check !== 'custom') { out.push(`${at}: ${cd.check} after a rewrite of the value (trim, toLowerCase, normalize), which the page would check on the value as it came`); continue }
    refineCheck(c, at, out, refines, tokens, placed, TYPE_GUARD[def.type] || '')
  }
  exactChecks(schema, def, at, out, refines, tokens, placed)
  if (def.type === 'transform') out.push(`${at}: transform`)
  if (def.type === 'pipe') {
    // A preprocess runs its function before the schema, which the compiled
    // check cannot; a pipe into a second schema checks what the input
    // schema does not carry. Neither has a form a page can carry.
    const inner = def.in && def.in._zod ? def.in._zod.def.type : '?'
    if (inner === 'transform') { out.push(`${at}: preprocess`); unrepresentable(def.out, at, out, seen); return out }
    // A pipe into a second schema: the in side's ops, then the second
    // schema as a compiled check of its own on the value as it stands, then
    // the second schema's refines and transforms, all at this place. The
    // check is written beside the main one and compiled away like it.
    if (!placed) { out.push(`${at}: pipe inside a union or record, which a page cannot place`); return out }
    unrepresentable(def.in, at, out, seen, refines, tokens, placed)
    if (refines !== null) refines.push({ at, tokens: tokens.slice(), kind: 'c', schema: def.out, guard: '' })
    unrepresentable(def.out, at, out, seen, refines, tokens, placed)
    // The checks written after the pipe hang on the pipe node itself.
    for (const c of def.checks || []) refineCheck(c, at, out, refines, tokens, placed, '')
    return out
  }
  if (def.type === 'custom') out.push(`${at}: custom`)
  const go = (sub, label, tok, ok) => unrepresentable(sub, label, out, seen, refines, tok === undefined ? tokens : [...tokens, tok], placed && ok)
  if (def.shape) for (const k of Object.keys(def.shape)) go(def.shape[k], `${at}.${k}`, k, true)
  if (def.element) go(def.element, `${at}[]`, null, true)
  if (def.innerType) go(def.innerType, at, undefined, true)
  if (def.options) def.options.forEach((o, i) => go(o, `${at}|${i}`, undefined, false))
  if (def.items) def.items.forEach((o, i) => go(o, `${at}[${i}]`, undefined, false))
  if (def.rest) go(def.rest, `${at}[...]`, undefined, false)
  if (def.keyType) go(def.keyType, `${at}{key}`, undefined, false)
  if (def.valueType) go(def.valueType, `${at}{}`, undefined, false)
  if (def.catchall) go(def.catchall, `${at}{*}`, undefined, false)
  if (def.left) go(def.left, `${at}&0`, undefined, false)
  if (def.right) go(def.right, `${at}&1`, undefined, false)
  if (def.type === 'lazy' && typeof def.getter === 'function') { try { go(def.getter(), at, undefined, false) } catch {} }
  return out
}

// zod as the module resolves it, so the conversion is the project's own zod.
async function loadZod(fromFile) {
  const m = await loadFrom(fromFile, 'zod', 'zod 4, for z.toJSONSchema')
  const z = m.z ?? m.default ?? m
  if (typeof z.toJSONSchema !== 'function') throw new Error(`unplugin-ata: zod: ${fromFile} resolves a zod without toJSONSchema; zod 4 is needed`)
  return z
}

// valibot: a schema's pipe lists its actions in order. A `check` and a
// `transform` whose function reads only its parameter are carried as ops;
// a validation written after a transform is refused, since the converter
// writes every validation into the input schema; `rawCheck`, `rawTransform`
// and `checkItems` take a context or an index and are refused.
const VALIBOT_GUARD = { string: 's', number: 'n', object: 'o', strict_object: 'o', loose_object: 'o', object_with_rest: 'o', array: 'a', boolean: 'b' }
function walkValibot(schema, at, out, seen, refines, tokens, placed) {
  if (schema === null || typeof schema !== 'object' || seen.has(schema)) return out
  seen.add(schema)
  const go = (sub, label, tok, ok) => walkValibot(sub, label, out, seen, refines, tok === undefined ? tokens : [...tokens, tok], placed && ok)
  if (Array.isArray(schema.pipe)) {
    let transformed = false
    for (const item of schema.pipe) {
      if (item.kind === 'schema') { go(item, at, undefined, true); continue }
      if (item.kind === 'validation' && item.type === 'check') {
        if (transformed) { out.push(`${at}: check after a transform, which the input schema cannot order`); continue }
        if (!placed) { out.push(`${at}: check inside a union or record, which a page cannot place`); continue }
        if (typeof item.message === 'function') { out.push(`${at}: check with a message that is a function`); continue }
        const text = typeof item.requirement === 'function' ? item.requirement.toString() : ''
        const outside = text ? closesOver(text) : ['(no function)']
        if (outside.length) { out.push(`${at}: check closes over ${outside.join(', ')}`); continue }
        if (refines !== null) refines.push({ at, tokens: tokens.slice(), kind: 'r', text, message: typeof item.message === 'string' ? item.message : undefined, extra: [], guard: VALIBOT_GUARD[schema.type] || '' })
        continue
      }
      if (item.kind === 'transformation' && item.type === 'transform') {
        if (!placed) { out.push(`${at}: transform inside a union or record, which a page cannot place`); continue }
        const text = typeof item.operation === 'function' ? item.operation.toString() : ''
        const outside = text ? closesOver(text) : ['(no function)']
        if (outside.length) { out.push(`${at}: transform closes over ${outside.join(', ')}`); continue }
        if (refines !== null) refines.push({ at, tokens: tokens.slice(), kind: 't', text, guard: VALIBOT_GUARD[schema.type] || '' })
        transformed = true
        continue
      }
      if (item.kind === 'validation') { if (transformed) out.push(`${at}: ${item.type} after a transform, which the input schema cannot order`); continue }
      out.push(`${at}: ${item.type}`)
    }
    return out
  }
  if (schema.type === 'custom') out.push(`${at}: custom`)
  if (schema.entries) for (const k of Object.keys(schema.entries)) go(schema.entries[k], `${at}.${k}`, k, true)
  if (schema.rest) go(schema.rest, `${at}{}`, undefined, false)
  if (schema.item) go(schema.item, `${at}[]`, null, true)
  if (schema.wrapped) go(schema.wrapped, at, undefined, true)
  if (schema.options) schema.options.forEach((o, i) => go(o, `${at}|${i}`, undefined, false))
  if (schema.items) schema.items.forEach((o, i) => go(o, `${at}[${i}]`, undefined, false))
  if (schema.key) go(schema.key, `${at}{key}`, undefined, false)
  if (schema.value) go(schema.value, `${at}{}`, undefined, false)
  if (schema.type === 'lazy' && typeof schema.getter === 'function') { try { go(schema.getter(undefined), at, undefined, false) } catch {} }
  return out
}

// TypeBox: the schema is JSON Schema as written; what its runtime would do
// beyond that (a kind outside the standard set, a Transform, a registered
// format, a reference out of the document) has no form a page can carry.
const TYPEBOX_KINDS = new Set(['Object', 'String', 'Number', 'Integer', 'Boolean', 'Array', 'Tuple', 'Union', 'Intersect', 'Literal', 'Null', 'Record', 'Any', 'Unknown', 'Not', 'Ref', 'Recursive', 'This', 'Unsafe', 'TemplateLiteral', 'Never'])
function walkTypeBox(schema, at, out, seen, rootId) {
  if (schema === null || typeof schema !== 'object' || seen.has(schema)) return out
  seen.add(schema)
  if (Array.isArray(schema)) { schema.forEach((x, i) => walkTypeBox(x, `${at}[${i}]`, out, seen, rootId)); return out }
  const kind = schema[KIND]
  if (typeof kind === 'string' && !TYPEBOX_KINDS.has(kind)) out.push(`${at}: kind ${kind}`)
  if (schema[TRANSFORM] !== undefined) out.push(`${at}: Transform`)
  if (typeof schema.format === 'string' && !SPEC_FORMATS.has(schema.format)) out.push(`${at}: format ${schema.format}, which a page would not check`)
  if (typeof schema.$ref === 'string' && !schema.$ref.startsWith('#') && schema.$ref !== rootId) out.push(`${at}: $ref ${schema.$ref}`)
  for (const k of Object.keys(schema)) { const v = schema[k]; if (v !== null && typeof v === 'object') walkTypeBox(v, k === 'properties' || k === 'patternProperties' ? at : `${at}.${k}`, out, seen, rootId) }
  return out
}

const ADAPTERS = [
  {
    vendor: 'zod', detect: isZodSchema, types: "import type { z } from 'zod'",
    typeExpr: (name, spec) => `z.input<typeof import(${JSON.stringify(spec)}).${name}>`,
    load: loadZod,
    accepts: async () => (schema, doc) => schema.safeParse(doc).success,
    walk: (schema, out, refines) => unrepresentable(schema, '$', out, new Set(), refines),
    convert: (z, schema) => patternOnly(dropSchema(z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input', unrepresentable: 'throw', override: inUnits }))),
  },
  {
    vendor: 'valibot', detect: isValibotSchema, types: "import type { InferInput } from 'valibot'",
    typeExpr: (name, spec) => `InferInput<typeof import(${JSON.stringify(spec)}).${name}>`,
    load: (file) => loadFrom(file, '@valibot/to-json-schema', 'the official converter, for toJsonSchema'),
    accepts: async (file) => { const m = await loadFrom(file, 'valibot', 'for the check against the compiled validators'); const safeParse = m.safeParse ?? m.default.safeParse; return (schema, doc) => safeParse(schema, doc).success },
    walk: (schema, out, refines) => walkValibot(schema, '$', out, new Set(), refines, [], true),
    convert: (m, schema) => {
      const toJsonSchema = m.toJsonSchema ?? (m.default && m.default.toJsonSchema)
      // A carried check or transform converts to nothing; anything else the
      // converter cannot carry throws, as the walk has already said.
      return patternOnly(dropSchema(toJsonSchema(schema, { typeMode: 'input', errorMode: 'throw', overrideAction: ({ valibotAction, jsonSchema }) => (valibotAction.type === 'check' || valibotAction.type === 'transform') ? {} : valibotUnits(valibotAction, jsonSchema) })))
    },
  },
  {
    vendor: 'typebox', detect: isTypeBoxSchema, types: "import type { Static } from '@sinclair/typebox'",
    typeExpr: (name, spec) => `Static<typeof import(${JSON.stringify(spec)}).${name}>`,
    load: async () => null,
    accepts: async (file) => { const m = await loadFrom(file, '@sinclair/typebox/value', 'for the check against the compiled validators'); const Value = m.Value ?? m.default.Value; return (schema, doc) => Value.Check(schema, doc) },
    walk: (schema, out) => walkTypeBox(schema, '$', out, new Set(), typeof schema.$id === 'string' ? schema.$id : null),
    convert: (_, schema) => literalUnions(dropSchema(JSON.parse(JSON.stringify(typeBoxUnits(schema))))),
  },
]

// Type.Union of literals is written as anyOf of constants; the same verdict
// as an enum, which a page checks with one lookup and no branch kernels
// (2.8 KB to 1.1 KB gzipped on an event schema with one such union).
function literalUnions(node) {
  if (node === null || typeof node !== 'object') return node
  if (Array.isArray(node)) { node.forEach(literalUnions); return node }
  if (Array.isArray(node.anyOf) && node.anyOf.length && node.anyOf.every((b) => b && typeof b === 'object' && 'const' in b && Object.keys(b).every((k) => k === 'const' || k === 'type'))) {
    const values = node.anyOf.map((b) => b.const)
    if (values.every((x) => x === null || typeof x !== 'object')) { delete node.anyOf; node.enum = values }
  }
  for (const k of Object.keys(node)) literalUnions(node[k])
  return node
}
function dropSchema(json) { if (json && typeof json === 'object') delete json.$schema; return json }

// The module and its types for one zod module's exports. `typeImport` is
// the specifier the declarations import the zod module by, for a
// TypeScript source: the page's type is then zod's own input type,
// `z.input<typeof import('./widget.js').widgetEvent>`, the type the author
// already has as `z.infer`. A JavaScript source gives no type that way, so
// its type is written from the schema.
// The refines a module carries, run on the value at their place after the
// compiled check passed, as zod runs a node's refinements after its own
// checks: the verdict is zod's. In an error list a refine's error appears
// only once the schema's own checks pass, where zod lists both at once.
const REFINE_RUNTIME = `const seg = (k) => String(k).replace(/~/g, '~0').replace(/\\//g, '~1')
const guard = { s: (v) => typeof v === 'string', n: (v) => typeof v === 'number', o: (v) => v !== null && typeof v === 'object' && !Array.isArray(v), a: Array.isArray, b: (v) => typeof v === 'boolean' }
function walkTo(data, tokens, i, at, cb, set) {
  if (i === tokens.length) { cb(data, at, set); return }
  const t = tokens[i]
  if (t === null) { if (Array.isArray(data)) for (let j = 0; j < data.length; j++) walkTo(data[j], tokens, i + 1, at + '/' + j, cb, (nv) => { data[j] = nv }) }
  else if (data !== null && typeof data === 'object' && !Array.isArray(data) && Object.prototype.hasOwnProperty.call(data, t) && data[t] !== undefined) walkTo(data[t], tokens, i + 1, at + '/' + seg(t), cb, (nv) => { data[t] = nv })
}
// ops at one place, in order: ['t', fn] transforms the value, ['r', fn,
// message, extra] checks it. With a setter, a transformed value is written
// back, as a filled default is; without one it only flows into later ops.
// A check that failed stops the transforms and pipes after it, as zod does.
function runOps(v, at, ops, g, errors, set, tokens) {
  if (g && !guard[g](v)) return
  const had = errors ? errors.length : 0
  for (const op of ops) {
    if (op[0] !== 'r' && errors && errors.length > had) return
    if (op[0] === 't') { v = op[1](v); if (set) set(v); continue }
    if (op[0] === 'c') {
      if (!errors) { if (!op[1](v)) return false; continue }
      const r = op[2](v)
      if (!r.valid) for (const e of r.errors) errors.push({ ...e, instancePath: at + e.instancePath })
      continue
    }
    if (!op[1](v) && errors) errors.push({ keyword: 'refine', instancePath: at + op[3].map((p) => '/' + seg(p)).join(''), schemaPath: '#' + tokens.map((t) => t === null ? '/items' : '/properties/' + seg(t)).join('') + '/refine', params: {}, message: op[2] })
    else if (!op[1](v)) return false
  }
  return true
}
function refined(r, data, places) {
  if (!r.valid) return r
  const errors = []
  const box = { d: data }
  for (const [tokens, g, ops] of places) walkTo(box, ['d', ...tokens], 0, '', (v, at, set) => runOps(v, at.slice(2), ops, g, errors, set, tokens))
  return errors.length ? { valid: false, errors } : (box.d === data ? r : { valid: true, data: box.d, errors: r.errors })
}
function refinesOk(data, places) {
  for (const [tokens, g, ops] of places) { let ok = true; walkTo(data, tokens, 0, '', (v, at) => { if (ok && runOps(v, at, ops, g, null, null, tokens) === false) ok = false }); if (!ok) return false }
  return true
}
`

export function render(schemas, validatorOptions, toTypeScript, source, typeImport = null, refines = {}, vendors = {}) {
  const opts = validatorOptions && Object.keys(validatorOptions).length ? ', ' + JSON.stringify(validatorOptions) : ''
  const anyRefine = Object.values(refines).some((l) => l && l.length)
  let js = `// Generated by @ata-project/unplugin from ${source}. Do not edit.\n// One validator per exported zod schema (the input schema); a page's build compiles each.${anyRefine ? '\n// Refinements are written in and run after the compiled check, on the value at their place.' : ''}\nimport { Validator } from 'ata-validator'\n\n${anyRefine ? REFINE_RUNTIME + '\n' : ''}`
  const used = typeImport ? [...new Set(Object.keys(schemas).map((n) => (vendors[n] || ADAPTERS[0]).types))] : []
  let dts = `// Generated by @ata-project/unplugin from ${source}. Do not edit.\n${used.map((l) => l + '\n').join('')}export interface ValidationError { keyword: string; instancePath: string; schemaPath: string; params: Record<string, unknown>; message: string; [field: string]: unknown }\nexport type Result<T> = { valid: true; data: T; errors: readonly never[] } | { valid: false; errors: ValidationError[] }\n\n`
  const taken = new Set()
  Object.keys(schemas).forEach((name, i) => {
    const ns = pascal(name)
    if (taken.has(ns)) throw new Error(`unplugin-ata: zod: two exports of ${source} would both be typed as ${ns}`)
    taken.add(ns)
    const text = JSON.stringify(schemas[name])
    const lit = text.includes('"__proto__"') ? `JSON.parse(${JSON.stringify(text)})` : text
    const rl = refines[name] || []
    if (rl.length) {
      // The ops of one place together, in the order the walk found them.
      const places = []
      let checks = ''; let c = 0
      for (const r of rl) {
        const key = JSON.stringify(r.tokens)
        let p = places.find((x) => x.key === key)
        if (!p) { p = { key, tokens: r.tokens, guard: r.guard, ops: [] }; places.push(p) }
        if (r.kind === 'c') {
          const t = JSON.stringify(r.json); const l = t.includes('"__proto__"') ? `JSON.parse(${JSON.stringify(t)})` : t
          checks += `const v${i}_${c} = new Validator(${l}${opts})\n`
          // Member calls only, so the build compiles this check away too.
          p.ops.push(`['c', (v) => v${i}_${c}.isValidObject(v), (v) => v${i}_${c}.validate(v)]`); c++
        } else p.ops.push(r.kind === 't' ? `['t', ${r.text}]` : `['r', ${r.text}, ${JSON.stringify(r.message === undefined ? 'Invalid input' : r.message)}, ${JSON.stringify(r.extra)}]`)
      }
      const list = places.map((p) => `[${JSON.stringify(p.tokens)}, ${JSON.stringify(p.guard)}, [${p.ops.join(', ')}]]`).join(',\n  ')
      js += `const v${i} = new Validator(${lit}${opts})\n${checks}const r${i} = [\n  ${list}\n]\nexport const ${name} = { validate: (data) => refined(v${i}.validate(data), data, r${i}), isValidObject: (data) => v${i}.isValidObject(data) && refinesOk(data, r${i}) }\n`
    } else {
      js += `const v${i} = new Validator(${lit}${opts})\nexport const ${name} = { validate: (data) => v${i}.validate(data), isValidObject: (data) => v${i}.isValidObject(data) }\n`
    }
    if (typeImport) {
      dts += `export type ${ns}Input = ${(vendors[name] || ADAPTERS[0]).typeExpr(name, typeImport)}\nexport declare const ${name}: { validate(data: unknown): Result<${ns}Input>; isValidObject(data: unknown): data is ${ns}Input }\n\n`
      return
    }
    let types = 'export type Body = unknown'
    if (toTypeScript) {
      const t = toTypeScript(schemas[name], { name: 'Body' })
      const a = t.search(/^export (type|interface) /m); const b = t.indexOf('export interface ValidationError')
      if (a !== -1 && b > a) types = t.slice(a, b).trim()
    }
    dts += `export declare namespace ${ns} {\n${types.replace(/^/gm, '  ')}\n}\nexport type ${ns}Input = ${ns}.Body\nexport declare const ${name}: { validate(data: unknown): Result<${ns}Input>; isValidObject(data: unknown): data is ${ns}Input }\n\n`
  })
  return { js, dts }
}

// The JSON Schemas of one module's zod exports, or a thrown error naming
// what cannot be carried.
export async function schemasOf(file, mod, entry, log, refinesOut = null, vendorsOut = null, droppedOut = null) {
  const picked = Object.keys(mod).map((k) => [k, ADAPTERS.find((a) => a.detect(mod[k]))]).filter(([, a]) => a)
  const only = entry.vendor ? picked.filter(([, a]) => a.vendor === entry.vendor) : picked
  if (!only.length) throw new Error(`unplugin-ata: zod: ${file} exports no ${entry.vendor || 'zod, valibot or TypeBox'} schema`)
  const libs = new Map()
  const out = {}
  for (const [name, adapter] of only) {
    const schema = mod[name]
    if (!libs.has(adapter.vendor)) libs.set(adapter.vendor, await adapter.load(file))
    const z = libs.get(adapter.vendor)
    const carried = []
    const dropped = adapter.walk(schema, [], carried)
    if (refinesOut !== null) refinesOut[name] = carried
    if (vendorsOut !== null) vendorsOut[name] = adapter
    if (dropped.hard && dropped.hard.length) {
      throw new Error(`unplugin-ata: ${adapter.vendor}: ${path.basename(file)} export ${name}: ${dropped.hard.join(', ')}. The JSON Schema would check these with another meaning than ${adapter.vendor} does, so a page would not answer as the schema does; dropRefinements does not take them out. Write the rule another way (a pattern with the u flag, a refine), or keep the schema out of this option.`)
    }
    if (dropped.length) {
      if (!entry.dropRefinements) {
        throw new Error(`unplugin-ata: ${adapter.vendor}: ${path.basename(file)} export ${name}: ${dropped.join(', ')}. The conversion drops these without a word, and a page would then not answer as the ${adapter.vendor} schema does. Write the rule as a JSON Schema constraint (pattern, minimum, enum), move a transform after validation, or set dropRefinements: true to take them out knowingly.`)
      }
      if (log) log.warn(`unplugin-ata: ${adapter.vendor}: ${path.basename(file)} export ${name}: dropped ${dropped.join(', ')} (dropRefinements)`)
      if (droppedOut !== null) droppedOut.add(name)
    }
    const convert = (s) => {
      try { return adapter.convert(z, s) } catch (e) {
        throw new Error(`unplugin-ata: ${adapter.vendor}: ${path.basename(file)} export ${name}: ${e && e.message ? e.message : e}`)
      }
    }
    out[name] = convert(schema)
    for (const r of carried) if (r.drop) { dropAt(out[name], r.tokens, r.drop); delete r.drop }
    // The second schema of each pipe, as JSON for a check of its own.
    for (const op of carried) if (op.kind === 'c') { op.json = convert(op.schema); delete op.schema }
  }
  return out
}

// zod's regex is its verdict: where it stands beside a format name, the
// name goes, so the page checks what zod checks and nothing else.
function patternOnly(node) {
  if (node === null || typeof node !== 'object') return node
  if (Array.isArray(node)) { node.forEach(patternOnly); return node }
  if (typeof node.pattern === 'string' && typeof node.format === 'string') delete node.format
  for (const k of Object.keys(node)) patternOnly(node[k])
  return node
}

// A document, and it again with each of its texts written in emoji: as many
// characters, and as many code units. The documents are made from the JSON
// Schema, which counts characters, and a library may count units.
function withEmoji(doc) {
  const out = [doc]
  const visit = (v, put) => {
    if (typeof v === 'string') { if (v.length > 0 && v.length <= 256) for (const n of new Set([v.length, Math.ceil(v.length / 2)])) out.push(put('\u{1f600}'.repeat(n))) }
    else if (Array.isArray(v)) v.slice(0, 2).forEach((x, i) => visit(x, (y) => put(v.map((z, k) => k === i ? y : z))))
    else if (v !== null && typeof v === 'object') for (const k of Object.keys(v)) if (k !== '__proto__') visit(v[k], (y) => put({ ...v, [k]: y }))
  }
  visit(doc, (y) => y)
  return out
}

// The written validators held against the library they were made from: for
// each export, documents made from its JSON Schema (valid ones, ones with a
// rule broken, the two sides of every bound) are given to the library's own
// check and to the validator in `text`, and the two verdicts are compared.
// The conversion to JSON Schema and the compilation both sit between a zod
// schema and what a page runs, and a difference in either is a page that
// accepts what the schema rejects, or refuses what it takes. `text` is
// loaded from a file beside the module, so it resolves what the written file
// will. An export whose refinements were dropped knowingly is not compared.
export async function agreement(file, base, text, mod, schemas, vendors, dropped, generate, count) {
  const tmp = path.join(path.dirname(base), `.${path.basename(base)}.validators.verify-${process.pid}.mjs`)
  const fs = await import('node:fs/promises')
  const report = { exports: 0, documents: 0, skipped: [], disagreements: [] }
  await fs.writeFile(tmp, text)
  try {
    const written = await import(pathToFileURL(tmp).href + '?t=' + Date.now() + Math.random())
    const checks = new Map()
    for (const name of Object.keys(schemas)) {
      if (dropped.has(name)) { report.skipped.push(`${name}: refinements dropped`); continue }
      const adapter = vendors[name]
      if (!checks.has(adapter.vendor)) checks.set(adapter.vendor, await adapter.accepts(file))
      const source = checks.get(adapter.vendor)
      const copy = (d) => d === undefined ? d : JSON.parse(JSON.stringify(d))
      const compiled = (d) => written[name].isValidObject(copy(d)) === true
      let docs
      try { docs = generate(schemas[name], count, 1, compiled).filter((d) => d !== undefined) } catch (e) { report.skipped.push(`${name}: ${e.message}`); continue }
      report.exports++
      let shown = 0
      for (const d of docs.flatMap(withEmoji)) {
        let want
        try { want = source(mod[name], copy(d)) === true } catch (e) { report.skipped.push(`${name}: ${adapter.vendor} threw on a document (${e && e.message ? String(e.message).slice(0, 80) : e})`); break }
        const got = compiled(d)
        report.documents++
        if (got !== want && shown++ < 3) report.disagreements.push({ name, vendor: adapter.vendor, document: JSON.stringify(d).slice(0, 300), source: want, compiled: got })
      }
    }
  } finally { await fs.rm(tmp, { force: true }) }
  return report
}

// Write the validators for every module the option names. `resolveFiles`
// expands the globs; `importModule` loads a module's namespace (jiti for
// TypeScript). Returns the files written and the exports found.
export async function compileZod(option, root, write, resolveFiles, importModule, log, fresh = false, precompile = null, verify = null) {
  let toTypeScript = null
  try { const m = await import('ata-validator'); toTypeScript = (m.default ?? m).toTypeScript } catch {}
  const out = []
  for (const entry of entries(option)) {
    const files = await resolveFiles(entry.files, root)
    for (const file of files) {
      if (/\.validators\.(mjs|d\.mts)$/.test(file)) continue
      const abs = path.resolve(root, file)
      const mod = await importModule(abs, fresh)
      const refines = {}; const vendors = {}; const droppedNames = new Set()
      const schemas = await schemasOf(abs, mod, entry, log, refines, vendors, droppedNames)
      const vo = entry.validatorOptions || {}
      const opts = {}
      if (vo.richErrors !== true) opts.richErrors = false
      if (vo.useDefaults !== undefined) opts.useDefaults = !!vo.useDefaults
      const ext = path.extname(abs)
      const base = abs.slice(0, abs.length - ext.length)
      // TypeScript resolves './widget.js' to widget.ts under both the bundler
      // and the nodenext resolution; a .mts source is imported as .mjs.
      const typeImport = ext === '.ts' || ext === '.tsx' ? './' + path.basename(base) + '.js' : ext === '.mts' ? './' + path.basename(base) + '.mjs' : null
      const { js, dts } = render(schemas, opts, toTypeScript, path.basename(abs), typeImport, refines, vendors)
      // `precompile` (the programmatic compile(), which no bundler follows):
      // the file is written with its validators already compiled, as a
      // page's build would leave them. Written as `new Validator(schema)`
      // it is small only where a build with the plugin compiles each call;
      // imported by a build without it, every validator pulls the runtime
      // compiler into the bundle (487 KB parsed in one fragment that did).
      // A file the build cannot compile whole is written as before, and
      // said so.
      let text = js
      if (precompile !== null) {
        const kept = []
        const done = precompile(js, base + '.validators.mjs', kept)
        if (done && kept.length === 0) {
          const head = js.slice(0, js.indexOf('\n') + 1)
          const body = done.replace(head, '').replace(/^\/\/ One validator per exported [^\n]*\n/m, '')
          text = head + '// Compiled at build time: each export is its schema written out as checks. No validator runtime is imported.\n' + body
        }
        else if (log && log.warn) log.warn(`[unplugin-ata] ${path.basename(base)}.validators.mjs keeps ${kept.length || 'its'} validator(s) on the runtime: ${kept.map((k) => k.reason).join('; ') || 'nothing was replaced'}`)
      }
      // Before anything is written: a file that disagrees with its source
      // is not left on disk.
      let verified = null
      if (verify !== null) {
        verified = await agreement(abs, base, text, mod, schemas, vendors, droppedNames, verify.generate, verify.count)
        if (verified.disagreements.length) {
          const lines = verified.disagreements.map((d) => `  ${d.name}: ${d.vendor} ${d.source ? 'accepts' : 'rejects'}, the written validator ${d.compiled ? 'accepts' : 'rejects'}: ${d.document}`)
          throw new Error(`unplugin-ata: ${path.basename(abs)}: the validators written for this module do not answer as its schemas do, so nothing was written for it.\n${lines.join('\n')}\nThis is a defect in the conversion or in the compiler: please report it with the schema. \`verify: false\` writes the file without the check.`)
        }
      }
      const changed = (await write(base + '.validators.mjs', text)) | (await write(base + '.validators.d.mts', dts))
      out.push({ file: abs, module: base + '.validators.mjs', exports: Object.keys(schemas), changed: !!changed, compiled: text !== js, verified })
    }
  }
  return out
}
