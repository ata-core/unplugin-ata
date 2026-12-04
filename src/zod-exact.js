// What a zod check means, for the three places the build writes one down
// (the `zod` option in src/zod.js, zodResolver and safeParse in
// src/zod-resolver.js). A check is carried only where what the page runs is
// zod's own verdict on every value; otherwise the schema is declined and zod
// keeps it. A pattern beside a format name is not enough: zod checks some
// formats with more than their pattern (ipv6, cidrv6, base64, base64url and
// jwt with a function, url with the URL parser), and the page runs every
// pattern with the u flag where it is valid, where zod runs it as written.

// The check every pattern-only string format of zod runs: the pattern's test
// and nothing else. A format whose check is anything else is declined.
const PATTERN_TEST = /\.pattern\.test\(/
const FN_OF_REGEX = /^\(?(\w+)\)?\s*=>\s*\w+\.test\(\1\)$/

// Why the string check `inst` (a format schema such as z.email(), or a check
// in a string's list) cannot be carried as its pattern; null where it can.
export function patternRefusal(inst, def) {
  const fmt = def.format
  const re = def.pattern
  if (!(re instanceof RegExp)) return `${fmt}() is not carried (zod does not check it with a pattern)`
  // startsWith, endsWith and includes without a position check with the
  // string's own method; their pattern is the same literal, escaped.
  const literal = fmt === 'starts_with' || fmt === 'ends_with' || (fmt === 'includes' && typeof def.position !== 'number')
  const check = inst && inst._zod ? inst._zod.check : null
  // z.stringFormat(name, regex), which z.hostname(), z.hex() and z.hash()
  // are: the check calls a function that tests the regex it was given.
  const ofRegex = typeof def.fn === 'function' && FN_OF_REGEX.test(String(def.fn).trim()) && typeof check === 'function' && /def\.fn\(payload\.value\)/.test(String(check))
  if (!literal && !ofRegex && !(typeof check === 'function' && PATTERN_TEST.test(String(check)))) return `${fmt}() is not carried (zod checks it with more than its pattern)`
  if (re.flags !== '' && re.flags !== 'u') return `a pattern with the ${re.flags} flag is not carried`
  if (re.flags === '' && !unicodeSafe(re.source)) return 'a pattern written without the u flag that reads a character outside the BMP differently with it is not carried'
  return null
}

// Whether a pattern written without the u flag gives the same verdict with
// it, as the page runs it. Without the flag a character outside the BMP is
// two code units, with it one code point; the two differ only where an atom
// that can match one code unit of such a pair (`.`, a negated class, \S, \W,
// \D) is counted. Such an atom is safe under `*`, which asks for no count,
// and inside a lookaround of a pattern whose every other atom matches no
// half of such a pair and that is anchored at both ends, which refuses such a character
// either way. Anything else that reads differently with the flag (a
// surrogate written in the pattern, \u{...}, \p, a back reference) is
// refused. A pattern the u flag makes invalid is run without it on the page
// too.
export function unicodeSafe(src) {
  try { new RegExp(src, 'u') } catch { return true }
  // A character at U+D800 or above written in the pattern, in a class or
  // not: a surrogate, or a class that reaches them.
  if (/[\uD800-￿]/.test(src)) return false
  const atoms = []
  const stack = []
  let topAlt = false
  let i = 0
  // An escape that means one thing with the u flag and another without, or
  // that names a character at U+D800 or above.
  const plainEscape = (at) => {
    const e = src[at + 1]
    if (e === 'u' && src[at + 2] === '{') return false
    if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(src.slice(at + 2, at + 6)) && parseInt(src.slice(at + 2, at + 6), 16) >= 0xD800) return false
    if (e === 'p' || e === 'P' || e === 'k' || /[1-9]/.test(e)) return false
    return true
  }
  while (i < src.length) {
    const c = src[i]
    const look = stack.some((g) => g)
    if (c === '\\') {
      if (!plainEscape(i)) return false
      const e = src[i + 1]
      atoms.push({ risky: e === 'S' || e === 'W' || e === 'D', end: i + 2, look })
      i += 2
      continue
    }
    if (c === '[') {
      let risky = src[i + 1] === '^'
      i++
      while (i < src.length && src[i] !== ']') {
        if (src[i] === '\\') {
          if (!plainEscape(i)) return false
          const e = src[i + 1]
          if (e === 'S' || e === 'W' || e === 'D') risky = true
          i += 2
        } else i++
      }
      i++
      atoms.push({ risky, end: i, look })
      continue
    }
    if (c === '(') {
      const lookaround = /^\(\?<?[=!]/.test(src.slice(i, i + 4))
      stack.push(lookaround)
      i += lookaround ? (src[i + 2] === '<' ? 4 : 3) : src[i + 1] === '?' ? 3 : 1
      continue
    }
    if (c === ')') { stack.pop(); i++; continue }
    if (c === '|' && stack.length === 0) topAlt = true
    if (c === '.') atoms.push({ risky: true, end: i + 1, look })
    i++
  }
  const anchored = !topAlt && src.startsWith('^') && src.endsWith('$') && !src.endsWith('\\$')
  const plainOutside = atoms.every((a) => a.look || !a.risky)
  for (const a of atoms) {
    if (!a.risky) continue
    if (src[a.end] === '*') continue
    if (a.look && anchored && plainOutside) continue
    return false
  }
  return true
}

// zod's url() check as a function a page runs, and the value zod hands back
// for a URL it takes. Without hostname, protocol or normalize zod asks the
// platform's parser whether the trimmed value parses; with them it parses it
// and tests the hostname and the protocol (without its colon) against the
// regexes, and for its http protocol (z.httpUrl) asks for `://` unless it
// normalizes. The regexes are written in as zod holds them.
// The parse is asked with `new URL()`, not `URL.canParse()`, though zod
// calls the second where it exists: the two give one answer by the URL
// standard, but on Node 20 and 22 canParse answers false for a non-ASCII URL
// (`https://münchen.de`) once a call to it has been optimized, so a carried
// canParse refused a URL zod took in the same process, or took one zod
// refused, by how warm each call was. new URL() gives the standard's answer,
// which is zod's in browsers and on Node 24.
const lit = (re) => `new RegExp(${JSON.stringify(re.source)}, ${JSON.stringify(re.flags)})`
export function urlCheckText(d) {
  if (!('normalize' in d) && !('hostname' in d) && !('protocol' in d)) {
    return '(v) => { const t = v.trim(); try { new URL(t); return true } catch { return false } }'
  }
  if (d.hostname !== undefined && !(d.hostname instanceof RegExp)) return null
  if (d.protocol !== undefined && !(d.protocol instanceof RegExp)) return null
  const http = !d.normalize && d.protocol instanceof RegExp && d.protocol.source === '^https?$'
  return `(v) => { const t = v.trim(); ${http ? 'if (!/^https?:\\/\\//i.test(t)) return false; ' : ''}let u; try { u = new URL(t) } catch { return false } ` +
    (d.hostname instanceof RegExp ? `if (!${lit(d.hostname)}.test(u.hostname)) return false; ` : '') +
    (d.protocol instanceof RegExp ? `if (!${lit(d.protocol)}.test(u.protocol.endsWith(':') ? u.protocol.slice(0, -1) : u.protocol)) return false; ` : '') +
    'return true }'
}
export const urlValueText = (d) => d.normalize ? '(v) => new URL(v.trim()).href' : "(v) => v.trim().replace(/[\\t\\n\\r]/g, '')"

// zod's multipleOf: a ratio within a few rounding errors of an integer
// counts (zod 4.6's floatSafeRemainder). Held to the application's own check
// on probes before it is written in: a zod that rounds otherwise is declined.
export function multipleOfText(step, inst) {
  if (typeof step !== 'number' || !Number.isFinite(step) || step === 0) return null
  const text = `(v) => { const r = v / ${JSON.stringify(step)}; return Math.abs(r - Math.round(r)) < 4 * Number.EPSILON * Math.max(Math.abs(r), 1) }`
  const mine = new Function(`return (${text})`)()
  const probes = [0, -0, 1, -1, 0.5, 1.5, 3, 6, 9, 10, 0.1, 0.2, 0.3, 0.7, 2.03, 1.1, 100.01, 2 ** 31, 2 ** 53 - 1, 2 ** 53, -(2 ** 53), 1e300, 1e-300, NaN, Infinity, -Infinity]
  for (const k of [1, 2, 3, 7, 10, 33, 1e3, 1e6, 1e12]) probes.push(step * k, step * k + step / 2, -step * k, step * k * (1 + 1e-12))
  for (const x of probes) {
    const payload = { value: x, issues: [] }
    try { inst._zod.check(payload) } catch { return null }
    if ((payload.issues.length === 0) !== mine(x)) return null
  }
  return text
}
