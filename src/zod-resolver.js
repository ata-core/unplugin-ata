// `zodResolver(schema)` from @hookform/resolvers/zod, compiled away.
//
// A form that keeps its zod schema and its zodResolver call can still ship
// without zod: the build reads the schema, writes a JSON Schema that gives the
// same verdict, and for each rule records the issue zod reports when it is
// broken (code and message, a custom message included), learned by handing zod
// itself a value that breaks that one rule. On the page a compiled check runs,
// and its errors are turned into zod's issues from those tables
// (src/zod-resolver-rt.js), in zod's order, through the resolver's own
// mapping to field errors.
//
// Nothing is replaced on trust. planZod() refuses what it does not know
// (ZodRefused), and selfCheck() then runs the plan beside the real schema on
// documents made for it and compares issues and returned data; a call is
// replaced only when both hold. A refused or failing schema keeps its
// zodResolver call and zod stays on the page, as before.
//
// Carried: an object of strings (min, max, length, email, regex and the other
// formats zod checks with a pattern, as a check or as the schema itself; trim,
// toLowerCase and toUpperCase before the checks or after them), numbers (int, min, max, gt, lt,
// positive and the like), booleans, enums, literals, optional fields and
// nested objects, arrays of these, and refine where its function reads its
// argument and what of its module cannot change (helpersOf), also after
// url(), and strict objects; nullable(), nullish() and optional()
// around any of them in any order, transform() with a function of the value
// alone and the refines after it, lengths and patterns after url(), default()
// with a constant the field itself passes, any() and unknown(), loose objects,
// in a form a union of these, and arrays whose items may be missing. Refused:
// a refine that reads anything else, a transform that takes the context or has
// a pipe after it, catch, a default the field would refuse, coerce on anything
// but a number, a rewrite between two checks, an object with a catchall of its
// own, zod 3.
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { parseExpression } from '@babel/parser'
import { closesOver, countsCharacters, GLOBALS, unitsPattern } from './zod.js'
export { countsCharacters }
import { patternRefusal, urlCheckText, urlValueText } from './zod-exact.js'

export const ZOD_RESOLVERS = '@hookform/resolvers/zod'
const RT_TEXT = fs.readFileSync(new URL('./zod-resolver-rt.js', import.meta.url), 'utf8')
const bare = (text) => text.replace(/^\/\/[^\n]*\n/gm, '')
// A value a default can be on the page: text, a number, a boolean, null, or
// an array or a plain object of those (one level, which is as deep as zod
// copies a default before it hands it back).
const flatValue = (v) => !Object.is(v, -0) && (v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)))
const constant = (v) => flatValue(v) || (Array.isArray(v) ? v.every(flatValue) : typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype && Object.keys(v).every((k) => k !== '__proto__' && flatValue(v[k])))
// Without the part that rewrites strings, for a file none of whose forms has
// a trim or a case rewrite: the rest only reaches it through a plan that
// says so (plan.rewrites).
const without = (text, part) => text.replace(new RegExp(`//<${part}>\\n[\\s\\S]*?//</${part}>\\n`, 'g'), '')
export const ZOD_RUNTIME = bare(['plain', 'named', 'asis'].reduce(without, RT_TEXT))
// The run-time text for a file: the part that rewrites strings and the part
// that runs refine functions only where a plan of the file needs them. The
// rest reaches them only through a plan that says so.
// `kinds`: the parts only a plan with that kind of field reaches, { nulls,
// defaults, missing, loose }: a nullable field, a default, a field of any()
// or unknown() whose key has to be there, a loose object; `whole` where a
// check of the file gives whole errors and not the name of a missing field;
// `ops`, a set of the rewrites the file's schemas make (opsOf), or all five.
// zod 4.2.1 and 4.3.6 say `received number` for Infinity, where 4.6.7 names
// it: `kinds.number` writes the earlier wording, learned from the
// application's own zod like every other message.
const NAMED = "Number.isFinite(v) ? 'number' : String(v)"
const earlier = (text, on) => on ? text.replace(NAMED, () => "'number'") : text
// The rewrites by their numbers in a plan, and those a plan makes.
const OPS = ['trim', 'lower', 'upper', 'coerce', 'url']
export const opsOf = (plan) => Object.values(plan.paths).flatMap((n) => [...(n.w || []), ...(n.x || [])])
export function zodRuntimeFor (rewrites, refines, strict, resolver = true, parse = false, flat = false, kinds = {}) {
  // Without arrays each instance path is its own pattern. For ordinary
  // field issues the order in which the plan visited the fields suffices.
  // Strict objects and refinements can also issue after their children.
  const arrays = kinds.arrays !== false
  const parts = { rewrites, plain: !rewrites, take: false, refines, strict, resolver, parse, flat, throws: false, objects: false, received: true, whole: !!kinds.whole, named: !kinds.whole, arrays, tree: arrays || strict || refines }
  const ops = OPS.filter((_, i) => rewrites && (!kinds.ops || kinds.ops.has(i)))
  for (const k of OPS) parts[k] = ops.includes(k)
  parts.ops = ops.length > 0; parts.asis = !parts.ops; parts.folds = kinds.unions || kinds.records
  for (const k of ['transforms', 'issues', 'nulls', 'defaults', 'missing', 'loose', 'unions', 'tagged', 'records', 'holes']) parts[k] = kinds[k]
  let text = RT_TEXT
  for (const [part, keep] of Object.entries(parts)) if (!keep) text = without(text, part)
  // The last rewrite left needs no question: every number in the plans is one of them.
  return earlier(bare(text).replace(/op === \d \? (.+) :\n +v\n/, '$1\n'), !!kinds.number)
}
// The fields a file that reads only `success` copies before its check: null
// where the schema holds no object, and its value goes to the check as it is.
export const ZOD_TAKE = bare(/\/\/<take>\n([\s\S]*?)\/\/<\/take>\n/.exec(RT_TEXT)[1])
export const takeShape = (paths) => {
  let object = false
  const go = (at) => { const n = paths[at]; if (n.a) { const item = go(`${at}/*`); return item ? [item] : 0 } if (!n.k) return 0; object = true; return Object.fromEntries(n.k.map((k) => [k, go(`${at}/${esc(k)}`)])) }
  const shape = go('')
  return object ? shape : null
}
// The part that answers parse(), which needs nothing of the rest.
export const ZOD_THROWS = bare(/\/\/<throws>\n([\s\S]*?)\/\/<\/throws>\n/.exec(RT_TEXT)[1])
const part = (name) => bare(new RegExp(`//<${name}>\\n([\\s\\S]*?)//</${name}>\\n`).exec(RT_TEXT)[1])
// The part that answers parse() of an object: with the page's other run-time
// text beside it, which has __ataZReceived, or alone.
export const zodObjectFor = (received, earlierNumber) => (received ? earlier(part('received'), earlierNumber) : '') + part('objects')
// The platform's names the text for the page reads, or a function of a schema
// may: a file that gives one of them another meaning cannot hold that text.
const PLATFORM_NAMES = new Set([...GLOBALS, ...Object.getOwnPropertyNames(globalThis)])
export const platformRead = (names, texts) => {
  const mine = names.filter((n) => PLATFORM_NAMES.has(n))
  return mine.find((n) => [ZOD_RUNTIME, ...texts].some((t) => new RegExp(`(?<![\\w$.])${n}(?![\\w$])`).test(t)))
}
const thrower = new Function(ZOD_THROWS + '\nreturn __ataZThrower')()
export const ZOD_RUNTIME_PLAIN = zodRuntimeFor(false, false, false)
export const ZOD_RUNTIME_IMPORTS = "import { toNestErrors as __ataZNest, validateFieldsNatively as __ataZNative } from '@hookform/resolvers';\nimport { appendErrors as __ataZAppend } from 'react-hook-form';\n"
// The same text as functions of this process: selfCheck uses the issue list
// and the returned data, and a test builds the whole resolver from it with
// the real toNestErrors, validateFieldsNatively and appendErrors.
export const zodRuntime = (nest, native, append, kinds = {}, rewrites = true) => new Function('__ataZNest', '__ataZNative', '__ataZAppend', earlier(rewrites ? ZOD_RUNTIME : bare(without(without(RT_TEXT, 'named'), 'asis').replace(/^\/\/<rewrites>\n(?=  \/\/ In a file)[\s\S]*?\/\/<\/rewrites>\n/m, '')), !!kinds.number) + '\nreturn { run: __ataZRun, resolver: __ataZodResolver, schema: __ataZSchema, flat: __ataZFlat }')(nest, native, append)
// By whether the schema rewrites, and by how a number is named.
const RT = [false, true].map((rewrites) => [{}, { number: true }].map((kinds) => zodRuntime(null, null, null, kinds, rewrites)))

