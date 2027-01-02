// Written into a file whose zodResolver call or zod schema the build replaced
// (the text of this file; where a resolver is written, after the imports the
// build adds for it: __ataZNest, __ataZNative, __ataZAppend). It turns the errors of a compiled check into the issues zod
// reports, from tables the build learned by asking zod, and answers as
// zodResolver does. src/zod-resolver.js runs the same text at build time to
// hold each form to zod before its call is replaced.
//<received>
const __ataZReceived = (v) => {
  const t = typeof v
  if (t === 'number') return Number.isNaN(v) ? 'NaN' : Number.isFinite(v) ? 'number' : String(v)
  if (t === 'object') { if (v === null) return 'null'; if (Array.isArray(v)) return 'array'; if (Object.getPrototypeOf(v) !== Object.prototype && 'constructor' in v && v.constructor) return v.constructor.name }
  return t
}
//</received>
const __ataZSeg = (s) => s.replace(/~1/g, '/').replace(/~0/g, '~')
const __ataZEsc = (k) => /[~/]/.test(k) ? k.replace(/~/g, '~0').replace(/\//g, '~1') : k
const __ataZAt = (root, ip) => { let v = root; if (ip) for (const seg of ip.slice(1).split('/')) v = v == null ? undefined : v[__ataZSeg(seg)]; return v }
// A place in the tables is a path with `*` for an item of an array: the
// pattern of an instance path, and its place in zod's order (the order of
// each field on the way down, an item by its index).
const __ataZPat = (P, ip) => {
//<arrays>
  if (ip) { let pat = ''; for (const seg of ip.slice(1).split('/')) pat += P[pat].a ? '/*' : '/' + seg; return pat }
//</arrays>
  return ip
}
const __ataZKey = (P, ip) => {
//<tree>
  if (ip) {
    const key = []; let pat = ''
    for (const seg of ip.slice(1).split('/')) {
      if (P[pat].a) { key.push(+seg); pat += '/*' } else { pat += '/' + seg; key.push(P[pat].o) }
    }
    return key
  }
  if (!ip) return []
//</tree>
  return [P[ip].o]
}
// What zod hands back: the declared keys, a key present with undefined kept,
// an array item by item. It is made before the check, which then reads this
// copy: each field is read once and as zod reads it, an inherited one too
// (the name of a DOMException, a getter of a class), and what is handed back
// is what was checked. A value of the wrong type is left for the check to refuse.
const __ataZStrip = (P, pat, v
//<transforms>
  , before
//</transforms>
) => {
  const n = P[pat]
//<transforms>
  // What a transform left (__ataZRefine) is handed back as it is.
  if (n.f !== undefined && !before) return v
//</transforms>
//<records>
  if (n.e) { if (!Array.isArray(v)) return v; const out = {}; v.of.forEach((k, i) => { out[k] = __ataZStrip(P, pat + '/*', v[i]) }); return out }
//</records>
//<arrays>
  if (n.a) return Array.isArray(v) ? Array.from(v, (x) => __ataZStrip(P, pat + '/*', x)) : v
//</arrays>
//<unions>
//<tagged>
  if (n.t) { for (const k in v) return __ataZStrip(P, pat + '/' + k, v[k]); return v }
//</tagged>
  if (n.g) { if (v == null) return v; const k = v.is || 0; return v[k] === undefined ? v[k] : __ataZStrip(P, pat + '/' + k, v[k]) }
//</unions>
//<ops>
  if (n.x && typeof v === 'string') return __ataZOps(n.x, v)
//</ops>
  if (!n.k || v === null || typeof v !== 'object' || Array.isArray(v)) return v
  const out = {}
  for (const key of n.k) if (key in v) out[key] = __ataZStrip(P, pat + '/' + __ataZEsc(key), v[key])
//<loose>
  // A loose object: the keys the schema does not name, after its fields, as
  // they came (an inherited one too, and never one named __proto__).
  if (n.l) for (const key in v) if (key !== '__proto__' && !n.k.includes(key)) out[key] = v[key]
//</loose>
  return out
}
//<rewrites>
// 0 trim, 1 toLowerCase, 2 toUpperCase, 3 a coercion to a number, 4 what
// url() hands back: the value trimmed, without ASCII tabs and line breaks, or
// as it came where it is not a URL.
// What Number() throws on (a symbol, an object with no primitive value) is
// left as it came, and the check refuses it.
//<coerce>
const __ataZNum = (v) => { try { return Number(v) } catch { return v } }
//</coerce>
//<url>
const __ataZUrl = (v) => { const t = v.trim(); try { new URL(t); return t.replace(/[\t\n\r]/g, '') } catch { return v } }
//</url>
// The rewrites the file's schemas make and no other: zodRuntimeFor keeps those
// lines, and writes the last of them without its question.
//<ops>
const __ataZOps = (ops, v) => {
  for (const op of ops) v =
//<trim>
    op === 0 ? v.trim() :
//</trim>
//<lower>
    op === 1 ? v.toLowerCase() :
//</lower>
//<upper>
    op === 2 ? v.toUpperCase() :
//</upper>
//<coerce>
    op === 3 ? __ataZNum(v) :
//</coerce>
//<url>
    op === 4 ? __ataZUrl(v) :
//</url>
    v
  return v
}
//</ops>
//<records>
// The names of a record as zod takes one: of a plain object, all but __proto__.
const __ataZNames = (v) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return
  const c = v.constructor; const p = typeof c === 'function' ? c.prototype : Object.prototype
  if (p !== null && typeof p === 'object' && Object.prototype.hasOwnProperty.call(p, 'isPrototypeOf')) return Object.keys(v).filter((k) => k !== '__proto__')
}
//</records>
// A value zod rewrites before it checks it (trim, toLowerCase, toUpperCase,
// a coercion to a number) is rewritten in a copy of the document, which is
// what the check then reads.
const __ataZPrep = (P, pat, v) => {
  const n = P[pat]
//<nulls>
  if (v === null && n.n) return v
//</nulls>
//<unions>
  // A union: the value once for each of its options, side by side, which one
  // check then reads. __ataZFold puts what it says back together.
//<tagged>
  // A discriminated union: the option the value names alone, or none.
  if (n.t) {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return v
    const name = v[n.t[0]]; const k = n.t[1].findIndex((l) => l.includes(name))
    return k < 0 ? {} : { [k]: __ataZPrep(P, pat + '/' + k, v) }
  }
//</tagged>
  if (n.g) { if (v === undefined && n.q) return v; const out = {}; for (const k of n.k) out[k] = __ataZPrep(P, pat + '/' + k, v); return out }
//</unions>
//<records>
  // A record: its values as a list, with their names in `of`. A list is not a
  // record, and the check, which wants one, has to be told that from another.
  if (n.e) {
    if (v === undefined && 'd' in n) v = n.d
    const of = __ataZNames(v)
    return of ? Object.assign(of.map((k) => __ataZPrep(P, pat + '/*', v[k])), { of }) : Array.isArray(v) ? Object.create({ constructor: { name: 'array' } }) : v
  }
//</records>
//<defaults>
  // A default stands in for a value that is not there, as zod writes it: a
  // copy one level deep, and none of the field's rewrites.
  if (v === undefined && 'd' in n) return Array.isArray(n.d) ? n.d.slice() : n.d && typeof n.d === 'object' ? Object.assign({}, n.d) : n.d
//</defaults>
//<arrays>
  if (n.a) return Array.isArray(v) ? Array.from(v, (x) => __ataZPrep(P, pat + '/*', x)) : v
//</arrays>
//<coerce>
  // A coercion (3) takes whatever came, except nothing where nothing is allowed.
  if (n.w && n.w[0] === 3) return n.q && v === undefined ? v : __ataZOps(n.w, v)
//</coerce>
//<ops>
  if (!n.k) return n.w && typeof v === 'string' ? __ataZOps(n.w, v) : v
//</ops>
//<asis>
  if (!n.k) return v
//</asis>
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return v
  // Key by key: a key named __proto__ (JSON.parse makes one) is not a field
  // and must not become the copy's prototype, where the fields would then be
  // read from it.
  const out = {}
  for (const key in v) if (key !== '__proto__' && !n.k.includes(key)) out[key] = v[key]
  for (const key of n.k) if (key in v) out[key] = __ataZPrep(P, pat + '/' + __ataZEsc(key), v[key])
//<defaults>
  for (const key of n.k) if (!(key in v) && 'd' in P[pat + '/' + __ataZEsc(key)]) out[key] = __ataZPrep(P, pat + '/' + __ataZEsc(key))
//</defaults>
//<unions>
  for (const key of n.k) { const at = pat + '/' + __ataZEsc(key); if (!(key in v) && P[at].g && !P[at].q) out[key] = __ataZPrep(P, at) }
//</unions>
  return out
}
//</rewrites>
//<folds>
// What zod says of a union: nothing where an option has no issue (the first
// of them gives the value), the issues of the one option that was not stopped
// where there is one, else one issue that holds those of every option. The
// innermost union first. An issue here is [path, code, message, the options'
// issues, stopped, the place it is said of], and the last of them tells an
// option's issue from one a refine above the union gives a path into it.
// The places of the document a pattern stands for: one for each item.
const __ataZSpots = (doc, pat) => pat.split('/*').reduce((l, rest, i) => i ? l.flatMap((at) => { const v = __ataZAt(doc, at); return Array.isArray(v) ? v.map((_, k) => at + '/' + k + rest) : [] }) : [rest], [])
const __ataZFold = (P, issues, doc, below = '') => {
  for (const pat of Object.keys(P).filter((p) => P[p].g || P[p].t
//<records>
    || P[p].e
//</records>
  ).sort((a, b) => b.length - a.length)) for (const at of __ataZSpots(doc, pat)) {
    if (!(at + '/').startsWith(below + '/')) continue
//<records>
    // A value of a record is named by its key.
    if (P[pat].e) { const { of } = __ataZAt(doc, at) || {}; if (of) issues = issues.map((i) => { if (!i[5].startsWith(at + '/')) return i; const k = i[0].slice(at.length + 1).split('/', 1)[0]; return [at + '/' + __ataZEsc(of[k]) + i[0].slice(at.length + 1 + k.length), ...i.slice(1)] }); continue }
//</records>
//<tagged>
    // What the named option says is said of the value, and that none is named
    // of the field that names it.
    if (P[pat].t) { issues = issues.map((i) => i[0] === at && i[1] === 'invalid_union' && !i[3] ? [at + '/' + __ataZEsc(P[pat].t[0]), i[1], i[2], [], 1, at] : i[5].startsWith(at + '/') ? [at + i[0].slice(at.length + 1).replace(/^\d+/, ''), ...i.slice(1)] : i); continue }
//</tagged>
//<unions>
    const w = __ataZAt(doc, at)
    if (w === undefined || w === null) continue
    const of = P[pat].k.map((k) => issues.filter((i) => i[5] === at + '/' + k || i[5].startsWith(at + '/' + k + '/')))
    const from = issues.findIndex((i) => i[5].startsWith(at + '/'))
    if (from === -1) continue
    issues = issues.filter((i) => !i[5].startsWith(at + '/'))
    const none = of.findIndex((l) => l.length === 0)
    if (none !== -1) { w.is = none; continue }
    const cut = (l, k, to) => l.map((i) => [to + i[0].slice(at.length + 1 + P[pat].k[k].length), ...i.slice(1)])
    const open = of.flatMap((l, k) => l.some((i) => i[4]) ? [] : [k])
    if (open.length === 1) w.is = open[0]
    issues.splice(from, 0, ...(open.length === 1 ? cut(of[open[0]], open[0], at) : [[at, 'invalid_union', P[pat].g, of.map((l, k) => cut(l, k, '')), 1, at]]))
//</unions>
  }
  return issues
}
//</folds>
//<refines>
// refine(): each function of the schema, run where zod runs it. zod parses a
// node's children, then runs the node's checks in order, and skips a refine
// once something before it has stopped the node: a wrong type, a missing
// value, an enum that does not match or an oversized array anywhere under
// it, or an earlier check of its own that stops. A length or a pattern that
// fails does not stop it. R is [pattern, rank, function, message, path, stops,
// code: 'custom' when left out], and a transform is one whose path is 1,
// in that order of evaluation; an issue is [order key, rank, path, code,
// message, stop, owner, stops (2: outright), an array's own length check].
const __ataZRefine = (issues, P, R, F, doc) => {
  const places = (pat) => {
    let out = ['']
    if (pat) for (const seg of pat.slice(1).split('/')) {
      const next = []
      for (const ip of out) {
        if (seg === '*' && P[__ataZPat(P, ip)].a) { const v = __ataZAt(doc, ip); if (Array.isArray(v)) for (let i = 0; i < v.length; i++) next.push(ip + '/' + i) } else next.push(ip + '/' + seg)
      }
      out = next
    }
    return out
  }
//<transforms>
  const turned = new Set()
//</transforms>
  for (const r of R) for (const ip of places(r[0])) {
    const v = __ataZAt(doc, ip)
//<transforms>
    // transform(): run once, where nothing was said of the value or of what
    // is in it, and its answer takes the value's place in the copy. A refine
    // written after it is handed that answer, whatever it is, or not run.
    const late = r[1] > P[r[0]].f
    if (late && !turned.has(ip)) continue
//</transforms>
    if (v === undefined
//<transforms>
      && !late
//</transforms>
    ) continue
//<nulls>
    if (v === null && P[r[0]].n
//<transforms>
      && !late
//</transforms>
    ) continue
//</nulls>
//<transforms>
    if (r[4] === 1) {
      const left = __ataZStrip(P, r[0], v, true); const at = ip.lastIndexOf('/')
      const said = issues.some((i) => i[6] === ip || i[6].startsWith(ip + '/'))
      if (!said) turned.add(ip)
      __ataZAt(doc, ip.slice(0, at))[__ataZSeg(ip.slice(at + 1))] = said ? left : F[r[2]](left)
      continue
    }
//</transforms>
    if (issues.some((i) => (i[5] === 1 || i[7]) && (i[6] === ip ? i[1] < r[1] : ip.startsWith(i[6] + '/') || i[6].startsWith(ip + '/')
//<unions>
      && !P[''].v
//</unions>
    ))) continue
//<unions>
    // Under a union an option may have stopped where the union has not: what
    // the union says of its options decides, and which of them is its value.
    // One above the refine has no say: what its other options take is not asked.
    if (P[''].v && __ataZFold(P, issues.filter((i) => i[6].startsWith(ip + '/')).map((i) => [i[6], i[3], i[4], undefined, i[5] === 1 || i[7], i[6]]), doc, ip).some((i) => i[4])) continue
//</unions>
    // zod hands a refine what it has parsed so far: an object or an array as
    // it would be handed back, unknown keys gone.
    const whole = P[r[0]].k || P[r[0]].a
//<issues>
    // superRefine() reports by itself, and nothing it says stops the node.
    if (r[4] === 0) {
      const key = __ataZKey(P, ip)
      if (whole) key.push(Infinity)
      F[r[2]](whole ? __ataZStrip(P, r[0], v) : v, { addIssue: (i) => { issues.push([key, r[1], ip + (i.path || []).map((s) => '/' + __ataZEsc(String(s))).join(''), 'custom', i.message || 'Invalid input', 0, ip, 0]) } })
      continue
    }
//</issues>
    if (F[r[2]](whole ? __ataZStrip(P, r[0], v) : v)) continue
    const key = __ataZKey(P, ip)
    if (whole) key.push(Infinity)
    issues.push([key, r[1], ip + r[4], r[6] || 'custom', r[3] === null ? 'Invalid input' : r[3], r[5], ip, r[5] ? 2 : 0])
  }
}
//</refines>
//<strict>
// A strict object: the keys the schema does not name, in one issue of the
// object, after what is said about its fields and before its own refines.
// zod reads every enumerable key, an inherited one too, and reads no object
// that is not one or that stands under an array it found too long. The keys
// are read from the document as it was given, not from the copy a rewrite
// made: __ataZRun leaves it in __ataZGiven for the one call that reads it, so
// a file without a strict object carries neither the walk nor a way to it.
let __ataZGiven
const __ataZStrict = (issues, P, pat, ip, v) => {
  const n = P[pat]
//<arrays>
//<records>
  if (n.e) { const of = __ataZNames(v); if (of) of.forEach((k, i) => __ataZStrict(issues, P, pat + '/*', ip + '/' + i, v[k])); return }
//</records>
  if (n.a) { if (Array.isArray(v)) for (let i = 0; i < v.length; i++) __ataZStrict(issues, P, pat + '/*', ip + '/' + i, v[i]); return }
//</arrays>
  if (!n.k || v === null || typeof v !== 'object' || Array.isArray(v)) return
  if (n.s) {
    const keys = []
    for (const key in v) if (!n.k.includes(key)) keys.push(key)
    if (keys.length) issues.push([__ataZKey(P, ip).concat(Infinity), -1, ip, 'unrecognized_keys', n.s === 1 ? 'Unrecognized key' + (keys.length > 1 ? 's' : '') + ': ' + keys.map((k) => '"' + k + '"').join(', ') : n.s, 0, ip, 0])
  }
  for (const key of n.k) if (key in v) { const e = '/' + __ataZEsc(key); __ataZStrict(issues, P, pat + e, ip + e, v[key]) }
}
//</strict>
//<missing>
// A field that takes anything (any, unknown) still has to be there: zod
// reports its key where it is absent and takes it where it holds undefined,
// which the check cannot tell apart. Read as the strict keys are.
const __ataZMissing = (issues, P, pat, ip, v) => {
  const n = P[pat]
//<arrays>
  if (n.a) { if (Array.isArray(v)) for (let i = 0; i < v.length; i++) __ataZMissing(issues, P, pat + '/*', ip + '/' + i, v[i]); return }
//</arrays>
  if (!n.k || v === null || typeof v !== 'object' || Array.isArray(v)) return
  for (const key of n.k) { const at = ip + '/' + __ataZEsc(key); const c = P[__ataZPat(P, at)]; if (key in v) __ataZMissing(issues, P, __ataZPat(P, at), at, v[key]); else if (c.m) issues.push([__ataZKey(P, at), -1, at, c.m[0], c.m[1], 1, at]) }
}
//</missing>
// zod's issues for a rejected document, in zod's order: [instancePath, code, message].
const __ataZIssues = (errors, T, P, values, R, F) => {
  let issues = []
//<arrays>
  const capped = []
//</arrays>
  for (const e of errors) {
//<named>
    const name = e.missingProperty
//</named>
//<whole>
    // Only a required error has the name: in its params, or as a field.
    const name = (e.params || e).missingProperty
//</whole>
    if (name !== undefined) { const ip = e.instancePath + '/' + __ataZEsc(name); const u = P[__ataZPat(P, ip)].u; issues.push([__ataZKey(P, ip), -1, ip, u[0], u[1], 1, ip]); continue }
//<holes>
    // An item that may be missing: the check cannot be told so.
    if (P[__ataZPat(P, e.instancePath)].h && __ataZAt(values, e.instancePath) === undefined) continue
//</holes>
    // T is by the text of the path, or a list where the check numbers its paths.
    const entry = T[e.schemaPath]; const ip = e.instancePath; const key = __ataZKey(P, ip)
    if (Array.isArray(entry)) {
      // A check of an array itself comes after its items; one that caps its
      // length is the only thing zod says about an array longer than that.
//<arrays>
      if (entry[3]) { key.push(Infinity); if (entry[3] === 2) capped.push(ip + '/') }
//</arrays>
      issues.push([key, entry[0], ip, entry[1], entry[2], 0, ip, entry[3] === 2 ? 2 : entry[4], entry[3]]); continue
    }
    const v = __ataZAt(values, ip)
    // A number that is not whole: the int check's issue at its place among
    // the checks, and nothing after it. zod stops outright on it, so an
    // array above it does not have its own length checked either.
    if (entry.i && typeof v === 'number' && Number.isFinite(v)) { issues.push([key, entry.i[0], ip, entry.i[1], entry.i[2], 1, ip, 2]); continue }
    issues.push([key, -1, ip, 'invalid_type', entry.t.m !== undefined ? entry.t.m : 'Invalid input: expected ' + entry.t.x + ', received ' + __ataZReceived(v), 1, ip])
    // The wrong type stops the checks, except those on a length, worded by
    // what was given: the other kind that has one (c[4]), or anything else.
    // `s` is 2 where this zod counts the characters of a text.
    const long = entry.l && v != null ? entry.s === 2 && typeof v === 'string' ? [...v].length : v.length : undefined
    if (long !== undefined) for (const c of entry.l) if (c[0] ? long > c[1] : long < c[1]) issues.push([key, c[2], ip, c[3], (entry.s ? typeof v === 'string' : Array.isArray(v)) ? c[4] : c[5], 2, ip])
  }
//<strict>
  if (P[''].z) __ataZStrict(issues, P, '', '', __ataZGiven)
//</strict>
//<missing>
  if (P[''].y) __ataZMissing(issues, P, '', '', values)
//</missing>
  // zod does not read the items of an oversized array: what the check
  // found under one is not something zod would have said.
//<arrays>
  if (capped.length) issues = issues.filter((i) => !capped.some((c) => i[6].startsWith(c)))
//</arrays>
//<refines>
  if (R) __ataZRefine(issues, P, R, F, values)
//</refines>
  issues.sort((a, b) => { for (let i = 0; ; i++) { const x = a[0][i]; const y = b[0][i]; if (x === undefined || y === undefined) return (x === undefined ? 0 : 1) - (y === undefined ? 0 : 1) || a[1] - b[1]; if (x !== y) return x - y } })
  const out = []; let stopped = null
  // An array's own length check is not run once something under it was
  // stopped outright: an oversized array, or a refine written to stop.
  for (const i of issues) {
//<arrays>
    if (i[8] && issues.some((x) => x[7] === 2 && x[6].startsWith(i[6] + '/'))) continue
//</arrays>
    if (stopped === i[6] && i[5] !== 2) continue
    if (i[5] === 1) stopped = i[6]
//<folds>
    if (P[''].v) { out.push([i[2], i[3], i[4], undefined, i[5] === 1 || i[7] === 1, i[6]]); continue }
//</folds>
    out.push([i[2], i[3], i[4]])
  }
//<folds>
  if (P[''].v) return __ataZFold(P, out, values)
//</folds>
  return out
}
// One document: { data } as zod returns it, or { issues } as zod reports them.
// A schema with refine() runs its functions on a document the check passed too.
const __ataZRun = (validate, T, P, values, R, F) => {
//<plain>
  const doc = __ataZStrip(P, '', values)
  const data = () => doc
//</plain>
//<rewrites>
  // In a file with a rewrite the copy is made with it.
  const doc = __ataZPrep(P, '', values)
  const data = () => __ataZStrip(P, '', doc)
//</rewrites>
  const r = validate(doc)
//<strict>
  // A document the check passed can still hold a key a strict object does
  // not name.
  if (P[''].z) { __ataZGiven = values; const found = __ataZIssues(r.valid ? [] : r.errors, T, P, doc, R, F); __ataZGiven = undefined; return found.length ? { issues: found } : { data: data() } }
//</strict>
//<missing>
  // A document the check passed can still lack the key of such a field.
  if (P[''].y) { const found = __ataZIssues(r.valid ? [] : r.errors, T, P, doc, R, F); return found.length ? { issues: found } : { data: data() } }
//</missing>
  if (r.valid && !R) return { data: data() }
  const issues = __ataZIssues(r.valid ? [] : r.errors, T, P, doc, R, F)
  return issues.length ? { issues } : { data: data() }
}
//<resolver>
const __ataZodResolver = (compiled, T, P, ro, R, F) => async (values, _, options) => {
  const r = __ataZRun(compiled.validate, T, P, values, R, F)
  if (r.issues === undefined) {
    options.shouldUseNativeValidation && __ataZNative({}, options)
    return { errors: {}, values: ro && ro.raw ? Object.assign({}, values) : r.data }
  }
  const all = !options.shouldUseNativeValidation && options.criteriaMode === 'all'
  const errors = Object.create(null)
  for (const [ip, code, message, within] of r.issues) {
    const path = ip === '' ? '' : ip.slice(1).split('/').map(__ataZSeg).join('.')
    const first = !errors[path]
    if (first) errors[path] = { message, type: code }
//<unions>
    // The resolver reads the options' own issues after all others. Which
    // option the message is from, and whether the paths of those issues start
    // at the union or at the form, changed between its versions: P[''].v,
    // from resolverUnions in src/zod-resolver.js.
    if (within && within.length) {
      const near = P[''].v > 2 ? within.reduce((a, b) => b.length < a.length ? b : a) : within[0]
      if (first) errors[path] = { message: near[0][2], type: near[0][1] }
      // From 7.1.1 that option's issues are read before the other options'.
      for (const l of P[''].v > 3 ? [near, ...within.filter((l) => l !== near)] : within) r.issues.push(...(P[''].v > 1 ? l.map((i) => [ip + i[0], ...i.slice(1)]) : l))
    }
//</unions>
    if (all) { const types = errors[path].types; const messages = types && types[code]; errors[path] = __ataZAppend(path, all, errors, code, messages ? [].concat(messages, message) : message) }
  }
  return { values: {}, errors: __ataZNest(errors, options) }
}
//</resolver>
//<take>
// For a file that reads `success` alone, which carries none of the above: the
// fields a check reads, copied as __ataZStrip copies them. `s` is the shape,
// an object by its keys, an array by its item, 0 for any other value.
const __ataZTake = (s, v) => {
  if (!s || v === null || typeof v !== 'object' || Array.isArray(s) !== Array.isArray(v)) return v
  if (Array.isArray(s)) return Array.from(v, (x) => __ataZTake(s[0], x))
  const out = {}
  for (const k in s) if (k in v) out[k] = __ataZTake(s[k], v[k])
  return out
}
//</take>
//<parse>
// schema.safeParse(value), for a file that reads what it returns through
// success, data, and the code, path and message of each issue, and through
// nothing else (src/error-use.js decides that). A path is zod's: a key as a
// string, an item of an array by its index as a number.
const __ataZPath = (P, ip) => {
//<arrays>
  if (ip) {
    const out = []; let pat = ''
    for (const seg of ip.slice(1).split('/')) {
      const n = P[pat]
      if (n && n.a) { out.push(+seg); pat += '/*' } else { out.push(__ataZSeg(seg)); pat += '/' + seg }
    }
    return out
  }
//</arrays>
  return ip.split('/').slice(1).map(__ataZSeg)
}
const __ataZSchema = (compiled, T, P, R, F) => ({ safeParse: (values) => { const r = __ataZRun(compiled.validate, T, P, values, R, F); return r.issues === undefined ? { success: true, data: r.data } : { success: false, error: { issues: r.issues.map((i) => ({ code: i[1], path: __ataZPath(P, i[0]), message: i[2] })) } } } })
//</parse>
//<throws>
// schema.parse(value) on an enum or a literal: the value back, or the error
// zod throws. Who catches it is not known, so what can be read of it is zod's:
// its name, its class's name, its issues whole, its message (the issues as
// text) and how it prints. It is not an instance of zod's class and has none
// of its methods. `read`: zod's message is a getter (4.6.7), which a browser
// does not call for the first line of the stack.
const __ataZThrow = (issues, read, from) => {
    const Thrown = Object.defineProperty(class extends Error {}, 'name', { value: 'ZodError' })
    const e = new Thrown()
    const own = (k, value, shown) => Object.defineProperty(e, k, { value, writable: shown, enumerable: shown, configurable: shown })
    own('name', 'ZodError', true); own('issues', issues, false); let m = JSON.stringify(issues, null, 2)
    read ? Object.defineProperty(e, 'message', { get: () => m, set: (v) => { m = v }, enumerable: true, configurable: true }) : own('message', m, true); own('toString', () => e.message, false)
    if (Error.captureStackTrace) Error.captureStackTrace(e, from)
    throw e
}
const __ataZThrower = (values, issue, read) => {
  const parse = (v) => values.includes(v) ? v : __ataZThrow([issue()], read, parse)
  return { parse }
}
//</throws>
//<objects>
// schema.parse(value) on an object of fields src/zod-object.js took apart.
// Each is [its key, a function of its value, what a missing key does]; the
// function gives the value back, or a __ataZNo with the issue in it.
const __ataZNo = class { constructor (i) { this.i = i } }
const __ataZObject = (fields, read) => {
  const parse = (v) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) __ataZThrow([{ expected: 'object', code: 'invalid_type', path: [], message: 'Invalid input: expected object, received ' + __ataZReceived(v) }], read, parse)
    const out = {}; const issues = []
    for (const [k, f, miss] of fields) {
      const had = k in v
      if (!had && !miss) continue
      const r = f(had ? v[k] : undefined)
      if (r instanceof __ataZNo) issues.push(r.i); else if (r !== undefined || had || miss === 2) out[k] = r
    }
    return issues.length ? __ataZThrow(issues, read, parse) : out
  }
  return { parse }
}
//</objects>
//<flat>
// error.flatten() and z.flattenError(error), with no mapper: the messages
// under the first key of each path, and those of the whole in formErrors.
// A key is the object's own, as in zod: one named like a method of every
// object, or __proto__, is a field like any other.
const __ataZFlat = (error) => {
  const formErrors = []; const fieldErrors = {}
  for (const i of error.issues) {
    if (i.path.length === 0) { formErrors.push(i.message); continue }
    const k = i.path[0]
    if (!Object.prototype.hasOwnProperty.call(fieldErrors, k)) { if (k === '__proto__') Object.defineProperty(fieldErrors, k, { value: [], writable: true, enumerable: true, configurable: true }); else fieldErrors[k] = [] }
    fieldErrors[k].push(i.message)
  }
  return { formErrors, fieldErrors }
}
//</flat>
