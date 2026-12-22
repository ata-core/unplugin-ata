// `schema.parse(value)` on an object of simple fields, compiled away: the
// search parameters of a page, say. Its error is thrown to code the build does
// not see, so an object is carried only where every issue it can report is one
// the build can write whole.
//
// A field is taken apart on the schema the application's own zod built, into
// the pieces below: optional, nullable, default, catch, transform and pipe
// around a string, a number, a boolean, an enum or a literal. Under a catch
// only the verdict of a field counts, so its checks can be any the pieces
// know; outside one, a field is a plain string, an enum or a literal. The
// whole is then held to zod on documents made for it: the data, the order of
// its keys, and the error with all that can be read of it.
import { closesOver } from './zod.js'
import { fnText, ZOD_THROWS, zodObjectFor, ZodRefused, POOL, longAs, countsCharacters } from './zod-resolver.js'

const no = (why) => { throw new ZodRefused(why) }
// A piece is a function of the value that gives the value back or a __ataZNo.
export const PIECES = {
  opt: '(f) => (v) => v === undefined ? v : f(v)',
  sub: '(f) => (v) => { const r = f(v); return v === undefined && r instanceof __ataZNo ? v : r }',
  nul: '(f) => (v) => v === null ? v : f(v)',
  def: '(f, d) => (v) => { const r = v === undefined ? v : f(v); return r === undefined ? d : r }',
  or: '(f, d) => (v) => { const r = f(v); return r instanceof __ataZNo ? d : r }',
  pipe: '(a, b) => (v) => { const r = a(v); return r instanceof __ataZNo ? r : b(r) }',
  is: '(f, i) => (v) => f(v) ? v : new __ataZNo(i && i(v))',
  num: '(f) => (v) => { try { v = Number(v) } catch {} return f(v) }',
}
// A bound that characters and code units meet alike.
const sameEither = (c) => c.check === 'min_length' ? c.minimum < 2 : (c.check === 'max_length' ? c.maximum : c.length) < 1
const NAME = (k) => `__ataZ_${k}`
const flat = (v) => v === undefined || v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v) && !Object.is(v, -0))
const lit = (v) => v === undefined ? 'undefined' : JSON.stringify(v).replace(/[\u2028\u2029]/g, (c) => c === '\u2028' ? '\\u2028' : '\\u2029')
const TYPED = 'Invalid input: expected string, received '

export const piecesText = (used) => [...used].map((k) => `const ${NAME(k)} = ${PIECES[k]};\n`).join('')

