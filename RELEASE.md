# Release notes for the release that follows 0.17.0

Not shipped (`files` in package.json names `src/` only). Remove the TODO
section once it is done.

## TODO at release, in package.json

- `version` is still `0.17.0`, which is published. Set the new number in the
  release commit; do not publish this branch under 0.17.0.
- `devDependencies["ata-validator"]` is
  `file:../mem-lever/web-size-1123/rc/ata-validator-2.0.0.tgz`, a tarball
  packed locally from the 2.0.0 release candidate. Set it to the published
  range (`^2.0.0`) once ata-validator 2.0.0 is on npm. A clone elsewhere
  cannot install until then.
- `npm install` in this repository fails with ERESOLVE while
  `@hookform/resolvers` declares the peer `ata-validator ^1.23.0`; it needs
  `--legacy-peer-deps`, in CI as well, until that range takes 2.x.
- `peerDependencies["ata-validator"]` is `>=1.0.0 || >=2.0.0-rc.0`, so the
  2.0 release candidates install without `--legacy-peer-deps` (`>=1.0.0`
  alone leaves every prerelease out). With an older ata-validator the build
  warns and keeps the runtime; it does not fail the install.
- `BUILD_OPTIONS_MIN` in `src/core.js` stays `'2.0.0'`.
- Run the suite with `ATA_V2_TEST` naming the installed ata-validator 2.0.0
  and `ATA_V2_SUITE` naming a JSON Schema Test Suite checkout. Without them
  the tests of the 2.0 path are skipped.

## What changed since 0.17.0, for the release text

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
