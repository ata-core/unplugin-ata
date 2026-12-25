// The direct form of a validator (`prefer: 'bytes'`): each object of the
// schema a function that reads its properties by name, and the checks of a
// text, a number and a list written once, as helpers the functions call.
//
// The schema is not read here. ata-validator/ir nodeChunk({ tree: true })
// reads it, refuses what it does not cover, and gives a table of nodes: each a
// list of [code, operand, ...], the codes those of lib/kernels/nodes.mjs, or
// [-1, properties, required] for a closed object, [-2, properties, required,
// defaults, order] for an open one, [-3, [nodes]] for anyOf alone and [-4,
// errorMessage, code, operand, ...]. A node an operand names is its index.
// Whatever this file has no text for throws Refused, and the caller writes
// the validator another way; nothing is left out in silence.
//
// The answers are those of the nodes form, which are the Validator's: the
// verdict, and for each error its instancePath and message, in schema order.
// Each check has a number, its place in the schema, that orders the errors:
// the items of a list report check by check, not item by item.

class Refused extends Error {}
const no = (why) => { throw new Refused(why) }
const lit = (v) => JSON.stringify(v).replace(/[\u2028\u2029]/g, (c) => c === '\u2028' ? '\\u2028' : '\\u2029')
const member = (k) => /^[A-Za-z_$][\w$]*$/.test(k) ? '.' + k : `[${lit(k)}]`
const segment = (k) => '/' + k.replace(/~/g, '~0').replace(/\//g, '~1')
const num = (n) => n === undefined ? 'void 0' : String(n)
const OBJECT_CODES = new Set([20, 21, 22, 23, 24, 25, 29, 30])

// Helpers, each with the ones it calls. A verdict's return a boolean; an
// error's (`...E`) report on the list e: p the path of the object, s the rest
// of it, k the place.
const HELPERS = {
  isArr: [[], 'const isArr = Array.isArray;'],
  has: [[], 'const has = Object.hasOwn;'],
  OP: [[], 'const OP = Object.prototype;'],
  root: [['OP'], 'const root = (o) => Object.getPrototypeOf(o) === OP;'],
  obj: [['isArr'], "const obj = (v) => typeof v == 'object' && v !== null && !isArr(v);"],
  points: [[], 'const points = (v) => /[\\uD800-\\uDBFF]/.test(v) ? [...v].length : v.length;'],
  // A text has at most as many code points as units, and at least half.
  size: [['points'], 'const size = (v, a, b) => { let n = v.length; return n >= a && (n <= b && (a < 2 || n >= 2 * a) || n <= 2 * b && (n = points(v)) >= a && n <= b); };'],
  text: [['size'], "const text = (v, a, b = 1 / 0) => typeof v == 'string' && size(v, a, b);"],
  num: [[], 'const num = (v, a = -1 / 0, b = 1 / 0) => Number.isFinite(v) && v >= a && v <= b;'],
  list: [['isArr'], 'const list = (v, f) => { if (!isArr(v)) return false; for (let i = 0; i < v.length; i++) if (!f(v[i])) return false; return true; };'],
  bad: [[], 'const bad = (e, instancePath, k, message) => { e.push({ instancePath, message, k }); };'],
  textE: [['bad', 'size', 'points'], "const textE = (v, a, b, e, p, s, k) => { if (typeof v != 'string') bad(e, p + s, k, 'must be string'); else if (!size(v, a, b)) bad(e, p + s, k, points(v) < a ? `must NOT have fewer than ${a} characters` : `must NOT have more than ${b} characters`); };"],
  // The bounds see every number, NaN and the infinite ones included.
  numE: [['bad'], "const numE = (v, a, b, e, p, s, k) => { if (!Number.isFinite(v)) bad(e, p + s, k, 'must be number'); if (typeof v == 'number') { if (!(v >= a)) bad(e, p + s, k, 'must be >= ' + a); if (!(v <= b)) bad(e, p + s, k, 'must be <= ' + b); } };"],
  each: [[], 'const each = (v, f) => { for (let i = 0; i < v.length; i++) f(v[i], i); };'],
  miss: [['bad'], "const miss = (e, p, k, n) => bad(e, p, k, `must have required property '${n}'`);"],
  esc: [[], "const esc = (k) => '/' + k.replace(/~/g, '~0').replace(/\\//g, '~1');"],
}
const TYPES = {
  1: (v) => `typeof ${v} == 'string'`,
  2: (v) => `Number.isFinite(${v})`,
  4: (v) => `Number.isInteger(${v})`,
  8: (v) => `typeof ${v} == 'boolean'`,
  16: (v) => `${v} === null`,
  32: (v) => `obj(${v})`,
  64: (v) => `isArr(${v})`,
}
const NAMES = { 1: 'string', 2: 'number', 4: 'integer', 8: 'boolean', 16: 'null', 32: 'object', 64: 'array' }
const BITS = Object.fromEntries(Object.entries(NAMES).map(([b, n]) => [n, Number(b)]))

// `tree`: { nodes, root, imports }. `errors`: whether validate() reports.
// Returns the body's text, which declares isValid(d) and, with errors,
// validate(d); throws Refused.
export function writeDirect(tree, errors) {
  const { nodes, root } = tree
  const used = new Set()
  const need = (n) => { if (!used.has(n)) { used.add(n); HELPERS[n][0].forEach(need) } return n }
  const fns = new Map(); const text = []
  const prim = (x) => x === null || typeof x !== 'object'

  // A node as the object it checks, where it has object keywords: { type,
  // props, required, extra, ... } with each keyword's position, and the
  // checks beside them.
  const pairs = (n) => { const x = nodes[n]; if (x[0] === -4) no('errorMessage'); const out = []; for (let i = 0; i < x.length; i += 2) out.push([x[i], x[i + 1]]); return out }
  const shape = (n) => {
    const x = nodes[n]
    if (x[0] === -1 || x[0] === -2) {
      if (x[0] === -2 && x[3]) no('a default')
      const names = []; const kids = []
      for (let i = 0; i < x[1].length; i += 2) { names.push(x[1][i]); kids.push(x[1][i + 1]) }
      const r = x[2] === undefined && x[0] === -1 ? names : typeof x[2] === 'number' ? names.filter((_, i) => x[2] >>> i & 1) : x[2] || []
      const order = x[0] === -1 ? 'tprc' : x[4] || 'tpr'
      return { parts: [...order].map((c) => c === 't' ? [0, 32] : c === 'p' ? [20, { names, kids }] : c === 'r' ? [21, r] : [22, { kid: -1, names, pats: [] }]) }
    }
    if (x[0] === -3 || x[0] === -4) return null
    const ps = pairs(n)
    if (!ps.some(([c]) => OBJECT_CODES.has(c))) return null
    if (ps.some(([c]) => c === 25)) no('a default')
    let own = { names: [], kids: [] }
    for (const [c, o] of ps) if (c === 20) { own = { names: [], kids: [] }; for (let i = 0; i < o.length; i += 2) { own.names.push(o[i]); own.kids.push(o[i + 1]) } }
    return {
      parts: ps.map(([c, o]) => [c, c === 20 ? own
        : c === 21 ? typeof o === 'number' ? own.names.filter((_, i) => o >>> i & 1) : o
          : c === 22 ? o === 0 ? { kid: -1, names: own.names, pats: [] } : { kid: o[0], names: o[1], pats: o[2] || [] }
            : c === 23 ? o.reduce((l, y, i) => { if (i & 1) l[l.length - 1].push(y); else l.push([y]); return l }, []) : o]),
    }
  }
  const pattern = (p) => { if (typeof p !== 'string') no('a pattern table'); return String(new RegExp(p, 'u')) }

  // A node a reference names is a function, so that a cycle is a call.
  const targets = new Set()
  nodes.forEach((x) => { if (x[0] > -1) for (let i = 0; i < x.length; i += 2) if (x[i] === 19) targets.add(x[i + 1]) })

  // ---- the verdict: a condition on the expression v (read more than once) ----
  const anyOf = (l, v) => `(${l.map((b) => verdict(b, v)).join(' || ')})`
  const simple = (c, o, v) => {
    switch (c) {
      case 1: need('size'); return `size(${v}, ${o}, 1 / 0)`
      case 2: need('size'); return `size(${v}, 0, ${o})`
      case 3: return `${pattern(o)}.test(${v})`
      case 4: return `${o[0]}(${v})`
      case 5: return `${v} >= ${num(o)}`
      case 6: return `${v} <= ${num(o)}`
      case 13: return `${v} > ${num(o)}`
      case 14: return `${v} < ${num(o)}`
      case 9: return `${v}.length <= ${o}`
      case 12: return `${v}.length >= ${o}`
      case 28: return `!${o}(${v})`
    }
  }
  const kindOf = (c) => c < 5 && c > 0 ? 1 : c === 5 || c === 6 || c === 13 || c === 14 ? 2 : c === 9 || c === 10 || c === 12 || c === 28 ? 64 : 0
  const isKind = (t, v) => { if (t === 64) need('isArr'); if (t === 32) need('obj'); return t === 2 ? `typeof ${v} == 'number'` : TYPES[t](v) }
  const typeTest = (o, v) => { const l = Array.isArray(o) ? o.map((t) => BITS[t]) : [o]; for (const t of l) if (t === 32) need('obj'); else if (t === 64) need('isArr'); return l.length > 1 ? `(${l.map((t) => TYPES[t](v)).join(' || ')})` : TYPES[l[0]](v) }
  const oneOfValues = (o, v) => { if (!o.every(prim)) no('an enum of objects'); if (!o.length) return 'false'; return o.length > 12 ? `${lit(o)}.includes(${v})` : `(${o.map((x) => `${v} === ${lit(x)}`).join(' || ')})` }
  function verdict (n, v) {
    if (targets.has(n) || shape(n)) return `${fnOf(n)}(${v})`
    const x = nodes[n]
    if (x[0] === -3) return anyOf(x[1], v)
    let ps = pairs(n); const out = []
    let known = 0
    if (ps.length && ps[0][0] === 0 && !Array.isArray(ps[0][1])) {
      known = ps[0][1]
      const at = (c) => { const i = ps.findIndex((p) => p[0] === c); return i < 0 ? undefined : ps[i][1] }
      if (known === 1 && (at(1) !== undefined || at(2) !== undefined)) {
        out.push(`${need('text')}(${v}, ${at(1) ?? 0}${at(2) === undefined ? '' : ', ' + at(2)})`)
        ps = ps.filter(([c]) => c > 2)
      } else if (known === 2) {
        const a = at(5); const b = at(6)
        if (a === undefined && b === undefined) out.push(TYPES[2](v))
        else out.push(`${need('num')}(${v}, ${num(a)}${b === undefined ? '' : ', ' + num(b)})`)
        ps = ps.filter(([c]) => c !== 0 && c !== 5 && c !== 6)
      } else if (known === 64 && at(10) !== undefined) {
        out.push(`${need('list')}(${v}, ${callback(at(10))})`)
        ps = ps.filter(([c]) => c !== 0 && c !== 10)
      } else { out.push(typeTest(known, v)); ps = ps.slice(1) }
      if (known === 4) known = 2
    }
    for (const [c, o] of ps) {
      const kind = kindOf(c)
      if (c === 0) out.push(typeTest(o, v))
      else if (c === 8) out.push(oneOfValues(o, v))
      else if (c === 15) { if (!prim(o)) no('a const of an object'); out.push(`${v} === ${lit(o)}`) }
      else if (c === 11) out.push(`!${verdict1(o, v)}`)
      else if (c === 16) for (const b of o) out.push(verdict(b, v))
      else if (c === 17) out.push(anyOf(o, v))
      else if (c === 18) out.push(`${o.map((b) => verdict1(b, v)).join(' + ')} == 1`)
      else if (c === 19) out.push(verdict(o, v))
      else if (c === 26) out.push(`(!${verdict1(o[0], v)} || ${verdict(o[1], v)})`)
      else if (c === 27) out.push(`(${verdict(o[0], v)} || ${verdict(o[1], v)})`)
      else if (c === 10) { const t = `${need('list')}(${v}, ${callback(o)})`; out.push(known === 64 ? t : `(!${need('isArr')}(${v}) || ${t})`) }
      else if (kind && simple(c, o, v)) out.push(known === kind ? simple(c, o, v) : `(!(${isKind(kind, v)}) || ${simple(c, o, v)})`)
      else no('code ' + c)
    }
    return out.length === 0 ? 'true' : out.length === 1 ? out[0] : `(${out.join(' && ')})`
  }
  const verdict1 = (n, v) => { const t = verdict(n, v); return /^\w+\([^()]*\)$/.test(t) || (t[0] === '(' && /^\((?:[^()]|\([^()]*\))*\)$/.test(t)) ? t : `(${t})` }
  const callback = (n) => targets.has(n) || shape(n) ? fnOf(n) : `(v) => ${verdict(n, 'v')}`

  // A property is there when it is own, or read off an object whose prototype
  // is Object.prototype under a name that has none: the kernel's rule.
  const there = (k) => { need('OP'); need('has'); need('root'); return `(r && !(${lit(k)} in OP) || has(o, ${lit(k)}))` }
  const knownKey = (names, k) => names.length === 0 ? 'false' : names.length > 24 ? `${set(names)}.has(${k})` : `(${names.map((x) => `${k} === ${lit(x)}`).join(' || ')})`
  const sets = new Map()
  const set = (names) => { const t = lit(names); if (!sets.has(t)) { sets.set(t, 'N' + sets.size); text.push(`const ${sets.get(t)} = new Set(${t});\n`) } return sets.get(t) }

  function fnOf (n) {
    if (fns.has(n)) return fns.get(n)
    const name = 'f' + fns.size; fns.set(n, name)
    const s = shape(n)
    if (!s) { text.push(`const ${name} = (v) => ${bodyOf(n)};\n`); return name }
    const lines = []
    const typed = s.parts.some(([c, o]) => c === 0 && o === 32)
    need('obj')
    // The checks beside the object keywords, those of every type first.
    const beside = s.parts.filter(([c, o]) => !OBJECT_CODES.has(c) && !(c === 0 && o === 32))
    if (typed) lines.push('if (!obj(o)) return false;')
    if (beside.length) lines.push(`if (!${sub(beside)}) return false;`)
    if (!typed) lines.push('if (!obj(o)) return true;')
    const conds = []; const walk = []
    let root = false; let val = false
    const required = new Set(s.parts.filter(([c]) => c === 21).flatMap(([, o]) => o))
    for (const [c, o] of s.parts) {
      if (c === 20) {
        o.names.forEach((k, i) => {
          const t = verdict(o.kids[i], 'v'); const req = required.delete(k)
          if (req || t !== 'true') root = val = true
          // A check that refuses undefined needs no test for it.
          const strict = req && refusesUndefined(o.kids[i])
          if (req) conds.push(`(v = o${member(k)}, ${strict ? '' : 'v !== void 0 && '}${there(k)})${t === 'true' ? '' : ' && ' + t}`)
          else if (t !== 'true') conds.push(`((v = o${member(k)}) === void 0 || !${there(k)} || ${t})`)
        })
      } else if (c === 22) walk.push(`${knownKey(o.names, 'k')}${o.pats.map((p) => ` || ${pattern(p)}.test(k)`).join('')} || ${o.kid === -1 ? 'false' : verdict(o.kid, 'o[k]')}`)
      else if (c === 23) for (const [p, kid] of o) walk.push(`!${pattern(p)}.test(k) || ${verdict(kid, 'o[k]')}`)
      else if (c === 24) walk.push(verdict(o, 'k'))
      else if (c === 29) conds.push(`Object.keys(o).length >= ${o}`)
      else if (c === 30) conds.push(`Object.keys(o).length <= ${o}`)
    }
    for (const k of required) { root = true; conds.push(`o${member(k)} !== void 0 && ${there(k)}`) }
    if (root) lines.push('const r = root(o);')
    if (val) lines.push('let v;')
    if (walk.length) {
      need('has')
      if (conds.length) lines.push(`if (!(${conds.join(' && ')})) return false;`)
      lines.push(`for (const k in o) if (has(o, k) && !(${walk.length > 1 ? walk.map((w) => `(${w})`).join(' && ') : walk[0]})) return false;`)
      lines.push('return true;')
    } else lines.push(`return ${conds.length ? conds.join(' && ') : 'true'};`)
    text.push(`const ${name} = (o) => { ${lines.join(' ')} };\n`)
    return name
  }
  // A node with no object keyword as an expression on v, without the call a
  // reference to it is.
  const bodyOf = (n) => { targets.delete(n); try { return verdict(n, 'v') } finally { targets.add(n) } }
  const sub = (ps) => { nodes.push(ps.flat()); return verdict1(nodes.length - 1, 'o') }
  const refusesUndefined = (n) => {
    const x = nodes[n]
    if (x[0] === -1 || x[0] === -2) return x[0] === -1 || (x[4] || 't').includes('t')
    if (x[0] === -3) return x[1].every(refusesUndefined)
    return x[0] >= 0 && pairs(n).some(([c, o]) => c === 0 || c === 8 || c === 15 || (c === 16 && o.some(refusesUndefined)))
  }

  // ---- the errors: statements that report on e ----
  // The places a node's checks take, in schema order; a cycle has no end.
  const sizes = new Map()
  const placesOf = (n) => {
    if (sizes.has(n)) { const k = sizes.get(n); if (k === null) no('a cycle of references, whose errors have no fixed place'); return k }
    sizes.set(n, null)
    const x = nodes[n]; let k = 0
    const s = shape(n)
    if (x[0] === -3) k = 1
    else for (const [c, o] of s ? s.parts : pairs(n)) k += partPlaces(c, o)
    sizes.set(n, k)
    return k
  }
  const partPlaces = (c, o) => c === 20 ? o.kids.reduce((a, b) => a + placesOf(b), 0) : c === 21 ? o.length
    : c === 22 ? o.kid === -1 ? 1 : placesOf(o.kid) : c === 23 ? o.reduce((a, [, b]) => a + placesOf(b), 0)
      : c === 24 || c === 10 || c === 19 ? placesOf(o) : c === 16 ? o.reduce((a, b) => a + placesOf(b), 0)
        : c === 26 || c === 27 ? placesOf(o[1]) : 1
  const place = (k) => k === 0 ? 'b' : `b + ${k}`
  // p an expression for the path before the segment s (an expression too, or '').
  const join = (p, s) => s === '' ? p : `${p} + ${s}`
  const args = (s) => s === '' ? "''" : s
  const report = (p, s, k, m) => `bad(e, ${join(p, s)}, ${place(k)}, ${m});`
  const MESSAGE = {
    1: (o) => `must NOT have fewer than ${o} characters`, 2: (o) => `must NOT have more than ${o} characters`,
    3: (o) => `must match pattern "${o}"`, 4: (o) => `must match format "${o[1]}"`, 5: (o) => `must be >= ${o}`, 6: (o) => `must be <= ${o}`,
    13: (o) => `must be > ${o}`, 14: (o) => `must be < ${o}`, 9: (o) => `must NOT have more than ${o} items`, 12: (o) => `must NOT have fewer than ${o} items`,
  }
  // The statements of a node's checks on v.
  function report1 (n, v, p, s, k) {
    if (shape(n)) return [`${errFn(n)}(${v}, e, ${join(p, s)}, ${place(k)});`]
    const x = nodes[n]
    if (x[0] === -3) { need('bad'); return [`if (!${anyOf(x[1], v)}) ${report(p, s, k, lit(`value matched 0 of ${x[1].length} anyOf variants`))}`] }
    return checks(pairs(n), v, p, s, k)
  }
  function checks (ps, v, p, s, k) {
    const codes = ps.map(([c]) => c).join()
    const out = []
    // A text or a number with its bounds, type first: one helper.
    const lead = /^0,1,2\b|^0,1\b|^0,2\b/.exec(codes)
    const both = /^0,5,6(?:,|$)|^0,5(?:,|$)|^0,6(?:,|$)/.exec(codes)
    const at = (c) => { const q = ps.find((y) => y[0] === c); return q && q[1] }
    let i = 0; let known = 0
    const take = (len) => { i = len; known = ps[0][1] }
    if (ps.length && ps[0][0] === 0 && ps[0][1] === 1 && lead) {
      const len = lead[0].split(',').length
      const has2 = ps.slice(0, len).some(([c]) => c === 2)
      out.push(`${need('textE')}(${v}, ${ps[1][0] === 1 ? ps[1][1] : 0}, ${has2 ? at(2) : '1 / 0'}, e, ${p}, ${args(s)}, ${place(k)});`); take(len); k += len
    } else if (ps.length && ps[0][0] === 0 && ps[0][1] === 2 && (both || codes === '0')) {
      const len = both ? both[0].split(',').filter(Boolean).length : 1
      const o = ps.slice(0, len)
      const lo = o.find(([c]) => c === 5); const hi = o.find(([c]) => c === 6)
      // Without a bound the number itself: NaN fails the type and no bound.
      if (lo || hi) out.push(`${need('numE')}(${v}, ${lo ? num(lo[1]) : 'NaN'}, ${hi ? num(hi[1]) : 'NaN'}, e, ${p}, ${args(s)}, ${place(k)});`)
      else out.push(`if (!Number.isFinite(${v})) ${need('bad') && report(p, s, k, "'must be number'")}`)
      if ((lo && !hi) || (hi && !lo)) { out.pop(); out.push(...one(ps[0], 0, v, p, s, k), ...one(o[1], 0, v, p, s, k + 1)) }
      take(len); k += len
    }
    for (; i < ps.length; i++) {
      out.push(...one(ps[i], known, v, p, s, k))
      if (ps[i][0] === 0 && !Array.isArray(ps[i][1]) && i === 0) known = 0
      k += partPlaces(...ps[i])
    }
    return out
  }
  function one ([c, o], known, v, p, s, k) {
    need('bad')
    const kind = kindOf(c)
    if (c === 0) return [`if (!${/^\w[\w.]*\(\w+\)$/.test(typeTest(o, v)) ? typeTest(o, v) : `(${typeTest(o, v)})`}) ${report(p, s, k, lit('must be ' + (Array.isArray(o) ? o.join(', ') : NAMES[o])))}`]
    if (c === 8) return [`if (!${paren(oneOfValues(o, v))}) ${report(p, s, k, lit('must be equal to one of the allowed values'))}`]
    if (c === 15) { if (!prim(o)) no('a const of an object'); return [`if (${v} !== ${lit(o)}) ${report(p, s, k, lit('must be equal to constant'))}`] }
    if (c === 11) return [`if (${verdict(o, v)}) ${report(p, s, k, lit('must NOT be valid'))}`]
    if (c === 16) { const out = []; for (const b of o) { out.push(...report1(b, v, p, s, k)); k += placesOf(b) } return out }
    if (c === 17) return [`if (!${anyOf(o, v)}) ${report(p, s, k, lit(`value matched 0 of ${o.length} anyOf variants`))}`]
    if (c === 18) return [`{ const c = 0 + ${o.map((b) => verdict1(b, v)).join(' + ')}; if (c != 1) ${report(p, s, k, `\`value matched \${c} of ${o.length} oneOf variants\${c > 1 ? ', expected exactly one' : ''}\``)} }`]
    if (c === 19) return report1(o, v, p, s, k)
    if (c === 26 || c === 27) return [`if (${c === 26 ? '' : '!'}${verdict1(o[0], v)}) { ${report1(o[1], v, p, s, k).join(' ')} }`]
    if (c === 10) {
      // A list in a list: each index under a name of its own.
      const i = 'i' + depth++
      try { return [`if (${need('isArr')}(${v})) ${need('each')}(${v}, (v, ${i}) => { ${report1(o, 'v', p, `${s === '' ? '' : s + ' + '}'/' + ${i}`, k).join(' ')} });`] } finally { depth-- }
    }
    if (c === 28) return [`{ const w = ${need('isArr')}(${v}) && ${o}(${v}); if (w) ${report(p, s, k, '`must NOT have duplicate items (items ## ${w[1]} and ${w[0]} are identical)`')} }`]
    const t = simple(c, o, v)
    if (!t) no('code ' + c)
    return [`if (${isKind(kind, v)} && !${paren(t)}) ${report(p, s, k, lit(MESSAGE[c](o)))}`]
  }
  let depth = 0
  const paren = (t) => /^\w+\([^()]*\)$/.test(t) || (t[0] === '(' && /^\((?:[^()]|\([^()]*\))*\)$/.test(t)) ? t : `(${t})`
  const errFns = new Map()
  function errFn (n) {
    if (errFns.has(n)) return errFns.get(n)
    placesOf(n)
    const name = 'g' + errFns.size; errFns.set(n, name)
    const s = shape(n); need('obj'); need('bad')
    // The object keywords run where the value is an object; the rest always.
    const always = []; const on = []; let k = 0; let val = false; let root = false
    const typed = s.parts.some(([c, o]) => c === 0 && o === 32)
    for (const [c, o] of s.parts) {
      if (c === 0 && o === 32) always.push(`if (!obj(o)) ${report('p', '', k, "'must be object'")}`)
      else if (c === 20) {
        let q = k
        o.names.forEach((name, i) => {
          const kid = o.kids[i]
          const st = report1(kid, 'v', 'p', lit(segment(name)), q); q += placesOf(kid)
          const miss = missAt(s.parts, name)
          const absent = miss === null ? '' : `${need('miss')}(e, p, ${place(miss)}, ${lit(name)});`
          if (!st.length && !absent) return
          root = val = true
          const inside = st.length === 1 ? st[0] : `{ ${st.join(' ')} }`
          on.push(absent ? `if ((v = o${member(name)}) === void 0 || !${there(name)}) ${absent}${st.length ? ` else ${inside}` : ''}` : `if ((v = o${member(name)}) !== void 0 && ${there(name)}) ${inside}`)
        })
      } else if (c === 21) {
        const names = new Set(s.parts.filter(([d]) => d === 20).flatMap(([, d]) => d.names))
        o.forEach((name, i) => { if (!names.has(name)) { root = true; on.push(`if (o${member(name)} === void 0 || !${there(name)}) ${need('miss')}(e, p, ${place(k + i)}, ${lit(name)});`) } })
      } else if (c === 22) {
        const skip = `has(o, k) && !(${knownKey(o.names, 'k')}${o.pats.map((p) => ` || ${pattern(p)}.test(k)`).join('')})`; need('has')
        on.push(o.kid === -1 ? `for (const k in o) if (${skip}) ${report('p', '', k, lit('must NOT have additional properties'))}` : `for (const k in o) if (${skip}) { const v = o[k]; ${report1(o.kid, 'v', 'p', need('esc') + '(k)', k).join(' ')} }`)
      } else if (c === 23) {
        need('has')
        let q = k; const st = []
        for (const [p, kid] of o) { st.push(`if (${pattern(p)}.test(k)) { ${report1(kid, 'v', 'p', need('esc') + '(k)', q).join(' ')} }`); q += placesOf(kid) }
        on.push(`for (const k in o) if (has(o, k)) { const v = o[k]; ${st.join(' ')} }`)
      } else if (c === 24) { need('has'); on.push(`for (const k in o) if (has(o, k)) { ${report1(o, 'k', 'p', '', k).join(' ')} }`) }
      else if (c === 29 || c === 30) on.push(`if (Object.keys(o).length ${c === 29 ? '<' : '>'} ${o}) ${report('p', '', k, lit(`must NOT have ${c === 29 ? 'fewer' : 'more'} than ${o} properties`))}`)
      else always.push(...checks([[c, o]], 'o', 'p', '', k))
      k += partPlaces(c, o)
    }
    const decl = `${root ? 'const r = root(o); ' : ''}${val ? 'let v; ' : ''}`
    // Where the only check outside is the type, one test serves both.
    const body = !on.length ? always.join(' ')
      : typed && always.length === 1 ? `${always[0].replace('if (!obj(o)) bad(', 'if (!obj(o)) return bad(')} ${decl}${on.join(' ')}`
        : `${always.join(' ')} if (obj(o)) { ${decl}${on.join(' ')} }`
    text.push(`const ${name} = (o, e, p, b) => { ${body} };\n`)
    return name
  }
  const missAt = (parts, name) => { let k = 0; let at = null; for (const [c, o] of parts) { if (c === 21) { const i = o.indexOf(name); if (i >= 0 && o.indexOf(name, i + 1) >= 0) no('a name required twice'); if (i >= 0) at = k + i } k += partPlaces(c, o) } return at }

  let end
  if (errors) {
    placesOf(root)
    const st = report1(root, 'd', "''", '', 0)
    end = `const validate = (d) => { const e = [], b = 0; ${st.join(' ')} return e.length ? { valid: false, errors: e.sort((x, y) => x.k - y.k) } : { valid: true, data: d, errors: e }; };\nconst isValid = (d) => validate(d).valid;\n`
  } else {
    const t = verdict(root, 'd')
    end = /^f\d+\(d\)$/.test(t) ? `const isValid = ${t.slice(0, -3)};\n` : `const isValid = (d) => ${t};\n`
  }
  // A constant function reads only ones declared before it runs, so the order
  // of the texts is free; the helpers go first, each after what it needs.
  const order = []; const add = (n) => { if (!order.includes(n)) { HELPERS[n][0].forEach(add); order.push(n) } }
  used.forEach(add)
  return order.map((n) => HELPERS[n][1] + '\n').join('') + text.join('') + end
}

// A schema's direct module: { source, uses, formats } with the names it takes
// from ata-validator/nodes and /kernels, or null where the form does not
// cover it. `ir`: the application's ata-validator/ir.
export function directModule(ir, schema, opts, errors) {
  let t = null
  try { t = ir.nodeChunk([schema], { assertFormat: opts.assertFormat, useDefaults: opts.useDefaults, tree: true, smallFormats: true }) } catch { return null }
  if (!t || !Array.isArray(t.nodes) || t.refused.size) return null
  try { return { source: writeDirect({ nodes: t.nodes, root: t.roots[0] }, errors), uses: t.uses, formats: t.formats } } catch (e) { if (e instanceof Refused) return null; throw e }
}
