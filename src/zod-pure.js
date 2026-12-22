// A module that exports zod schemas beside plain values keeps all of zod on a
// page that reads only the values: a bundler cannot know that z.object() has
// no effect, so it keeps the schemas nothing uses, and zod with them. Here a
// constant at the top of a module that is made of zod's builders alone is
// marked as free of side effects, which is how a bundler is told it may leave
// it out where nothing reads it. What a schema does is not changed.

import MagicString from 'magic-string'
import { parse } from '@babel/parser'

const ZOD = /^zod(?:\/(?:v4|mini|v4-mini|v4\/mini))?$/
// What is not only building: the application's configuration, registries, a
// parse, and `meta`, which can name a schema for all to see.
const EFFECT = /^(?:config|setErrorMap|register|registry|globalRegistry|meta|compile|parse|parseAsync|safeParse|safeParseAsync|spa|encode|decode|encodeAsync|decodeAsync|safeEncode|safeDecode|safeEncodeAsync|safeDecodeAsync|validate|toJSONSchema|fromJSONSchema|constructor|prototype|__proto__|call|apply|bind)$/
const uncast = (n) => { while (/^(?:TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|ParenthesizedExpression)$/.test(n.type)) n = n.expression; return n }

// The constants of a parsed module that only build a schema: [statement,
// declarator].
export function pureSchemas (ast) {
  const zod = new Set()
  for (const st of ast.program.body) {
    if (st.type === 'ImportDeclaration') {
      for (const sp of st.specifiers) {
        if (st.importKind !== 'type' && sp.importKind !== 'type' && ZOD.test(st.source.value) && (sp.type !== 'ImportSpecifier' || (sp.imported.name || sp.imported.value) === 'z')) zod.add(sp.local.name)
      }
    }
  }
  if (!zod.size) return []
  // Constants already found to be schemas: a call on one builds another.
  const schemas = new Set()
  // The value of an expression made of nothing but builders, literals, names
  // and functions that are only written down.
  const plain = (n) => {
    if (!n) return true
    n = uncast(n)
    switch (n.type) {
      case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral': case 'NullLiteral': case 'BigIntLiteral': case 'RegExpLiteral':
      case 'Identifier': case 'ArrowFunctionExpression': case 'FunctionExpression': return true
      case 'TemplateLiteral': return n.expressions.every((x) => uncast(x).type === 'Identifier')
      case 'UnaryExpression': return n.operator !== 'delete' && plain(n.argument)
      case 'ArrayExpression': return n.elements.every((x) => !x || (x.type === 'SpreadElement' ? uncast(x.argument).type === 'Identifier' : plain(x)))
      case 'ObjectExpression': return n.properties.every((p) => p.type === 'SpreadElement' ? plain(p.argument) : p.type === 'ObjectMethod' || (!p.computed && plain(p.value)))
      case 'MemberExpression': return !n.computed && plain(n.object)
      case 'CallExpression': return builds(n)
      default: return false
    }
  }
  const builds = (n) => {
    n = uncast(n)
    if (n.type === 'Identifier') return zod.has(n.name) || schemas.has(n.name)
    if (n.type === 'MemberExpression') return !n.computed && n.property.type === 'Identifier' && !EFFECT.test(n.property.name) && builds(n.object)
    if (n.type === 'CallExpression') return uncast(n.callee).type === 'MemberExpression' && builds(n.callee) && n.arguments.every((x) => x.type !== 'SpreadElement' && plain(x))
    return false
  }
  const out = []
  for (const st of ast.program.body) {
    const d = st.type === 'ExportNamedDeclaration' && st.declaration ? st.declaration : st
    if (d.type !== 'VariableDeclaration' || d.kind !== 'const' || d.declare) continue
    for (const x of d.declarations) {
      if (x.id.type !== 'Identifier' || !x.init || uncast(x.init).type !== 'CallExpression' || !builds(x.init)) continue
      schemas.add(x.id.name)
      out.push([st, x])
    }
  }
  return out
}

export function markPure (code) {
  if (!/['"]zod(?:\/[\w/-]+)?['"]/.test(code)) return null
  let ast
  try { ast = parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: false }) } catch { return null }
  const found = pureSchemas(ast)
  if (!found.length) return null
  const s = new MagicString(code)
  for (const [, x] of found) {
    s.appendRight(x.init.start, '/* @__PURE__ */ (() => (')
    s.appendLeft(x.init.end, '))()')
  }
  return { code: s.toString(), map: s.generateMap({ hires: true }), marked: found.length }
}