const MAX_SAFE = Number.MAX_SAFE_INTEGER
// What a refusal says for the kinds of schema that are not carried.
const KINDS = {
  union: 'a union is not carried yet', nullable: 'nullable() is not carried yet', default: 'default() is not carried yet',
  pipe: 'a transform or a pipe is not carried', transform: 'a transform is not carried', date: 'a date is not carried',
  any: 'any() is not carried', unknown: 'unknown() is not carried', tuple: 'a tuple is not carried', lazy: 'lazy() is not carried',
  intersection: 'an intersection is not carried', catch: 'catch() is not carried', readonly: 'readonly() is not carried', file: 'a file is not carried', bigint: 'a bigint is not carried',
  undefined: 'undefined() is not carried', nonoptional: 'nonoptional() is not carried', template_literal: 'a template literal is not carried',
}
// How the @hookform/resolvers a file finds reads a union's issue: 1 before
// 5.4.0 (the first option's message, the options' issues by their paths inside
// the union), 2 from 5.4.0 (paths from the form's root), 3 from 5.4.3 (the
// message of the option with the fewest issues), 4 from 7.1.1 (that option's
// issues before the others'). Read off every release from
// 5.1.0 to 7.0.34. A later one is taken where its zod files are, byte for byte,
// those of a release that was read (READ): most releases change another
// library's resolver. Null for any other, and for one whose code does not look
// like its version: its unions stay with zod.
const READ = new Map([
  ['01324bbb53af6a2d48938aa489447ed07d6ed4c5934152531011707b40ec742e e64d23e875473332fa2c725b3a6ebcd0794abe96f7168e67e82d685c09254f5f', 3],
  ['03ae5b95c0ca4ac124fadea68462cfcf450572cc8a92ab37625fc8a815026914 fddb433987295047e8c2a777e0d983488f5f53cb1284aac987f8e29a23235205', 4],
])
const sha = (at) => createHash('sha256').update(fs.readFileSync(at)).digest('hex')
const resolvers = new Map()
export function resolverUnions (file) {
  let at
  try { at = fs.realpathSync(createRequire(file).resolve(ZOD_RESOLVERS)) } catch { return null }
  if (resolvers.has(at)) return resolvers.get(at)
  let kind = null
  try {
    const { name, version } = JSON.parse(fs.readFileSync(new URL('../../package.json', pathToFileURL(at)), 'utf8'))
    const [a, b, c] = version.split('.').map((x) => parseInt(x, 10))
    const text = fs.readFileSync(at, 'utf8'); const code = text.slice(text.indexOf('invalid_union'))
    const read = READ.get(`${sha(at)} ${sha(at.replace(/\.js$/, '.mjs'))}`)
    const by = read || (a === 5 && b < 4 ? 1 : a === 5 && b === 4 && c < 3 ? 2 : 3)
    const seen = /\.reduce\(/.test(code) ? /\.filter\(/.test(code) ? 4 : 3 : /path:/.test(code) ? 2 : 1
    if (name === '@hookform/resolvers' && (a === 5 ? b >= 1 : a === 6 || (a === 7 && b === 0 && c <= 34) || read) && by === seen) kind = by
  } catch {}
  resolvers.set(at, kind)
  return kind
}
export class ZodRefused extends Error { get name () { return 'ZodRefused' } }
const no = (why) => { throw new ZodRefused(why) }
const esc = (k) => k.replace(/~/g, '~0').replace(/\//g, '~1')

// A refine that throws on a value zod's own checks turn away is no part of
// what those checks say: the field is asked again with its refines quiet.
const issuesOf = (node, v) => {
  let r
  try { r = node.safeParse(v) } catch (e) {
    const held = (node._zod.def.checks || []).map((c) => c._zod.def).filter((d) => typeof d.fn === 'function').map((d) => [d, d.fn])
    if (!held.length) throw e
    try { for (const [d] of held) d.fn = () => true; r = node.safeParse(v) } finally { for (const [d, fn] of held) d.fn = fn }
  }
  return r.success ? [] : r.error.issues
}
const one = (node, v, pick, what) => { const hit = issuesOf(node, v).filter((i) => i.path.length === 0 && pick(i)); if (hit.length !== 1) no(hit.length ? 'two checks of one kind on this field, which the build cannot tell apart' : `zod did not report the ${what} check the build asked about`); return [hit[0].code, hit[0].message] }

// The type rule of a leaf: a custom message is one zod gives whatever came.
const DEFAULT_TYPE = /^Invalid input: expected (\w+), received /
function typeEntry (node, expected, probes) {
  const msgs = probes.map((p) => { const i = issuesOf(node, p).filter((x) => x.code === 'invalid_type' && x.expected === expected); if (i.length !== 1) no(`zod did not report a wrong type for a ${expected} the way the build expects`); return i[0].message })
  if (msgs.every((m) => m === msgs[0]) && !DEFAULT_TYPE.test(msgs[0])) return { m: msgs[0] }
  if (!msgs.every((m) => { const d = DEFAULT_TYPE.exec(m); return d && d[1] === expected })) no('the wrong-type message is a function of the value, which the build cannot carry')
  return { x: expected }
}

// `opts.zodNames`: the names zod is bound to in the modules the schema was
// read from. A refine may read those, and the caller hands it zod under them
// (src/compile-away.js, zodBound).
// superRefine() wraps the function it is given, and its check does not say
// which one that is. The build writes `superRefine(__ataS(fn))`: the function
// zod then holds names the one behind it when it is asked with PROBE.
const PROBE = {}; let probed = null
export const superFn = (fn) => { const w = (v, ctx) => { if (v === PROBE) { probed = w; return } return w.fn(v, ctx) }; w.fn = fn; w.reports = true; return w }
const superOf = (c) => { probed = null; try { c._zod.check({ value: PROBE, issues: [] }) } catch { return null } return probed }

// What a transform can stand on.
const TURNS = new Set(['string', 'number', 'boolean', 'enum', 'literal', 'array', 'pipe'])
// Why a transform's function is more than a function of its value that
// answers at once, or null. zod hands it a context too, which is not on the
// page. A function of the module is written among the copies it stands in
// (HELD) and named at their end.
function valueAlone (fn) {
  if (typeof fn !== 'function') return 'a transform that is not a function is not carried'
  const ONE_VALUE = 'a transform that takes more than the value is not carried'
  const text = String(fn)
  if (/\b(?:async|await|Promise|import|fetch|arguments|this)\b|\.then\b/.test(text)) return 'a transform that may not answer at once is not carried'
  let node
  // The function a copy ends in, through the names and the scopes around it.
  const last = (n, scope) => {
    if (n && n.type === 'CallExpression' && !n.arguments.length && n.callee.type === 'ArrowFunctionExpression' && n.callee.body.type === 'BlockStatement') {
      const { body } = n.callee.body; const end = body[body.length - 1]
      return end && end.type === 'ReturnStatement' ? last(end.argument, body) : null
    }
    if (!n || n.type !== 'Identifier') return n
    for (const st of scope) {
      if (st.type === 'FunctionDeclaration' && st.id.name === n.name) return st
      if (st.type === 'VariableDeclaration') for (const d of st.declarations) if (d.id.name === n.name) return last(d.init, scope.slice(0, scope.indexOf(st)))
    }
    return null
  }
  try { node = last(parseExpression(text.startsWith(HELD[0]) ? text.slice('(...__ataA) => '.length, -'(...__ataA)'.length) : text), []) } catch { return ONE_VALUE }
  if (!node || !/^(?:ArrowFunctionExpression|FunctionExpression|FunctionDeclaration)$/.test(node.type)) return ONE_VALUE
  if (node.params.length > 1 || node.params.some((q) => q.type === 'RestElement')) return ONE_VALUE
  return null
}

export function planZod (schema, opts = {}) {
  const table = {}      // schemaPath -> [rank, code, message] | { type entries }
  const paths = {}      // instancePath -> { o: order, u: [code, message] when undefined }
  let order = 0
  let rewrites = false
  const kinds = {}
  // refine(): [pattern, rank, function, message, path, stops], in the order
  // zod runs them (a node's children before the node), and the functions.
  const refines = []; const fns = []
  // Beside each function its check in the schema, and whether it follows url().
  const asked = []
  // A refine whose path names an index: a resolver joins a path into one
  // name, where 0 and '0' are the same; an issue's path keeps them apart.
  let indexed = false
  // url(): zod trims the value and asks the platform's URL parser, the
  // parser the page will ask too; it is run on the page as a refine is, and
  // the value it hands back is the trimmed one.
  // url() with hostname or protocol can report two issues for one value
  // (src/zod-exact.js carries it in the `zod` option, where the verdict is
  // what is compared), and normalize hands back the parser's own text:
  // neither is carried here.
  // A refine after url() is handed that value where the text is a URL, and
  // the text as it came where it is not.
  const urls = new Set()
  const AFTER_URL = (c) => `(f) => { const url = ${urlCheckText({})}; const value = ${urlValueText({})}; return (v${c}) => f(url(v) ? value(v) : v${c}) }`
  const afterUrl = (fn, c = '') => { const held = new Function(`return (${AFTER_URL(c)})`)()(fn); const text = `(${AFTER_URL(c)})(${fnText(fn)})`; held.toString = () => text; held.given = fn.given; return held }
  const URL_CHECK = new Function(`return (${urlCheckText({})})`)()
  const url = (d, rank, ip, here, last) => {
    if ('normalize' in d || 'hostname' in d || 'protocol' in d) no('url() with normalize, hostname or protocol is not carried')
    if (!last) no('a check written after url() that is not a refine, a length or a pattern is not carried (url() rewrites the value it passes)')
    urls.add(ip)
    const [code, message] = one(node0(ip), 'not a url', (i) => i.code === 'invalid_format' && i.format === 'url', 'url')
    asked.push(null); refines.push([ip, rank, fns.push(URL_CHECK) - 1, message, '', d.abort ? 1 : 0, code])
    here.x = (here.x || []).concat(4); rewrites = true
  }
  // The checks url() may have after it. A length or a pattern reads the value
  // url() hands back, which the written schema does not see: the page runs it
  // as it runs a refine, with zod's own code and message.
  const AFTER = new Set(['custom', 'min_length', 'max_length', 'length_equals'])
  const canFollow = (c) => { const d = c._zod.def; return AFTER.has(d.check) || (d.check === 'string_format' && d.pattern instanceof RegExp && !(d.includes instanceof String) && patternRefusal(c, d) === null) }
  const follow = (ip, rank, d, test, [code, message]) => { asked.push(null); refines.push([ip, rank, fns.push(afterUrl(new Function(`return ${test}`)())) - 1, message, '', d.abort ? 1 : 0, code]) }
  // transform(): a function of the value alone that answers at once.
  const transform = (d, rank, ip, here) => {
    const fn = d.transform
    if (options) no('a transform inside a union is not carried')
    if (ip === '') no('the schema is a transform or a pipe, which is not carried')
    const under = Object.keys(paths).filter((p) => p === ip || p.startsWith(ip + '/')).map((p) => paths[p])
    if (under.some((n) => n.s || n.g || n.t || n.e || n.m)) no('a transform of a union, a record, a strict object or a field of any() is not carried')
    const why = valueAlone(fn)
    if (why) no(why)
    const outside = closesOver(String(fn), opts.zodNames || null)
    if (outside.length) no(`a transform that reads ${outside.map((n) => '`' + n + '`').join(', ')} from outside its own argument is not carried`)
    here.f = rank; rewrites = true; kinds.transforms = true
    asked.push(null); refines.push([ip, rank, fns.push(fn) - 1, null, 1, 0])
  }
  const refine = (d, rank, ip, owner, c) => {
    // superRefine(): the function reports its own issues, each a custom one
    // with its path and message (reportsIssues), and stops nothing.
    const sup = typeof d.fn !== 'function' && !d.when ? superOf(c) : null
    if (sup) {
      const outside = sup.fn.given === undefined ? closesOver(String(sup.fn), opts.zodNames || null) : []
      if (outside.length) no(`a refine that reads ${outside.map((n) => '`' + n + '`').join(', ')} from outside its own argument is not carried`)
      indexed = kinds.issues = true
      asked.push([sup, urls.has(ip) ? (fn) => afterUrl(fn, ', c') : (fn) => fn])
      refines.push([ip, rank, fns.push(urls.has(ip) ? afterUrl(sup.fn, ', c') : sup.fn) - 1, null, 0, 0])
      return
    }
    if (typeof d.fn !== 'function' || d.when) no('a check written with check() or superRefine() is not carried')
    if (d.fn.constructor && d.fn.constructor.name !== 'Function') no('an async refine is not carried')
    const outside = d.fn.given === undefined ? closesOver(String(d.fn), opts.zodNames || null) : []
    if (outside.length) no(`a refine that reads ${outside.map((n) => '`' + n + '`').join(', ')} from outside its own argument is not carried`)
    // Its message: its own, or the one the schema it stands on was given
    // (z.string({ error })), which zod uses for a check that has none.
    let message = null
    const error = d.error || owner.error
    if (error) {
      const said = [undefined, 'x'].map((input) => { const m = error({ code: 'custom', input, path: [], inst: null }); return typeof m === 'string' ? m : m && typeof m.message === 'string' ? m.message : undefined })
      if (said[0] !== said[1] || (said[0] === undefined && !d.error)) no('a refine whose message is a function of the value is not carried')
      message = said[0] === undefined ? null : said[0]
    }
    if (!Array.isArray(d.path || []) || (d.path || []).some((x) => typeof x !== 'string' && typeof x !== 'number')) no('a refine with a path that is not names and indexes is not carried')
    if ((d.path || []).some((x) => typeof x === 'number')) indexed = true
    asked.push([d, urls.has(ip) ? afterUrl : (fn) => fn])
    refines.push([ip, rank, fns.push(urls.has(ip) ? afterUrl(d.fn) : d.fn) - 1, message, (d.path || []).map((x) => '/' + esc(String(x))).join(''), d.abort ? 1 : 0])
  }
  // A refusal names the field it is about, as the form names it.
  const walk = (node, sp, ip) => {
    try { return walkNode(node, sp, ip) } catch (e) {
      if (e instanceof ZodRefused && e.field === undefined) { e.field = ip; e.message = `${ip ? ip.slice(1).split('/').map((x) => x.replace(/~1/g, '/').replace(/~0/g, '~')).join('.') : 'the schema'}: ${e.message}` }
      throw e
    }
  }
  // Inside a union, an option that stopped is one that says so.
  let options = 0
  const nodes = new Map(); const notes = new Map(); const node0 = (ip) => nodes.get(ip)
  const walkNode = (node, sp, ip) => {
    let def = node._zod.def
    // optional(), nullable() and default() around a field, in any order
    // (nullish() is the first two). What the whole takes for a missing value
    // and for null is asked of zod itself, on the field as it is written.
    const outer = node
    let optional = false; let nullable = false; let defaulted = false
    while (def.type === 'optional' || def.type === 'nullable' || def.type === 'default') {
      if ((def.checks || []).length) no(`a check written after ${def.type}() is not carried`)
      if (def.type === 'optional') optional = true
      else if (def.type === 'nullable') nullable = true
      else { if (defaulted) no('a default written on a default is not carried'); defaulted = true }
      node = def.innerType; def = node._zod.def
    }
    // z.string().trim().pipe(z.email()): text that is rewritten and then held
    // to a second string schema. The first says what is not text, and the
    // second is not asked then, so its message for a wrong type is never
    // said: the probes below are put to the whole.
    // z.string().transform(fn), and the refines written after it: the page
    // runs the function between the checks of what is under it and those.
    let turned = null
    if (def.type === 'pipe' && def.out._zod.def.type === 'transform' && !def.transform && !def.reverseTransform) {
      turned = def; node = def.in; def = node._zod.def
      if (!TURNS.has(def.type)) no(`a transform of ${def.type === 'pipe' ? 'a transform or a pipe' : def.type} is not carried`)
      if ((turned.out._zod.def.checks || []).length || (turned.checks || []).some((c) => c._zod.def.check !== 'custom')) no('a check other than refine() written after a transform is not carried')
    }
    let before = null; let piped = null
    if (def.type === 'pipe') {
      const [from, to] = [def.in._zod.def, def.out._zod.def]
      if (from.type !== 'string' || to.type !== 'string' || from.check || from.coerce || to.coerce || def.transform || def.reverseTransform || (from.checks || []).some((c) => c._zod.def.check !== 'overwrite') || (def.checks || []).length) no(KINDS.pipe)
      before = from.checks || []; piped = def.out; def = to
    }
    const here = paths[ip] = { o: order++ }
    nodes.set(ip, node)
    const missing = outer.safeParse(undefined)
    if (!missing.success) {
      if (optional || defaulted) no('zod refuses a missing value for a field written optional or with a default')
      const u = missing.error.issues; if (u.length !== 1) no('zod reports more than one thing for a missing value here'); here.u = [u[0].code, u[0].message]
    } else if (missing.data !== undefined) {
      // A default: what zod hands back for a missing value, without checking
      // it. The page writes it in before its check, so it has to be a value
      // the field itself passes unchanged, and one that can be written down.
      const d = missing.data
      if (!defaulted) no('a field that takes a missing value without being optional (any, unknown, a default) is not carried')
      if (!constant(d) || show(outer.safeParse(undefined).data) !== show(d)) no('a default that is not text, a number, a boolean, null, or a list or an object of those is not carried')
      const back = outer.safeParse(d)
      if (!back.success || show(back.data) !== show(d)) no('a default the field itself would refuse or rewrite is not carried')
      here.d = d; rewrites = true; kinds.defaults = true
    } else if (optional) here.q = 1
    // any() and unknown() take undefined; whether the key may also be absent
    // is asked of zod by the object that holds the field.
    else if (def.type === 'any' || def.type === 'unknown') { here.q = 1; here.y = 1 }
    else no('a field that takes a missing value without being optional (any, unknown, a default) is not carried')
    if (nullable) {
      const n = outer.safeParse(null)
      if (!n.success || n.data !== null) no('zod does not take null for a field written nullable')
      here.n = 1; kinds.nulls = true
    }
    const out = {}
    const dup = new Set()
    const seen = []; notes.set(ip, { type: def.type, seen })
    const put = (kw, value, entry, as = null) => {
      seen.push([as || kw, value, entry])
      if (dup.has(kw)) { (out.allOf || (out.allOf = [])).push({ [kw]: value }); table[`${sp}/allOf/${out.allOf.length - 1}/${kw}`] = entry } else { dup.add(kw); out[kw] = value; table[`${sp}/${kw}`] = entry }
    }
    const checks = def.checks || []
    // A refine written to stop is carried, and so is z.url(): the rest is not,
    // where a refine, a list or the form above it would be asked all the same.
    const rules = [def, ...checks.map((c) => c._zod.def)]
    if (rules.some((d) => d.abort && d.check !== 'custom') && (options || !rules.some((d) => d.format === 'url'))) no(options ? 'a check that stops, inside a union, is not carried' : 'a check that stops the ones after it (`abort`) is not carried')
    if (def.type === 'union') {
      if (checks.length) no('a check on a union is not carried')
      if (defaulted) no('a default on a union is not carried')
      if (def.discriminator !== undefined) return tagged(def, node, here, out, sp, ip, put, nullable)
      if (def.inclusive === false) no('an exclusive union is not carried')
      if (def.options.length < 2 || def.options.length > 8) no('a union of one or of more than eight options is not carried')
      const u = node.safeParse(undefined)
      if (u.success || u.error.issues.length !== 1 || u.error.issues[0].code !== 'invalid_union') no('a union that says something else of a missing value is not carried')
      // The document of the check has the value once under each option.
      here.g = u.error.issues[0].message; paths[''].v = 1; rewrites = true; kinds.unions = true
      out.type = 'object'; out.properties = {}; here.k = def.options.map((_, i) => String(i)); out.required = here.k.slice()
      options++
      here.k.forEach((k, i) => { out.properties[k] = walk(def.options[i], `${sp}/properties/${k}`, `${ip}/${k}`) })
      options--
      // What an option takes for a missing value the whole takes too.
      if (here.k.some((k) => paths[`${ip}/${k}`].q || 'd' in paths[`${ip}/${k}`])) no('a union with an optional option is not carried')
    } else if (def.type === 'null') {
      if (nullable || checks.length) no('a check on null(), or null() under nullable(), is not carried')
      out.type = 'null'; table[`${sp}/type`] = { t: typeEntry(node, 'null', ['a', 1, true, {}, []]) }
    } else if (def.type === 'string') {
      const len = []
      if (def.coerce) no('coerce on a string is not carried')
      const atLeast = (c, n, entry) => countsCharacters(c) ? put('minLength', n, entry) : put('pattern', unitsPattern(n), entry, ['minUnits', n])
      const atMost = (c, n, entry) => countsCharacters(c) ? put('maxLength', n, entry) : put('pattern', unitsPattern(0, n), entry, ['maxUnits', n])
      out.type = 'string'; table[`${sp}/type`] = { t: typeEntry(node, 'string', [null, 1, true, {}]), l: before ? undefined : len }
      // zod runs a length check on anything that has a length, a string or
      // not, and words the default message by what it was given.
      const origins = (n, pick, what) => [one(node, new Array(n).fill(0), pick, what), one(node, { length: n }, pick, what)].map((x) => x[1])
      // A string zod rewrites: the rewrites written before every check are
      // made before the check runs, those after every check only on what is
      // handed back. One between two checks is refused.
      const OPS = [/=>\s*input\.trim\(\)$/, /=>\s*input\.toLowerCase\(\)$/, /=>\s*input\.toUpperCase\(\)$/]
      const opOf = (d) => d.check === 'overwrite' && typeof d.tx === 'function' ? OPS.findIndex((re) => re.test(String(d.tx).trim())) : -1
      const kinds = checks.map((c) => c._zod.def.check === 'overwrite' ? (opOf(c._zod.def) === -1 ? no('a rewrite other than trim, toLowerCase and toUpperCase') : 'w') : 'c')
      // A format that is the schema itself (z.email()) is checked before
      // every entry of the list, so it counts as a check at its head.
      const head = def.check === 'string_format'
      const firstCheck = head ? -1 : kinds.indexOf('c'); const lastCheck = kinds.lastIndexOf('c')
      const any = head || lastCheck !== -1
      kinds.forEach((k, i) => { if (k === 'w' && any && i > firstCheck && i < lastCheck) no('a rewrite between two checks') })
      const pre = (before || []).map((c) => { const op = opOf(c._zod.def); return op === -1 ? no('a rewrite other than trim, toLowerCase and toUpperCase') : op }); const post = []
      checks.forEach((c, i) => { if (kinds[i] === 'w') (!any || (!head && i < firstCheck) ? pre : post).push(opOf(c._zod.def)) })
      if (pre.length) { here.w = pre; rewrites = true }
      if (post.length) { here.x = post; rewrites = true }
      // z.email() and the like: the format is the schema itself and is
      // checked before its checks.
      if (def.check === 'string_format' && def.format === 'url' && !(def.pattern instanceof RegExp)) url(def, -0.5, ip, here, checks.every(canFollow))
      else if (def.check === 'string_format') {
        const refusal = patternRefusal(before ? piped : node, def)
        if (refusal) no(refusal)
        const bad = ['', ' ', '\u0000', 'x', '@', '0'].find((v) => !def.pattern.test(v))
        if (bad === undefined) no('a pattern no probe breaks')
        put('pattern', def.pattern.source, [-0.5, ...one(node, bad, (i) => i.code === 'invalid_format' && i.format === def.format, 'format')], ['format', def])
      }
      checks.forEach((c, rank) => {
        const d = c._zod.def
        if (d.check === 'overwrite') return
        if (before) { /* a value that is not text never gets here */ } else if (d.check === 'min_length' && d.minimum >= 1) len.push([0, d.minimum, rank, 'too_small', ...origins(d.minimum - 1, (i) => i.code === 'too_small' && i.minimum === d.minimum, 'min')])
        if (!before && d.check === 'max_length') len.push([1, d.maximum, rank, 'too_big', ...origins(d.maximum + 1, (i) => i.code === 'too_big' && i.maximum === d.maximum, 'max')])
        if (!before && d.check === 'length_equals') { if (d.length >= 1) len.push([0, d.length, rank, 'too_small', ...origins(d.length - 1, (i) => i.code === 'too_small' && i.exact === true, 'length')]); len.push([1, d.length, rank, 'too_big', ...origins(d.length + 1, (i) => i.code === 'too_big' && i.exact === true, 'length')]) }
        if (d.check === 'custom') { refine(d, rank, ip, def, c); return }
        // includes() of a text the page gives.
        if (d.check === 'string_format' && d.format === 'includes' && d.includes instanceof String) {
          if (d.position !== undefined) no('includes() with a position and a text the page gives is not carried')
          const { i } = d.includes; const has = String(d.includes)
          // zod's own message holds the text. For the page (`texts`) it is asked
          // with a mark in its place, which liveText writes as the text.
          const held = d.includes
          if (opts.texts) d.includes = Object.assign(new String(`__ata text ${i}__`), { i }) // eslint-disable-line no-new-wrappers
          let code; let message
          try { [code, message] = one(node, '', (x) => x.code === 'invalid_format' && x.includes === d.includes, 'includes') } finally { d.includes = held }
          asked.push(null)
          refines.push([ip, rank, fns.push(Object.assign((v) => v.includes(has), { page: true, toString: () => `(v) => v.includes(__ataM[${i}])` })) - 1, message, '', d.abort ? 1 : 0, code])
          return
        }
        if (d.check === 'string_format' && d.format === 'url' && !(d.pattern instanceof RegExp)) { url(d, rank, ip, here, checks.slice(rank + 1).every(canFollow)); return }
        if (urls.has(ip)) {
          const long = countsCharacters(c) ? '[...v].length' : 'v.length'
          if (d.check === 'min_length') { if (d.minimum >= 1) follow(ip, rank, d, `(v) => ${long} >= ${d.minimum}`, one(node, 'a'.repeat(d.minimum - 1), (i) => i.code === 'too_small' && i.minimum === d.minimum, 'min')) } else if (d.check === 'max_length') { if (d.maximum > 100000) no('a very long maximum'); follow(ip, rank, d, `(v) => ${long} <= ${d.maximum}`, one(node, 'a'.repeat(d.maximum + 1), (i) => i.code === 'too_big' && i.maximum === d.maximum, 'max')) } else if (d.check === 'length_equals') {
            if (d.length > 100000) no('a very long length')
            if (d.length >= 1) follow(ip, rank, d, `(v) => ${long} >= ${d.length}`, one(node, 'a'.repeat(d.length - 1), (i) => i.code === 'too_small' && i.exact === true, 'length'))
            follow(ip, rank, d, `(v) => ${long} <= ${d.length}`, one(node, 'a'.repeat(d.length + 1), (i) => i.code === 'too_big' && i.exact === true, 'length'))
          } else {
            const bad = ['', ' ', '\u0000', 'x', '@', '0', 'A', '~', 'a b'].find((s) => !new RegExp(d.pattern.source, d.pattern.flags).test(s))
            if (bad === undefined) no('a pattern no probe breaks')
            follow(ip, rank, d, `(v) => new RegExp(${JSON.stringify(d.pattern.source)}, ${JSON.stringify(d.pattern.flags)}).test(v)`, one(node, bad, (i) => i.code === 'invalid_format' && i.format === d.format && (i.pattern === undefined || i.pattern === String(d.pattern)), 'format'))
          }
          return
        }
        if (d.check === 'min_length') { if (d.minimum < 1) return; atLeast(c, d.minimum, [rank, ...one(node, 'a'.repeat(d.minimum - 1), (i) => i.code === 'too_small' && i.minimum === d.minimum, 'min')]) }
        else if (d.check === 'max_length') { if (d.maximum > 100000) no('a very long maximum'); atMost(c, d.maximum, [rank, ...one(node, 'a'.repeat(d.maximum + 1), (i) => i.code === 'too_big' && i.maximum === d.maximum, 'max')]) }
        else if (d.check === 'length_equals') {
          if (d.length > 100000) no('a very long length')
          if (d.length >= 1) atLeast(c, d.length, [rank, ...one(node, 'a'.repeat(d.length - 1), (i) => i.code === 'too_small' && i.exact === true, 'length')])
          atMost(c, d.length, [rank, ...one(node, 'a'.repeat(d.length + 1), (i) => i.code === 'too_big' && i.exact === true, 'length')])
        } else if (d.check === 'string_format' && patternRefusal(c, d) === null) {
          const bad = ['', ' ', '\u0000', 'x', '@', '0', 'A', '~', 'a b'].find((s) => !d.pattern.test(s))
          if (bad === undefined) no('a pattern no probe breaks')
          put('pattern', d.pattern.source, [rank, ...one(node, bad, (i) => i.code === 'invalid_format' && i.format === d.format && !(i.includes instanceof String) && (i.pattern === undefined || i.pattern === String(d.pattern)), 'format')], ['format', d])
        } else no(d.check === 'string_format' ? patternRefusal(c, d) : d.check === 'custom' ? 'refine() is not carried' : `the string check ${d.check} is not carried`)
      })
    } else if (def.type === 'number') {
      const fmt = checks.filter((c) => c._zod.def.check === 'number_format')
      // z.int(): the format is the schema itself and is checked before its
      // checks, as z.email() is.
      const head = def.check === 'number_format'
      if (fmt.length + (head ? 1 : 0) > 1 || (fmt.length === 1 && fmt[0]._zod.def.format !== 'safeint') || (head && def.format !== 'safeint')) no('a number format other than int')
      out.type = fmt.length || head ? 'integer' : 'number'
      // z.coerce.number(): zod takes Number(value) first, of whatever came,
      // so the only wrong type left is NaN. The same is done to a copy of the
      // document before the check.
      if (def.coerce) { here.w = [3]; rewrites = true }
      const t = { t: typeEntry(node, 'number', def.coerce ? ['a', {}, 'x y'] : [null, 'a', true, {}]) }
      if (fmt.length || head) t.i = [head ? -0.5 : checks.indexOf(fmt[0]), ...one(node, 0.5, (i) => i.code === 'invalid_type' && i.expected === 'int', 'int')]
      table[`${sp}/type`] = t
      const safe = (rank) => {
        put('maximum', MAX_SAFE, [rank, ...one(node, 2 ** 60, (i) => i.code === 'too_big' && i.maximum === MAX_SAFE, 'int upper')])
        put('minimum', -MAX_SAFE, [rank, ...one(node, -(2 ** 60), (i) => i.code === 'too_small' && i.minimum === -MAX_SAFE, 'int lower')])
      }
      if (head) safe(-0.5)
      checks.forEach((c, rank) => {
        const d = c._zod.def
        if (d.check === 'custom') { refine(d, rank, ip, def, c); return }
        if (d.check === 'number_format') safe(rank)
        else if (d.check === 'greater_than' && typeof d.value === 'number') put(d.inclusive ? 'minimum' : 'exclusiveMinimum', d.value, [rank, ...one(node, d.value - 1, (i) => i.code === 'too_small' && i.minimum === d.value, 'min')])
        else if (d.check === 'less_than' && typeof d.value === 'number') put(d.inclusive ? 'maximum' : 'exclusiveMaximum', d.value, [rank, ...one(node, d.value + 1, (i) => i.code === 'too_big' && i.maximum === d.value, 'max')])
        else no(d.check === 'custom' ? 'refine() is not carried' : `the number check ${d.check} is not carried`)
      })
    } else if (def.type === 'boolean') {
      if (checks.length) no('a check on a boolean')
      if (def.coerce) no('coerce on a boolean is not carried')
      out.type = 'boolean'; table[`${sp}/type`] = { t: typeEntry(node, 'boolean', [null, 'a', 1, {}]) }
    } else if (def.type === 'any' || def.type === 'unknown') {
      // Anything passes and is handed back as it came: the check says
      // nothing about the field.
      if (checks.length) no(`a check on ${def.type}() is not carried`)
    } else if (def.type === 'enum' || def.type === 'literal') {
      if (checks.length) no('a check on an enum')
      const values = [...node._zod.values]
      if (!values.every((v) => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean')) no('an enum value that is not a string, number or boolean')
      out.enum = values
      const probes = [null, '\u0000 not a member', -0.123456789, {}].map((p) => issuesOf(node, p))
      if (!probes.every((i) => i.length === 1 && i[0].code === probes[0][0].code && i[0].message === probes[0][0].message)) no('an enum message that depends on the value')
      table[`${sp}/enum`] = [0, probes[0][0].code, probes[0][0].message, 0, 1]
    } else if (def.type === 'array') {
      const el = def.element
      out.type = 'array'; here.a = 1
      const len = []
      table[`${sp}/type`] = { t: typeEntry(node, 'array', [null, 1, true, {}]), l: len, s: checks.every((c) => c._zod.def.check === 'custom' || countsCharacters(c)) ? 2 : 1 }
      // A length check also runs on a string or anything else with a length.
      const origins = (n, pick, what) => [one(node, 'a'.repeat(n), pick, what), one(node, { length: n }, pick, what)].map((x) => x[1])
      const filled = (n) => new Array(n).fill(null)
      checks.forEach((c, rank) => {
        const d = c._zod.def
        if (d.check === 'custom') return
        const n = d.check === 'min_length' ? d.minimum : d.check === 'max_length' ? d.maximum : d.check === 'length_equals' ? d.length : no(`the array check ${d.check} is not carried`)
        if (n > 10000) no('a very long array bound')
        const small = (i) => i.code === 'too_small' && (d.check === 'length_equals' ? i.exact === true : i.minimum === n)
        const big = (i) => i.code === 'too_big' && (d.check === 'length_equals' ? i.exact === true : i.maximum === n)
        if (d.check !== 'max_length' && n >= 1) { len.push([0, n, rank, 'too_small', ...origins(n - 1, small, 'min')]); put('minItems', n, [rank, ...one(node, filled(n - 1), small, 'min'), 1]) }
        // Longer than a maximum: zod 4.6.7 reports that and does not read the
        // items, 4.3.6 reads them all the same.
        const reads = () => [null, {}, '', 0].some((v) => issuesOf(node, new Array(n + 1).fill(v)).some((i) => i.path.length > 0))
        if (d.check !== 'min_length') { len.push([1, n, rank, 'too_big', ...origins(n + 1, big, 'max')]); put('maxItems', n, [rank, ...one(node, filled(n + 1), big, 'max'), reads() ? 1 : 2]) }
      })
      if (out.allOf) no('two length checks of one kind on an array')
      out.items = walk(el, `${sp}/items`, `${ip}/*`)
      const item = paths[`${ip}/*`]
      if ('d' in item) no('an array whose items have a default is not carried')
      // An item that may be missing (z.string().optional()).
      if (item.q && !item.y) { item.h = 1; kinds.holes = true }
      delete item.y
      checks.forEach((c, rank) => { if (c._zod.def.check === 'custom') refine(c._zod.def, rank, ip, def, c) })
    } else if (def.type === 'record') {
      // A record of any names: the page hands its check the values as a list
      // and keeps the names beside it, so a value is checked, ordered and
      // reported as an item of an array is, and named again at the end.
      const key = def.keyType._zod.def
      if (key.type !== 'string' || key.check || key.coerce || (key.checks || []).length || (def.mode && def.mode !== 'default')) no('a record whose keys are held to more than z.string() is not carried')
      if (checks.some((c) => c._zod.def.check !== 'custom')) no('a check on a record other than refine() is not carried')
      out.type = 'array'; table[`${sp}/type`] = { t: typeEntry(node, 'record', [null, 'a', 1, true, []]) }
      here.a = 1; here.e = 1; paths[''].v = 1; rewrites = true; kinds.records = true
      out.items = walk(def.valueType, `${sp}/items`, `${ip}/*`)
      const item = paths[`${ip}/*`]
      if ('d' in item) no('a record whose values have a default is not carried')
      if (item.q && !item.y) { item.h = 1; kinds.holes = true }
      delete item.y
      checks.forEach((c, rank) => refine(c._zod.def, rank, ip, def, c))
    } else if (def.type === 'object') {
      // A strict object (z.strictObject, .strict()): zod names every key it
      // was not told about in one issue of the object, after what it says
      // about the fields. The page finds those keys itself, as zod does
      // (every enumerable key, an inherited one and one holding undefined
      // included), so the written schema says nothing about them.
      // A loose object (z.looseObject, .loose(), .passthrough()): zod hands
      // back every key it was not told about, after the fields. The page
      // copies them the same way, so the written schema says nothing of them.
      const rest = def.catchall ? def.catchall._zod.def : null
      if (rest && (rest.type === 'unknown' || rest.type === 'any') && !(rest.checks || []).length) { here.l = 1; kinds.loose = true } else if (def.catchall) {
        if (rest.type !== 'never') no('a loose or catchall object is not carried')
        const said = [['\u0000a'], ['\u0000a', '\u0000b']].map((keys) => { const hit = issuesOf(node, Object.fromEntries(keys.map((k) => [k, 1]))).filter((i) => i.path.length === 0 && i.code === 'unrecognized_keys'); if (hit.length !== 1) no('zod did not report an unknown key of a strict object the way the build expects'); return hit[0].message })
        if (said[0] === 'Unrecognized key: "\u0000a"' && said[1] === 'Unrecognized keys: "\u0000a", "\u0000b"') here.s = 1
        else if (said[0] === said[1]) here.s = said[0]
        else no('a strict object whose message is a function of the keys is not carried')
        paths[''].z = 1
      }
      if (checks.some((c) => c._zod.def.check !== 'custom')) no('a check on an object other than refine() is not carried')
      out.type = 'object'; table[`${sp}/type`] = { t: typeEntry(node, 'object', [null, 'a', 1, true]) }
      out.properties = {}; const required = []; here.k = Object.keys(def.shape)
      for (const k of here.k) {
        if (k === '__proto__') no('a __proto__ key')
        const child = def.shape[k]
        out.properties[k] = walk(child, `${sp}/properties/${esc(k)}`, `${ip}/${esc(k)}`)
        const at = paths[`${ip}/${esc(k)}`]
        if (!at.q && !('d' in at)) required.push(k)
        // any() and unknown(): zod reports the key where it is absent, and
        // takes it where it holds undefined. The page looks for the key.
        if (at.y) {
          delete at.y
          const gone = issuesOf(node, {}).filter((i) => i.path.length === 1 && i.path[0] === k)
          if (gone.length > 1) no('zod reports more than one thing for a missing value here')
          if (gone.length) { at.m = [gone[0].code, gone[0].message]; paths[''].y = 1; kinds.missing = true }
        }
      }
      if (required.length) out.required = required
      checks.forEach((c, rank) => refine(c._zod.def, rank, ip, def, c))
    } else no(KINDS[def.type] || `${def.type} is not carried`)
    if (turned) {
      transform(turned.out._zod.def, checks.length, ip, here)
      ;(turned.checks || []).forEach((c, i) => refine(c._zod.def, checks.length + 1 + i, ip, turned, c))
    }
    // null beside what the field takes: a type the check lets through, and
    // a member of an enum.
    if (nullable) {
      if (out.type) out.type = [out.type, 'null']
      if (out.enum) out.enum = out.enum.concat(null)
    }
    return out
  }
  // A resolver always receives a form. safeParse also takes a scalar or an
  // array as the whole document. Root wrappers have no parent to handle a
  // missing key, so they stay with zod.
  const root = schema._zod.def.type
  if (root !== 'object' && root !== 'union' && !(opts.parse && ['string', 'number', 'boolean', 'enum', 'literal', 'array'].includes(root))) no(schema._zod.def.type === 'pipe' ? 'the schema is a transform or a pipe, which is not carried' : 'the schema is not an object')
  // A discriminated union: the option the value names, which the document of
  // the check holds under its number, and none where the value names no
  // option. zod reports that at the field that names it.
  function tagged (def, node, here, out, sp, ip, put, nullable) {
    const tag = def.discriminator
    if (def.unionFallback) no('a discriminated union that falls back to a union is not carried')
    if (def.options.length > 32) no('a discriminated union of more than 32 options is not carried')
    const names = def.options.map((o) => { const v = (o._zod.propValues || {})[tag]; const l = v ? [...v] : []; if (!l.length || !l.every((x) => typeof x === 'string' || typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x)))) no('a discriminated union whose options are not named by texts, numbers or booleans is not carried'); return l })
    let other = '\u0000'; while (names.flat().includes(other)) other += '\u0000'
    const said = issuesOf(node, { [tag]: other })
    if (said.length !== 1 || said[0].code !== 'invalid_union' || said[0].path.length !== 1 || said[0].path[0] !== tag || (said[0].errors || []).length) no('a discriminated union that says something else of a value that names no option is not carried')
    here.t = [tag, names]; here.k = names.map((_, i) => String(i)); paths[''].v = 1; rewrites = true; kinds.unions = true; kinds.tagged = true
    out.type = 'object'; table[`${sp}/type`] = { t: typeEntry(node, 'object', [null, 'a', 1, true, []]) }
    put('minProperties', 1, [0, 'invalid_union', said[0].message, 1])
    out.properties = {}
    here.k.forEach((k, i) => { out.properties[k] = walk(def.options[i], `${sp}/properties/${k}`, `${ip}/${k}`) })
    if (nullable) out.type = ['object', 'null']
    return out
  }
  const json = walk(schema, '#', '')
  const folded = Object.keys(paths).filter((p) => paths[p].g || paths[p].t)
  if (folded.length) {
    if (paths[''].z || paths[''].y) no('a union beside a strict object or a field of any() is not carried')
  }
  // How this zod words a number that is not finite, asked of the schema.
  const each = (l) => l.flatMap((i) => i.code === 'invalid_union' ? [i, ...i.errors.flatMap(each)] : [i])
  if (each(issuesOf(schema, Infinity)).some((i) => i.code === 'invalid_type' && /^Invalid input: expected \w+, received number$/.test(i.message))) kinds.number = true
  return { json, table, paths, rewrites, refines: refines.length ? refines : null, fns, asked, strict: paths[''].z === 1, indexed, kinds, notes }
}

// Why a plan cannot answer safeParse, where it can answer a resolver: an
// issue's path is rebuilt on the page from the place of the issue, a key as a
// string and an item of an array as a number, and a refine's own `path` is
// only known as text. So one that names an index, or that leads through an
// array, is refused; null where there is none.
export function parseRefusal (plan) {
  if (plan.kinds.unions) return 'a union is not carried for safeParse'
  if (plan.kinds.records) return 'a record is not carried for safeParse'
  if (plan.indexed) return 'a refine whose path names an index is not carried for safeParse'
  for (const r of plan.refines || []) {
    let pat = r[0]
    if (r[4] === '' || r[4] === 1) continue
    if (plan.paths[pat] && plan.paths[pat].a) return 'a refine with a path, written on an array, is not carried for safeParse'
    for (const seg of r[4].slice(1).split('/')) { pat += '/' + seg; if (plan.paths[pat] && plan.paths[pat].a) return 'a refine whose path leads into an array is not carried for safeParse' }
  }
  return null
}

// What schema.parse(value) needs on the page, { values, issue, read }, for a schema
// whose whole error is one constant: an enum or a literal. It is held to
// zod's own parse here, on the values, on what is near them and on what is
// not a value at all: what comes back, and everything of the error a catch
// can read. A zod that throws something else keeps the call.
export function planThrow (schema, make = thrower) {
  const def = schema._zod.def
  if (def.type !== 'enum' && def.type !== 'literal') no('parse() is carried for an enum or a literal: the error of another schema says more than the build carries')
  if ((def.checks || []).length) no(`a check on ${def.type === 'enum' ? 'an enum' : 'a literal'}`)
  if (typeof def.error === 'function' && def.error.length) no('a message that depends on the value')
  const values = [...schema._zod.values]
  if (!values.length || !values.every((v) => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)))) no('an enum value that is not a string, number or boolean')
  const said = schema.safeParse('\u0000 not a member')
  if (said.success || said.error.issues.length !== 1) no('zod did not report one issue for a value that is not a member')
  const issue = said.error.issues[0]
  if (JSON.stringify(JSON.parse(JSON.stringify(issue))) !== JSON.stringify(issue) || Object.values(issue).some((v) => v === undefined || typeof v === 'function')) no('an issue that cannot be written down')
  const text = JSON.stringify(issue)
  let read = false
  try { schema.parse('\u0000 not a member') } catch (e) { read = typeof (Object.getOwnPropertyDescriptor(e, 'message') || {}).get === 'function' }
  const mine = make(values, () => JSON.parse(text), read)
  // Where zod keeps its methods, on the error or on its class, changed between
  // versions; what toString gives is compared on its own.
  const HIDDEN = new Set(['_zod', 'toString', 'format', 'flatten', 'addIssue', 'addIssues', 'isEmpty', 'stack', 'cause'])
  const seen = (s, v) => {
    let out
    try { out = s.parse(v) } catch (e) {
      const own = Object.getOwnPropertyNames(e).filter((k) => !HIDDEN.has(k)).sort().map((k) => { const d = Object.getOwnPropertyDescriptor(e, k); return [k, d.enumerable, d.configurable, 'value' in d] })
      return JSON.stringify([e instanceof Error, e.constructor.name, Object.prototype.toString.call(e), e.name, e.message, String(e), e.issues, JSON.stringify(e), Object.keys(e), own, String(e.stack).startsWith('ZodError: ' + e.message)])
    }
    return Object.is(out, v) ? 'the value' : 'another value'
  }
  const near = values.flatMap((v) => [v, String(v), Number(v), [v], v + ' ', ' ' + v, String(v).toUpperCase(), String(v).toLowerCase(), Object(v)])
  for (const v of [...near, undefined, null, '', 0, -0, 1, NaN, Infinity, true, false, {}, [], Symbol('x'), () => 1, 1n, new Date(0), 'constructor', '__proto__', 'toString']) if (seen(schema, v) !== seen(mine, v)) no('zod throws an error here that the build does not make')
  return { values, issue, read }
}

// The zod a file imports, as that file resolves it: the value its local name
// stands for, or null (not zod 4, not found).
export function zodFor (file, source, kind) {
  try {
    const mod = createRequire(file)(source)
    const z = kind === 'named' ? mod.z : kind === 'default' ? (mod.default || mod) : mod
    return z && typeof z.object === 'function' ? z : null
  } catch { return null }
}

// A value of each kind a form can hand a field, and values that pass a leaf.
export const POOL = [undefined, null, '', ' ', 'a', 'ab', 'abc', '@ab', 'A!1', 'Ab!1x', 'abc123', 'user_name', 'Abcdef1!', 'Passw0rd!', '123456', '1234567890', '42', ' 7 ', '1e3', '2024-01-01', 'https://example.com', '+15555550100', '  ab ', ' A@B.CO ', 'ABC', 'Stra\u00dfe', 'abcdefghijklmnopqrstuvwxyz0123456789', 'a@b.co', 'A1b2c3d4', '12345', '123e4567-e89b-42d3-a456-426614174000', 0, 1, -1, 0.5, 17, 18, 100, 1e9, 2 ** 60, NaN, Infinity, true, false, [], ['a'], ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'], {}, { length: 1 }, { length: 99 }, new Date(0), '\u{1f600}', '\u{1f600}\u{1f600}', '\u{1f600}\u{1f600}\u{1f600}', 'a\u{1f600}', '\ud83d', 'a\ude00b']
// Texts about as long as a bound, in characters and in code units: an emoji is
// one character and two units, and zod counted units before it counted characters.
export const longAs = (n) => !Number.isInteger(n) || n < 0 || n > 10000 ? [] : [...new Set([n - 1, n, n + 1].filter((k) => k >= 0).flatMap((k) => ['a'.repeat(k), '\u{1f600}'.repeat(k), '\u{1f600}'.repeat(k >> 1) + 'a'.repeat(k & 1)]))]
// Strings a regex() of a field may match, for a field no value of the pool
// passes: the pattern read as literal characters, single-character atoms
// (a class, `.`, an escape such as \d), groups with alternatives (the first
// is taken), the anchors ^ and $, and quantifiers. Each quantified part is
// written at its least count, then at counts raised step by step and kept
// within its bounds, so a length check beside the pattern can be met. Empty
// for anything else (a lookaround, a back reference, \b), for a count over
// SAMPLE_MAX, and a sample over SAMPLE_MAX characters is not written. These
// are only candidates: the field's own safeParse decides, and the build's
// check then holds the plan to zod as for any other sample.
const ONE = 'aA0zZ9-_ .@+#/:'
const SAMPLE_MAX = 1024
function patternSamples (re) {
  try { return samplesOf(re) } catch { return [] }
}
function samplesOf (re) {
  const src = re.source; const flags = re.flags.replace(/[gy]/g, ''); let i = 0
  const fail = () => { throw ONE }
  // A character the atom matches: one of ONE, or one the atom itself writes.
  const one = (atom) => { const r = new RegExp(`^(?:${atom})$`, flags); for (const c of ONE + atom.replace(/[\\[\]^-]/g, '')) if (r.test(c)) return { lit: c }; return fail() }
  function alt () { const first = seq(); while (src[i] === '|') { i++; seq() } return first }
  function seq () {
    const items = []
    while (i < src.length && src[i] !== '|' && src[i] !== ')') {
      let node; const c = src[i]
      if (c === '^' || c === '$') { i++; continue }
      if (c === '(') {
        i++
        if (src[i] === '?') { if (src[i + 1] !== ':') fail(); i += 2 }
        node = alt(); if (src[i] !== ')') fail(); i++
      } else if (c === '[') {
        let j = i + 1; if (src[j] === '^') j++; if (src[j] === ']') j++
        while (j < src.length && src[j] !== ']') j += src[j] === '\\' ? 2 : 1
        if (j >= src.length) fail()
        node = one(src.slice(i, j + 1)); i = j + 1
      } else if (c === '\\') {
        const e = src[i + 1]
        if (e === undefined || /[bB1-9kc]/.test(e)) fail()
        let len = 2
        if (e === 'x') len = 4
        else if (e === 'u') len = src[i + 2] === '{' ? src.indexOf('}', i) - i + 1 : 6
        else if (e === 'p' || e === 'P') len = src.indexOf('}', i) - i + 1
        if (len < 2) fail()
        // An escaped character that is not a class stands for itself.
        const hex = e === 'x' || e === 'u' ? src.slice(i + 2, i + len).replace(/[{}]/g, '') : null
        node = hex !== null ? (/^[0-9a-fA-F]+$/.test(hex) ? { lit: String.fromCodePoint(parseInt(hex, 16)) } : fail()) : /[dDwWsSpPnrtfv0]/.test(e) ? one(src.slice(i, i + len)) : /[A-Za-z0-9]/.test(e) ? fail() : { lit: e }
        i += len
      } else if ('*+?{}'.includes(c)) fail()
      else { node = c === '.' ? one('.') : { lit: c }; i++ }
      let min = 1; let max = 1; const q = src[i]
      if (q === '*' || q === '+' || q === '?') { min = q === '+' ? 1 : 0; max = q === '?' ? 1 : Infinity; i++ } else if (q === '{') {
        const m = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(i)); if (!m) fail()
        min = +m[1]; max = m[2] === undefined ? min : m[3] === '' ? Infinity : +m[3]; i += m[0].length
        if (min > SAMPLE_MAX) fail()
      }
      if (min !== 1 || max !== 1) { if (src[i] === '?') i++; node = { rep: node, min, max } }
      items.push(node)
    }
    return { seq: items }
  }
  const write = (n, k) => {
    let out
    if (n.lit !== undefined) out = n.lit
    else if (n.seq) out = n.seq.map((x) => write(x, k)).join('')
    else { const part = write(n.rep, k); const times = Math.min(n.max, Math.max(n.min, k)); if (part.length * times > SAMPLE_MAX) fail(); out = part.repeat(times) }
    if (out.length > SAMPLE_MAX) fail()
    return out
  }
  const tree = alt()
  if (i !== src.length) return []
  const out = new Set()
  for (const k of [0, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 64]) { try { out.add(write(tree, k)) } catch (e) { if (e !== ONE) throw e } }
  return [...out]
}
const regexSamples = (def) => def.type === 'string' ? (def.checks || []).map((c) => c._zod.def).filter((d) => d.check === 'string_format' && d.pattern instanceof RegExp).flatMap((d) => patternSamples(d.pattern)) : []

export const copyOf = (d) => { if (Array.isArray(d)) return d.map(copyOf); if (d === null || typeof d !== 'object' || Object.getPrototypeOf(d) !== Object.prototype) return d; const o = {}; for (const k of Object.keys(d)) { if (k === '__proto__') Object.defineProperty(o, k, { value: copyOf(d[k]), enumerable: true, writable: true, configurable: true }); else o[k] = copyOf(d[k]) } return o }
// An object that is not a plain one is written with what it inherits, so a
// prototype an answer should not have is a difference like any other.
export const show = (x) => JSON.stringify(x, (k, v) => v === undefined ? '\u0000undefined' : typeof v === 'number' && !Number.isFinite(v) ? '\u0000' + String(v) : v !== null && typeof v === 'object' && !Array.isArray(v) && k !== '\u0000proto' && Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null ? { '\u0000proto': Object.getPrototypeOf(v), ...v } : v)

// Whether the plan answers as the schema does: zod's issues (path, code,
// message, in order) and the data it returns, on a document that passes, on
// that document with each field in turn missing and holding each value of
// the pool, and on documents with several fields wrong. `validate` is the
// check compiled from plan.json with plain errors.
//
// A function the page gives (`given`) is not known here, and one that takes
// none of the values the build has leaves it without a document that passes.
// Either is held to zod with answers written for it: all yes, all no, each no
// in turn, and by the value. Both sides then have to ask the same functions
// for the same values in the same order. The build's own copy of a function is
// asked too, on the same documents.
// `keep` is handed the documents, for a second comparison (src/zod-direct.js).
export function selfCheck (schema, plan, validate, parse = false, keep = null) {
  const given = plan.fns.some((fn) => fn.given !== undefined)
  if (!given) {
    try { return holdTo(schema, plan, validate, parse, null, null, keep) } catch (e) { if (!e || !e.sample || !plan.asked.some(Boolean)) throw e }
  }
  const real = plan.asked.map((a) => a && a[0].fn)
  const log = []; let answer = () => true; let made = null
  const show = (v) => { try { return JSON.stringify(v, (k, x) => x === undefined ? '\u0000u' : typeof x === 'number' && !Number.isFinite(x) ? '\u0000' + x : x) } catch { return typeof v } }
  const asks = plan.asked.map((a, k) => a && ((v, ctx) => { const text = show(v); log.push(k + text)
    const yes = answer(k, text)
    if (!a[0].reports) return yes
    // One issue or two, on the value itself, a field of it or further in.
    if (!yes) { ctx.addIssue({ code: 'custom', message: `no ${k}`, path: [[], ['zz'], undefined, ['zz', 0, 'a/b~']][text.length & 3] }); if (text.length & 4) ctx.addIssue({ path: ['zz'] }) }
  }))
  // Two places of a schema may share one check: the first of them stands for both.
  const first = plan.asked.map((a) => a && plan.asked.findIndex((b) => b && b[0] === a[0]))
  const fns = plan.fns.map((fn, k) => plan.asked[k] ? plan.asked[k][1](asks[first[k]]) : fn)
  const used = [...new Set(first.filter((k) => k !== null))]
  const byValue = (salt) => (k, text) => { let h = salt + k * 31; for (let i = 0; i < text.length; i++) h = (h * 33 + text.charCodeAt(i)) | 0; return ((h >>> 7) & 3) !== 0 }
  try {
    plan.asked.forEach((a, k) => { if (a) a[0].fn = asks[first[k]] })
    for (const say of [() => true, () => false, ...(used.length > 1 ? used.map((no) => (k) => k !== no) : []), byValue(1), byValue(2)]) {
      answer = say; log.length = 0
      const differs = holdTo(schema, { ...plan, fns }, validate, parse, log, made, (docs) => { made = docs })
      if (differs !== null) return differs
    }
  } finally { plan.asked.forEach((a, k) => { if (a) a[0].fn = real[k] }) }
  if (keep) keep(made)
  return given ? null : holdTo(schema, plan, validate, parse, null, made)
}
const ran = (f) => { try { return f() } catch (e) { return { threw: `${e && e.name}: ${e && e.message}` } } }
function holdTo (schema, plan, validate, parse, log = null, made = null, keep = null) {
  const rt = RT[+!!plan.rewrites][+!!(plan.kinds && plan.kinds.number)]
  // Each option of a union is the sample in turn.
  let unions = 1; const docs = made || []
  for (let turn = 0; !made && turn < unions; turn++) docs.push(...samples(turn))
  if (keep) keep(docs)
  // What the functions were asked by zod, and then by the build.
  const asked = () => log ? log.splice(0).join('\n') : ''
  asked()
  let calls = 0
  function samples (turn) {
  const leaves = []; const arrays = []; const objects = []; const bounds = []; const named = []; const records = []
  const good = (node, ip) => {
    let def = node._zod.def; let optional = false
    // The sample is one the field itself takes, under optional(), nullable()
    // and default(): null and a missing value are handed to it further down.
    while (def.type === 'optional' || def.type === 'nullable' || def.type === 'default') { if (def.type !== 'nullable') optional = true; node = def.innerType; def = node._zod.def }
    // Under a transform, what it is given; the sample is put to the whole.
    const whole = node
    if (def.type === 'pipe' && def.out._zod.def.type === 'transform') { node = def.in; def = node._zod.def }
    if (def.type === 'union') { leaves.push(ip); unions = Math.max(unions, def.options.length); if (def.discriminator !== undefined) named.push([ip.concat(def.discriminator), def.options.flatMap((o) => [...(o._zod.propValues || {})[def.discriminator] || []])]); return good(def.options[turn % def.options.length], ip) }
    if (def.type === 'object') { objects.push(ip); const out = {}; for (const [k, child] of Object.entries(def.shape)) out[k] = good(child, ip.concat(k)); return out }
    if (def.type === 'record') {
      // Two names, one of them written as a path is not.
      objects.push(ip); leaves.push(ip); const value = good(def.valueType, ip.concat('a')); records.push(ip)
      return { a: value, 'b/~.c': copyOf(value) }
    }
    if (def.type === 'array') {
      // Two items where the bounds allow, the first of them varied below.
      const bound = (kind) => { const c = (def.checks || []).map((x) => x._zod.def).find((d) => d.check === kind || d.check === 'length_equals'); return c === undefined ? undefined : c.check === 'length_equals' ? c.length : kind === 'min_length' ? c.minimum : c.maximum }
      const min = bound('min_length') || 0; const max = bound('max_length')
      const n = Math.max(min, Math.min(2, max === undefined ? 2 : max))
      if (n > 50) throw new ZodRefused('an array that needs many items')
      const before = [leaves.length, arrays.length, objects.length]
      const item = good(def.element, ip.concat(0))
      // An array that has to be empty has no first item to vary.
      if (n === 0) { leaves.length = before[0]; arrays.length = before[1]; objects.length = before[2] }
      arrays.push({ ip, item, n, min, max })
      return Array.from({ length: n }, () => copyOf(item))
    }
    const candidates = def.type === 'enum' ? Object.values(def.entries) : def.type === 'literal' ? def.values : POOL.concat(regexSamples(def.type === 'pipe' ? def.out._zod.def : def))
    const ok = candidates.find((c) => c !== undefined && ran(() => whole.safeParse(c)).success)
    if (ok === undefined && !optional) throw Object.assign(new ZodRefused(`${ip.join('.')}: the build has no sample value that passes this field's rules, so it could not hold the form to zod`), { sample: true })
    leaves.push(ip)
    const near = def.type === 'pipe' ? def.out._zod.def : def
    if (near.type === 'string') { const l = (near.checks || []).map((c) => c._zod.def).flatMap((d) => longAs(d.check === 'min_length' ? d.minimum : d.check === 'max_length' ? d.maximum : d.check === 'length_equals' ? d.length : -1)); if (l.length) bounds.push([ip, l]) }
    return ok
  }
  const base = good(schema, [])
  const copy = copyOf
  const at0 = (d, ip) => { let v = d; for (const k of ip) v = v[k]; return v }
  // Where a union in the document already holds something else, a path inside
  // one of its options leads nowhere and the document stays as it is.
  const set = (d, ip, v, drop) => { if (!ip.length) return drop ? undefined : v; const o = copy(d); let at = o; for (let i = 0; i < ip.length; i++) { if (i) at = at[ip[i - 1]]; if (at === null || typeof at !== 'object') return o } if (drop) delete at[ip[ip.length - 1]]; else at[ip[ip.length - 1]] = v; return o }
  const docs = [base, {}]
  if (schema._zod.def.type === 'union') docs.push(undefined, null, 'a', 0, [])
  if (schema._zod.def.type === 'object') {
    docs.push({ ...copy(base), ['\u0000extra']: 1 })
    // A key named __proto__, as JSON.parse writes one: it is a key like any
    // other and the fields it holds are not the document's.
    const own = (d, held) => Object.defineProperty(copy(d), '__proto__', { value: held, enumerable: true, writable: true, configurable: true })
    docs.push(own({}, copy(base)), own(base, { '\u0000extra': 1 }))
    for (const ip of leaves) if (ip.length === 1) docs.push(own(set(base, ip, undefined, true), { [ip[0]]: 1 }), own(set(base, ip, undefined, true), { [ip[0]]: at0(base, ip) }))
    if (parse) docs.push(Object.assign(Object.create({ inherited: 1 }), copy(base)))
  }
  if (parse) docs.push(undefined, null, 'a', '', 0, 1, NaN, true, false, [], [base], new Date(0))
  for (const ip of leaves) { docs.push(set(base, ip, undefined, true)); for (const v of POOL) docs.push(set(base, ip, v, false)) }
  for (const ip of records) {
    const v = at0(base, ip); if (v === null || typeof v !== 'object') continue
    for (const held of [{}, { 2: v.a, b: v.a, 1: v.a }, { a: v.a, z: null, y: v.a }, { a: undefined }, new Date(0), Object.assign(Object.create(null), v), Object.defineProperty({ a: v.a }, '__proto__', { value: null, enumerable: true })]) docs.push(set(base, ip, held, false))
  }
  for (const [ip, l] of named) for (const v of [...l, '\u0000none']) docs.push(set(base, ip, v, false))
  for (const [ip, l] of bounds) for (const v of l) docs.push(set(base, ip, v, false))
  // A value of the pool in the first item of an array that is also one short
  // of its minimum: what zod says about the item decides whether it still
  // says the array is short.
  for (const ip of leaves) for (const a of arrays) {
    if (a.min < 2 || a.ip.length >= ip.length || ip[a.ip.length] !== 0 || !a.ip.every((k, i) => ip[i] === k) || a.ip.some((x) => typeof x === 'number')) continue
    for (const v of POOL) { const d = set(base, ip, v, false); let at = d; for (const k of a.ip) at = at[k]; at.length = a.min - 1; docs.push(d) }
  }
  // An array empty, one short of its minimum, one over its maximum, long, and
  // with an item that is not there.
  for (const { ip, item, n, min, max } of arrays) {
    if (ip.some((x) => typeof x === 'number')) continue
    const of = (k) => Array.from({ length: k }, () => copyOf(item))
    for (const k of new Set([0, 1, Math.max(0, min - 1), min, n + 1, max === undefined ? 5 : max + 1, max === undefined ? 5 : max])) if (k <= 200) docs.push(set(base, ip, of(k), false))
    if (n > 0) { const holed = of(n); holed[0] = undefined; docs.push(set(base, ip, holed, false)) }
    for (const v of POOL) docs.push(set(base, ip, v, false))
    docs.push(set(base, ip, undefined, true))
    // Too long and holding something refused: whether zod says both.
    if (max !== undefined && max < 200) for (const leaf of leaves) if (n > 0 && leaf.length > ip.length && ip.every((k, i) => leaf[i] === k)) for (const v of POOL) { const d = set(set(base, ip, of(max + 1), false), leaf, v, false); docs.push(d) }
  }
  // Parents of leaves, wrong as a whole.
  const parents = new Set(leaves.filter((ip) => ip.length > 1).map((ip) => JSON.stringify(ip.slice(0, -1))))
  for (const p of parents) { for (const v of [undefined, null, 'a', 1, Infinity, [], {}]) docs.push(set(base, JSON.parse(p), v, false)); docs.push(set(base, JSON.parse(p), undefined, true)) }
  // Keys the schema does not name, in every object: one, two, one that
  // holds undefined, one that is inherited, and one beside a field that is
  // wrong or missing. A strict object names them; any other drops them.
  const at = (d, ip) => { let v = d; for (const k of ip) v = v[k]; return v }
  const extra = (d, ip, keys) => { const o = copy(d); let v = o; for (const k of [null, ...ip]) { if (k !== null) v = v[k]; if (v === null || typeof v !== 'object') return o } for (const [k, x] of keys) v[k] = x; return o }
  for (const ip of objects) {
    docs.push(extra(base, ip, [['\u0000extra', 1]]), extra(base, ip, [['zz', 1], ['\u0000extra', 'a']]), extra(base, ip, [['\u0000extra', undefined]]))
    const first = leaves.find((l) => l.length === ip.length + 1 && ip.every((k, i) => l[i] === k))
    if (first) { docs.push(extra(set(base, first, null, false), ip, [['\u0000extra', 1]]), extra(set(base, first, undefined, true), ip, [['\u0000extra', 1]])) }
    if (ip.length) { const o = copy(base); const parent = at(o, ip.slice(0, -1)); parent[ip[ip.length - 1]] = Object.assign(Object.create({ inherited: 1 }), at(o, ip)); docs.push(o) }
  }
  // Several fields wrong at once, by a fixed sequence.
  let seed = 7; const next = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 8) % n }
  for (let i = 0; i < 60 && leaves.length > 1; i++) { let d = base; for (const ip of leaves) if (next(3) === 0) d = set(d, ip, POOL[next(POOL.length)], next(5) === 0); for (const ip of objects) if (next(4) === 0) d = extra(d, ip, [['\u0000extra', 1]]); docs.push(d) }
  return docs
  }
  const copy = copyOf
  // A refine that throws, throws out of zod too: the same error, or the two
  // differ like any other answer.
  const fell = (want, got, d) => want.threw === got.threw ? null : `what is thrown on ${show(d)}`
  // The answer of safeParse itself: success, the data, and each issue's
  // code, path and message, the path as zod gives it (a number for an index).
  if (parse) {
    const mine = rt.schema({ validate }, plan.table, plan.paths, plan.refines, plan.fns)
    for (const d of docs) {
      const want = ran(() => schema.safeParse(copy(d))); const theirAsk = asked(); const got = ran(() => mine.safeParse(copy(d)))
      if (theirAsk !== asked()) return `what a refine is asked on ${show(d)}`
      calls += theirAsk.length
      if (want.threw || got.threw) { const why = fell(want, got, d); if (why) return why; continue }
      if (want.success !== got.success) return `verdict on ${show(d)}`
      if (want.success) { if (show(want.data) !== show(got.data)) return `data on ${show(d)}`; continue }
      const theirs = want.error.issues.map((i) => ({ code: i.code, path: i.path, message: i.message }))
      if (show(got.error.issues) !== show(theirs)) return `issues on ${show(d)}: zod ${show(theirs)}, the build ${show(got.error.issues)}`
    }
    return log && !calls ? 'a refine zod never asked' : null
  }
  for (const d of docs) {
    const want = ran(() => schema.safeParse(copy(d))); const theirAsk = asked()
    const got = ran(() => rt.run(validate, plan.table, plan.paths, copy(d), plan.refines, plan.fns))
    if (theirAsk !== asked()) return `what a refine is asked on ${show(d)}`
    calls += theirAsk.length
    if (want.threw || got.threw) { const why = fell(want, got, d); if (why) return why; continue }
    if (want.success !== (got.issues === undefined)) return `verdict on ${show(d)}`
    if (want.success) { if (show(want.data) !== show(got.data)) return `data on ${show(d)}`; continue }
    const flat = (l) => l.map((i) => i[3] ? [i[0], i[1], i[2], i[3].map(flat)] : [i[0], i[1], i[2]])
    const said = (l) => l.map((i) => ['' + i.path.map((s) => '/' + String(s).replace(/~/g, '~0').replace(/\//g, '~1')).join(''), i.code, i.message, ...(i.code === 'invalid_union' ? [i.errors.map(said)] : [])])
    const mine = flat(got.issues)
    const theirs = said(want.error.issues)
    if (show(mine) !== show(theirs)) return `issues on ${show(d)}: zod ${show(theirs)}, the build ${show(mine)}`
  }
  return log && !calls ? 'a refine zod never asked' : null
}

// --- reading a file ---------------------------------------------------------

// A walk over the syntax tree that passes each node its chain of parents,
// [parent, key under the parent, the parent's chain]. Other passes of the
// build hang their own references on nodes, so only a node's own syntax is
// followed and no node is entered twice.
const SKIP = new Set(['loc', 'range', 'extra', 'leadingComments', 'trailingComments', 'innerComments', 'parent'])
const walk = (root, f) => {
  const seen = new Set()
  const go = (n, up) => {
    if (seen.has(n)) return
    seen.add(n)
    if (f(n, up) === false) return
    for (const k of Object.keys(n)) {
      if (SKIP.has(k) || k[0] === '_') continue
      const v = n[k]
      if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') go(c, [n, k, up]) } else if (v && typeof v.type === 'string') go(v, [n, k, up])
    }
  }
  if (root && typeof root.type === 'string') go(root, null)
}
// An identifier that stands for a value or a type, not a property name.
const isName = (n, up) => {
  if (!up) return true
  const p = up[0]; const k = up[1]
  if ((p.type === 'MemberExpression' || p.type === 'OptionalMemberExpression') && k === 'property' && !p.computed) return false
  if ((p.type === 'ObjectProperty' || p.type === 'ObjectMethod' || p.type === 'ClassProperty' || p.type === 'ClassMethod') && k === 'key' && !p.computed) return false
  if (p.type === 'TSQualifiedName' && k === 'right') return false
  if (p.type === 'JSXAttribute' || p.type === 'LabeledStatement' || p.type === 'BreakStatement' || p.type === 'ContinueStatement') return false
  return true
}

// What a zodResolver rewrite reads of a file: zod under one local name
// (`import { z }`, `import * as z` or `import z`, alone in its statement),
// zodResolver by name, the top-level `const x = ...` statements of one
// declarator, and the names the file exports them under.
// Methods that change what they are called on, and the functions of Object and
// Reflect that change their first argument.
const WRITES = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin', 'add', 'delete', 'set', 'clear', 'compile'])
const WRITERS = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf', 'set', 'deleteProperty'])
export function readZodFile (ast, needResolver = true) {
  let zod = null; let resolver = null
  const consts = new Map(); const exports = new Map()
  // Every name the top of the file binds, however it does.
  const bound = new Set()
  // What the file imports by name as a value, and what it hands on from
  // other modules without naming it (`export { x } from`, `export * from`).
  const imports = new Map(); const reexports = { named: new Map(), star: [] }
  // `import * as x`: the name, and the module it stands for.
  const spaces = new Map()
  const one = (stmt, decl, exported) => {
    // An enum of texts is an object of them that nothing changes.
    if (decl.type === 'TSEnumDeclaration') {
      const name = decl.id.name
      if (consts.has(name) || decl.declare) twice.add(name)
      consts.set(name, { stmt, init: decl, exported })
      if (exported) exports.set(name, name)
      return
    }
    if (decl.type === 'FunctionDeclaration' && decl.id) {
      consts.set(decl.id.name, { stmt, init: decl, exported })
      if (exported) exports.set(decl.id.name, decl.id.name)
      return
    }
    if (decl.type !== 'VariableDeclaration' || decl.kind !== 'const' || decl.declarations.length !== 1 || decl.declarations[0].id.type !== 'Identifier' || !decl.declarations[0].init) return
    const name = decl.declarations[0].id.name
    consts.set(name, { stmt, init: decl.declarations[0].init, exported })
    if (exported) exports.set(name, name)
  }
  const twice = new Set()
  for (const st of ast.program.body) {
    const d = (st.type === 'ExportNamedDeclaration' || st.type === 'ExportDefaultDeclaration') && st.declaration ? st.declaration : st
    if (d.type === 'ImportDeclaration' && d.importKind !== 'type') for (const sp of d.specifiers) { if (sp.importKind !== 'type') bound.add(sp.local.name) } else if (d.type === 'VariableDeclaration') { for (const x of d.declarations) walk(x.id, (n) => { if (n.type === 'Identifier') bound.add(n.name) }) } else if (d.id && d.id.name && !d.type.startsWith('TS')) bound.add(d.id.name)
  }
  for (const stmt of ast.program.body) {
    if (stmt.type === 'ImportDeclaration' && stmt.importKind !== 'type') {
      for (const sp of stmt.specifiers) if (sp.type === 'ImportNamespaceSpecifier') spaces.set(sp.local.name, stmt.source.value)
      for (const sp of stmt.specifiers) if (sp.type === 'ImportSpecifier' && sp.importKind !== 'type') imports.set(sp.local.name, { stmt, sp, imported: sp.imported.name || sp.imported.value, source: stmt.source.value })
      if (stmt.source.value === ZOD_RESOLVERS) {
        for (const sp of stmt.specifiers) if (sp.type === 'ImportSpecifier' && sp.importKind !== 'type' && (sp.imported.name || sp.imported.value) === 'zodResolver') resolver = { stmt, local: sp.local.name }
      } else if ((stmt.source.value === 'zod' || stmt.source.value === 'zod/v4') && stmt.specifiers.length === 1) {
        const sp = stmt.specifiers[0]
        const kind = sp.type === 'ImportNamespaceSpecifier' ? 'namespace' : sp.type === 'ImportDefaultSpecifier' ? 'default' : sp.importKind !== 'type' && (sp.imported.name || sp.imported.value) === 'z' ? 'named' : null
        if (kind) zod = { stmt, local: sp.local.name, kind, source: stmt.source.value }
      }
    } else if (stmt.type === 'VariableDeclaration' || stmt.type === 'FunctionDeclaration' || stmt.type === 'TSEnumDeclaration') one(stmt, stmt, false)
    else if (stmt.type === 'ExportNamedDeclaration' && stmt.exportKind !== 'type') {
      if (stmt.declaration) one(stmt, stmt.declaration, true)
      else if (!stmt.source) { for (const sp of stmt.specifiers) if (sp.type === 'ExportSpecifier' && sp.exportKind !== 'type' && sp.local.type === 'Identifier') { exports.set(sp.exported.name || sp.exported.value, sp.local.name); const c = consts.get(sp.local.name); if (c) c.exported = true } }
      else { for (const sp of stmt.specifiers) if (sp.type === 'ExportSpecifier' && sp.exportKind !== 'type' && sp.local.type === 'Identifier') reexports.named.set(sp.exported.name || sp.exported.value, { source: stmt.source.value, imported: sp.local.name }) }
    } else if (stmt.type === 'ExportAllDeclaration' && stmt.exportKind !== 'type' && !stmt.exported) reexports.star.push(stmt.source.value)
  }
  // A constant declared inside a function, a component's body say: read like
  // one at the top of the file where the file declares that name once (the
  // caller checks). Its source still may name nothing but zod and constants,
  // so one built from a prop or a translation function is not read.
  walk(ast.program, (n, up) => {
    if (n.type !== 'VariableDeclaration' || !up || up[0].type === 'Program' || up[0].type === 'ExportNamedDeclaration') return
    if (up[0].type !== 'BlockStatement' || n.kind !== 'const' || n.declarations.length !== 1 || n.declarations[0].id.type !== 'Identifier' || !n.declarations[0].init) return
    const name = n.declarations[0].id.name
    if (!consts.has(name) && !bound.has(name)) consts.set(name, { stmt: n, init: n.declarations[0].init, exported: false, local: true })
  })
  // Names the file writes to after they are declared: a copy of one could
  // hold another value than the original.
  const written = new Set(twice)
  const rootOf = (n) => { while (n && (n.type === 'MemberExpression' || n.type === 'TSNonNullExpression' || n.type === 'TSAsExpression')) n = n.type === 'MemberExpression' ? n.object : n.expression; return n && n.type === 'Identifier' ? n.name : null }
  const target = (n) => {
    if (!n) return
    if (n.type === 'ObjectPattern') n.properties.forEach((q) => target(q.type === 'RestElement' ? q.argument : q.value))
    else if (n.type === 'ArrayPattern') n.elements.forEach(target)
    else if (n.type === 'AssignmentPattern') target(n.left)
    else if (n.type === 'RestElement') target(n.argument)
    else { const r = rootOf(n); if (r) written.add(r) }
  }
  walk(ast.program, (n) => {
    if (n.type === 'AssignmentExpression' || n.type === 'ForOfStatement' || n.type === 'ForInStatement') target(n.left)
    else if (n.type === 'UpdateExpression' || (n.type === 'UnaryExpression' && n.operator === 'delete')) target(n.argument)
    else if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression') {
      const m = n.callee
      if (m.computed) target(m.object)
      else if (WRITES.has(m.property.name)) target(m.object)
      if (m.object.type === 'Identifier' && (m.object.name === 'Object' || m.object.name === 'Reflect') && !m.computed && WRITERS.has(m.property.name)) target(n.arguments[0])
    }
  })
  // Names that stand somewhere the file could hand their value on: anything
  // but reading a member, spreading, looping over or giving it to zod.
  const handed = new Set()
  // `z.number().max(LIMITS.max)`: the name the calls start from.
  const madeBy = (n) => { let member = false; while (n && /^(?:Call|Member)Expression$/.test(n.type)) { if (n.type === 'MemberExpression') member = true; n = n.type === 'CallExpression' ? n.callee : n.object } return member && n && n.type === 'Identifier' ? n.name : null }
  // Object.keys(x) gives new texts and nothing of `x`, and so does a function
  // of the file that does nothing else with what it is given there.
  const asksKeys = (p, k) => p.type === 'CallExpression' && k === 'arguments' && p.arguments.length === 1 && p.callee.type === 'MemberExpression' && !p.callee.computed && p.callee.object.type === 'Identifier' && p.callee.object.name === 'Object' && p.callee.property.name === 'keys' && !consts.has('Object') && !imports.has('Object')
  const keysOnly = new Map()
  const givesKeys = (p, k, n) => {
    if (p.type !== 'CallExpression' || k !== 'arguments' || p.callee.type !== 'Identifier' || written.has(p.callee.name)) return false
    const c = consts.get(p.callee.name); const at = p.arguments.indexOf(n)
    if (!c || c.local || !isFn(c.init) || p.arguments.slice(0, at).some((a) => a.type === 'SpreadElement')) return false
    const key = p.callee.name + ':' + at
    if (!keysOnly.has(key)) {
      const q = c.init.params[at]
      let ok = !!q && q.type === 'Identifier' && !c.init.async && !c.init.generator
      if (ok) walk(c.init.body, (x, up) => { if ((x.type === 'Identifier' && isName(x, up) && x.name === q.name && !(up && asksKeys(up[0], up[1]))) || (x.type === 'Identifier' && (x.name === 'arguments' || x.name === 'eval'))) ok = false })
      keysOnly.set(key, ok)
    }
    return keysOnly.get(key)
  }
  walk(ast.program, (n, up) => {
    if (n.type !== 'Identifier' || !up || !isName(n, up)) return
    if (asksKeys(up[0], up[1]) || givesKeys(up[0], up[1], n)) return
    // The value of a member is handed on like the whole (`const l = o.list`).
    while ((up[0].type === 'MemberExpression' || up[0].type === 'OptionalMemberExpression') && up[1] === 'object' && up[2]) up = up[2]
    const [p, k] = up
    if (k === 'id' || p.type.startsWith('TS') || p.type === 'ExportSpecifier' || p.type === 'ImportSpecifier') return
    if (p.type === 'SpreadElement' || (p.type === 'ForOfStatement' && k === 'right') || p.type === 'BinaryExpression' || p.type === 'UnaryExpression' || p.type === 'TemplateLiteral') return
    if ((p.type === 'CallExpression' || p.type === 'OptionalCallExpression') && (k === 'callee' || (zod && madeBy(p.callee) === zod.local))) return
    handed.add(n.name)
  })
  // `export { x }` written before the constant it names.
  for (const local of exports.values()) { const c = consts.get(local); if (c) c.exported = true }
  return resolver || !needResolver ? { zod, resolver, consts, exports, imports, spaces, reexports, written, handed, bound } : null
}

// A module a schema takes a part from, read as text and never run: its zod
// import where it has one, its constants, imports and exports, with the
// source they are cut from. Read once per version of the file.
const modules = new Map()
export function readModule (file, parse) {
  let stat
  try { stat = fs.statSync(file) } catch { return null }
  if (stat.size > 1 << 18) return null
  const had = modules.get(file)
  if (had && had.mtime === stat.mtimeMs) return had.info
  let info = null
  try {
    const code = issueCodesAsText(fs.readFileSync(file, 'utf8'), parse)
    const ast = parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: false })
    info = { ...readZodFile(ast, false), code, file }
  } catch { info = null }
  // A constant inside a function of another module is not one its exports read.
  if (info) for (const [name, c] of info.consts) if (c.local) info.consts.delete(name)
  modules.set(file, { mtime: stat.mtimeMs, info })
  return info
}

