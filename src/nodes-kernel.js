// The kernel of the nodes form written into the file that uses it, holding
// only the checks its schemas ask for. ata-validator/ir nodesKernel(flags)
// gives the kernel's text with each flag replaced by `true` or `false`; the
// branches a `false` closes are taken out here, so the text can be weighed
// against a written module, and a build that does not minify leaves them out
// as well.

import { parse } from '@babel/parser'

const CHILD_SKIP = new Set(['loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments', 'innerComments', 'errors', 'comments', 'tokens'])
const children = (n) => {
  const out = []
  for (const k of Object.keys(n)) {
    if (CHILD_SKIP.has(k)) continue
    for (const v of Array.isArray(n[k]) ? n[k] : [n[k]]) if (v && typeof v.type === 'string') out.push(v)
  }
  return out.sort((a, b) => a.start - b.start)
}

// The text with every condition on a literal `true` or `false` decided:
// `!`, `&&`, `||`, `?:` and `if`. Only such literals decide; a condition with
// a call or a name in it is kept as written. The left side of `x && false`
// is kept too, since it may do something.
export function foldFlags(text) {
  const ast = parse(text, { sourceType: 'module', createParenthesizedExpressions: true })
  const known = (n) => {
    switch (n.type) {
      case 'BooleanLiteral': return n.value
      case 'ParenthesizedExpression': return known(n.expression)
      case 'UnaryExpression': { const v = n.operator === '!' ? known(n.argument) : undefined; return v === undefined ? undefined : !v }
      case 'LogicalExpression': {
        if (n.operator === '??') return undefined
        const l = known(n.left)
        if (l === undefined) return undefined
        return (n.operator === '&&') === l ? known(n.right) : l
      }
      case 'ConditionalExpression': { const t = known(n.test); return t === undefined ? undefined : known(t ? n.consequent : n.alternate) }
      default: return undefined
    }
  }
  const write = (n) => {
    const v = known(n)
    if (v !== undefined) return String(v)
    if (n.type === 'LogicalExpression' && n.operator !== '??' && known(n.left) !== undefined) return write(n.right)
    if (n.type === 'ConditionalExpression') { const t = known(n.test); if (t !== undefined) return write(t ? n.consequent : n.alternate) }
    if (n.type === 'IfStatement') {
      const t = known(n.test)
      if (t !== undefined) { const kept = t ? n.consequent : n.alternate; return kept ? write(kept) : ';' }
    }
    let out = ''; let at = n.start
    for (const c of children(n)) {
      if (c.start < at) continue // a shorthand property's key and value
      out += text.slice(at, c.start) + write(c)
      at = c.end
    }
    return out + text.slice(at, n.end)
  }
  return write(ast.program)
}

// `names`: the kernel's functions the file's modules call. One statement that
// declares each as __ataN_<name>, the kernel in a scope of its own.
export function ownKernel(nodesKernel, flags, names, prune) {
  const used = [...names].sort()
  const text = foldFlags(nodesKernel(flags)).replace(/^export const /gm, 'const ')
  return `const [${used.map((n) => `__ataN_${n}`).join(', ')}] = /*#__PURE__*/ (() => {\n${prune(text, used).trim()}\nreturn [${used.join(', ')}];\n})();\n`
}
