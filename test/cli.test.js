// The command line says so when it is given something it does not know. A flag
// it passed over ran the ordinary scan, which reads configuration by running
// it: `scan --preview` on a version without --preview did what the caller
// asked it not to do.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url))
const run = (cwd, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' })

test('an argument the command does not know stops it before anything is read', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-cli-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const ran = path.join(dir, 'ran')
  const mark = `require('node:fs').writeFileSync(${JSON.stringify(ran)}, '')\n`
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"t"}')
  fs.writeFileSync(path.join(dir, 'next.config.js'), mark + 'module.exports = {}\n')
  fs.writeFileSync(path.join(dir, 'vite.config.cjs'), mark + 'module.exports = {}\n')
  fs.writeFileSync(path.join(dir, 'form.cjs'), mark + "const { Validator } = require('ata-validator')\nmodule.exports = new Validator({ type: 'string' })\n")

  for (const [args, named] of [
    [['scan', '--preveiw'], '--preveiw'],
    [['scan', '.', '--jsn'], '--jsn'],
    [['scan', '--json=1'], '--json=1'],
    [['scan', '-x', '--json'], '-x'],
    [['scan', '.', 'src'], 'src'],
  ]) {
    const r = run(dir, ...args)
    assert.equal(r.status, 1, args.join(' '))
    assert.equal(r.stdout, '', 'nothing a script could read as a result')
    assert.ok(r.stderr.includes(named), r.stderr)
    assert.ok(!fs.existsSync(ran), 'no file of the project was run')
  }
  const missing = run(dir, 'scan', 'no-such-directory')
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /no-such-directory/)
  assert.doesNotMatch(missing.stderr, /\n\s+at /, 'a message, not a stack')
})

test('what it does know still works', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-cli-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"t"}')
  for (const args of [['scan', '--help'], ['--help'], ['-h']]) assert.match(run(dir, ...args).stdout, /^Usage: /)
  assert.equal(run(dir).status, 1)
  for (const args of [['scan', '--json'], ['scan', '--json', '.'], ['scan', '.', '--json']]) {
    const r = run(dir, ...args)
    assert.equal(r.status, 0, r.stderr)
    JSON.parse(r.stdout)
  }
})