// The same for a function of the module that makes a schema (pieceOf): with
// the constants inside its functions, the tree, and how often it declares
// each name.
const wholes = new Map()
export function readWhole (file, parse) {
  let stat
  try { stat = fs.statSync(file) } catch { return null }
  if (stat.size > 1 << 18) return null
  const had = wholes.get(file)
  if (had && had.mtime === stat.mtimeMs) return had.whole
  let whole = null
  try {
    const code = issueCodesAsText(fs.readFileSync(file, 'utf8'), parse)
    const ast = parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: false })
    whole = { info: readZodFile(ast, false), code, file, ast, declared: bindingsOf(ast.program) }
  } catch { whole = null }
  wholes.set(file, { mtime: stat.mtimeMs, whole })
  return whole
}
// `code: z.ZodIssueCode.custom` in a refine is the text 'custom', which reads
// nothing of zod: written as that text, padded so that no place in the file
// moves.
export function issueCodesAsText (code, parse) {
  if (!code.includes('ZodIssueCode')) return code
  let ast
  try { ast = parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: false }) } catch { return code }
  const { zod } = readZodFile(ast, false)
  if (!zod) return code
  if (bindingsOf({ type: 'Program', body: ast.program.body.filter((st) => st.type !== 'ImportDeclaration') }).has(zod.local)) return code
  const member = (n, name) => n.type === 'MemberExpression' && !n.computed && n.property.name === name
  walk(ast.program, (n, up) => {
    if (member(n, 'custom') && member(n.object, 'ZodIssueCode') && n.object.object.type === 'Identifier' && n.object.object.name === zod.local && up && up[0].type === 'ObjectProperty' && up[1] === 'value') code = code.slice(0, n.start) + "'custom'".padEnd(n.end - n.start) + code.slice(n.end)
  })
  return code
}
// How often each name is bound under a node.
function bindingsOf (root) {
  const out = new Map()
  const add = (n) => out.set(n, (out.get(n) || 0) + 1)
  const bind = (q) => {
    if (!q) return
    if (q.type === 'Identifier') add(q.name)
    else if (q.type === 'ObjectPattern') q.properties.forEach((x) => bind(x.type === 'RestElement' ? x.argument : x.value))
    else if (q.type === 'ArrayPattern') q.elements.forEach(bind)
    else if (q.type === 'AssignmentPattern') bind(q.left)
    else if (q.type === 'RestElement') bind(q.argument)
    else if (q.type === 'TSParameterProperty') bind(q.parameter)
  }
  walk(root, (n) => {
    if (n.type === 'VariableDeclarator') bind(n.id)
    if ((/Function/.test(n.type) || /^Class/.test(n.type)) && n.id) add(n.id.name)
    if (Array.isArray(n.params) && !n.type.startsWith('TS')) n.params.forEach(bind)
    if (n.type === 'CatchClause') bind(n.param)
    if (/^Import(?:Default|Namespace)?Specifier$/.test(n.type)) add(n.local.name)
  })
  return out
}

