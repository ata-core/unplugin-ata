// withAta(nextConfig, options): compiles validators at build time under
// either bundler Next.js runs, the plugin under webpack (`next build
// --webpack`) and the loader in ./turbopack.cjs under Turbopack, the default
// since Next.js 16. There the loader is registered once for the code a page
// runs and once for the rest: Turbopack tells a loader `web` for the edge too,
// and createEnv may lose its server fields on a page only (src/zod-env.js).
// The rest of the config is kept: a webpack function of its
// own still runs, and Turbopack rules of its own stay.
import { createRequire } from 'node:module'
import path from 'node:path'
import unplugin from './index.js'

const require = createRequire(import.meta.url)
const SOURCES = '*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'

// `condition` on a rule is Next.js 16's; an earlier one, or one that is not
// found, gets a single rule.
function hasConditions () {
  try { return parseInt(createRequire(path.join(process.cwd(), 'next.config.js'))('next/package.json').version, 10) >= 16 } catch { return false }
}

export default function withAta (nextConfig = {}, options = {}) {
  // Where Next writes: a build left there by an earlier run is not source.
  if (typeof nextConfig.distDir === 'string') options = { ...options, outDir: nextConfig.distDir }
  // The version is part of what Turbopack keeps a loader's answer by: without
  // it a build after an update of the plugin took the ones of the build before.
  const loader = { loader: require.resolve('./turbopack.cjs'), options: { ...options, ataDir: process.cwd(), ataPlugin: require('../package.json').version } }
  const turbopack = nextConfig.turbopack || {}
  const rules = { ...(turbopack.rules || {}) }
  const own = rules[SOURCES]
  if (own !== undefined) throw new Error(`[unplugin-ata] withAta: turbopack.rules already has '${SOURCES}'; add ${loader.loader} to its loaders yourself`)
  rules[SOURCES] = hasConditions()
    ? [{ condition: 'browser', loaders: [{ ...loader, options: { ...loader.options, ataPage: true } }] }, { condition: { not: 'browser' }, loaders: [loader] }]
    : { loaders: [loader] }
  return {
    ...nextConfig,
    turbopack: { ...turbopack, rules },
    webpack (config, ctx) {
      config.plugins.unshift(unplugin.webpack({ ...options, ataDir: loader.options.ataDir }))
      return typeof nextConfig.webpack === 'function' ? nextConfig.webpack(config, ctx) : config
    },
  }
}