// { js, used, early }: the expression that makes the parser, the pieces it
// reads, and whether this zod words Infinity as `number`.
export function planObject (schema) {
  const def = schema._zod.def
  if (def.type !== 'object') no('the schema is not an object')
  if (def.catchall || (def.checks || []).length || def.error) no('parse() is not carried for an object with a rule of its own')
  const used = new Set(); const extra = new Set()
  const piece = (k, ...args) => { used.add(k); return `${NAME(k)}(${args.join(', ')})` }
  const text = (fn) => {
    const src = fnText(fn)
    if (fn.length > 1 || !/^\(\(?\s*[\w$]*\s*\)?\s*=>/.test(src)) no('a transform that is not a function of the value alone is not carried')
    if (/\b(?:async|await|Promise|import|arguments|this)\b/.test(src)) no('a transform that may not answer at once is not carried')
    const outside = closesOver(String(fn))
    if (outside.length) no(`a transform reads ${outside.map((n) => '`' + n + '`').join(', ')} from outside its own argument`)
    return src
  }
  // What is true of a value the field takes. `v` is its type's by then.
  // The condition zod itself puts on a length holds for any text.
  const own = (node) => String(node.min(1)._zod.def.checks.at(-1)._zod.def.when)
  // Characters or code units, whichever this zod counts.
  const countsLong = (check, c) => /_length$|^length_/.test(c.check) && countsCharacters(check) && !sameEither(c)
  const checks = (node, d) => (d.checks || []).map((check) => {
    const c = check._zod.def
    const long = countsLong(check, c) ? '[...v].length' : 'v.length'
    if (c.when && !(d.type === 'string' && String(c.when) === own(node))) no('a check with a condition is not carried')
    const n = c.check === 'min_length' ? c.minimum : c.check === 'max_length' ? c.maximum : c.check === 'length_equals' ? c.length : c.value
    if (c.check === 'number_format') { if (c.format !== 'safeint') no('a number format is not carried'); return 'Number.isSafeInteger(v)' }
    if (typeof n !== 'number' || !Number.isFinite(n)) no('a check the build does not write is on a field')
    extra.add(n)
    switch (c.check) {
      case 'min_length': return `${long} >= ${n}`
      case 'max_length': return `${long} <= ${n}`
      case 'length_equals': return `${long} === ${n}`
      case 'greater_than': return `v ${c.inclusive ? '>=' : '>'} ${n}`
      case 'less_than': return `v ${c.inclusive ? '<=' : '<'} ${n}`
    }
    return no(`a check (${c.check}) the build does not write is on a field`)
  }).map((c) => ` && ${c}`).join('')
  // `key`: the field's name where what it says is reported, null under a catch.
  const field = (node, key) => {
    const d = node._zod.def
    const bare = () => { if ((d.checks || []).length) no(`a check written after ${d.type}()`) }
    switch (d.type) {
      // Whether the field inside is asked about a missing value: always where
      // this zod calls one with a default `optional`, else only for a default.
      case 'optional': bare(); return piece(d.innerType._zod.optin === node.default('')._zod.optin ? 'sub' : 'opt', field(d.innerType, key))
      case 'nullable': bare(); return piece('nul', field(d.innerType, key))
      case 'default': bare(); if (!flat(d.defaultValue)) no('a default that is not text, a number or a boolean is not carried'); return piece('def', field(d.innerType, key), lit(d.defaultValue))
      case 'catch': {
        bare()
        // A constant is given to zod's own function, which reads the same for each.
        if (String(d.catchValue) !== String(node.catch('')._zod.def.catchValue)) no('catch() with a function is not carried')
        const v = d.catchValue({ issues: [], error: { issues: [] } })
        if (!flat(v)) no('a catch that is not text, a number or a boolean is not carried')
        return piece('or', field(d.innerType, null), lit(v))
      }
      case 'pipe': bare(); if (d.transform || d.reverseTransform) no('a codec is not carried'); return piece('pipe', field(d.in, key), field(d.out, key))
      case 'transform': bare(); return text(d.transform)
    }
    if (key !== null) {
      // What it says of a wrong value, learned whole.
      if (d.error || d.coerce || d.check || (d.checks || []).length || !['string', 'enum', 'literal'].includes(d.type)) no('parse() reports this field\'s errors to code the build does not see, and carries that for a plain string, an enum or a literal')
      const said = node.safeParse(1.5)
      if (said.success || said.error.issues.length !== 1) no('zod did not report one issue for a wrong value')
      const issue = said.error.issues[0]
      if (issue.path.length !== 0) no('an issue with a path of its own')
      const parts = Object.entries(issue).map(([k, v]) => `${JSON.stringify(k)}: ${k === 'path' ? `[${lit(key)}]` : k === 'message' && d.type === 'string' ? `${lit(TYPED)} + __ataZReceived(v)` : lit(v)}`)
      if (d.type === 'string' && issue.message !== TYPED + 'number') no('a message that is not zod\'s own')
      const is = d.type === 'string' ? '(v) => typeof v === \'string\'' : among(node)
      return piece('is', is, `(v) => ({ ${parts.join(', ')} })`)
    }
    if (d.check) no('a format is not carried')
    if (d.type === 'enum' || d.type === 'literal') { bare(); return piece('is', among(node)) }
    if (d.type === 'boolean' && !d.coerce) { bare(); return piece('is', '(v) => typeof v === \'boolean\'') }
    if (d.type === 'string' && !d.coerce) return piece('is', `(v) => typeof v === 'string'${checks(node, d)}`)
    if (d.type === 'number') { const is = piece('is', `(v) => Number.isFinite(v)${checks(node, d)}`); return d.coerce ? piece('num', is) : is }
    return no(`${d.type}${d.coerce ? ' with coerce' : ''} is not carried here`)
  }
  const among = (node) => {
    const values = [...node._zod.values]
    if (!values.length || !values.every((v) => v !== undefined && flat(v))) no('an enum value that is not text, a number or a boolean')
    values.forEach((v) => extra.add(v))
    return `(v) => ${lit(values)}.includes(v)`
  }

  const made = Object.entries(def.shape).map(([key, node]) => { if (key === '__proto__') no('a field named __proto__'); return { key, node, js: field(node, key) } })
  // A document zod takes, to ask what each field does when its key is missing.
  const pool = [...POOL, ...['0', '1', '-1', '1.5', 'true', '1e999', 'constructor', 1n, () => 1, Symbol('s'), Object(1)], ...[...extra].flatMap((v) => typeof v === 'number' ? [...longAs(v), v, v + 1, v - 1, String(v), String(v + 1), String(v - 1), v + 0.5] : [v, String(v), ` ${v}`])]
  const base = {}
  for (const f of made) {
    const ok = pool.find((v) => v !== undefined && f.node.safeParse(v).success)
    if (ok === undefined) no(`${f.key}: the build has no sample value for this field`)
    base[f.key] = ok
  }
  for (const f of made) {
    const d = { ...base }; delete d[f.key]
    const r = schema.safeParse(d)
    // 0: a missing key stays missing; 1: what the field makes of it, if
    // anything; 2: that, and the key is there also for undefined.
    f.miss = !r.success ? 1 : !(f.key in r.data) ? 0 : r.data[f.key] === undefined ? 2 : 1
  }
  let read = false
  try { schema.parse(null) } catch (e) { read = typeof (Object.getOwnPropertyDescriptor(e, 'message') || {}).get === 'function' }
  const js = `__ataZObject([${made.map((f) => `[${lit(f.key)}, ${f.js}, ${f.miss}]`).join(', ')}]${read ? ', true' : ''})`
  const early = schema.safeParse(Infinity).error.issues[0].message.endsWith('received number')
  const mine = new Function(`${ZOD_THROWS}${zodObjectFor(true, early)}${piecesText(used)}return ${js}`)()

  const docs = [...pool, base, {}, { ...base, more: 1 }, Object.create(base), Object.assign(Object.create({ more: 1 }), base), Object.assign(Object.create(null), base), Object.fromEntries(Object.entries(base).reverse()), Object.fromEntries(made.map((f) => [f.key, undefined])), Object.defineProperty({ ...base }, '__proto__', { value: { ...base }, enumerable: true })]
  for (const f of made) {
    const gone = { ...base }; delete gone[f.key]; docs.push(gone, Object.assign(Object.create(base), gone))
    for (const v of pool) docs.push({ ...base, [f.key]: v }, { [f.key]: v })
  }
  let seed = 7; const next = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 8) % n }
  for (let i = 0; i < 80; i++) { const d = {}; for (const f of made) if (next(4)) d[f.key] = pool[next(pool.length)]; docs.push(d) }
  for (const d of docs) if (told(schema, d) !== told(mine, d)) no('the compiled parse() did not answer as zod')
  return { js, used, early }
}

