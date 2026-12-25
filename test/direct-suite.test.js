// The direct form (src/direct.js) as a path of ata-validator's own gate
// (scripts/gate.js): on the official suite of six dialects and the gate's
// extra documents, the verdict of isValid() and validate(), and each error's
// instancePath and message in order, against the Validator. The counts of the
// schemas it takes are part of the test, so that a form that refuses
// everything does not pass.
// ATA_V2_TEST names a git checkout of ata-validator with its suite; without
// one, or with an unpacked package, this is skipped.

import { it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { directModule } from '../src/direct.js'

const ROOT = process.env.ATA_V2_TEST || ''
const skip = ROOT && fs.existsSync(path.join(ROOT, 'scripts/gate.js')) && fs.existsSync(path.join(ROOT, 'tests/suite/validation')) ? false : 'set ATA_V2_TEST to an ata-validator checkout with tests/suite'

it('the direct form answers as the Validator on the official suite', { skip }, async () => {
  const from = (f) => import(pathToFileURL(path.join(ROOT, f)).href)
  const gate = createRequire(path.join(ROOT, 'x.js'))('./scripts/gate.js')
  const ir = await from('lib/ir/index.mjs'); const N = await from('lib/kernels/nodes.mjs'); const K = await from('lib/kernels/index.mjs')
  await gate.loadIr()
  const load = (m, out) => new Function('N', 'K', `const {${m.uses.join()}}=N;const {${m.formats.join()}}=K;\n${m.source}\nreturn {${out}}`)(N, K)
  let verdictOnly = 0
  const like = gate.PATHS['nodes, no defaults']
  gate.PATHS.direct = { ...like, build: (schema, o) => {
    const v = directModule(ir, schema, o || {}, false); const e = directModule(ir, schema, o || {}, true)
    if (!v) { assert.equal(e, null, 'errors are written only where the verdict is'); return null }
    const isValid = load(v, 'isValid').isValid
    // Where the errors are refused the verdict is still held: beside the
    // nodes form's validate(), which takes every schema this one does.
    if (!e) verdictOnly++
    const other = e ? load(e, 'validate') : like.build(schema, o, 'nodes, no defaults')
    return { validate: other.validate, isValid }
  } }
  try {
    const r = await gate.run({ paths: ['direct'] })
    const s = r.stats.paths.direct
    assert.equal(s.diffs + s.threw, 0, gate.summary(r).slice(0, 4000))
    assert.ok(s.taken > 1300 && s.docs > 20000, `${s.taken} schemas, ${s.docs} documents`)
    console.log(`direct: ${s.taken} schemas (${verdictOnly} for the verdict alone), ${s.docs} documents, 0 differences`)
  } finally { gate.cleanup() }
})
