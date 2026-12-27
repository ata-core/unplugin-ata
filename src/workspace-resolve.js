// A part of a schema imported from a package of the same repository
// (`@acme/core/modules/auth.constants`): the package is found the way Node
// finds it, in a node_modules folder above the importing file, and read only
// where that entry is a link to source of the repository, not an installed
// dependency. Its `exports` map is followed for the subpath, a pattern with
// one `*` included. Nothing is loaded or run; the answer is a file to read as
// text, or null.
import fs from 'node:fs'
import path from 'node:path'

const SOURCE = ['.ts', '.tsx', '.mts', '.js', '.mjs', '.jsx']
const CONDITIONS = ['source', 'import', 'default', 'require']

// What an exports entry points to: a path, or the first condition of the
// ones a bundler would take that leads to one. `types` is never taken.
const target = (value) => {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) { for (const v of value) { const t = target(v); if (t) return t } return null }
  if (value && typeof value === 'object') { for (const c of CONDITIONS) if (c in value) { const t = target(value[c]); if (t) return t } }
  return null
}

function fromExports (exports, sub) {
  if (typeof exports === 'string' || Array.isArray(exports)) return sub === '.' ? target(exports) : null
  if (!exports || typeof exports !== 'object') return null
  const keys = Object.keys(exports)
  if (!keys.some((k) => k.startsWith('.'))) return sub === '.' ? target(exports) : null
  if (sub in exports) return target(exports[sub])
  // A pattern: the longest prefix wins, as in Node.
  let best = null
  for (const k of keys) {
    const star = k.indexOf('*')
    if (star === -1 || k.indexOf('*', star + 1) !== -1) continue
    const pre = k.slice(0, star); const post = k.slice(star + 1)
    if (sub.length < pre.length + post.length || !sub.startsWith(pre) || !sub.endsWith(post)) continue
    if (best === null || pre.length > best.pre.length) best = { pre, key: k, match: sub.slice(pre.length, sub.length - post.length) }
  }
  if (!best) return null
  const t = target(exports[best.key])
  return t ? t.split('*').join(best.match) : null
}

const existing = (file) => {
  const is = (p) => { try { return fs.statSync(p).isFile() } catch { return false } }
  if (SOURCE.includes(path.extname(file)) && is(file)) return file
  for (const e of SOURCE) if (is(file + e)) return file + e
  for (const e of SOURCE) { const p = path.join(file, 'index' + e); if (is(p)) return p }
  return null
}

// A relative import of a module the build's own resolver does not know: one
// inside a package of the repository, outside the application's root.
export function relativeResolve (spec, from) {
  if (typeof spec !== 'string' || spec[0] !== '.' || spec.includes('\u0000')) return null
  return existing(path.resolve(path.dirname(from), spec.split('?')[0]))
}

// An import by a path of the application's own tsconfig.json, where the
// build's root is above the application: Turbopack gives the repository's.
// Next.js reads the application's paths for the packages it is linked to as
// well. An installed dependency has none.
export function appPaths (aliases) {
  return (spec, from) => {
    if (typeof spec !== 'string' || spec === '' || spec[0] === '.' || spec[0] === '/' || spec.includes('\u0000')) return null
    if (path.dirname(path.resolve(from)).split(path.sep).includes('node_modules')) return null
    const plain = spec.split('?')[0]
    for (const [find, to] of aliases) {
      if (plain !== find && !(find.endsWith('/') ? plain.startsWith(find) : plain.startsWith(find + '/'))) continue
      const hit = existing(path.join(to, plain.slice(find.length)))
      if (hit) return hit
    }
    return null
  }
}

