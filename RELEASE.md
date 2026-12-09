# Release notes for 0.21.0-rc.0

Not shipped (`files` in package.json names `src/` only).

0.21.0-rc.0 is a release candidate for use with ata-validator 2.0.0-rc.0. It
is published under the `next` dist-tag, and `latest` stays on 0.20.0.

## Still to do before a final 0.21.0, in package.json

- `devDependencies["ata-validator"]` is
  `file:../mem-lever/web-size-1123/rc/ata-validator-2.0.0.tgz`, a tarball
  packed locally. Set it to the published range once ata-validator 2.0.0 is
  on npm. A clone elsewhere, CI included, cannot install until then.
- `npm install` in this repository fails with ERESOLVE while
  `@hookform/resolvers` declares the peer `ata-validator ^1.23.0`; it needs
  `--legacy-peer-deps`, in CI as well, until that range takes 2.x.
- `peerDependencies["ata-validator"]` is `>=1.0.0 || >=2.0.0-rc.0`: every
  1.x and later final, and the 2.0.0 prereleases (`>=1.0.0` alone leaves
  every prerelease out). With an older ata-validator the build warns and
  keeps the runtime; it does not fail the install.
- `BUILD_OPTIONS_MIN` in `src/core.js` stays `'2.0.0'`.
- Run the suite with `ATA_V2_TEST` naming an ata-validator 2.0 checkout
  (the tests read its `build.js` and `tests/suite-loader.js`). Without it
  the tests of the 2.0 path are skipped.

## What changed since 0.20.0

0.18.0 to 0.20.0 are merged in and already published; the items below are
on top of them.

- With ata-validator 2.x a compiled validator fills `default` only where
  the call passes `useDefaults: true`, as the 2.0 Validator does. Up to
  0.20.0 every compiled wrapper filled, so with 2.x a page accepted a
  document missing a required property with a default that the runtime
  refuses, and a call with `useDefaults: true` on the standalone path did
  not fill. With 1.x nothing changes. `verify: true` now holds what the page
  runs, the fill included, against a runtime built with the call's
  `useDefaults`, on documents with each property that has a default taken
  out, and compares the document afterwards.
- With 2.x `ataResolver(schema, { useDefaults: true })` (or `false`) is
  compiled; it was kept on the runtime.
- An rjsf form compiled with 2.x fills defaults only where rjsf's runtime
  validator on that ata-validator would (not from 2.0).
- `compileAway: false` still registers the pieces a validator kept on the
  2.0 browser entry needs; before, the page threw `ata2: format email`.
- The scan leaves out build output at the top of the project (`dist-lib`
  and the like) and the folder the bundler writes into. A `dist-lib` that
  held a schema library read as the application configuring it, and every
  resolver call for that library was left as written with no line in the
  report. A call left as written for a configured schema library, a missing
  ir, or an unresolvable react-hook-form now says so with its line.
- With 2.x a validator only asked for its verdict is a module of that one
  export, and the resolver and schema-library pages carry only the error
  fields they read. Call sites of one file that compile to the same module
  share it. A schema compiled at several call sites of one file keeps its
  whole module there, since the shared text gzips smaller than a module per
  use.
- `peerDependencies["ata-validator"]` admits the 2.0 release candidates.

- With ata-validator 2.0.0, a validator that passes `formats` written as
  functions, `schemas` or `assertFormat` is compiled at build time. Before,
  each of them kept the validator on the runtime.
- The build stops when a file it rewrote resolves another ata-validator
  version than the one the plugin compiles with. The message names both
  versions and both folders.
- An option the 2.0 Validator refuses (`engine`, `keywords`, `strictSchema`,
  `logger`, `source`, or a key it does not know) is named in the build
  report, with the error the page would throw. The call is left as written.
- A file whose validator stays on the runtime and whose schema asserts
  `idn-hostname` or `idn-email` gets `import 'ata-validator/idna'`, in a
  browser or Worker build. Without it the 2.0 Validator refuses the schema
  on its first call. A page with neither format is unchanged, and so is a
  build for Node.
