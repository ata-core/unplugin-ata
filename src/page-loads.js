// Whether compiling a form takes zod off a page is a question about the page,
// not about the form's file: a component in the layout above it that needs
// zod keeps all of it there, and the compiled check then comes on top. Here
// the pages of a Next.js application are read, each with the files Next.js
// puts around it, and what of them goes to a browser; a form is compiled only
// where every load it is part of is free of zod once its forms are compiled.
// An application of another kind has no answer here, and the form's own
// imports decide as before (src/index.js zodStaysFor).

import fs from 'node:fs'
import path from 'node:path'
import { isBuiltin } from 'node:module'
import { importsOf } from './first-load.js'
import { ZOD_SPEC } from './zod-reach.js'

const EXT = /\.(?:tsx|ts|jsx|js)$/
const AROUND = ['layout', 'template', 'loading', 'error', 'not-found', 'default']
const list = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }) } catch { return [] } }
const named = (dir, name) => { for (const e of ['.tsx', '.ts', '.jsx', '.js']) { const f = path.join(dir, name + e); if (fs.existsSync(f)) return f } return null }

// The pages of a Next.js project: { page, files, client }, `files` with what
// is around the page. In the app router they run on the server up to a module
// that says 'use client'; in the pages router all of them go to the browser.
export function nextPages (root) {
  const out = []
  const extra = [named(root, 'instrumentation-client'), named(path.join(root, 'src'), 'instrumentation-client')].filter(Boolean)
  // A layout's slots (`@name`) are on the page with it: whatever of them there
  // is counts, whichever of their pages is shown.
  const slot = (dir) => [...['page', ...AROUND].map((n) => named(dir, n)).filter(Boolean), ...list(dir).filter((e) => e.isDirectory() && e.name !== 'node_modules' && e.name[0] !== '_').flatMap((e) => slot(path.join(dir, e.name)))]
  const app = (dir, above) => {
    const around = [...above, ...AROUND.map((n) => named(dir, n)).filter(Boolean), ...list(dir).filter((e) => e.isDirectory() && e.name[0] === '@').flatMap((e) => slot(path.join(dir, e.name)))]
    const page = named(dir, 'page')
    if (page) out.push({ page, files: [page, ...around], client: false, extra })
    for (const e of list(dir)) if (e.isDirectory() && e.name !== 'node_modules' && e.name[0] !== '_' && e.name[0] !== '.') app(path.join(dir, e.name), around)
  }
  const pages = (dir, top, around) => {
    for (const e of list(dir)) {
      const f = path.join(dir, e.name)
      if (e.isDirectory()) { if (!(dir === top && e.name === 'api') && e.name !== 'node_modules') pages(f, top, around) } else if (EXT.test(e.name) && !/\.d\.ts$|\.(?:test|spec|stories)\./.test(e.name) && !(dir === top && /^_(?:app|document)\./.test(e.name)) && !/^(?:middleware|proxy)\./.test(e.name)) out.push({ page: f, files: [f, ...around], client: true, extra })
    }
  }
  for (const base of [root, path.join(root, 'src')]) {
    // Next.js reads src/ only where the project has neither at its root.
    app(path.join(base, 'app'), [])
    const p = path.join(base, 'pages'); pages(p, p, [named(p, '_app')].filter(Boolean))
    if (out.length) break
  }
  return out
}

