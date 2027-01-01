// `withKeywords(new Validator(schema))` written into the page: the check that
// @ata-project/keywords runs for `instanceof` and `typeof`, as text beside the
// compiled module, so neither the package nor its schema walk is in the bundle.
//
// The text comes from the copy of the package the application installed
// (`@ata-project/keywords/build`), from the emitters its runtime uses. This
// plugin has no reading of the keywords of its own. A package without that
// entry keeps withKeywords() on the page, as does a schema the entry refuses:
// a constructor not every platform has, or one the application added.

import { createRequire } from 'node:module'

const loaded = new Map()
function keywordsBuild (id) {
  const file = id.split('?')[0]
  let at = null
  let req = null
  try { req = createRequire(file); at = req.resolve('@ata-project/keywords/build') } catch { return null }
  if (!loaded.has(at)) {
    let mod = null
    try { mod = req(at) } catch { mod = null }
    loaded.set(at, mod && typeof mod.keywordSource === 'function' ? mod : null)
  }
  return loaded.get(at)
}

// { none } | { constructors, types, check, checkDefs, errors, errorsDefs } | null where
// withKeywords() has to stay. `declared`: the names the file declares; one of
// a constructor's would be read in its place.
export function keywordsFor (schema, id, declared) {
  const build = keywordsBuild(id)
  if (build === null) return null
  let src = null
  try { src = build.keywordSource(schema) } catch { return null }
  if (!src || src.refused) return null
  if (src.none) return src
  if (![src.check, src.checkDefs, src.errors, src.errorsDefs].every((x) => typeof x === 'string') || !Array.isArray(src.constructors) || !Array.isArray(src.types)) return null
  if (src.constructors.some((n) => declared.has(n))) return null
  return src
}

// The same keywords for a module of the server form: where in the schema each
// check stands, which ata-validator writes into its own walk, and the text of
// the function that lists the errors. Null from a package without the places,
// or where the two walks could part.
export function keywordsPlaces (schema, id, src) {
  const build = keywordsBuild(id)
  if (build === null || typeof build.keywordPlaces !== 'function') return null
  let checks = null
  try { checks = build.keywordPlaces(schema) } catch { return null }
  if (!checks || !Array.isArray(checks.globals) || checks.globals.some((n) => !src.constructors.includes(n))) return null
  return { checks, more: `(() => {\n${errorHeads(src).join('\n')}\n${src.errorsDefs}return (d) => {\n${src.errors}};\n})()` }
}

const TYPE_LISTS = (src) => src.types.map((t, i) => `t${i} = ${JSON.stringify(t.join(' | '))}`)
const MAKE_ERROR = "const mk = (keyword, instancePath, expected) => ({ keyword, instancePath, schemaPath: '', params: { expected }, message: 'expected ' + keyword + ' ' + expected });"
const errorHeads = (src) => {
  const heads = [...src.constructors.map((n, i) => `c${i} = ${n}`), ...TYPE_LISTS(src)]
  return heads.length ? [`const ${heads.join(', ')};`, MAKE_ERROR] : [MAKE_ERROR]
}

// The object the page calls: the compiled module's answers under the check.
// The schema's errors come first, then the keywords', as at run time.
//   'verdict'  isValidObject() alone
//   'valid'    validate() too, read through `valid`
//   'errors'   validate() with its errors
// `asked`: the page calls isValidObject() as well as validate().
// `small`: with errors, the walk that lists them is the check as well, and the
// one that only decides is left out: fewer bytes, and a valid document takes
// the slower of the two walks.
export function keywordsModule (name, inner, src, use, asked = true, small = false) {
  const one = small && use === 'errors'
  const heads = src.constructors.map((n, i) => `c${i} = ${n}`)
  const lines = []
  if (use === 'errors') {
    heads.push(...TYPE_LISTS(src))
    lines.push(MAKE_ERROR)
  }
  if (heads.length) lines.unshift(`const ${heads.join(', ')};`)
  // Each body beside the functions it calls, in a scope of its own.
  const scoped = (name, defs, body) => defs === '' ? `const ${name} = (d) => {\n${body}};` : `const ${name} = (() => {\n${defs}return (d) => {\n${body}};\n})();`
  if (one) {
    if (asked) lines.push(`const isValidObject = (d) => ${inner}.isValidObject(d) && !errors(d);`)
  } else {
    lines.push(scoped('check', src.checkDefs, src.check))
    lines.push(`const isValidObject = (d) => ${inner}.isValidObject(d) && check(d);`)
  }
  if (use === 'errors') {
    lines.push(scoped('errors', src.errorsDefs, src.errors))
    lines.push(one ? `const validate = (d) => {
const r = ${inner}.validate(d);
const more = errors(d);
return more ? { valid: false, errors: r.valid ? more : r.errors.concat(more) } : r;
};` : `const validate = (d) => {
const r = ${inner}.validate(d);
if (r.valid && check(d)) return r;
const more = errors(d);
return r.valid ? { valid: false, errors: more || [{ keyword: 'validation', instancePath: '', schemaPath: '#', params: {}, message: 'schema validation failed' }] } : more ? { valid: false, errors: r.errors.concat(more) } : r;
};`)
  }
  const also = asked ? ', isValidObject' : ''
  const ret = use === 'verdict' ? '{ isValidObject }' : use === 'valid' ? `{ validate: (d) => ({ valid: isValidObject(d) })${also} }` : `{ validate${also} }`
  return `const ${name} = /*#__PURE__*/ (() => {\n${lines.join('\n')}\nreturn ${ret};\n})();\n`
}
