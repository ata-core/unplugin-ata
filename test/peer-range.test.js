// The ata-validator peer range admits the 2.0 prereleases as well as 1.x and
// 2.x finals, so an application on 2.0.0-rc.0 installs the plugin without
// --legacy-peer-deps. A prerelease satisfies a range only through a
// comparator with its own major.minor.patch, so `>=1.0.0` alone left it out.
// Read with the semver npm itself resolves peers with.

import { it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const pkg = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'))
const npmSemver = path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'node_modules', 'semver')
const semver = fs.existsSync(path.join(npmSemver, 'package.json')) ? createRequire(import.meta.url)(npmSemver) : null

it('the ata-validator peer range takes 1.x, the 2.0 prereleases and 2.x', { skip: !semver && 'npm\'s semver was not found beside this node' }, () => {
  const range = pkg.peerDependencies['ata-validator']
  for (const v of ['1.0.0', '1.66.1', '2.0.0-rc.0', '2.0.0-rc.1', '2.0.0', '2.3.1']) assert.ok(semver.satisfies(v, range), `${v} in ${range}`)
  for (const v of ['0.19.0', '1.0.0-beta.1']) assert.ok(!semver.satisfies(v, range), `${v} not in ${range}`)
})