// A schema made while the page runs by a function of another module
// (`usePasswordRule()`, `buildFormSchema(t)`). The file of the form gets a copy
// of that function in which the zod expression is the list of what the page
// gives, and imports what the function reads from where that comes from; the
// module itself, and its zod, need not be loaded then. `call` is the call of
// the function. Gives the text of the schema for the build and `write(n)`, the
// text for the page.
function pieceOf (call, info, ctx, live, out, fail) {
  const imp = info.imports.get(call.callee.name)
  let source = imp.source; let exported = imp.imported; let from = ctx.file; let mod = null; let local
  for (let i = 0; i < 8 && local === undefined; i++) {
    const file = ctx.resolve(source, from)
    mod = file && ctx.whole(file)
    if (!mod) return fail(notFound(source, exported))
    local = mod.info.exports.get(exported)
    if (local !== undefined) break
    const re = mod.info.reexports.named.get(exported)
    if (!re) return fail(`\`${exported}\` is not a function \`${source}\` exports by name`)
    source = re.source; exported = re.imported; from = file
  }
  const { info: its, code, declared, ast } = mod || {}
  const no = (what) => fail(`the schema is made by \`${exported}\` of another module, which ${what}`)
  const c = local === undefined ? undefined : its.consts.get(local)
  if (!c || !isFn(c.init) || c.local || its.written.has(local) || !its.zod) return no('is not a function that makes a zod schema')
  const fn = c.init
  const last = returnedBy(fn)
  const made = last && liveSchema(last, its, ast, declared)
  if (!made || made.start < fn.start || made.end > fn.end) return no('gives something else than one zod expression')
  const mine = []; mine.base = (live.base || 0) + live.length
  ctx.zods.push({ file: mod.file, source: its.zod.source, kind: its.zod.kind, local: its.zod.local })
  const sub = schemaSource(made, its, code, true, out, { ...ctx, file: mod.file, depth: ctx.depth + 1, whole: null, declared }, mine)
  if (!sub) return false
  if (sub.names.some((n) => declared.get(n) !== 1) || sub.enums.some((n) => declared.has(n))) return no('reads a name its module declares more than once')

  // What goes to the page: `parts`, functions and constants of that module by
  // their names there, and the names it imports.
  const parts = []; const imports = new Map(); const seen = new Set([local])
  const part = (node, skip, items) => {
    if (node.async || node.generator) return no('reads an async function or a generator')
    const cuts = []
    if (!eraseTypes(node, code, cuts)) return no('has TypeScript syntax the build does not take out')
    const erased = cuts.slice(); const inside = bindingsOf(node)
    if (node.type === 'FunctionDeclaration') { if (inside.get(node.id.name) !== 1) return no('declares its own name again'); inside.delete(node.id.name) }
    let ok = true
    walk(node, (n, up) => {
      if (!ok) return false
      if (skip && n === skip) { for (const x of items) if (!take(x)) ok = false; return false }
      return see(n, up)
    })
    function take (x) { walk(x, see); return ok }
    function see (n, up) {
      if (!ok) return false
      if (n.type.startsWith('JSX') || n.type === 'ThisExpression' || n.type === 'Super' || n.type === 'MetaProperty' || n.type === 'Import') { ok = no('reads more than names'); return false }
      if (n.type !== 'Identifier' || (up && !isName(n, up)) || erased.some(([a, b]) => n.start >= a && n.end <= b)) return
      const top = its.bound.has(n.name) || its.consts.has(n.name) && !its.consts.get(n.name).local
      if (inside.has(n.name)) { if (top) ok = no(`gives \`${n.name}\` two meanings`); return }
      if (!top) { if (ctx.declared.has(n.name)) ok = no(`reads \`${n.name}\` of the platform, a name this file declares`); return }
      if (!need(n.name)) { ok = false; return }
      const short = up && up[0].type === 'ObjectProperty' && up[0].shorthand
      cuts.push([n.start, n.end, `${short ? n.name + ': ' : ''}\u0000${n.name}\u0000`])
    }
    if (!ok) return false
    if (node.type === 'FunctionDeclaration') cuts.push([node.id.start, node.id.end, `\u0000${node.id.name}\u0000`])
    const between = (a, b) => edited({ start: a, end: b }, code, cuts.filter((x) => x[0] >= a && x[1] <= b))
    return skip ? `${between(node.start, skip.start)}[${items.map((x) => between(x.start, x.end)).join(', ')}]${between(skip.end, node.end)}` : between(node.start, node.end)
  }
  const literal = (n) => {
    n = uncast(n)
    switch (n.type) {
      case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral': case 'NullLiteral': return true
      case 'RegExpLiteral': return !/[gy]/.test(n.flags)
      case 'UnaryExpression': return n.operator === '-' && literal(n.argument)
      case 'ArrayExpression': return n.elements.every((x) => x && literal(x))
      case 'ObjectExpression': return n.properties.every((q) => q.type === 'ObjectProperty' && !q.computed && (q.key.name || q.key.value) !== '__proto__' && literal(q.value))
      default: return false
    }
  }
  const need = (nm) => {
    if (seen.has(nm)) return true
    seen.add(nm)
    if (nm === its.zod.local) return no('reads zod beside its schema')
    for (const st of ast.program.body) if (st.type === 'ImportDeclaration') for (const sp of st.specifiers) if (sp.local.name === nm) {
      const spec = ctx.specifier(st.source.value, mod.file)
      if (spec === null) return no(`reads \`${nm}\` of \`${st.source.value}\`, which this file may not reach by that name`)
      imports.set(nm, (as) => `import ${sp.type === 'ImportNamespaceSpecifier' ? `* as ${as}` : sp.type === 'ImportDefaultSpecifier' ? as : `{ ${sp.imported.name || JSON.stringify(sp.imported.value)} as ${as} }`} from ${JSON.stringify(spec)};\n`)
      return true
    }
    const k = its.consts.get(nm)
    if (!k || its.written.has(nm)) return no(`reads \`${nm}\`, which its module may change`)
    if (isFn(k.init)) {
      const text = part(k.init)
      if (text === false) return false
      parts.push([nm, k.init.type === 'FunctionDeclaration' ? `${text}\n` : `const \u0000${nm}\u0000 = ${text};\n`]); return true
    }
    if (!literal(k.init) || (holds(k.init) && !frozen(k.init) && (k.exported || its.handed.has(nm)))) return no(`reads \`${nm}\`, a value the build does not copy`)
    const cuts = []
    walk(k.init, (n) => { if (/^TS(?:As|Satisfies|NonNull)Expression$/.test(n.type)) cuts.push([n.expression.end, n.end]) })
    parts.push([nm, `const \u0000${nm}\u0000 = ${edited(k.init, code, cuts)};\n`])
    return true
  }
  const body = part(fn, made, mine.filter(Boolean))
  if (body === false) return false
  for (const g of mine.texts || []) (live.texts = live.texts || new Set()).add(g)
  for (const g of mine.given || []) (live.given = live.given || new Set()).add(g)
  const write = (n) => {
    // A hook keeps a hook's name: React's compiler goes by it.
    const as = (nm) => nm === local ? `${/^use[A-Z0-9]/.test(local) ? 'useAta' : '__ata'}F${n}` : `__ataF${n}_${nm}`
    const text = (t) => t.replace(/\u0000([^\u0000]+)\u0000/g, (_, nm) => as(nm))
    const main = fn.type === 'FunctionDeclaration' ? `${text(body)}\n` : `const ${as(local)} = ${text(body)};\n`
    return { name: as(local), text: [...imports].map(([nm, line]) => line(as(nm))).join('') + parts.map(([, t]) => text(t)).join('') + main }
  }
  return { count: mine.length, write, name: call.callee.name, stmt: imp.stmt, sp: imp.sp, call, text: `((${its.zod.local}) => {\n${sub.text}\n})(__ataZ)` }
}

