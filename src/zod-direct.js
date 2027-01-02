// A form of plain fields, written as one function per field that says what
// zod says of it: no compiled module, no error list, no table of messages.
// Each function gives [code, message] for the first thing zod reports, which
// is all react-hook-form reads in its default settings (criteriaMode
// 'firstError', no native validation). So it is written only where the call
// stands in a useForm({ ... }) the build reads whole and that sets neither
// (usesDefaults); any other call keeps the form src/zod-resolver.js writes.
//
// The plan (planZod) says what each field checks and zod's messages for it.
// What is written here is then run, as it is written, beside zod itself and
// the application's own @hookform/resolvers, on the documents the plan was
// held to zod with (holdDirect). Any difference, and the form is not used.
import { createRequire } from 'node:module'
import { copyOf, fnText, show } from './zod-resolver.js'
import { closesOver } from './zod.js'

const lit = (v) => JSON.stringify(v).replace(/[\u2028\u2029]/g, (c) => c === '\u2028' ? '\\u2028' : '\\u2029')

// zod's email pattern, which a regular expression of the platform runs in
// time that grows with the text alone: it is anchored, the character that
// ends each repeated group is not one the group holds, and `@` is in no class
// before it, so a text can be split in one way. The linear check of
// ata-validator does not prove that and compiles the pattern to a table.
const LINEAR = new Set(["^(?:[A-Za-z0-9_'+\\-]+\\.)*[A-Za-z0-9_'+\\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$"])
// Whether ata's own module would run a pattern as a regular expression of the
// platform, or as a plain loop: one it takes a kernel for (a table, its own
// engine) is one a text can be written against, and the form stays with ata.
const onPlatform = (source, ir) => {
  if (LINEAR.has(source)) return true
  try { const text = ir.specialize({ type: 'string', pattern: source }, { richErrors: false }); return !/^import /m.test(text) && /new RegExp\(|charCodeAt\(/.test(text) } catch { return false }
}

// As src/zod-resolver-rt.js numbers them: trim, toLowerCase, toUpperCase. 3 is
// z.coerce.number().
const OPS = ['.trim()', '.toLowerCase()', '.toUpperCase()']

const test = ([kw, n], ir) => {
  if (kw === 'format') {
    const d = n
    if (d.format === 'starts_with' && typeof d.prefix === 'string') return `v.startsWith(${lit(d.prefix)})`
    if (d.format === 'ends_with' && typeof d.suffix === 'string') return `v.endsWith(${lit(d.suffix)})`
    if (d.format === 'includes' && typeof d.includes === 'string' && d.position === undefined) return `v.includes(${lit(d.includes)})`
    return onPlatform(d.pattern.source, ir) ? `/${d.pattern.source}/${d.pattern.flags}.test(v)` : null
  }
  if (kw === 'minLength') return `[...v].length>=${n}`
  if (kw === 'maxLength') return `[...v].length<=${n}`
  if (kw === 'minUnits') return `v.length>=${n}`
  if (kw === 'maxUnits') return `v.length<=${n}`
  const op = { minimum: '>=', maximum: '<=', exclusiveMinimum: '>', exclusiveMaximum: '<' }[kw]
  return op && !Object.is(n, -0) ? `v${op}${n}` : null
}

// A name react-hook-form reads as one name and every object lacks.
const plainName = (k) => /^[A-Za-z_$][\w$]*$/.test(k) && !(k in Object.prototype)

// The fields of the form as text, and whether a wrong type is named in it;
// null where the form has anything else in it. `ir` is ata-validator/ir.
export function directFields (plan, ir) {
  const { json, table, paths, notes } = plan
  if (plan.strict || json.type !== 'object' || !json.properties) return null
  const root = paths['']; const top = table['#/type']
  if (Object.keys(root).some((k) => !['o', 'u', 'k'].includes(k)) || top.t.x !== 'object' || root.u[1] !== 'Invalid input: expected object, received undefined') return null
  const fields = []
  // The refines of the form itself, [function, field, message], and those of
  // each field, which stand among its checks in zod's order. One that reports
  // its own issues, stops the rest, reads zod or is a transform is not written.
  const own = new Map(); const whole = []; const named = [...root.k]
  for (const [at, rank, fn, message, path, stops, code] of plan.refines || []) {
    const f = plan.fns[fn]; const name = at.slice(1); const on = typeof path === 'string' ? path.slice(1) : null
    if (on === null || stops || code !== undefined || f.given !== undefined || f.page || closesOver(String(f)).length) return null
    const said = message === null ? 'Invalid input' : message
    if (at === '') { if (on && !plainName(on)) return null; named.push(on); whole.push(`[${fnText(f)},${lit(on)},${lit(said)}]`) } else if (on || !paths[at]) return null
    else own.set(name, [...own.get(name) || [], [rank, f, 'custom', said]])
  }
  for (const k of root.k) {
    const at = paths['/' + k]; const note = notes.get('/' + k); const values = json.properties[k].enum; const asks = own.get(k) || []
    if (!plainName(k) || !at || Object.keys(at).some((x) => !['o', 'u', 'q', 'n', 'w', 'x'].includes(x))) return null
    const issue = (code, message) => `[${lit(code)},${lit(message)}]`
    const entry = table[`#/properties/${k}/type`]; let text; let missing
    if (note.type === 'enum' || note.type === 'literal') {
      const e = table[`#/properties/${k}/enum`]
      if (asks.length) return null
      text = `${values.map((x) => `v!==${lit(x)}`).join('&&')}?${issue(e[1], e[2])}:0`; missing = issue(e[1], e[2])
    } else if (note.type === 'string' || note.type === 'number' || note.type === 'boolean') {
      const is = note.type === 'number' ? 'Number.isFinite(v)' : `typeof v=='${note.type}'`
      const wrong = entry.t.m !== undefined ? issue('invalid_type', entry.t.m) : `__ataZWrong('${entry.t.x}',v)`
      missing = entry.t.m !== undefined ? wrong : issue('invalid_type', `Invalid input: expected ${entry.t.x}, received undefined`)
      const steps = note.seen.map(([as, value, e]) => [e[0], Array.isArray(as) ? test(as, ir) : test([as, value], ir), e[1], e[2]])
      if (entry.i) steps.unshift([entry.i[0], 'Number.isInteger(v)', entry.i[1], entry.i[2]])
      if (steps.some((x) => x[1] === null)) return null
      asks.forEach((a, n) => steps.push([a[0], `r[${n}]`, a[2], a[3]]))
      steps.sort((a, b) => a[0] - b[0])
      // What zod rewrites before its checks, and what it rewrites in the value
      // it hands back alone: the field's function writes both into the answer.
      const set = (ops) => `o.${k}=v${ops.map((op) => OPS[op]).join('')}`
      if ([...(at.w || []), ...(at.x || [])].some((op) => op !== 3 && !OPS[op])) return null
      const coerced = !!at.w && at.w.includes(3)
      // What is done before a step: the rewrites before the first, and every
      // refine before the first it could follow, since zod asks each of them
      // of a value of the right type whatever its other checks say.
      const before = [at.w && !coerced ? `o.${k}=v=v${at.w.map((op) => OPS[op]).join('')}` : '']
      if (asks.length) {
        if (entry.i && steps[0][1] !== 'Number.isInteger(v)') return null
        const from = entry.i ? 1 : 0
        before[from] = [before[from], `r=[${asks.map((a) => `${fnText(a[1])}(v)`).join(',')}]`].filter(Boolean).join(',')
      }
      // An int check after another leaves what stops a refine of the form unsaid.
      if (whole.length && entry.i && steps[0][1] !== 'Number.isInteger(v)') return null
      const last = at.x ? `(${set(at.x)},0)` : '0'
      text = `${coerced ? `(o.${k}=v=__ataZNumber(v),!(${is}))` : `!(${is})`}?${wrong}:${steps.map(([, yes, code, message], n) => `${before[n] ? `(${before[n]},!(${yes}))` : `!(${yes})`}?${issue(code, message)}:`).join('')}${steps.length || !before[0] ? last : `(${before[0]},${last})`}`
      // A missing value is a number zod was handed: NaN.
      if (coerced && entry.t.m === undefined) missing = issue('invalid_type', `Invalid input: expected ${entry.t.x}, received NaN`)
    } else return null
    // What zod takes for a missing value, and for null.
    const free = [at.q && 'v===void 0', at.n && !values && 'v===null'].filter(Boolean)
    if (at.u && issue(...at.u) !== missing) free.unshift(null)
    fields.push(`${lit(k)}:(v${asks.length ? ',o,r' : at.w || at.x ? ',o' : ''})=>${free[0] === null ? `v===void 0?${issue(...at.u)}:` : ''}${free.filter(Boolean).length ? `${free.filter(Boolean).join('||')}?0:` : ''}${text}`)
  }
  return fields.length ? { text: `{${fields.join(',')}}${whole.length ? `,[${whole.join(',')}]` : ''}`, keys: root.k, named, whole: whole.length > 0 } : null
}

// Written once in a file with such a form. An error is made as the resolver
// and toNestErrors make it: message, type and the field's element.
export const directRuntime = ({ sorts, coerces, whole }) => `${coerces ? '// What Number() throws on is left as it came, and refused.\nconst __ataZNumber = (v) => { try { return Number(v) } catch { return v } }\n' : ''}const __ataZWrong = (x, v, t = typeof v) => ['invalid_type', \`Invalid input: expected \${x}, received \${t == 'number' && !isFinite(v) ? '' + v : t != 'object' ? t : v === null ? 'null' : Array.isArray(v) ? 'array' : Object.getPrototypeOf(v) !== Object.prototype && v.constructor ? v.constructor.name : t}\`]
const __ataZForm = (S${whole ? ', R' : ''}) => async (d, _, o) => {
  const e = {}; const out = {}; let b
  const say = (k, i) => { if (i) { const f = o.fields[k]; b = e[k] = { message: i[1], type: i[0], ref: f && (f.refs ? f.refs[0] : f.ref) } } }
  if (typeof d != 'object' || !d || Array.isArray(d)) say('', __ataZWrong('object', d))
  else for (const k in S) { const v = d[k]; if (k in d) out[k] = v; say(k, S[k](v, out)) }
${whole ? `  // zod asks a refine of the whole form where every field has its type.
  if (R && !Object.values(e).some((x) => /^invalid_[tv]/.test(x.type))) for (const [f, k, m] of R) if (!f(out) && !e[k]) say(k, ['custom', m])
` : ''}  return { values: b ? {} : out, errors: ${sorts ? 'Object.fromEntries(Object.entries(e).sort((a, b) => a[0].length - b[0].length))' : 'e'} }
}
`

// toNestErrors of the @hookform/resolvers a file finds.
const nests = new Map()
function nestFor (file) {
  try {
    const from = createRequire(file); const at = from.resolve('@hookform/resolvers')
    if (!nests.has(at)) nests.set(at, from(at).toNestErrors)
    return nests.get(at) || null
  } catch { return null }
}
// Whether that one lists the errors by the length of their names.
const sortsBy = (nest) => Object.keys(nest({ bb: { type: 'a' }, a: { type: 'a' } }, { fields: {} }))[0] === 'a'

// What zodResolver of that package answers in the default settings.
const answer = (schema, nest, d, o) => {
  const r = schema.safeParse(d)
  if (r.success) return { values: r.data, errors: {} }
  const errors = Object.create(null)
  for (const { code, message, path } of r.error.issues) { const k = path.join('.'); if (!errors[k]) errors[k] = { message, type: code } }
  return { values: {}, errors: nest(errors, o) }
}

// The text of a form that answers as zod does on every document, or null.
export function directForm (schema, plan, ir, docs, file) {
  const made = directFields(plan, ir)
  const nest = made && nestFor(file)
  if (!nest || !docs || !docs.length) return null
  const sorts = sortsBy(nest) && made.named.some((k, i) => i > 0 && k.length < made.named[i - 1].length)
  const coerces = made.text.includes('__ataZNumber(')
  // The text of the page, run at once instead of as a promise.
  const needs = { sorts, coerces, whole: made.whole }
  const form = new Function(`${directRuntime(needs).replace('=> async (d', '=> (d')}return __ataZForm(${made.text})`)()
  const elements = [() => ({}), (k) => ({ ref: { name: k } }), (k) => ({ ref: { name: k }, refs: [{ name: k + '0' }, { name: k + '1' }] })]
  let turn = 0
  for (const d of [...docs, undefined, null, 'a', '', 0, NaN, true, [], [{}], new Date(0), new Map(), Object.create(null)]) {
    const t = turn++
    const fields = Object.fromEntries(made.keys.filter((_, i) => (t + i) % 4).map((k, i) => [k, elements[(t + i) % 3](k)]))
    const o = { criteriaMode: 'firstError', shouldUseNativeValidation: false, fields, names: made.keys }
    const say = (f) => { try { return show(f()) } catch (e) { return `${e && e.name}: ${e && e.message}` } }
    if (say(() => answer(schema, nest, copyOf(d), o)) !== say(() => { const { values, errors } = form(copyOf(d), undefined, o); return { values, errors } })) return null
  }
  return { text: made.text, needs }
}

// Whether a zodResolver call is the `resolver` of a useForm({ ... }) that
// leaves criteriaMode and shouldUseNativeValidation as they are. `useForm`
// is the name the file imports it from react-hook-form by.
export function usesDefaults (call, useForm) {
  const prop = call.__parent; const object = prop && prop.__parent; const form = object && object.__parent
  if (!useForm || !prop || prop.type !== 'ObjectProperty' || prop.value !== call || prop.computed || object.type !== 'ObjectExpression') return false
  if (!form || form.type !== 'CallExpression' || form.arguments[0] !== object || form.arguments.length !== 1 || form.callee.type !== 'Identifier' || form.callee.name !== useForm) return false
  const nameOf = (p) => p.type !== 'ObjectProperty' && p.type !== 'ObjectMethod' ? null : p.computed ? null : p.key.type === 'Identifier' ? p.key.name : p.key.type === 'StringLiteral' ? p.key.value : null
  const names = object.properties.map(nameOf)
  return names.filter((n) => n === 'resolver').length === 1 && !names.some((n) => n === null || n === 'criteriaMode' || n === 'shouldUseNativeValidation' || n === 'formControl' || n === '__proto__')
}

// Whether the file writes a name inside one of the fields ('code.0'): the
// resolver puts a field's error under `root` where such a name is registered,
// which the form written here does not.
export const namesInside = (code, keys) => keys.some((k) => ['.', '['].some((c) => ["'", '"', '`'].some((q) => code.includes(q + k + c))))
