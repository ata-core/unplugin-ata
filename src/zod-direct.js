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
import { copyOf, fnText, MARK, show } from './zod-resolver.js'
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
    return !/[\u0001\u0002]/.test(d.pattern.source) && onPlatform(d.pattern.source, ir) ? `/${d.pattern.source}/${d.pattern.flags}.test(v)` : null
  }
  if (kw === 'minLength') return `[...v].length>=${n}`
  if (kw === 'maxLength') return `[...v].length<=${n}`
  if (kw === 'minItems') return `v.length>=${n}`
  if (kw === 'maxItems') return `v.length<=${n}`
  if (kw === 'minUnits') return `v.length>=${n}`
  if (kw === 'maxUnits') return `v.length<=${n}`
  const op = { minimum: '>=', maximum: '<=', exclusiveMinimum: '>', exclusiveMaximum: '<' }[kw]
  return op && !Object.is(n, -0) ? `v${op}${n}` : null
}

// A name react-hook-form reads as one name and every object lacks.
const plainName = (k) => /^[A-Za-z_$][\w$]*$/.test(k) && !(k in Object.prototype)

// The fields of the form as text; null where the form has anything else in
// it. `ir` is ata-validator/ir. What is said and the functions of refines are
// left as marks in it, \u0001 and \u0002 with their number: `words` holds each
// as { code, message, whole }, `whole` being the text that says the type it
// got where zod has no message of the form's own.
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
  const words = []; const word = (code, message, as, halts) => `\u0001${words.push({ code, message, whole: as, halts }) - 1}\u0001`; const call = (fn) => `\u0002${fn}\u0002`
  for (const [at, rank, fn, message, path, halts, code] of plan.refines || []) {
    const f = plan.fns[fn]; const on = typeof path === 'string' ? path.slice(1) : null
    if (on === null || halts || code !== undefined || f.page || f.given === undefined && closesOver(String(f)).length) return null
    const said = message === null ? 'Invalid input' : message
    if (at === '') { if (on && !plainName(on)) return null; named.push(on); whole.push(`[${call(fn)},${lit(on)},${word(null, said)}]`) } else if (on || !paths[at]) return null
    else own.set(at, [...own.get(at) || [], [rank, fn, 'custom', said]])
  }
  // One field, by its place among the paths and in the schema. `k` is its
  // name, or null for what an array holds, whose place its function is given.
  let deep = false; let stops = false
  const field = (ip, sp, here, k) => {
    const at = paths[ip]; const note = notes.get(ip); const values = here && here.enum; const asks = own.get(ip) || []
    if (k !== null && !plainName(k) || !at || !note || Object.keys(at).some((x) => !['o', 'u', 'q', 'n', 'w', 'x', 'd', 'a', 'h', 'k'].includes(x))) return null
    const entry = table[`${sp}/type`]; const to = k === null ? 'o[k]' : `o.${k}`; let text; let missing; let args = ''
    if (note.type === 'enum' || note.type === 'literal') {
      const e = table[`${sp}/enum`]
      if (asks.length) return null
      text = `${values.map((x) => `v!==${lit(x)}`).join('&&')}?${word(e[1], e[2])}:0`; missing = [e[1], e[2]]
    } else if (note.type === 'string' || note.type === 'number' || note.type === 'boolean') {
      const is = note.type === 'number' ? 'Number.isFinite(v)' : `typeof v=='${note.type}'`
      const wrong = word('invalid_type', entry.t.m, `__ataZWrong('${entry.t.x}',v)`)
      missing = ['invalid_type', entry.t.m !== undefined ? entry.t.m : `Invalid input: expected ${entry.t.x}, received undefined`]
      const steps = note.seen.map(([as, value, e]) => [e[0], Array.isArray(as) ? test(as, ir) : test([as, value], ir), e[1], e[2]])
      if (entry.i) stops = true
      if (entry.i) steps.unshift([entry.i[0], 'Number.isInteger(v)', entry.i[1], entry.i[2]])
      if (steps.some((x) => x[1] === null)) return null
      asks.forEach((a, n) => steps.push([a[0], `r[${n}]`, a[2], a[3]]))
      steps.sort((a, b) => a[0] - b[0])
      // What zod rewrites before its checks, and what it rewrites in the value
      // it hands back alone: the field's function writes both into the answer.
      const set = (ops) => `${to}=v${ops.map((op) => OPS[op]).join('')}`
      if ([...(at.w || []), ...(at.x || [])].some((op) => op !== 3 && !OPS[op])) return null
      const coerced = !!at.w && at.w.includes(3)
      // What is done before a step: the rewrites before the first, and every
      // refine before the first it could follow, since zod asks each of them
      // of a value of the right type whatever its other checks say.
      const before = [at.w && !coerced ? `${to}=v=v${at.w.map((op) => OPS[op]).join('')}` : '']
      if (asks.length) {
        if (entry.i && steps[0][1] !== 'Number.isInteger(v)') return null
        const from = entry.i ? 1 : 0
        before[from] = [before[from], `r=[${asks.map((a) => `${call(a[1])}(v)`).join(',')}]`].filter(Boolean).join(',')
      }
      // An int check after another leaves what stops a refine of the form unsaid.
      if (whole.length && entry.i && steps[0][1] !== 'Number.isInteger(v)') return null
      const last = at.x ? `(${set(at.x)},0)` : '0'
      text = `${coerced ? `(${to}=v=__ataZNumber(v),!(${is}))` : `!(${is})`}?${wrong}:${steps.map(([, yes, code, message], n) => `${before[n] ? `(${before[n]},!(${yes}))` : `!(${yes})`}?${word(code, message)}:`).join('')}${steps.length || !before[0] ? last : `(${before[0]},${last})`}`
      // A missing value is a number zod was handed: NaN.
      if (coerced && entry.t.m === undefined) missing = ['invalid_type', `Invalid input: expected ${entry.t.x}, received NaN`]
    } else if (note.type === 'array' || note.type === 'object') {
      // What it holds is said first, each at its own path, then what its
      // checks say of it.
      if (asks.length) return null
      deep = true; args = ',o,k,p,say'
      const wrong = word('invalid_type', entry.t.m, `__ataZWrong('${note.type}',v)`)
      missing = ['invalid_type', entry.t.m !== undefined ? entry.t.m : `Invalid input: expected ${note.type}, received undefined`]
      if (note.type === 'object') {
        if (note.seen.length || !at.k || !at.k.length) return null
        const inner = at.k.map((n) => [n, field(`${ip}/${n}`, `${sp}/properties/${n}`, here.properties[n], n)])
        if (inner.some((x) => x[1] === null)) return null
        text = `!__ataZIs(v)?${wrong}:__ataZObject({${inner.map(([n, x]) => `${lit(n)}:${x}`).join(',')}},v,${to}={},p,say)`
      } else {
        const steps = note.seen.map(([as, value, e]) => [e[0], test([as, value], ir), e[1], e[2], e[3] === 2, as === 'minItems' ? value : 0]).sort((a, b) => a[0] - b[0])
        // Whether something it holds stops zod outright when it is refused: a
        // number that is not whole, an array too long. zod then leaves the
        // shortest length unasked, which matters from two items on, and the longest
        // where it reads the items first, as some versions do.
        const before = stops; stops = false
        const item = field(`${ip}/*`, `${sp}/items`, here.items, null)
        if (item === null || steps.some((x) => x[1] === null) || stops && steps.some((x) => x[5] > 1 || !x[4] && !x[5])) return null
        // Of an array too long zod says only that, and reads none of it.
        // zod then asks no refine of the form either.
        const says = (l, halts) => l.map(([, yes, code, message]) => `!(${yes})?${word(code, message, undefined, halts && whole.length > 0)}:`).join(''); const long = steps.filter((x) => x[4])
        stops = before || long.length > 0
        text = `!Array.isArray(v)?${wrong}:${says(long, true)}(__ataZArray(${item},v,${to}=[],p,say),${says(steps.filter((x) => !x[4]))}0)`
      }
    } else return null
    // What zod takes for a missing value, and for null.
    const free = [at.q && 'v===void 0', at.n && !values && 'v===null'].filter(Boolean)
    const given = 'd' in at
    if (at.u && lit(at.u) !== lit(missing)) free.unshift(null)
    if (!args) args = k === null && (at.w || at.x || given) ? `,o,k${asks.length ? ',r' : ''}` : asks.length ? ',o,r' : at.w || at.x || given ? ',o' : ''
    return `(v${args})=>${given ? `v===void 0?(${to}=${lit(at.d)},0):` : ''}${free[0] === null ? `v===void 0?${word(...at.u)}:` : ''}${free.filter(Boolean).length ? `${free.filter(Boolean).join('||')}?0:` : ''}${text}`
  }
  for (const k of root.k) {
    const text = field('/' + k, `#/properties/${k}`, json.properties[k], k)
    if (text === null) return null
    fields.push(`${lit(k)}:${text}`)
  }
  return fields.length ? { text: `{${fields.join(',')}}${whole.length ? `,[${whole.join(',')}]` : ''}`, keys: root.k, named, whole: whole.length > 0, words, deep } : null
}