// The TypeScript in a refine's function that says nothing at run time, as
// ranges to cut from its text: casts (`as`, `satisfies`, `<T>x`), `!`, and
// annotations and type arguments. Anything else of TypeScript, or a text that
// is not JavaScript once cut, is refused (false).
const TS_ONLY = new Set(['typeAnnotation', 'returnType', 'typeParameters', 'typeArguments'])
function eraseTypes (fn, code, cuts) {
  const mine = []
  let ok = true
  walk(fn, (n, up) => {
    if (!ok) return false
    if (up && TS_ONLY.has(up[1])) { mine.push([n.start, n.end]); return false }
    if (n.type === 'TSAsExpression' || n.type === 'TSSatisfiesExpression' || n.type === 'TSNonNullExpression') { mine.push([n.expression.end, n.end]); return }
    if (n.type === 'TSTypeAssertion') { mine.push([n.start, n.expression.start]); return }
    if (n.type === 'TSInstantiationExpression') return
    // `hint?: string`: the mark and the annotation after it.
    if (n.type === 'Identifier' && n.optional) { mine.push([n.start + n.name.length, n.end]); return false }
    if (n.type.startsWith('TS') || n.definite || n.declare || n.abstract || n.accessibility) { ok = false; return false }
  })
  if (!ok) return false
  mine.sort((a, b) => a[0] - b[0])
  let text = ''; let at = fn.start
  for (const [from, to] of mine) { if (from < at) continue; text += code.slice(at, from); at = to }
  text += code.slice(at, fn.end)
  let js
  try { js = parseExpression(text) } catch { return false }
  // Cutting can join what a line break kept apart: `x as T` at the end of a
  // line, then `(v)` on the next, is two statements in TypeScript and a call
  // once the cast is gone. The cut text has to read as the same tree as the
  // written one without its types, or it is refused.
  if (shapeOf(js) !== shapeOf(fn.type === 'FunctionDeclaration' ? { ...fn, type: 'FunctionExpression' } : fn)) return false
  cuts.push(...mine)
  return true
}
// A tree as text without positions, types and the casts around expressions.
const SHAPE_SKIP = new Set(['start', 'end', 'loc', 'range', 'extra', 'leadingComments', 'trailingComments', 'innerComments', 'comments', 'errors', 'tokens', 'parent', ...TS_ONLY, 'predicate'])
function shapeOf (n) {
  if (Array.isArray(n)) return '[' + n.map(shapeOf).join(',') + ']'
  if (!n || typeof n !== 'object') return JSON.stringify(n === undefined ? null : n)
  if (n.type === 'TSAsExpression' || n.type === 'TSSatisfiesExpression' || n.type === 'TSNonNullExpression' || n.type === 'TSTypeAssertion' || n.type === 'TSInstantiationExpression') return shapeOf(n.expression)
  let out = '{'
  for (const k of Object.keys(n).sort()) {
    if (SHAPE_SKIP.has(k) || k[0] === '_' || (k === 'optional' && n.type === 'Identifier')) continue
    const v = n[k]
    if (v === undefined || v === null || v === false) continue
    out += k + ':' + shapeOf(v) + ';'
  }
  return out + '}'
}

