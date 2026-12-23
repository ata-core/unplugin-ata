// What earlier questions settled is kept for the later ones (nameNeedsZod in
// src/zod-reach.js): every answer is the one a walk from nothing gives, in
// graphs with cycles, server modules and packages without side effects.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { moduleParts, nameNeedsZod } from '../src/zod-reach.js'
import { runtimeImports } from '../src/compile-away.js'

const N = 12
function graph (seed) {
  let x = seed + 1
  const pick = (n) => { x = (x * 48271) % 2147483647; return x % n }
  const files = new Map()
  for (let i = 0; i < N; i++) {
    const lines = []; const body = []
    if (pick(7) === 0) lines.push(`import { z } from 'zod'`)
    for (let k = pick(4); k > 0; k--) { const to = pick(N); lines.push(pick(5) === 0 ? `import './m${to}'` : `import { ${pick(2) ? 'a' : 'b'} as i${k} } from './m${to}'`) }
    const names = lines.map((l) => /as (i\d)/.exec(l)?.[1]).filter(Boolean)
    for (const n of ['a', 'b']) body.push(`export const ${n} = () => [${names.filter(() => pick(2)).join(', ')}${lines[0]?.includes('zod') && pick(2) ? (names.length ? ', z' : 'z') : ''}]`)
    if (pick(6) === 0) body.push(`export * from './m${pick(N)}'`)
    files.set('/m' + i, [...lines, ...body].join('\n').replace(/\[, /g, '[') + '\n')
  }
  const quiet = new Set([...files.keys()].filter(() => pick(4) === 0)); const server = new Set([...files.keys()].filter(() => pick(9) === 0))
  const facts = new Map([...files].map(([f, code]) => { const r = runtimeImports(code, f + '.js'); return [f, { source: code, text: code, zod: r.zod, s: r.s, server: server.has(f), parts: moduleParts(code) }] }))
  return { facts: (f) => facts.get(f) || null, resolve: (s) => s[0] === '.' ? s.slice(1) : null, quiet: (f) => quiet.has(f) }
}

describe('questions about one graph', () => {
  it('get the same answer with and without what was settled before', () => {
    const seen = { yes: 0, no: 0 }
    for (let seed = 0; seed < 400; seed++) {
      const { facts, resolve, quiet } = graph(seed)
      const told = { free: new Set(), zod: new Set() }
      for (let i = 0; i < N; i++) for (const name of ['b', null, 'a', '*']) {
        const file = '/m' + ((i * 5 + seed) % N)
        const alone = nameNeedsZod(file, name, facts, resolve, quiet)
        assert.equal(nameNeedsZod(file, name, facts, resolve, quiet, told), alone, `seed ${seed} ${file} ${name}`)
        seen[alone ? 'yes' : 'no']++
      }
    }
    assert.ok(seen.yes > 2000 && seen.no > 2000, JSON.stringify(seen))
  })
})
