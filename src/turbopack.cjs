'use strict';
// A loader for Turbopack (next dev and next build in Next.js 16), which runs
// webpack loaders but not webpack plugins. It runs the plugin's own
// transform on each source file: one session per set of options, prepared
// once (schemas compiled, the shared-errors decision made) before the first
// file, as buildStart prepares it in every other bundler. Registered by
// `withAta` from @ata-project/unplugin/next, or by hand under
// `turbopack.rules`.
const sessions = new Map();

function sessionFor (options, root) {
  const key = JSON.stringify(options) + '\u0000' + root;
  let s = sessions.get(key);
  if (s === undefined) {
    s = import('./index.js').then(async ({ unpluginFactory }) => {
      const hooks = unpluginFactory({ root, ...options });
      await hooks.buildStart.call({});
      return hooks;
    });
    sessions.set(key, s);
  }
  return s;
}

module.exports = function ataTurbopackLoader (source) {
  const done = this.async();
  // `ataPage` is withAta's: this rule sees only what a page runs.
  const { ataPage, ...options } = (this.getOptions && this.getOptions()) || {};
  const file = this.resourcePath;
  sessionFor(options, this.rootContext || process.cwd()).then(async (hooks) => {
    if (!hooks.transformInclude(file)) return done(null, source);
    // A module that needs zod for a part of itself is written in two for a
    // page (src/zod-split.js); in development it is left whole.
    const parts = ataPage === true && this.target === 'web' && this.mode === 'production';
    const first = parts && this.resourceQuery === '?ata-clean';
    const depend = (f) => this.addDependency(f);
    if (parts) { const p = await hooks.pagePart(source, file, first, depend); if (p && p.split) return done(null, p.code, p.map || undefined); }
    // Turbopack runs the loader once for the browser and once for the server.
    const out = await hooks.transform.call({ addWatchFile: (f) => this.addDependency(f) }, source, file, { target: this.target, page: ataPage === true });
    const code = out ? out.code : source;
    const p = parts ? await hooks.pagePart(code, file, false, depend, true) : null;
    if (p) return done(null, p.code, p.map || (out && out.map) || undefined);
    done(null, code, out && out.map ? out.map : undefined);
  }, done).catch(done);
};