const uncast = (n) => { while (n.type === 'TSAsExpression' || n.type === 'TSSatisfiesExpression' || n.type === 'TSNonNullExpression') n = n.expression; return n }
// Whether a constant's value can be changed in place; one that is another
// name's value or a choice between two may be.
const holds = (n) => /^(?:ArrayExpression|ObjectExpression|NewExpression|Identifier|MemberExpression|ConditionalExpression|LogicalExpression|RegExpLiteral)$/.test(uncast(n).type)
const frozen = (n) => uncast(n).type !== 'NewExpression' && n.type === 'TSAsExpression' && n.typeAnnotation.type === 'TSTypeReference' && n.typeAnnotation.typeName.name === 'const' || (n.type === 'TSSatisfiesExpression' && frozen(n.expression))
const isFn = (n) => /^(?:(?:Arrow)?FunctionExpression|FunctionDeclaration)$/.test(n.type)
// The text of a node with ranges cut from it, or put in: [from, to, text].
const edited = (node, code, cuts) => {
  cuts.sort((a, b) => a[0] - b[0])
  let text = ''; let at = node.start
  for (const [from, to, put] of cuts) { if (from < at) continue; text += code.slice(at, from) + (put || ''); at = to }
  return text + code.slice(at, node.end)
}
// A refine's function that reads constants and functions of its module is
// written with copies of them, as a function whose own text holds all it
// reads. `fnText` gives the text for the page, which makes the copies once.
const HELD = ['(...__ataA) => (() => {\n', '\n})()(...__ataA)']
export const fnText = (fn) => { const t = String(fn); return t.startsWith(HELD[0]) && t.endsWith(HELD[1]) ? t.slice('(...__ataA) => '.length, -'(...__ataA)'.length) : `(${t})` }