// The scan of a repository's folder: a file's imports are read by the
// tsconfig.json or jsconfig.json nearest above it that has `paths`, as the
// application it is in reads them, and a package of the repository is found by
// its name where nothing is installed. A build has one application and does
// not come here.
export function repositoryPaths (root, aliasesFor, manifests) {
  const near = new Map()
  const within = (dir) => dir === root || dir.startsWith(root + path.sep)
  const readerFor = (dir) => {
    if (!within(dir)) return null
    let read = near.get(dir)
    if (read === undefined) {
      const aliases = ['tsconfig.json', 'jsconfig.json', 'package.json'].some((n) => fs.existsSync(path.join(dir, n))) ? aliasesFor(dir) : null
      read = aliases ? appPaths(aliases) : null
      near.set(dir, read)
    }
    return read
  }
  let named = null
  return (spec, from) => {
    if (typeof spec !== 'string' || spec === '' || spec[0] === '.' || spec[0] === '/') return null
    // The nearest folder that is an application or a package answers alone:
    // `@/` of another one is not its own.
    for (let dir = path.dirname(path.resolve(from)); within(dir); dir = path.dirname(dir)) {
      const read = readerFor(dir)
      if (read) { const hit = read(spec, from); if (hit) return hit; break }
      if (dir === path.dirname(dir)) break
    }
    if (named === null) {
      named = new Map()
      for (const file of manifests()) { try { const pkg = JSON.parse(fs.readFileSync(file, 'utf8')); if (typeof pkg.name === 'string' && !named.has(pkg.name)) named.set(pkg.name, { real: path.dirname(file), pkg }) } catch {} }
    }
    const plain = spec.split('?')[0]
    const parts = plain.split('/')
    const name = plain[0] === '@' ? parts.slice(0, 2).join('/') : parts[0]
    const found = named.get(name)
    return found ? inPackage(found, '.' + plain.slice(name.length)) || beforeBuild(found, '.' + plain.slice(name.length)) : null
  }
}

// A package whose exports name its built files, read before it was built: the
// source each of them is written from, where the folders say so
// (./dist/src/a.js from ./src/a.ts, ./dist/a.js from ./src/a.ts).
function beforeBuild ({ real, pkg }, sub) {
  const rel = pkg.exports !== undefined ? fromExports(pkg.exports, sub) : sub === '.' ? pkg.module || pkg.main : sub
  const m = typeof rel === 'string' && /^(?:\.\/)?(?:dist|build|lib|out)\/(?:(?:esm|cjs|es)\/)?(.+?)\.[cm]?js$/.exec(rel)
  if (!m || m[1].split('/').includes('..')) return null
  return existing(path.join(real, m[1])) || existing(path.join(real, 'src', m[1]))
}

// The file a path of a package names, or null.
function inPackage ({ real, pkg }, sub) {
  const rel = pkg.exports !== undefined ? fromExports(pkg.exports, sub) : sub === '.' ? (pkg.source || pkg.module || pkg.main || './index') : sub
  if (typeof rel !== 'string') return null
  const file = path.resolve(real, rel)
  // Never outside the package it names.
  if (file !== real && !file.startsWith(real + path.sep)) return null
  return existing(file)
}

const packages = new Map()
export function workspaceResolve (spec, from) {
  if (typeof spec !== 'string' || spec === '' || spec[0] === '.' || spec[0] === '/' || spec[0] === '#' || spec.includes('\u0000') || /^[a-z]+:/i.test(spec)) return null
  const parts = spec.split('/')
  const name = spec[0] === '@' ? parts.slice(0, 2).join('/') : parts[0]
  if (spec[0] === '@' && parts.length < 2) return null
  const sub = '.' + spec.slice(name.length)
  for (let dir = path.dirname(from); ; dir = path.dirname(dir)) {
    const at = path.join(dir, 'node_modules', name)
    let found = packages.get(at)
    if (found === undefined) {
      found = null
      try {
        const real = fs.realpathSync(at)
        // An installed dependency is not the application's source.
        if (!real.split(path.sep).includes('node_modules')) found = { real, pkg: JSON.parse(fs.readFileSync(path.join(real, 'package.json'), 'utf8')) }
        else found = false
      } catch { found = null }
      // A package may import itself by its name where it has `exports`, as in
      // Node; its own folder comes before the node_modules above it.
      if (!found && !dir.split(path.sep).includes('node_modules')) {
        try { const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); if (pkg.name === name && pkg.exports !== undefined) found = { real: fs.realpathSync(dir), pkg } } catch {}
      }
      packages.set(at, found)
    }
    if (found === false) return null
    if (found) return inPackage(found, sub)
    if (path.dirname(dir) === dir) return null
  }
}