// Whether an installed package brings zod into a browser with it: read from
// the static imports of the files its entry reaches. A package none of whose
// dependencies is zod is not read.
const CONDITIONS = ['browser', 'import', 'module', 'default', 'require']
const target = (v) => {
  if (typeof v === 'string') return v
  if (Array.isArray(v)) { for (const x of v) { const t = target(x); if (t) return t } return null }
  if (v && typeof v === 'object') for (const c of CONDITIONS) if (c in v) { const t = target(v[c]); if (t) return t }
  return null
}
const manifests = new Map()
function packageAt (name, from) {
  for (let dir = path.dirname(from); ; dir = path.dirname(dir)) {
    const at = path.join(dir, 'node_modules', name)
    if (!manifests.has(at)) { let m = null; try { m = { dir: fs.realpathSync(at), pkg: JSON.parse(fs.readFileSync(path.join(at, 'package.json'), 'utf8')) } } catch {} manifests.set(at, m) }
    const m = manifests.get(at)
    if (m) return m
    if (path.dirname(dir) === dir) return null
  }
}
// Whether an import is one there is an answer for: a package that is there, a
// module of Node's or the framework's, what the build writes itself, or a file
// that is not code.
const ASSET = /\.(?:css|scss|sass|less|styl|svg|png|jpe?g|gif|webp|avif|ico|json|wasm|woff2?|ttf|otf|eot|mp[34]|webm|ogg|wav|txt|md|mdx|html|glsl|riv|lottie|po|pot|ftl|graphql|gql|ya?ml|toml|csv|bin)(?:\?.*)?$/
export const isKnown = (spec, from) => ASSET.test(spec) || isBuiltin(spec) || /^ata-validator(?:\/|$)/.test(spec) || /^(?:server|client)-only$/.test(spec) || (spec[0] !== '.' && spec[0] !== '/' && packageAt(nameIn(spec), from) !== null)
const nameIn = (spec) => spec.split('/').slice(0, spec[0] === '@' ? 2 : 1).join('/')
const mayBring = new Map()
function dependsOnZod (m) {
  if (mayBring.has(m.dir)) return mayBring.get(m.dir)
  mayBring.set(m.dir, false)
  const names = Object.keys({ ...m.pkg.dependencies, ...m.pkg.peerDependencies })
  const out = names.includes('zod') || names.some((n) => { const d = packageAt(n, path.join(m.dir, 'package.json')); return d !== null && dependsOnZod(d) })
  mayBring.set(m.dir, out)
  return out
}
function entryOf (m, sub) {
  let rel = null
  const x = m.pkg.exports
  if (x !== undefined) {
    const keyed = x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).some((k) => k[0] === '.')
    if (!keyed) rel = sub === '.' ? target(x) : null
    else if (sub in x) rel = target(x[sub])
    else for (const k of Object.keys(x)) { const i = k.indexOf('*'); if (i > 0 && sub.startsWith(k.slice(0, i)) && sub.endsWith(k.slice(i + 1))) { const t = target(x[k]); if (t) rel = t.split('*').join(sub.slice(i, sub.length - (k.length - i - 1))) } }
  } else rel = sub === '.' ? (typeof m.pkg.browser === 'string' ? m.pkg.browser : m.pkg.module || m.pkg.main || './index.js') : sub
  return typeof rel === 'string' ? fileAt(path.join(m.dir, rel)) : null
}
const fileAt = (p) => { for (const e of ['', '.js', '.mjs', '.cjs', '/index.js', '/index.mjs']) { try { if (fs.statSync(p + e).isFile()) return p + e } catch {} } return null }
const brought = new Map()
// `server` where the import is a server module's: of the package only what is
// under a 'use client' of its own goes to the browser.
export function packageBringsZod (spec, from, server = false) {
  const first = packageAt(nameIn(spec), from)
  if (!first || !dependsOnZod(first)) return false
  const entry = entryOf(first, '.' + spec.slice(nameIn(spec).length))
  if (!entry) return !/\.(?:css|scss|json)$/.test(spec)
  const key = (server ? 's' : 'c') + entry
  if (brought.has(key)) return brought.get(key)
  const seen = new Set([key]); const queue = [key]; let out = false
  for (let i = 0; i < queue.length && !out; i++) {
    // A package of this size that depends on zod is taken to bring it.
    if (i > 3000) { out = true; break }
    const file = queue[i].slice(1); let code; try { code = fs.readFileSync(file, 'utf8') } catch { out = true; break }
    const c = queue[i][0] === 'c' || /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*["']use client["']/.test(code)
    // Written small, a file has its imports on one line: importsOf reads one
    // at the start of a line or a statement.
    for (const s of new Set([...importsOf(code).s, ...[...code.matchAll(/(?:\b(?:from|import)\s*|\brequire\(\s*)["']([^"'\n]+)["']/g)].map((m) => m[1])])) {
      if (ZOD_SPEC.test(s) && !s.startsWith('@hookform')) { if (c) { out = true; break } continue }
      let to = null
      if (s[0] === '.') to = fileAt(path.resolve(path.dirname(file), s))
      else { const m = packageAt(nameIn(s), file); if (m && dependsOnZod(m)) to = entryOf(m, '.' + s.slice(nameIn(s).length)) }
      if (to && !seen.has((c ? 'c' : 's') + to)) { seen.add((c ? 'c' : 's') + to); queue.push((c ? 'c' : 's') + to) }
    }
  }
  brought.set(key, out)
  return out
}

// What every load of the project says about its forms. `server(file)` gives
// what a module on the server loads: { client, next, zod }, `client` for one
// that says 'use client', `zod` where it brings zod to the browser itself. `client(node)` gives what a module in the browser is:
// { zod, next, later, form }: its nodes loaded with it and on demand, whether
// zod is needed there, by it or by a package it imports, and the file of a
// form the build compiles; `light` for a form that adds next to nothing (an
// enum's parse()), `names` for a module that says ZodError. The answer is a
// Map: file of a form -> null where it is to be compiled, or
// { through, page } where zod stays.
// A light form is compiled where zod leaves one of its pages: held back for
// the others, it would keep all of zod on that one for a few hundred bytes.
// Its error is not of zod's class, so no page it is on may have a module that
// says the class's name.
export function formsByPage (pages, { server, client, start }) {
  // Each module is read once, however many loads it is in.
  const once = (read) => { const known = new Map(); return (n) => { if (!known.has(n)) known.set(n, read(n)); return known.get(n) } }
  server = once(server); client = once(client)
  const loads = []
  const walk = (from, seen) => {
    const own = { forms: new Set(), light: new Set(), names: null, hold: null, later: [], read: [] }
    const queue = from.filter((n) => !seen.has(n)); for (const n of queue) seen.add(n)
    for (let i = 0; i < queue.length; i++) {
      const x = client(queue[i])
      own.read.push(queue[i])
      if (!x) continue
      if (x.zod && own.hold === null) own.hold = x.zod
      if (x.names && own.names === null) own.names = x.names
      if (x.form) (x.light ? own.light : own.forms).add(x.form)
      own.later.push(...x.later)
      for (const n of x.next) if (!seen.has(n)) { seen.add(n); queue.push(n) }
    }
    return own
  }
  for (const p of pages) {
    const from = p.extra.map(start); const asked = new Set(); const later = []; let held = null
    if (p.client) from.push(...p.files.map(start))
    else {
      const queue = [...p.files]; for (const f of queue) asked.add(f)
      for (let i = 0; i < queue.length; i++) {
        const x = server(queue[i])
        if (!x) continue
        if (x.zod && held === null) held = x.zod
        if (x.client) { from.push(start(queue[i])); continue }
        for (const f of x.next) if (!asked.has(f)) { asked.add(f); queue.push(f) }
      }
    }
    const seen = new Set()
    const top = walk(from, seen); top.hold ??= held; const at = loads.length
    loads.push({ page: p.page, up: [], ...top })
    // What is loaded on demand comes on top of the page.
    const done = new Map(); later.push(...top.later.map((n) => [n, at]))
    while (later.length) {
      const [n, by] = later.pop()
      if (seen.has(n)) continue
      if (done.has(n)) { const l = loads[done.get(n)]; if (!l.up.includes(by)) l.up.push(by); continue }
      done.set(n, loads.length)
      const l = walk([n], new Set(seen))
      later.push(...l.later.map((m) => [m, loads.length]))
      loads.push({ page: p.page, up: [at, by], ...l })
    }
  }
  // A form left as written keeps zod itself, for every load it is in.
  const out = new Map()
  for (const l of loads) for (const f of [...l.forms, ...l.light]) out.set(f, null)
  const naming = new Map(); for (const l of loads) if (l.names !== null) naming.set(l.page, l.names)
  for (const l of loads) if (naming.has(l.page)) for (const f of l.light) out.set(f, { through: naming.get(l.page), page: l.page })
  // Where a light form is, while zod has left one of them.
  const spots = new Map(); for (const l of loads) for (const f of l.light) { if (!spots.has(f)) spots.set(f, []); spots.get(f).push(l) }
  for (let more = true; more;) {
    more = false
    for (const l of loads) {
      if (l.hold === null) { const f = [...l.forms, ...l.light].find((f) => out.get(f) !== null); if (f !== undefined) { l.hold = f; more = true } else { const u = l.up.find((u) => loads[u].hold !== null); if (u !== undefined) { l.hold = loads[u].hold; more = true } } }
      if (l.hold !== null) for (const f of l.forms) if (out.get(f) === null) { out.set(f, { through: l.hold, page: l.page }); more = true }
    }
    for (const [f, on] of spots) if (out.get(f) === null && on.every((l) => l.hold !== null)) { out.set(f, { through: on[0].hold, page: on[0].page }); more = true }
  }
  return { forms: out, loads }
}