// The declarations a function needs beside it: `names` as read in the module
// `info`, each a function, or a constant made of literals, patterns, lists
// and objects of them, sets, and other such names. Anything that could differ
// from the original on the page is refused: a call, a name written to after
// its declaration, a pattern that keeps a position, zod, a name from outside.
function helpersOf (names, info, code, ctx, fail, used) {
  const order = []; const seen = new Set()
  const need = (nm) => {
    if (seen.has(nm)) return true
    seen.add(nm)
    if (info.written.has(nm)) return fail(`a refine reads \`${nm}\`, which its module changes after declaring it`)
    const c = info.consts.get(nm)
    if (!c) {
      const imp = ctx && info.imports.get(nm)
      if (!imp) return fail(`a refine reads \`${nm}\` from outside its own argument, which the build does not carry`)
      const text = importedHelper(imp.source, imp.imported, ctx, fail)
      if (!text) return false
      if (used) used.imports.push({ name: nm, stmt: imp.stmt, sp: imp.sp })
      order.push(`const ${nm} = ${text};`)
      return true
    }
    // A list, an object or a set is copied as it is written, so nothing may
    // be able to change the original later: it is `as const`, or it stays in
    // its module and is only read there.
    if (!isFn(c.init) && holds(c.init) && !frozen(c.init) && (c.exported || info.handed.has(nm))) return fail(`a refine reads \`${nm}\`, a list or an object other code could change; written \`as const\` it can be carried`)
    if (used) used.names.push(nm)
    const cuts = []
    if (!(isFn(c.init) ? fnValue(c.init, cuts) : value(c.init, cuts))) return false
    order.push(`const ${nm} = ${edited(c.init, code, cuts)};`)
    return true
  }
  const fnValue = (n, cuts) => {
    if (n.async || n.generator) return fail('a refine reads an async function or a generator, which the build does not carry')
    const outside = readsOf(n, info, code)
    if (outside === null) return fail('a refine reads a global name its module declares otherwise')
    if (!eraseTypes(n, code, cuts)) return fail('a refine reads a function with TypeScript syntax the build does not take out')
    return outside.every(need)
  }
  const value = (n, cuts) => {
    if (!n) return false
    const all = (l) => l.every((x) => value(x, cuts))
    switch (n.type) {
      case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral': case 'NullLiteral': case 'BigIntLiteral': return true
      case 'RegExpLiteral': return /[gy]/.test(n.flags) ? fail('a refine reads a pattern with the g or y flag, which keeps a position between calls') : true
      case 'TemplateLiteral': return all(n.expressions)
      case 'UnaryExpression': return n.operator !== 'delete' && value(n.argument, cuts)
      case 'BinaryExpression': case 'LogicalExpression': return n.left.type !== 'PrivateName' && all([n.left, n.right])
      case 'ConditionalExpression': return all([n.test, n.consequent, n.alternate])
      case 'ArrayExpression': return all(n.elements)
      case 'SpreadElement': case 'ParenthesizedExpression': return value(n.argument || n.expression, cuts)
      case 'ObjectExpression': return n.properties.every((q) => q.type === 'SpreadElement' ? value(q.argument, cuts) : q.type === 'ObjectProperty' && !q.computed && (q.key.name || q.key.value) !== '__proto__' && value(q.value, cuts))
      case 'TSAsExpression': case 'TSSatisfiesExpression': case 'TSNonNullExpression': cuts.push([n.expression.end, n.end]); return value(n.expression, cuts)
      case 'MemberExpression': return !n.computed && n.property.type === 'Identifier' && !/^(?:constructor|prototype|__proto__)$/.test(n.property.name) && value(n.object, cuts)
      case 'NewExpression': return n.callee.type === 'Identifier' && (n.callee.name === 'Set' || n.callee.name === 'Map') && !declares(info, n.callee.name) && (n.typeParameters ? (cuts.push([n.typeParameters.start, n.typeParameters.end]), true) : true) && all(n.arguments)
      case 'Identifier': return n.name === 'undefined' || n.name === 'NaN' || n.name === 'Infinity' || need(n.name)
      case 'ArrowFunctionExpression': case 'FunctionExpression': return fnValue(n, cuts)
      default: return false
    }
  }
  for (const nm of names) if (!need(nm)) return fail(`a refine reads \`${nm}\` from outside its own argument, which the build does not carry`) || null
  return order.join('\n')
}
// Whether a function always gives true, false or another value that is no
// promise, read off what it returns. The build cannot run one the page gives,
// and zod waits for a promise where the compiled form would take it as a yes.
const COMPARES = /^(?:[=!]==?|[<>]=?|in|instanceof)$/
// A name counts where the file declares it once: `declared` has how often.
function answersYesOrNo (n, info, declared, deep = 0) {
  if (n.type === 'Identifier') { const c = deep < 8 && !!declared && declared.get(n.name) === 1 && info.consts.get(n.name); return !!c && !c.local && !info.written.has(n.name) && isFn(c.init) && answersYesOrNo(c.init, info, declared, deep + 1) }
  if (!isFn(n) || n.async || n.generator) return false
  const inside = bindingsOf(n)
  const plain = (e) => {
    e = uncast(e)
    switch (e.type) {
      case 'ParenthesizedExpression': return plain(e.expression)
      case 'BooleanLiteral': case 'NullLiteral': case 'StringLiteral': case 'NumericLiteral': case 'TemplateLiteral': return true
      case 'BinaryExpression': return COMPARES.test(e.operator)
      case 'UnaryExpression': return e.operator !== 'throw'
      // What is left of && is given back only where it is falsy.
      case 'LogicalExpression': return (e.operator === '&&' || plain(e.left)) && plain(e.right)
      case 'ConditionalExpression': return plain(e.consequent) && plain(e.alternate)
      case 'CallExpression': return e.callee.type === 'Identifier' ? (e.callee.name === 'Boolean' && !declares(info, 'Boolean')) || (!inside.has(e.callee.name) && answersYesOrNo(e.callee, info, declared, deep)) : e.callee.type === 'MemberExpression' && !e.callee.computed && (/^(?:startsWith|endsWith|includes)$/.test(e.callee.property.name) || (e.callee.property.name === 'test' && e.callee.object.type === 'RegExpLiteral'))
      default: return false
    }
  }
  if (n.body.type !== 'BlockStatement') return plain(n.body)
  let ok = true
  walk(n.body, (x) => { if (isFn(x) || /Method$/.test(x.type)) return false; if (x.type === 'ReturnStatement' && x.argument && !plain(x.argument)) ok = false })
  return ok
}
// Whether a superRefine's function uses its context for nothing but
// `ctx.addIssue({ code: 'custom', message, path })` while it runs, and gives
// nothing back. `ctx.addIssue('text')` is not one of these: zod stops the
// node at it.
function reportsIssues (n, info, declared) {
  if (n.type === 'Identifier') { const c = !!declared && declared.get(n.name) === 1 && info.consts.get(n.name); return !!c && !info.written.has(n.name) && isFn(c.init) && reportsIssues(c.init, info, declared) }
  if (!isFn(n) || n.async || n.generator || n.body.type !== 'BlockStatement' || n.params.length !== 2 || n.params[1].type !== 'Identifier') return false
  const ctx = n.params[1].name
  let ok = n.params[0].type === 'Identifier' || n.params[0].type === 'ObjectPattern'
  const issue = (a) => a.type === 'ObjectExpression' && a.properties.every((q) => q.type === 'ObjectProperty' && !q.computed && /^(?:code|message|path)$/.test(q.key.name || q.key.value) && ((q.key.name || q.key.value) !== 'code' || (uncast(q.value).type === 'StringLiteral' && uncast(q.value).value === 'custom')))
  walk(n.body, (x, up) => {
    if (!ok) return false
    if ((isFn(x) || /Method$/.test(x.type)) && (x.async || x.generator)) { let named = false; walk(x, (y) => { if (y.type === 'Identifier' && y.name === ctx) named = true }); if (named) ok = false; return false }
    if (x.type === 'ReturnStatement' && x.argument) { let at = up; while (at && !isFn(at[0]) && !/Method$/.test(at[0].type)) at = at[2]; if (!at) ok = false }
    if (x.type !== 'Identifier' || x.name !== ctx || !up || !isName(x, up)) return
    const [m, k, above] = up
    ok = k === 'object' && m.type === 'MemberExpression' && !m.computed && m.property.name === 'addIssue' && !!above && above[0].type === 'CallExpression' && above[1] === 'callee' && above[0].arguments.length === 1 && issue(uncast(above[0].arguments[0]))
  })
  return ok
}
const declares = (info, name) => info.consts.has(name) || info.imports.has(name) || info.bound.has(name)
// The names a function reads from outside it, or null where one of them is a
// platform name (`Map`, `URL`) that the module gives another meaning.
function readsOf (n, info, code, allow = null) {
  const text = code.slice(n.start, n.end)
  for (const g of GLOBALS) if (declares(info, g) && new RegExp(`\\b${g}\\b`).test(text)) return null
  return closesOver(text, allow)
}
// A helper another module exports, as an expression that holds what it reads.
function importedHelper (source, exported, ctx, fail) {
  if (ctx.depth >= 8) return fail('a refine reads through more modules than the build follows')
  const file = ctx.resolve(source, ctx.file)
  const mod = file && ctx.read(file)
  if (!mod) return fail(`a refine reads \`${exported}\` of \`${source}\`, which was not found among the project's files`)
  const key = file + '\u0000fn\u0000' + exported
  if (ctx.stack.has(key)) return fail(`\`${exported}\` of \`${source}\` is made of itself`)
  const inner = { ...ctx, file, depth: ctx.depth + 1 }
  const local = mod.exports.get(exported)
  if (local === undefined) {
    const re = mod.reexports.named.get(exported)
    if (re) return importedHelper(re.source, re.imported, inner, fail)
    for (const star of mod.reexports.star) { const hit = importedHelper(star, exported, inner, () => false); if (hit) return hit }
    return fail(`a refine reads \`${exported}\` of \`${source}\`, which is not a constant or a function it exports`)
  }
  ctx.stack.add(key)
  const text = helpersOf([local], mod, mod.code, inner, fail, null)
  ctx.stack.delete(key)
  return text ? `(() => {\n${text}\nreturn ${local};\n})()` : null
}