// All that can be read of an answer: the data with its keys in order, or the
// error. Where zod keeps its methods changed between versions, so those are
// left out (a file that calls one keeps zod, src/compile-away.js).
const HIDDEN = new Set(['_zod', 'toString', 'format', 'flatten', 'addIssue', 'addIssues', 'isEmpty', 'stack', 'cause'])
const one = (v) => typeof v === 'object' && v !== null ? [Object.getPrototypeOf(v) === Object.prototype, Array.isArray(v), Object.entries(v).map(([k, x]) => [k, one(x)])] : typeof v === 'number' ? Object.is(v, -0) ? '-0' : String(v) : `${typeof v} ${String(v)}`
export function told (s, v) {
  let out
  try { out = s.parse(v) } catch (e) {
    const own = Object.getOwnPropertyNames(e).filter((k) => !HIDDEN.has(k)).sort().map((k) => { const d = Object.getOwnPropertyDescriptor(e, k); return [k, d.enumerable, d.configurable, 'value' in d] })
    return JSON.stringify(['threw', e instanceof Error, e.constructor.name, e.name, e.message, String(e), one(e.issues), Object.keys(e), own, String(e.stack).startsWith('ZodError: ' + e.message)])
  }
  return JSON.stringify(['gave', out === v, one(out)])
}