// Written once in a file with such a form. An error is made as the resolver
// and toNestErrors make it: message, type and the field's element.
// With `deep` a form has an array or an object in it, or a name registered
// inside a field: each error is then kept under its path, and the
// application's own toNestErrors puts it in its place.
export const DIRECT_IMPORT = "import { toNestErrors as __ataZPut } from '@hookform/resolvers';\n"
const WHOLE = `  // zod asks a refine of the whole form where every field has its type.
  if (R && !Object.values(e).some((x) => /^invalid_[tv]/.test(x.type))) for (const [f, k, m] of R) if (!f(out) && !e[k]) say(k, ['custom', m])
`
// `number`: this zod says `received number` of Infinity, as older ones do.
export const directRuntime = ({ sorts, coerces, whole, deep, number }) => `${coerces ? '// What Number() throws on is left as it came, and refused.\nconst __ataZNumber = (v) => { try { return Number(v) } catch { return v } }\n' : ''}const __ataZWrong = (x, v, t = typeof v) => ['invalid_type', \`Invalid input: expected \${x}, received \${t == 'number' && ${number ? 'v != v' : '!isFinite(v)'} ? '' + v : t != 'object' ? t : v === null ? 'null' : Array.isArray(v) ? 'array' : Object.getPrototypeOf(v) !== Object.prototype && v.constructor ? v.constructor.name : t}\`]
${deep ? `const __ataZIs = (v) => typeof v == 'object' && !!v && !Array.isArray(v)
const __ataZObject = (S, d, o, p, say) => { for (const k in S) { const v = d[k]; if (k in d) o[k] = v; say(p + k, S[k](v, o, k, p + k + '.', say)) } }
const __ataZArray = (f, d, o, p, say) => { for (let i = 0; i < d.length; i++) { o[i] = d[i]; say(p + i, f(d[i], o, i, p + i + '.', say)) } }
const __ataZForm = (S${whole ? ', R' : ''}) => async (d, _, o) => {
  const e = {}; const out = {}; let b${whole ? '; let halted = !R' : ''}
  const say = (k, i) => { ${whole ? 'if (i && i[2]) halted = 1; ' : ''}if (i && !e[k]) b = e[k] = { message: i[1], type: i[0] } }
  if (!__ataZIs(d)) say('', __ataZWrong('object', d))
  else __ataZObject(S, d, out, '', say)
${whole ? WHOLE.replace('R && ', '!halted && ') : ''}  return b ? { values: {}, errors: __ataZPut(e, o) } : { values: out, errors: {} }
}` : `const __ataZForm = (S${whole ? ', R' : ''}) => async (d, _, o) => {
  const e = {}; const out = {}; let b
  const say = (k, i) => { if (i) { const f = o.fields[k]; b = e[k] = { message: i[1], type: i[0], ref: f && (f.refs ? f.refs[0] : f.ref) } } }
  if (typeof d != 'object' || !d || Array.isArray(d)) say('', __ataZWrong('object', d))
  else for (const k in S) { const v = d[k]; if (k in d) out[k] = v; say(k, S[k](v, out)) }
${whole ? WHOLE : ''}  return { values: b ? {} : out, errors: ${sorts ? 'Object.fromEntries(Object.entries(e).sort((a, b) => a[0].length - b[0].length))' : 'e'} }
}`}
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

// The text with its marks written out: `say(n)` is the message of one as an
// expression, or nothing where the type it got is named, `fn(k)` a function.
const written = (made, say, fn) => made.text.replace(/\u0001(\d+)\u0001/g, (_, n) => {
  const { code, whole, halts } = made.words[n]; const text = say(+n)
  return text === undefined ? whole : code === null ? text : `[${lit(code)},${text}${halts ? ',1' : ''}]`
}).replace(/\u0002(\d+)\u0002/g, (_, k) => fn(+k))

// The messages of a form the page gives, as liveText of src/zod-resolver.js
// writes them: the page's text, and in its place what zod says with none.
// `each[i]` is the form without message i, and with an empty one.
function pageWords (made, none, each) {
  const all = [none, ...each.flat()]
  if (all.some((m) => !m || m.text !== made.text || m.words.some((w, n) => w.code !== made.words[n].code))) return null
  const numbered = (v) => { const hit = /^__ata message (\d+)__$/.exec(v); return hit ? +hit[1] : -1 }
  const keeps = new Map(); let fits = true
  made.words.forEach((w, n) => { const i = numbered(w.message); if (i === -1) return; const op = each[i][1].words[n].message === '' ? '??' : '||'; if (keeps.has(i) && keeps.get(i) !== op) fits = false; keeps.set(i, op) })
  const plain = (n) => none.words[n].message === undefined ? `${none.words[n].whole}[1]` : lit(none.words[n].message)
  const said = made.words.map((w, n) => {
    const i = numbered(w.message)
    if (i === -1) { if (all.some((m) => m.words[n].message !== w.message)) fits = false; return w.message === undefined ? undefined : lit(w.message) }
    const alone = each[i][0].words[n].message; const j = numbered(alone)
    if (j !== -1 && !keeps.has(j)) fits = false
    return `__ataM[${i}]${keeps.get(i)}${j === -1 ? alone === none.words[n].message ? plain(n) : lit(alone) : `(__ataM[${j}]${keeps.get(j)}${plain(n)})`}`
  })
  return fits && !said.some((x) => x && x.includes('__ata message ')) ? said : null
}

// The text of a form that answers as zod does on every document, or null.
// `live` is given for a schema the page makes for its messages: how many it
// gives, which of them are functions, and the schema and its plan with given
// messages.
// `inside`: the file registers names inside a field, which only the
// application's own toNestErrors then places.
export function directForm (schema, plan, ir, docs, file, live = null, inside = false) {
  const nest = docs && docs.length && nestFor(file)
  if (!nest) return null
  const made = directFields(plan, ir)
  if (!made) return null
  const sorts = sortsBy(nest) && made.named.some((k, i) => i > 0 && k.length < made.named[i - 1].length)
  const needs = { sorts, coerces: made.text.includes('__ataZNumber('), whole: made.whole, deep: made.deep || inside, number: !!plan.kinds.number }
  let said = made.words.map((w) => w.message === undefined ? undefined : lit(w.message)); let turns = [{ schema, plan, say: [] }]
  if (live) {
    const as = (say) => ({ ...live.make(say), say: Array.from({ length: live.count }, (_, i) => say(i)) })
    const one = (i, v) => as((k) => k === i ? v : MARK(k))
    const marked = as(MARK); const none = as(() => undefined); const each = Array.from({ length: live.count }, (_, i) => [one(i, undefined), one(i, '')])
    const fields = (x) => directFields(x.plan, ir)
    said = pageWords(made, fields(none), each.map((x) => x.map(fields)))
    if (!said) return null
    turns = [marked, none, as(() => ''), ...each.flat()]
  }
  const text = (fn) => written(made, (n) => said[n], fn)
  // The text of the page, run at once instead of as a promise. A refine is
  // asked through `__ataQ`, so that each can be made to pass and to fail.
  const make = new Function('__ataZPut', '__ataM', '__ataQ', `${directRuntime(needs).replace('=> async (d', '=> (d')}return __ataZForm(${text((k) => `__ataQ[${k}]`)})`)
  const elements = [() => ({}), (k) => ({ ref: { name: k } }), (k) => ({ ref: { name: k }, refs: [{ name: k + '0' }, { name: k + '1' }] })]
  const all = [...docs, undefined, null, 'a', '', 0, NaN, Infinity, true, [], [{}], new Date(0), new Map(), Object.create(null), {}]
  const log = []
  const held = (x, form) => {
    let turn = 0
    for (const d of all) {
      const t = turn++
      const fields = Object.fromEntries(made.keys.filter((_, i) => (t + i) % 4).map((k, i) => [k, elements[(t + i) % 3](k)]))
      const o = { criteriaMode: 'firstError', shouldUseNativeValidation: false, fields, names: !needs.deep || t % 2 ? made.keys : made.keys.map((k) => k + '.0') }
      const say = (f) => { let a; try { a = show(f()) } catch (e) { a = `${e && e.name}: ${e && e.message}` } return a + log.splice(0).join('\n') }
      if (say(() => answer(x.schema, nest, copyOf(d), o)) !== say(() => { const { values, errors } = form(copyOf(d), undefined, o); return { values, errors } })) return false
    }
    return true
  }
  for (const x of turns) {
    const { asked, fns } = x.plan; const used = fns.map((_, k) => k).filter((k) => made.text.includes(`\u0002${k}\u0002`))
    const swap = used.filter((k) => asked[k])
    if (used.some((k) => !asked[k] && fns[k].given !== undefined) || new Set(swap.map((k) => asked[k][0])).size < swap.length) return null
    if (!fns.some((f) => f.given !== undefined) && !held(x, make(nest, x.say, fns))) return null
    if (!swap.length) continue
    // What is said of a refusal, whatever the function itself would say: all
    // pass, all fail, one fails, and by the value.
    const real = swap.map((k) => asked[k][0].fn); let yes
    const hash = (salt) => (k, v) => { let h = salt + k * 31; for (const c of v) h = (h * 33 + c.charCodeAt(0)) | 0; return ((h >>> 7) & 3) !== 0 }
    const stubs = fns.map((_, k) => (v) => { const a = show(v); log.push(k + a); return yes(k, a) }); const mine = fns.map((f, k) => asked[k] ? asked[k][1](stubs[k]) : f)
    try {
      swap.forEach((k) => { asked[k][0].fn = stubs[k] })
      for (const way of [() => true, () => false, ...(x === turns[0] ? [...(swap.length > 1 ? swap.map((no) => (k) => k !== no) : []), hash(1), hash(2)] : [])]) { yes = way; if (!held(x, make(nest, x.say, mine))) return null }
    } finally { swap.forEach((k, n) => { asked[k][0].fn = real[n] }) }
  }
  return { text: text((k) => fnText(plan.fns[k])), needs }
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