// The source that builds the schema `name` stands for, as the body of a
// function of zod's local name, with the constants it is made of before it;
// null where it names anything else (a value from outside, a function, a
// TypeScript expression): then it cannot be built outside the file.
//
// `live`: a list that takes the messages a schema made while the page runs
// gets from a call (`t('key')`), each as its node; in the text one is written
// `__ataH(0)`. Only what stands in the schema's own expression is taken so.
export function schemaSource (name, info, code, exportedToo = false, out = {}, ctx = null, live = null) {
  // What the schema is made of, in the order it has to be written: a
  // constant of the file ({ name, text }), or a part imported by name from
  // another module ({ name, text, imp }), written as a function of zod that
  // holds that module's own constants, so two modules may use one name.
  const order = []; const seen = new Set()
  const fail = (why) => { if (out.why === undefined) out.why = why; return false }
  const zLocal = info.zod ? info.zod.local : null
  const helpers = { names: [], imports: [] }
  // The source of a constant without the TypeScript that only says what it
  // is: `as const`, `as T`, `satisfies T` and `!` are cut from the text.
  const textOf = (node) => {
    const cuts = []
    // A function of the file the schema is made by (`const config = (kind) =>
    // z.object({ kind: z.literal(kind) })`): its parameters are names of its
    // own, and its body is read as any other part of the schema.
    if (isFn(node)) {
      const own = factory(node, cuts)
      return own && readable(node.body, cuts, own) ? edited(node, code, cuts) : null
    }
    return readable(node, cuts) ? edited(node, code, cuts) : null
  }
  const FUNCTION = 'the schema has a function in it (a refine, a transform or a message function), which the build does not carry'
  // Object.keys(x) and its two neighbours, the platform's own.
  const lists = (n, own) => n.type === 'CallExpression' && n.arguments.length === 1 && n.callee.type === 'MemberExpression' && !n.callee.computed && n.callee.object.type === 'Identifier' && n.callee.object.name === 'Object' && /^(?:keys|values|entries)$/.test(n.callee.property.name) && !own.has('Object') && !info.consts.has('Object') && !(info.imports && info.imports.has('Object')) && !(ctx && ctx.declared && ctx.declared.has('Object'))
  // The names a declaration makes: one, or those of such a list taken apart
  // (`const [first, ...rest] = Object.keys(x)`), without defaults.
  const boundBy = (d, own) => {
    if (d.id.type === 'Identifier') return [d.id.name]
    if (d.id.type !== 'ArrayPattern' || !d.init || !lists(uncast(d.init), own)) return null
    const names = d.id.elements.filter(Boolean).map((q) => q.type === 'RestElement' ? q.argument : q)
    return names.every((q) => q.type === 'Identifier') ? names.map((q) => q.name) : null
  }
  const factory = (fn, cuts) => {
    const own = new Set(fn.params.map((q) => q.type === 'Identifier' && !q.optional ? q.name : null))
    if (fn.async || fn.generator || own.has(null)) return fail(FUNCTION)
    if (fn.body.type === 'BlockStatement') {
      for (const [i, st] of fn.body.body.entries()) {
        const last = i === fn.body.body.length - 1
        if (last ? st.type !== 'ReturnStatement' || !st.argument : st.type !== 'VariableDeclaration' || st.kind !== 'const' || st.declarations.some((d) => !d.init || !boundBy(d, own))) return fail(FUNCTION)
        if (!last) for (const d of st.declarations) { for (const x of boundBy(d, own)) own.add(x); if (d.id.typeAnnotation) cuts.push([d.id.typeAnnotation.start, d.id.typeAnnotation.end]) }
      }
      if (!fn.body.body.length) return fail(FUNCTION)
    }
    for (const x of [fn.typeParameters, fn.returnType, ...fn.params.map((q) => q.typeAnnotation)]) if (x) cuts.push([x.start, x.end])
    return own
  }
  // A function refine(), transform() or preprocess() is given, by name or written there, with what it
  // reads of its module.
  const held = (n, cuts, own) => {
    const named = n.type === 'Identifier'
    const allow = zLocal ? new Set([zLocal]) : null
    const reads = named ? [n.name] : readsOf(n, info, code, allow)
    if (reads === null) return fail('a refine reads a global name its module declares otherwise')
    if (reads.some((x) => own.has(x))) return fail(`a refine reads \`${reads.find((x) => own.has(x))}\` from outside its own argument, which the build does not carry`)
    if (!named && !reads.length) return eraseTypes(n, code, cuts) || fail('the schema has TypeScript syntax in a refine the build does not take out (only casts, `!` and annotations are)')
    const more = helpersOf(reads, info, code, ctx, fail, helpers)
    if (!more) return false
    cuts.push([n.start, n.start, `${HELD[0]}${more}\nreturn (`])
    if (!named && !eraseTypes(n, code, cuts)) return fail('the schema has TypeScript syntax in a refine the build does not take out (only casts, `!` and annotations are)')
    cuts.push([n.end, n.end, `);${HELD[1]}`])
    return true
  }
  const readable = (node, cuts, own = new Set(), live = null) => {
    let ok = true
    const visitNode = (n, up) => {
      if (!ok) return false
      if (live && (n.type === 'CallExpression' ? saysMessage(n, up) : n.type === 'TemplateLiteral' && n.expressions.length > 0 && messageAt(up) && !tryStatic(n, cuts, own))) {
        cuts.push([n.start, n.end, `__ataH(${(live.base || 0) + live.push(n) - 1})`])
        return false
      }
      if (cuts.done === n) { cuts.done = null; return false }
      // `includes(confirmText)`: a text of the component.
      if (live && up && up[1] === 'arguments' && up[0].type === 'CallExpression' && up[0].arguments[0] === n && up[0].callee.type === 'MemberExpression' && !up[0].callee.computed && up[0].callee.property.name === 'includes' && /^(?:Identifier|MemberExpression|TemplateLiteral)$/.test(n.type)) {
        if (tryStatic(n, cuts, own)) { cuts.done = null; return false }
        const at = (live.base || 0) + live.length
        live.given = (live.given || new Set()).add(at); live.texts = (live.texts || new Set()).add(at)
        cuts.push([n.start, n.end, `__ataH(${at})`]); live.push(n)
        return false
      }
      if (live && piece(n, up, cuts, own, live)) return false
      // The function refine() is given, or transform() and preprocess(),
      // which only an env field carries (src/zod-env.js); its body is not
      // walked.
      if ((n.type === 'Identifier' || (/^(?:Arrow)?FunctionExpression$/.test(n.type) && !n.async && !n.generator)) && up && up[0].type === 'CallExpression' && up[1] === 'arguments' && up[0].arguments[0] === n && up[0].callee.type === 'MemberExpression' && !up[0].callee.computed && /^(?:refine|superRefine|transform|preprocess)$/.test(up[0].callee.property.name)) {
        const says = up[0].callee.property.name === 'superRefine'
        if (says && (up[0].arguments.length !== 1 || !reportsIssues(n, info, ctx && ctx.declared))) { ok = fail('a superRefine that does more with its context than report custom issues (`ctx.addIssue({ code: \'custom\', message, path })`) is not carried'); return false }
        if (says) cuts.push([n.start, n.start, '__ataS('])
        // In a schema made on the page, one that reads what is only there (a
        // prop, a value of the component) stays where it is written, and the
        // page hands it over as it does a message.
        const close = () => { if (says) cuts.push([n.end, n.end, ')']); return false }
        if (live && /efine$/.test(up[0].callee.property.name)) {
          const [at, why, ns, is] = [cuts.length, out.why, helpers.names.length, helpers.imports.length]
          if (held(n, cuts, own)) return close()
          if (says || answersYesOrNo(n, info, ctx && ctx.declared)) {
            cuts.length = at; out.why = why; if (why === undefined) delete out.why
            helpers.names.length = ns; helpers.imports.length = is
            live.given = (live.given || new Set()).add((live.base || 0) + live.length)
            cuts.push([n.start, n.end, `__ataH(${(live.base || 0) + live.push(n) - 1})`])
            return close()
          }
          ok = false
          return false
        }
        if (!held(n, cuts, own)) ok = false
        return close()
      }
      // A cast says nothing at run time: the expression under it is read,
      // and the cast leaves the text.
      if (n.type === 'TSAsExpression' || n.type === 'TSSatisfiesExpression' || n.type === 'TSNonNullExpression') {
        cuts.push([n.expression.end, n.end])
        if (n.expression.start > n.start) cuts.push([n.start, n.expression.start])
        walk(n.expression, visitNode)
        return false
      }
      // What these give is read off a constant the walk takes or refuses as
      // any other.
      if (lists(n, own)) {
        walk(n.arguments[0], visitNode)
        return false
      }
      if (n.type.startsWith('TS') || n.type.startsWith('JSX') || /Function|Class|Await|Yield|Assignment|Update|New|This|Import|TaggedTemplate|Sequence/.test(n.type)) { ok = fail(/Function/.test(n.type) ? FUNCTION : n.type.startsWith('TS') ? 'the schema has TypeScript syntax in it (a type argument)' : `the schema has a ${n.type} in it, which the build does not read`); return }
      // Nothing but zod's own methods by name: no computed member, and none
      // of the names that reach a function constructor.
      if ((n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') && (n.computed || /^(?:constructor|prototype|__proto__|call|apply|bind)$/.test(n.property.name))) { ok = fail('the schema reads a member the build does not follow'); return }
      if (n.type === 'Identifier' && isName(n, up) && info.consts.has(n.name) && isFn(info.consts.get(n.name).init) && !own.has(n.name) && !(up && up[0].type === 'CallExpression' && up[1] === 'callee')) { ok = fail(`the schema uses the function \`${n.name}\` as a value`); return }
      if (n.type === 'Identifier' && isName(n, up) && n.name !== zLocal && n.name !== 'undefined' && !own.has(n.name)) {
        if (!info.consts.has(n.name) && !(ctx && info.imports && info.imports.has(n.name))) ok = fail(`the schema uses \`${n.name}\`, which is not zod, a constant of the file or a constant imported by name (a prop, a translation function and the like cannot be read)`)
        else if (!visit(n.name)) ok = false
      }
    }
    walk(node, visitNode)
    return ok
  }
  // A part of a live schema made by a function of another module: the call,
  // or a constant of the component that holds what it gave and is read here
  // alone. One the build can read as it stands (made of constants) is left to
  // the rest of this walk.
  const piece = (n, up, cuts, own, live) => {
    if (!ctx || !ctx.whole) return false
    const made = (c) => c.type === 'CallExpression' && c.callee.type === 'Identifier' && info.imports.has(c.callee.name) && ctx.declared.get(c.callee.name) === 1
    let call = null
    if (made(n)) call = n
    else if (n.type === 'Identifier' && (!up || isName(n, up)) && !own.has(n.name)) { const c = info.consts.get(n.name); if (c && c.local && made(uncast(c.init)) && ctx.only(n.name)) call = uncast(c.init) }
    if (!call) return false
    const had = [order.length, new Set(seen), helpers.names.length, helpers.imports.length, ctx.zods.length, out.why]
    const tried = []
    if (call === n ? readable(n, tried, own) : visit(n.name)) { if (call === n) { cuts.push(...tried); return true } return false }
    order.length = had[0]; seen.clear(); for (const x of had[1]) seen.add(x)
    helpers.names.length = had[2]; helpers.imports.length = had[3]; ctx.zods.length = had[4]
    const back = () => { if (had[5] === undefined) delete out.why; else out.why = had[5] }
    back()
    const hit = pieceOf(call, info, ctx, live, out, fail)
    if (!hit) { if (call !== n) seen.delete(n.name); return false }
    back()
    cuts.push([n.start, n.end, hit.text])
    // It takes as many places of the list as it gives.
    live.push(hit.count ? { type: 'Piece', start: n.start, end: n.end, node: n, piece: hit } : null, ...Array(Math.max(0, hit.count - 1)).fill(null))
    if (!hit.count) live.pop()
    ;(live.pieces = live.pieces || []).push(hit)
    return true
  }
  // Reads a part as it stands, or leaves everything as it was.
  const tryStatic = (n, cuts, own) => {
    const had = [order.length, new Set(seen), helpers.names.length, helpers.imports.length, ctx ? ctx.zods.length : 0, out.why]
    const tried = []
    if (readable(n, tried, own)) { cuts.push(...tried); cuts.done = n; return true }
    order.length = had[0]; seen.clear(); for (const x of had[1]) seen.add(x)
    helpers.names.length = had[2]; helpers.imports.length = had[3]; if (ctx) ctx.zods.length = had[4]
    if (had[5] === undefined) delete out.why; else out.why = had[5]
    return false
  }
  // Where a method of zod's takes its message: under `message` or `error` of
  // an object, or as an argument after the first.
  const messageAt = (up) => {
    if (!up) return false
    if (up[1] === 'value' && up[0].type === 'ObjectProperty' && !up[0].computed && /^(?:message|error)$/.test(up[0].key.name || up[0].key.value)) return !!up[2] && up[2][0].type === 'ObjectExpression' && !!up[2][2] && up[2][2][0].type === 'CallExpression' && up[2][2][1] === 'arguments'
    return up[0].type === 'CallExpression' && up[1] === 'arguments'
  }
  // A call that is neither zod's nor a function the schema is made by, where
  // a method of zod's takes its message.
  const saysMessage = (n, up) => {
    let root = n
    while (/^(?:Optional)?(?:Member|Call)Expression$/.test(root.type)) root = root.type.endsWith('CallExpression') ? root.callee : root.object
    if (root.type !== 'Identifier' || root.name === zLocal || !up) return false
    // zod also takes a function there, and calls it: one the file has or
    // imports may give that (`error: errorFor('name')`), unless it translates.
    const c = info.consts.get(root.name)
    const last = n.callee.type === 'Identifier' ? n.callee.name : n.callee.property && !n.callee.computed ? n.callee.property.name : ''
    if ((info.imports.has(root.name) || (c && (isFn(c.init) || !c.local))) && !/^(?:t|translate)$/.test(last)) return false
    if (up[1] === 'value' && up[0].type === 'ObjectProperty' && !up[0].computed && /^(?:message|error)$/.test(up[0].key.name || up[0].key.value)) return !!up[2] && up[2][0].type === 'ObjectExpression' && !!up[2][2] && up[2][2][0].type === 'CallExpression' && up[2][2][1] === 'arguments'
    return up[0].type === 'CallExpression' && up[1] === 'arguments' && !(c && (isFn(c.init) || !c.local)) && !info.imports.has(root.name)
  }
  // `ctx.changed` says whether another module of the project changes what
  // this one exports; without it that is not known.
  const changedElsewhere = (nm) => { if (!ctx || !ctx.changed) return true; for (const [as, local] of info.exports) if (local === nm && ctx.changed(ctx.file, as)) return true; return false }
  const visit = (nm) => {
    if (seen.has(nm)) return true
    seen.add(nm)
    const c = info.consts.get(nm)
    if (!c) {
      const imp = ctx && info.imports ? info.imports.get(nm) : undefined
      if (!imp) return fail(`\`${nm}\` is not a constant the build can read`)
      const part = moduleSource(imp.source, imp.imported, ctx, out, fail)
      if (!part) return false
      order.push({ name: nm, imp, text: `const ${nm} = ((${part.local}) => {\n${part.text}\n})(__ataZ);\n` })
      return true
    }
    // A list filled or an object changed after it is declared holds something
    // else than its text says, and one other code can reach may.
    if (info.written.has(nm)) return fail(`the schema uses \`${nm}\`, which its module changes after declaring it`)
    if (/^(?:Array|Object)Expression$/.test(uncast(c.init).type) && !frozen(c.init) && (info.handed.has(nm) || (c.exported && changedElsewhere(nm)))) return fail(`the schema uses \`${nm}\`, a list or an object other code could change; written \`as const\` it can be read`)
    // In the file of the call an exported constant has readers the build
    // does not see, so it cannot be taken out and is not read.
    if (c.exported && !exportedToo && c.init.type !== 'TSEnumDeclaration') return fail(`\`${nm}\` is exported, so other files may read it and it cannot leave this one`)
    if (c.init.type === 'TSEnumDeclaration') {
      const members = c.init.members || c.init.body.members
      if (!members.every((m) => m.initializer && m.initializer.type === 'StringLiteral')) return fail(`the schema uses \`${nm}\`, an enum of more than texts`)
      order.push({ name: nm, stays: true, text: `const ${nm} = {${members.map((m) => `${JSON.stringify(m.id.name || m.id.value)}: ${JSON.stringify(m.initializer.value)}`).join(', ')}};\n` })
      return true
    }
    const text = textOf(c.init)
    if (text === null) return false
    order.push({ name: nm, text: `const ${nm} = ${text};\n` })
    return true
  }
  // A name, or the expression written in the call itself.
  let last
  if (typeof name === 'string') { if (!visit(name)) return null; last = `return ${name};` } else { const cuts = []; const text = live ? (readable(name, cuts, undefined, live) ? edited(name, code, cuts) : null) : textOf(name); if (text === null) return null; last = `return (${text});` }
  // `copied`: what the refines read of this file, which stays where it is.
  return { names: order.filter((o) => !o.imp && !o.stays).map((o) => o.name), enums: order.filter((o) => o.stays).map((o) => o.name), copied: [...helpers.names, ...helpers.imports.map((x) => x.name)], imports: [...order.filter((o) => o.imp).map((o) => ({ name: o.name, stmt: o.imp.stmt, sp: o.imp.sp })), ...helpers.imports.filter((x) => !order.some((o) => o.name === x.name))], text: order.map((o) => o.text).join('') + last }
}

// React's useMemo and other hooks of a package: what one returns is known to
// the page alone. Anything else is a module the build was not given.
const notFound = (source, exported) => /^use[A-Z]/.test(exported) && /^@?[a-z]/.test(source) ? `it is what a call of \`${exported}\` from \`${source}\` returns, which the build does not run; a schema written outside the component can be read` : `its module \`${source}\` was not found among the project's files`
// The source of what a module exports under `exported`, as the body of a
// function of that module's name for zod: its constants, and what it takes
// from other modules in turn. The module is found by the build's resolver
// and read as text; `export { x } from` and `export * from` are followed.
// `ctx` is { resolve, read, file, depth, stack, zods }: `zods` collects the
// zod import of every module read, for the caller to hold them to one copy.
function moduleSource (source, exported, ctx, out, fail) {
  if (ctx.depth >= 8) return fail('the schema is put together from more modules than the build follows')
  const file = ctx.resolve(source, ctx.file)
  if (!file) return fail(notFound(source, exported))
  const mod = ctx.read(file)
  if (!mod) return fail(`its module \`${source}\` could not be read`)
  const key = file + '\u0000' + exported
  if (ctx.stack.has(key)) return fail(`\`${exported}\` of \`${source}\` is made of itself`)
  const inner = { ...ctx, file, depth: ctx.depth + 1 }
  const local = mod.exports.get(exported)
  if (local === undefined) {
    const re = mod.reexports.named.get(exported)
    if (re) return moduleSource(re.source, re.imported, inner, out, fail)
    // `export * from`: the first of them that has the name. A miss in one
    // is not the reason to give, so each is asked with a reason of its own.
    for (const star of mod.reexports.star) {
      const quiet = {}
      const hit = moduleSource(star, exported, inner, quiet, (why) => { if (quiet.why === undefined) quiet.why = why; return false })
      if (hit) return hit
      if (quiet.found) return fail(quiet.why)
    }
    return fail(`\`${exported}\` is not a constant \`${source}\` exports`)
  }
  out.found = true
  if (mod.zod) ctx.zods.push({ file, source: mod.zod.source, kind: mod.zod.kind, local: mod.zod.local })
  ctx.stack.add(key)
  const sub = schemaSource(local, mod, mod.code, true, out, inner)
  ctx.stack.delete(key)
  if (!sub) return null
  return { text: sub.text, local: mod.zod ? mod.zod.local : '__ataNoZod' }
}

// Whether a module of the project changes what `file` exports under `name`:
// `importers(file)` gives those that name it, with the specifiers they do it
// by, null where the project was not read; `read` gives a module as
// readModule does.
export function changedByImporter (file, name, importers, read, seen = new Set()) {
  if (seen.has(file + '\0' + name)) return false
  seen.add(file + '\0' + name)
  const list = importers(file)
  if (list === null) return true
  for (const [f, specs] of list) {
    const mod = read(f)
    if (!mod) return true
    const at = (s) => specs.has(s)
    for (const [local, imp] of mod.imports) if (at(imp.source) && imp.imported === name && mod.written.has(local)) return true
    for (const [local, source] of mod.spaces) if (at(source) && mod.written.has(local)) return true
    for (const [as, re] of mod.reexports.named) if (at(re.source) && re.imported === name && changedByImporter(f, as, importers, read, seen)) return true
    if (mod.reexports.star.some(at) && changedByImporter(f, name, importers, read, seen)) return true
    for (const [as, local] of mod.exports) { const imp = mod.imports.get(local); if (imp && at(imp.source) && imp.imported === name && changedByImporter(f, as, importers, read, seen)) return true }
  }
  return false
}

// Where the file still uses `names` once `removed` statements and `replaced`
// calls are gone: as values (which keeps them needed) and as types.
// `kept`: parts of a replaced expression that stay in the file.
export function usesOf (ast, names, removed, replaced, kept = new Set()) {
  const out = new Map([...names].map((n) => [n, { values: 0, types: 0 }]))
  walk(ast.program, (n, up) => {
    if (n.type !== 'Identifier' || !out.has(n.name) || !isName(n, up)) return
    if (replaced.has(n)) return
    let type = false; let stays = false
    for (let a = up; a; a = a[2]) {
      const p = a[0]
      if (kept.has(p)) stays = true
      if (removed.has(p) || (replaced.has(p) && !stays)) return
      if (p.type === 'ImportDeclaration') return
      if (p.type.startsWith('TS')) type = true
    }
    if (up && up[0].type === 'VariableDeclarator' && up[1] === 'id') return
    const u = out.get(n.name); if (type) u.types++; else u.values++
  })
  return out
}

// What a function gives back, where it says so once, at its end.
function returnedBy (fn) {
  if (fn.async || fn.generator) return null
  if (fn.body.type !== 'BlockStatement') return fn.body
  const last = fn.body.body[fn.body.body.length - 1]
  if (!last || last.type !== 'ReturnStatement' || !last.argument) return null
  let others = 0
  walk(fn.body, (n) => { if (isFn(n) || /Method$/.test(n.type)) return false; if (n.type === 'ReturnStatement') others++ })
  return others === 1 ? last.argument : null
}

// The zod expression a form's schema is made by while the page runs: from the
// resolver's argument through constants, a function of the file (a hook of its
// own, `useLoginSchema()`) and React's useMemo, each used for this alone. The
// expression, or null where the schema can come from anywhere else.
// With `foreign`, a call of a function the file imports is given back too
// (pieceOf reads on from there).
export function liveSchema (arg, info, ast, declared, foreign = false) {
  if (!info.zod && !foreign) return null
  let react = null; let memo = null
  for (const st of ast.program.body) if (st.type === 'ImportDeclaration' && st.source.value === 'react') for (const sp of st.specifiers) { if (sp.type !== 'ImportSpecifier') react = sp.local.name; else if ((sp.imported.name || sp.imported.value) === 'useMemo') memo = sp.local.name }
  // A function's own name is one of the uses counted.
  const only = (name, own = 0) => declared.get(name) === 1 && usesOf(ast, new Set([name]), new Set(), new Set()).get(name).values === 1 + own
  const returned = returnedBy
  let n = uncast(arg)
  for (let i = 0; i < 12 && n; i++) {
    if (n.type === 'Identifier') {
      const c = info.consts.get(n.name)
      if (!c || c.exported || isFn(c.init) || !only(n.name)) return null
      n = uncast(c.init); continue
    }
    if (n.type !== 'CallExpression') return null
    const f = n.callee
    if (f.type === 'Identifier' ? f.name === memo && declared.get(memo) === 1 : f.type === 'MemberExpression' && !f.computed && f.object.type === 'Identifier' && f.object.name === react && f.property.name === 'useMemo' && declared.get(react) === 1) {
      const made = n.arguments[0]
      n = made && isFn(made) ? returned(made) : null
      if (n) n = uncast(n)
      continue
    }
    if (f.type === 'Identifier') {
      const c = info.consts.get(f.name)
      if (!c && foreign && info.imports.has(f.name) && declared.get(f.name) === 1) return n
      if (!c || c.exported || !isFn(c.init) || !only(f.name, c.init.type === 'FunctionDeclaration' ? 1 : 0)) return null
      n = returned(c.init); if (n) n = uncast(n)
      continue
    }
    let root = n
    while (root.type === 'CallExpression' || root.type === 'MemberExpression') root = root.type === 'CallExpression' ? root.callee : root.object
    return root.type === 'Identifier' && info.zod && root.name === info.zod.local && declared.get(root.name) === 1 ? n : null
  }
  return null
}

// A plan whose messages are given on the page, as text that reads them from
// `__ataM`. `planOf(say)` makes the plan with `say(i)` for each message. With a
// mark for every one, where a mark stands is a message; with '' and with
// nothing for one at a time, what zod says in its place is written beside it:
// its own words, or the message of the field the rule is on. A mark anywhere
// else, in part of a text, or not at all is refused.
// A function the page gives, for the build: its text reads the list.
export const givenFn = (i) => Object.assign(() => true, { given: i, toString: () => `__ataM[${i}]` })
// A text the page gives, for the build: one some of its values hold.
export const givenText = (i) => Object.assign(new String('a'), { i }) // eslint-disable-line no-new-wrappers
export const MARK = (i) => `__ata message ${i}__`
const MARKED = /^__ata message (\d+)__$/
// `given`: which of the list are not messages but functions.
export function liveText (count, planOf, given = new Set()) {
  const refuse = () => no('a value a call gives the schema is more than a message')
  const lit = (v) => v === undefined ? 'void 0' : JSON.stringify(v).replace(/[\u2028\u2029]/g, (c) => c === '\u2028' ? '\\u2028' : '\\u2029').replace(/__ata text (\d+)__/g, '" + __ataM[$1] + "')
  const marked = planOf(MARK); const none = planOf(() => undefined)
  const each = Array.from({ length: count }, (_, i) => [undefined, ''].map((v) => planOf((k) => k === i ? v : MARK(k))))
  const same = (p) => JSON.stringify([p.json, p.rewrites, p.strict, p.kinds, p.fns ? p.fns.map(String) : null, shape(p.table), shape(p.paths), shape(p.refines)])
  // Which rules there are and what they hold, but for the messages.
  const shape = (v) => Array.isArray(v) ? v.map(shape) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'm' && k !== 'x').map(([k, x]) => [k, shape(x)])) : typeof v === 'string' || v === null ? 0 : v
  if (JSON.stringify(marked.json).includes('__ata message ') || [none, ...each.flat()].some((p) => same(p) !== same(marked))) refuse()
  const get = (plan, at) => at.reduce((v, k) => v === undefined || v === null ? undefined : v[k], plan)
  const numbered = (v) => { const hit = typeof v === 'string' && MARKED.exec(v); return hit ? +hit[1] : -1 }
  const found = new Set(); const keeps = new Map()
  // What is said at a place where message `i` stands. An empty text given as
  // `{ message: '' }` is a message to zod, and given alone it is none.
  const said = (at, i) => {
    found.add(i)
    const alone = get(each[i][0], at); const j = numbered(alone)
    if (j === -1 && typeof alone === 'string' && alone.includes('__ata message ')) refuse()
    return `__ataM[${i}] ${keeps.get(i)} ${j === -1 ? lit(alone) : `(__ataM[${j}] ${keeps.get(j) ?? refuse()} ${lit(get(none, at))})`}`
  }
  const write = (v, at, says) => {
    const i = numbered(v)
    if (i !== -1) return says ? said(at, i) : refuse()
    if (Array.isArray(v)) return `[${v.map((x, k) => write(x, at.concat(k), says)).join(',')}]`
    if (v && typeof v === 'object') {
      // A wrong type: its own message, or zod's with the type it expects.
      if (numbered(v.m) !== -1) { const x = get(none, at.concat('x')); return `{"m":${said(at.concat('m'), numbered(v.m))}${x === undefined ? '' : `,"x":${lit(x)}`}}` }
      return `{${Object.keys(v).filter((k) => v[k] !== undefined).map((k) => `${lit(k)}:${write(v[k], at.concat(k), says && k !== 'd' && k !== 'k')}`).join(',')}}`
    }
    if (typeof v === 'string' && v.includes('__ata message ')) refuse()
    return lit(v)
  }
  const all = () => ({ table: write(marked.table, ['table'], true), paths: write(marked.paths, ['paths'], true), refines: marked.refines ? `[${marked.refines.map((r, i) => `[${r.map((x, k) => write(x, ['refines', i, k], k === 3)).join(',')}]`).join(',')}]` : null })
  // A field's message is read after a rule that falls back to it: the first
  // pass learns how each is given.
  for (const part of ['table', 'paths', 'refines']) walkMarks(marked[part], (at, i) => { const op = get(each[i][1], at) === '' ? '??' : '||'; if (keeps.has(i) && keeps.get(i) !== op) refuse(); keeps.set(i, op) }, numbered, [part])
  const out = all()
  if (found.size !== count - given.size || [...given].some((i) => found.has(i))) refuse()
  return out
}
const walkMarks = (v, hit, numbered, at = []) => { const i = numbered(v); if (i !== -1) hit(at, i); else if (v && typeof v === 'object') for (const k of Object.keys(v)) walkMarks(v[k], hit, numbered, at.concat(k)) }
