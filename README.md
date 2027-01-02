# @ata-project/unplugin

Compiles [ata-validator](https://ata-validator.com) at build time, in Vite, Webpack, Rollup, Rolldown, esbuild, Rspack and Bun. One plugin, built on [unplugin](https://github.com/unjs/unplugin).

Each `new Validator(schema)` in your code whose schema the build can read becomes a compiled validator that gives the same answers, errors and filled defaults, and the compiler stays out of the page. Your code does not change. An order form with six fields, its errors read on submit, goes from 55.3 KB gzipped on the runtime to 4.5 KB, and on a throttled phone profile is ready in 372 ms instead of 779 (ata-validator 1.63.0 and this plugin's 0.12.0; the measurements are in [`ir`](#ir-a-smaller-compiled-validator) and in ata-validator's README). See [compileAway](#compileaway-keep-new-validator-drop-the-compiler).

It also compiles JSON Schema files into self-contained modules with TypeScript declarations. Such a module imports nothing; a small schema compiles to about 1.3 KB gzipped and a ten-field one to about 2.6 KB, full error detail included, on ata-validator 1.36.0. It exports `validate`, `isValid` and the inferred type, and runs anywhere plain JavaScript runs. Schemas can be authored as `.json`, `.js` or `.ts`.

A form that validates with react-hook-form's `zodResolver(schema)` is compiled the same way, without changing the form: where the build can read the schema, zod leaves the page (a Next.js form page went from 43.5 to 15.4 KB gzipped). This is on by default. `zodResolver: false` turns it off, and `npx @ata-project/unplugin scan` shows which calls a build would compile, and why not the others, before you add the plugin. See [react-hook-form with zod](#react-hook-form-with-zod-zodresolverschema).

## Install

```bash
npm install --save-dev @ata-project/unplugin ata-validator
```

`ata-validator` is a peer dependency. A page's build uses it at build time only, and the page carries none of it. A generated validator file that a server imports without bundling (`<module>.validators.mjs`, the OpenAPI validators) runs on the runtime there, so that server needs `ata-validator` in its `dependencies`.

## Setup

Vite:

```ts
// vite.config.ts
import ata from '@ata-project/unplugin/vite'

export default {
  plugins: [ata({ schemas: 'src/**/*.schema.json' })],
}
```

Webpack:

```js
// webpack.config.js
const ata = require('@ata-project/unplugin/webpack')

module.exports = {
  plugins: [ata({ schemas: 'src/**/*.schema.json' })],
}
```

Rollup:

```js
// rollup.config.js
import ata from '@ata-project/unplugin/rollup'

export default {
  // Rollup has no project root; tell the plugin where the globs start.
  plugins: [ata({ schemas: 'src/**/*.schema.json', root: process.cwd() })],
}
```

esbuild:

```js
import { build } from 'esbuild'
import ata from '@ata-project/unplugin/esbuild'

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  plugins: [ata({ schemas: 'src/**/*.schema.json' })],
})
```

Rspack:

```js
// rspack.config.js
const ata = require('@ata-project/unplugin/rspack')

module.exports = {
  plugins: [ata({ schemas: 'src/**/*.schema.json' })],
}
```

Bun:

```js
// build.ts
import ata from '@ata-project/unplugin/bun'

await Bun.build({
  entrypoints: ['./src/index.ts'],
  outdir: './dist',
  plugins: [ata({ schemas: 'src/**/*.schema.json' })],
})
```

The same call with `compile: { outfile: './app' }` writes an executable in
which the compiled validators stand in for the runtime (`bun build --compile`
on the command line takes no plugins, so the build goes through `Bun.build`).

Rolldown:

```js
// rolldown.config.js
import ata from '@ata-project/unplugin/rolldown'

export default {
  plugins: [ata({ schemas: 'src/**/*.schema.json', root: process.cwd() })],
}
```

Next.js: `withAta` wraps the config and covers both bundlers Next runs,
Turbopack (the default since Next.js 16) through a loader and webpack
(`next build --webpack`) through the plugin. The rest of the config is kept.

```js
// next.config.mjs
import withAta from '@ata-project/unplugin/next'

export default withAta({ /* your config */ }, { /* plugin options */ })
```

On a Next.js 16 page with one order form that reads its errors, the
validator adds 4.2 KB gzipped to the first load under Turbopack and 4.6 KB
under webpack, against 67.5 and 58.3 KB for the runtime `Validator`. Under
Turbopack by hand, the loader is `@ata-project/unplugin/turbopack` in
`turbopack.rules`.

## Keep your schema library, lose it from the page

A client that writes its schemas in zod, valibot or TypeBox can keep them and still ship a page with neither the library nor a validator runtime. The `zod` option names modules that export zod 4 schemas, and `from` names modules of any of the three, each export by its own library; the build loads each module (TypeScript through jiti), converts every exported schema (zod's own `z.toJSONSchema`, valibot's `@valibot/to-json-schema`, a TypeBox schema as written), and writes `<module>.validators.mjs` and `.d.mts` beside it, one `{ validate, isValidObject }` per export, which the page's build compiles away like any other validator.

```js
ata({ zod: 'src/events/*.ts' })
```

```ts
// src/events/widget.ts, unchanged
export const widgetEvent = z.object({ event: z.enum(['view', 'click']), widgetId: z.string().min(1), position: z.number().int().min(0) })
```

```ts
// the page
import { widgetEvent, type WidgetEventInput } from './events/widget.validators.mjs'
const r = widgetEvent.validate(event)
if (!r.valid) log(r.errors.map((e) => ({ path: e.instancePath, message: e.message })))
```

The page answers as zod does. The schema written is the input schema (`io: 'input'`), so an unknown key passes as it passes `z.object`; the key is left in place rather than stripped, and `z.strictObject` stays closed. Where zod writes its own regex beside a format name (email, uuid, the iso formats), the regex alone is kept, since zod's verdict is its regex. A pattern zod runs without the u flag is refused where the u flag the page runs it with would read a character outside the BMP differently (`z.string().regex(/^.$/)`), and so is one with another flag (`/b/i`). `z.url()`, `z.httpUrl()` and `url({ hostname, protocol, normalize })` are carried as zod's own check, the platform's URL parser and zod's regexes, with the value zod hands back; the check parses with `new URL()`, since Node 20 and 22 answer `URL.canParse()`, which zod calls, with false for a non-ASCII host once the call is warm, so a warm zod on those versions refuses `https://münchen.de` where the page takes it. `multipleOf` is carried as zod's own rounding. A format zod checks with more than its pattern (`ipv6()`, `cidrv6()`, `base64()`, `base64url()`, `jwt()`, a `z.stringFormat` with a function) and `includes()` with a position are refused by export and path, as are `url()` and `multipleOf` where a page cannot place them (a union, a record, a tuple, a catchall, an intersection); `dropRefinements` does not take these out. In the `zod` option a refused check stops the build, with a message that names the file, the export and the path (`widget.ts export s: $.v: a pattern with the y flag is not carried`); a `zodResolver(schema)` or `schema.safeParse()` call that meets one is left as written and keeps zod, as before. Up to 0.19.0 `z.httpUrl()`, `url({ hostname, protocol })` and `jwt()` were written as a bare format name, a pattern lost its flags, a check inside a catchall or on a schema used at a second place was dropped, and `z.string().regex(/^.$/)` accepted a single character outside the BMP, an emoji, which zod refuses, on all three paths, so the page took values the zod schema refuses. The type the page sees is the library's own: for a TypeScript module the declarations say `z.input<typeof import('./widget.js').widgetEvent>`, `InferInput<...>` for valibot or `Static<...>` for TypeBox, so `WidgetEventInput` is what the library infers, down to the branded and literal types; a JavaScript module gets a type written from the schema. Errors come in the plain shape by default, keyword, `instancePath`, `schemaPath`, `params` and `message`; `validatorOptions: { richErrors: true }` asks for ata's rich shape. The written validators are ata's: they read a field the value owns. One it only inherits, such as the `name` of a `DOMException`, is missing to them where zod reads it: a required one is refused, and an optional one is not checked. Pass a plain object with the fields.

A `.refine(fn)` or `.transform(fn)` whose function reads nothing but its own parameter is carried: its text is written into the module and run on the value at its place once the compiled check has passed, in zod's order, so a refine written after a transform sees the transformed value. A refine reports with zod's message and path (`refine((d) => d.from <= d.to, { message, path: ['to'] })` reports at `/dates/to`); a transform's result is written into the data `validate()` hands back, as a filled default is, so `validate(input).data` is what zod's `parse` gives, and `isValidObject()` leaves the input as it was. Of 337 refine calls in 195 public TypeScript files, 258 are such functions, and 88 of 153 transforms. Three refines on a three-field signup schema take the page module from 1.2 KB to 1.7 KB gzipped, the runner included. A `.pipe()` into a second schema is carried as a second compiled check on the value as it stands, at its place. A function that closes over an outside name (`(v) => v.length < MAX`), a `superRefine` or a transform that takes `ctx` (zod exposes no function for the first, the second can raise issues), a `preprocess` (it runs before the schema, which the compiled check cannot), or a refine inside a union, has no form a page can carry, and `z.toJSONSchema` drops it without a word, so a page built from such a schema would accept what the zod schema rejects. The build refuses it by export and path instead: `widget.ts export signup: $.n: refine closes over MAX, $.name: transform`. Write the rule as a constraint (`pattern`, `minimum`, `enum`), move the transform after validation, or set `dropRefinements: true` to take them out knowingly, which the build reports; a server that keeps zod still runs them. A zod type JSON Schema cannot carry (`z.date()`, `z.map()`, a function) is refused the same way. One difference in the error list: a carried refine's error appears once the schema's own checks pass, where zod lists both at once; the verdict is the same.

Three more things zod does that its JSON Schema does not say are refused the same way, by export and path. A check written after `trim()`, `toLowerCase()`, `toUpperCase()` or `normalize()` sees the rewritten value in zod (`z.string().trim().min(1)` rejects `"  "`), where the JSON Schema would count the value as it came and accept it. `z.coerce.number()` converts before it checks and takes `"5"`. `.catch(value)` takes anything. A rewrite with nothing checked after it (`z.string().min(1).trim()`) is carried like a transform, so `validate(input).data` holds the trimmed value. Up to 0.15.0 these were converted without a word, and the page answered differently from zod on those values.

A text's length is counted as the library counts it: zod 4.6.7 in characters, zod 4.3.6, valibot and TypeBox in code units, where an emoji is two. Where it is code units, a text with an emoji in it that is too short or too long has an error with the keyword `pattern`; any other text has `minLength` or `maxLength`, as before.

valibot's `v.object` passes an unknown key as `z.object` does, and the page leaves it in place where valibot's output would drop it; `check` and `transform` are carried the same way, in the order of the pipe; a validation written after a transform, a `rawCheck`, `rawTransform` or `checkItems` is refused. A TypeBox schema is used as written; a kind outside the standard set, a `Transform`, a `$ref` out of the document, or a `format` registered in `FormatRegistry` (a page would pass it unchecked) is refused by path.

Measured on three event schemas, one of them a union of objects, esbuild minified, gzip level 9, ata-validator 1.63.1, zod 4.6.7: the page carries 3.9 KB with the compiled validators and 93.0 KB with zod (esbuild keeps all of zod for `import { z }`; Vite, webpack and Rspack keep about 24 KB of it for a form); one schema alone is 1.1 KB. The same four-field event schema in TypeBox 0.34.52: 1.1 KB compiled against 25.5 KB with `Value.Check` on the page (a `Type.Union` of literals is written as an `enum`, the same verdict without the branch kernels). In valibot 1.5.0, which is modular and small: 1.1 KB compiled against 1.7 KB with valibot on the page, so the saving there is 0.6 KB on this schema; what a valibot client gains is the compiled path and the server reading the same module, not bytes. The module beside the zod file is plain source, so a server can import it too and run the same schema on the runtime.

## One OpenAPI document for the server and the page

Point the plugin at the API's OpenAPI document (3.0 or 3.1; YAML needs the
`yaml` package) and it writes the request body validators beside it:

```js
// vite.config.js
ata({ openapi: 'openapi.json' })
```

```js
// any page
import { createUserBody } from './openapi.validators.mjs'
const r = createUserBody.validate(form)
```

`openapi.validators.mjs` is plain source: one `new Validator(schema)` per
operation with a JSON body, named after its `operationId` in camel case
(`create-user` gives `createUserBody`; with no `operationId`, the method
and path: `post /users` gives `postUsersBody`; two operations that would
share a name stop the build with both named), the schema from `operationSchemas` in
`ata-validator/openapi` (references into `components.schemas` kept,
OpenAPI 3.0's `nullable` and boolean exclusive bounds read as 3.0 defines
them). A server imports the same file and runs it on the runtime; the page's
build compiles each validator like any other, so the two check the same
schema. On a nine-field signup operation the server running the file and the
page running the compiled build disagreed on 0 of 50,000 generated
documents, every error compared, and the page's validation added 3.78 KB
gzipped to a Vite + React first load. `openapi.validators.d.mts` types each
body (`CreateUserBody`) and validator. `validatorOptions` passes
`richErrors`, `useDefaults` or `assertFormat` to every validator:
`openapi: { file: 'openapi.json', validatorOptions: { richErrors: false } }`.
Under `vite dev` an edit to the document writes the module again; under
webpack's and Rollup's watch mode it is written again at the next build
start. The guarantee holds when the server runs the same ata-validator
version the page is built with.

## The `.schema.json` convention

Name a schema `user.schema.json` and import a typed validator by its name:

```ts
import validate, { type User, isValid } from './user.schema'

const r = validate(input)
if (r.valid) {
  // input matched the schema
}
if (isValid(input)) {
  input.id // narrowed to User
}
```

The plugin writes `user.schema.js` and `user.schema.d.ts` next to the schema.
The default export is the `validate` function; `validate`, `isValid` and the
inferred type are also named exports. The type name comes from the schema's
`title`, then its `$id`, then the file name.

Add the generated files to `.gitignore`:

```
*.schema.js
*.schema.d.ts
```

Other sources (`.json` without the `.schema` suffix, `.js`, `.ts`) produce
`<name>.validator.mjs` and `<name>.validator.d.mts`.

## See what a build would do, before installing anything

```bash
npx @ata-project/unplugin scan
```

reads the project in the current directory (or the one you name) and says
which `zodResolver(...)`, `new Validator(...)` and `ataResolver(...)` calls a
build with the plugin would compile away, and for each of the others, why not:

```
zodResolver: 2 of 6 calls would be compiled at build time; zod leaves the files where every call is.
  app/signup/Form.tsx:10  zodResolver(schema): the schema uses `min`, which is not zod or a constant of the file (a prop, a translation function and the like cannot be read)
  app/signup/Form.tsx:14  zodResolver(passwords): a refine reads `minLength` from outside its own argument, which the build does not carry
  app/profile/Form.tsx:9  zodResolver(profile): contact: a tuple is not carried
  app/links/Form.jsx:12  zodResolver(formSchema): site: url() is not carried (zod does not check it with a pattern)
3 files read. Nothing was written.
```

It runs the plugin's own transform on each file and throws the output away,
so it says what a build says. Run it in the folder of the application: a
Next.js one is read as its production build under Turbopack reads it, with
what lies on a page as the browser gets it. The folder of a whole repository
works too: each file is read by the `tsconfig.json` of the application it is
in, and a package of the repository that was not built yet from its source.
Files named `.test.` and `.spec.` are not read. It needs `zod`, `react-hook-form` and
`@hookform/resolvers` installed in the project, as the build does, and names
the ones it does not find. Where `createEnv()` of `@t3-oss/env` keeps zod on
every page, it says why. `--json`
prints the same as data. A build prints the same lines in its report.

### What it changes on your pages

```bash
npx @ata-project/unplugin try
```

builds a Next.js application whose config uses `withAta` twice, first as if
the plugin were not there and then with it, and compares what each page loads.
On a copy of [rallly](https://github.com/lukevella/rallly) it says:

```
Pages that load zod: 38 without the plugin, 2 with it, of 47.
JavaScript of a page, mean, gzipped: 585,547 B without, 569,383 B with.
No page grew by more than 100 B.
```

and then names the pages that lost or gained most and the forms left to zod,
with the reason for each. It runs the `build` script of package.json, or what
you give after `--` (`try -- next build --webpack`), so it takes the time of
two builds and needs the environment your build needs. The builds go to a
folder of their own under `.next`, removed at the end unless you say `--keep`;
your own build there is not touched, and `tsconfig.json` and `next-env.d.ts`,
which Next.js writes to for a new folder, are put back. Without the plugin in
the config it builds nothing and shows the lines to add. The figures come from
the manifests Next.js leaves; where they have a form it does not know, it says
so and gives none. Other bundlers are not covered. `--json` prints it as data.

## Options

| Option | Default | Description |
|---|---|---|
| `schemas` | `**/*.schema.json` | Glob or globs, relative to the root. `node_modules` is skipped. |
| `zod` | none | Modules exporting zod 4 schemas, by glob; validators written beside each. See [Keep your schema library](#keep-your-schema-library-lose-it-from-the-page). |
| `from` | none | Like `zod`, for modules of zod, valibot or TypeBox schemas, each export by its own library. |
| `outDir` | next to each schema | Directory for generated files, mirroring the source layout. |
| `format` | `'esm'` | `'esm'` or `'cjs'`. |
| `abortEarly` | `false` | Emit the smaller validator that stops at the first failure. |
| `types` | `true` | Emit a `.d.ts` next to each validator. |
| `nameFromFile` | file name in PascalCase | Type name for schemas without `title` or `$id`. |
| `root` | from the bundler | Where the globs resolve from. Vite's root, Webpack's and Rspack's `context`, esbuild's `absWorkingDir` and Bun.build's `root` are read; Rollup and Rolldown need it passed. |
| `alias` | Vite's `resolve.alias` | Import aliases inside `.ts` schema files. tsconfig `paths` work without configuration. |
| `compileAway` | `true` | Replace `new Validator(schema)` in your code with a validator compiled at build time, where that gives the same results. See below. Needs ata-validator 1.36.0; with an older version the runtime stays, and a warning is printed only if you set the option yourself. `false` compiles nothing, but a validator on ata-validator's 2.0 browser entry still gets the pieces it needs registered (see `features`); `features: false` as well leaves every file as written. |
| `bunTarget` | from `compile.aot` | Under `Bun.build({ compile: { aot: true } })`, write a `.bun.ts` beside each module compiled from the globs: the schema as a type and a typed `parse(text)`, with the module answering every check. See [Bun, compiled ahead of time](#bun-compiled-ahead-of-time). Needs ata-validator 1.61.0. |
| `verify` | `'ci'` | Hold every validator compiled away against the runtime on generated documents at the end of the build, and fail the build on a disagreement. `'ci'` runs it where the `CI` environment variable is set, `true` everywhere, a number that many documents a schema (50 for `true`), `false` never. Needs ata-validator 1.61.0; with an older one the default does nothing. |
| `report` | `true` | At the end of the build, log how many validators were compiled away and every `new Validator(...)` kept on the runtime, with file, line and reason. See [the report](#the-report-what-stayed-on-the-runtime-and-why). |
| `standardConsumers` | `[]` | Packages, besides the ones the build knows, whose imported functions take a validator and read only its `~standard`; a validator handed only to those takes the Standard-only wrapper. See below. |
| `ir` | `true` | Compile validators that are only called with `ata-validator/ir`, a smaller module with the same results; `false` keeps the larger one. See below. |
| `errorFields` | `'auto'` | Write a validator with plain errors where the file reads each error only through `keyword`, `instancePath`, `schemaPath`, `params` and `message`. `'all'` keeps rich errors everywhere. See [errorFields](#errorfields-rich-errors-only-where-they-are-read). |
| `smallFormats` | `'auto'` | A written module checks `email`, `uri` and `uri-reference` with ata-validator's smaller regular expressions, which give the same answers as its scanners in fewer bytes and take about 20 to 35 ns longer a check. `'auto'` takes them where the build knows the code goes to a browser: webpack and Rspack by the compiler's target, Vite outside an ssr build, esbuild by `platform`, Turbopack by the loader's target. Rollup, Rolldown and Bun keep the scanners unless you pass `true`. Needs ata-validator 1.64.0; an older one keeps the scanners. |
| `features` | `true` | With an ata-validator whose root import resolves, for a browser, to its 2.0 browser entry (`lib/core/entry.mjs`), every validator a file leaves on the runtime whose schema, options and `addSchema()` documents the build can read is asked of that entry, in the copy the file resolves, the way `load()` asks it at run time: build, read the piece the refusal names, register it, build again. The file keeps its own import and gets the imports of those pieces (one format's file each: on an entry that leaves email to a piece, `format: 'email'` adds `ata-validator/features/formatEmail` and nothing for the other formats; `uniqueItems`, `defaults` under `useDefaults: true`, `patterns`, `draft7`, `metaschemas`, and the option pieces) and one `Validator.use()`, so the page is not refused on its first call. From 2.0.0-rc.4 the root import registers pieces by itself: every one up to rc.11, and after it the ones most schemas need, by the list that copy gives (`rootFeatures` of `ata-validator/features`). A file that keeps that import gets the pieces it lacks (`json-pointer`, `coerceTypes`, a meta-schema), and a schema the build cannot read is reported, since it may need one. `richErrors` is not added for a file that keeps it, as it would give every validator of the bundle the rich fields. The same answer makes the page small: in a browser build, a file whose validators the build reads all of, and which does not export or subclass `Validator`, imports it from `ata-validator/v2`, the same class with nothing registered, with those pieces and the ones that keep the errors as they were (`order`, `branches`, `draft7` for the errors of an older spelling, and `errorCode`, or `richErrors` and IDNA2008 for a `hostname` where the root import has them). Any other file keeps the root import and works as written, at that entry's size. `ataResolver(schema, options)` is left as written where `@hookform/resolvers` resolves the same ata-validator; where it resolves another copy, the call becomes the same resolver around a Validator of the file's own, which gets the pieces. In every build not known to be for Node (the pieces are harmless on the Node entry), the Vite dev server included, and on an entry that registers nothing, never `richErrors`. A validator whose schema the build cannot read (a function's parameter, a value built at run time) gets nothing, and on an entry that registers nothing is named in the report: register its pieces with `Validator.use()`, or build it with `load()` from `ata-validator/load`. An ata-validator whose root import is still the 1.x entry (every 1.x release) is left as it is. `false` registers nothing. |
| `zodResolver` | `true` | Compile `zodResolver(schema)` from `@hookform/resolvers/zod` away where the schema is written in the file from parts the build carries, so zod leaves that page. See [react-hook-form with zod](#react-hook-form-with-zod-zodresolverschema). |
| `zodSafeParse` | `true` | Answer `schema.safeParse(value)` on a zod 4 schema with a check compiled at build time, where the file uses the schema for nothing else and reads the result only through `success`, `data` and each issue's `code`, `path` and `message`, so zod leaves that file. In a Next.js production build `schema.parse(value)` on an enum, a literal or an object of simple fields is compiled for a page too. See [zod without a form library](#zod-without-a-form-library-schemasafeparsevalue). |
| `zodAlways` | `false` | A `zodResolver` or `safeParse` call in a file built for a browser is left as written where zod stays on the page through a module the file still imports, since the compiled check would then be added to zod instead of replacing it. `true` compiles every call the build can read. See [where zod stays on the page](#where-zod-stays-on-the-page). |
| `zodSkip` | none | Files whose `zodResolver`, `safeParse` and `parse` calls are left as written, by path or glob from the project's root (`'app/signup/form.tsx'`, `['app/admin/**']`). zod stays on the pages those files are on, so the other calls of such a page are left as written too, unless `zodAlways` is set. |
| `zodPure` | `true` | Mark a constant that only builds a zod schema as free of side effects, so a page that reads another export of the same module does not load zod for a schema nothing reads. Off for a server build. See [schemas nothing reads](#schemas-nothing-reads). |
| `zodEnv` | client builds | Compile the browser fields of `createEnv` from `@t3-oss/env-*` 0.13 or later, so the env module does not keep zod on every page. See [an env module with zod](#an-env-module-with-zod). |
| `sharedErrors` | `'auto'` | Where a compiled validator's error detail comes from. A compact module carries its verdict and its schema and takes its errors from `ata-validator/error-runtime`, which the bundle holds once. `'auto'` scans the project's sources at build start (skipping `node_modules`, build output and test files), adds up what the replaceable calls a page loads together would save, and uses the runtime when the total pays for it; a file the scan did not see decides alone, which takes a schema of several hundred properties. Measured on projects of 1 to 40 SchemaStore schemas, no bundle came out bigger than with `false`, and 40 schemas went from 724 KB to 405 KB gzipped, on ata-validator 1.51.0. `true` writes every schema that allows it compact, and `false` never. The scan adds little to the build, measured in separate processes with esbuild: 84 to 85 ms for three validators, 681 to 715 ms for forty. Errors and verdicts are the same either way; a rejected document costs more, since its errors come from an interpreted walk. Needs ata-validator 1.50.0; with an older one every module stays self-contained, as before. |

## compileAway: keep `new Validator`, drop the compiler

Code written against the runtime API is compiled at build time without being
changed. This is on by default; `compileAway: false` turns it off.

```js
import { Validator } from 'ata-validator'

const check = new Validator({
  type: 'object',
  properties: { id: { type: 'integer', minimum: 1 }, name: { type: 'string', minLength: 1 } },
  required: ['id', 'name'],
})

export const handle = (body) => check.validate(body)
```

The plugin puts a compiled validator in place of the `new Validator(...)` call,
and once nothing else in the file uses the `ata-validator` import, the import
goes with it, so the runtime compiler is not in the bundle. For the three-schema
entry in `test/fixtures/compile-away`, one of them with defaults, a minified Vite
library build is 122.5 KB gzipped without it and 16.7 KB with it (gzip level 9), on
ata-validator 1.39.2. Across the 977 schemas of SchemaStore, 725 can be compiled
away this way.

Where the code only ever calls `isValidObject()` or `isValidJSON()`, the plugin
uses a smaller wrapper without the error machinery (needs ata-validator 1.40.0):
a small app that only asks for a boolean bundles to 2.6 KB gzipped, against 12.1 KB with
the full wrapper and 102.0 KB for the runtime, on 0.5.0 with ata-validator 1.40.0.

The replacement answers `validate()`, `isValidObject()`, `validateJSON()` and
`isValidJSON()` as a `Validator` with default options does: the same verdicts,
defaults filled in, `data` on success, and the same errors, enriched the same
way, since they come from the same code in ata-validator. ata-validator's own
tests hold that over every case of the official JSON Schema test suite and over
seeded schemas with defaults at every depth.

A call is replaced only when all of this is true, and left to the runtime
otherwise:

- `Validator` is a named import from `ata-validator`;
- the schema argument is an object literal, a top-level `const` bound to one,
  the default import of a relative `.json` file, a name imported from a
  relative JavaScript or TypeScript module (`import { Signup } from
  './schemas'`, `.js` standing for `.ts` as TypeScript writes it) that the
  module exports as such a value, directly, as `export default`, or through
  `export { ... } from`, or `defineSchema(...)` around one of those;
- the value is not changed after it is written: every use of the constant, in
  its own file and in the file with the call, is an argument of
  `new Validator(...)` or `ataResolver(...)`, possibly through
  `defineSchema(...)`, the `t` builder or an object or array literal that is
  itself such a constant, or an export. A write such as
  `schema.required = [...]`, a second name for it or a call that could change
  it keeps the call on the runtime, since the build reads the value as written
  (before 0.9.0 such a schema was compiled as written and could accept what the
  runtime rejects). The build reads those two files only: a third module that
  imports the schema and changes it is not seen, so a schema shared that way
  should not be changed at run time. The import of the schema module stays,
  so the bundler rebuilds when it changes; calls to the `t` builder from `ata-validator/t` whose arguments are
  such values are run at build time, since the builder returns plain JSON Schema,
  and are marked pure so a schema only the replaced call used leaves the bundle
  with the builder (`t.refine` and `t.recursive`, which take a function, stay on
  the runtime);
- there is no second argument, or it is `{ useDefaults: false }` (or
  `{ useDefaults: true }`), written as a literal or a top-level `const`; that
  one option needs ata-validator 1.37.0, and older versions keep such calls on
  the runtime;
- the result goes into a `const` that is not exported and is only used as
  `name.validate(...)`, `name.isValidObject(...)`, `name.validateJSON(...)` or
  `name.isValidJSON(...)`; the call may be wrapped in `withKeywords(...)` from
  `@ata-project/keywords`, which then registers its keywords on the compiled
  validator as it does on a `Validator` (needs ata-validator 1.40.0).
  Where the file only calls such a validator, through `validate()` and
  `isValidObject()`, the `instanceof` and `typeof` checks are written into the
  page as well and `@ata-project/keywords` leaves it. The text comes from the
  copy of the package the application installed, so it needs a version with
  the `@ata-project/keywords/build` entry. The package stays for a constructor
  not every platform has (`Buffer`), one the application added, and a file
  that takes `CONSTRUCTORS`. A built-in name given another constructor in
  another file is not seen by the build. `verify` holds the schema's part to
  the runtime, not the keywords';
- ata-validator can compile the schema to the same results. It declines custom
  `errorMessage`s and shapes its code generator cannot express, which the
  runtime answers with its interpreted engine.

### react-hook-form: `ataResolver(schema)`

`ataResolver(schema)` from `@hookform/resolvers/ata-validator` is compiled away
the same way: the build writes a compiled resolver in its place, and the
runtime leaves the bundle. A form written the usual way,

```tsx
import { useForm } from 'react-hook-form'
import { ataResolver } from '@hookform/resolvers/ata-validator'
import schema from './signup.json'

const form = useForm({ resolver: ataResolver(schema) })
```

needs no change. Measured on a Next.js 16.4.6 page with a four-field form
(react-hook-form 7.92.0, @hookform/resolvers 7.0.6), the scripts the page
loads beyond the home page, gzipped, under Turbopack and under webpack:

| the page's resolver | Turbopack | webpack |
|---|---|---|
| none, react-hook-form alone | 12.3 KB | 12.5 KB |
| `ataResolver`, compiled by the build | 15.8 KB | 16.3 KB |
| `zodResolver` with zod 4.6.7 | 43.3 KB | 37.1 KB |
| `ataResolver` left on the runtime | 81.7 KB | 73.3 KB |

The compiled resolver is `ataResolver` with the Validator taken out. The
installed `@hookform/resolvers` does not carry one, so the build writes it
into the file: the same field errors from the same error list (a field's
first error, or every one under `criteriaMode: 'all'`), through the package's
own `toNestErrors`, with defaults filled where the Validator fills them
(unasked with ata-validator 1.x, under `useDefaults: true` from 2.0). A test
holds it to the package's `ataResolver` on the same documents. Where a
release of `@hookform/resolvers` exports `ataCompiledResolver`, that one is
used instead.

The schema is read as above, and the call is replaced only when it passes no
validator options (or `undefined` or `{}` for them, or with ata-validator
2.x `{ useDefaults: true }` or `{ useDefaults: false }`, with a literal
`{ raw: true }` or `{ raw: false }` for the resolver's own options), when the
file resolves `@hookform/resolvers` and `react-hook-form`, and when
ata-validator writes modules in the runtime's error order (1.57.0). Options
such as `coerceTypes` have no compiled form and keep the runtime.

### react-hook-form with zod: `zodResolver(schema)`

A form that validates with zod can keep its schema and its call and still ship
without zod:

```tsx
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'

const formSchema = z.object({
  username: z.string().min(2, { message: 'Username must be at least 2 characters.' }).max(30),
  email: z.string().email('Please enter a valid email.'),
  age: z.number().int().min(18).optional(),
  role: z.enum(['admin', 'user']),
})
type FormValues = z.infer<typeof formSchema>

const form = useForm<FormValues>({ resolver: zodResolver(formSchema) })
```

The build runs the schema with the application's own zod, writes a check that
gives the same verdict, and records for each rule the issue zod reports when
it is broken, its code and its message, a custom message included, by handing
zod a value that breaks that rule. The page gets the compiled check and those
tables; the schema constant and the zod import leave the file, and a type
inferred from the schema stays as it was. The resolver answers as
`zodResolver` does: the same field errors with the same messages and types
under both criteria modes, and on success the data zod returns, unknown keys
dropped.

Measured on a Next.js 16.4.6 page with a five-field form (react-hook-form
7.92.0, @hookform/resolvers 7.0.6, zod 4.6.7), the scripts the page loads
beyond the home page, gzipped: 43.5 KB as written and 15.4 KB through the
plugin under Turbopack, 37.3 KB and 15.9 KB under webpack. react-hook-form
alone is 12.3 KB.

A form is written smaller still, as one function per field, where the call
stands in `useForm({ ... })` itself and the object sets neither `criteriaMode`
nor `shouldUseNativeValidation`. The fields are strings, numbers, booleans,
enums and literals with their checks, messages, `trim()`, case changes,
`z.coerce.number()`, `optional()`, `nullable()` and `default()`, and arrays and
objects of them. A `refine()` on a field or on the form is carried, and so are
messages from a translation function. A `superRefine()`, a transform, a union, a
strict object, or a refine on an array or an inner object gives the form above.
The build runs the text it wrote beside zod and the application's own
`@hookform/resolvers`, with every refine made to pass and to fail, and uses it
where every answer is the same. Two things it takes as given: a translation
function returns text, and no other file registers a name inside a field that is
not a list or an object (`code.0` where `code` is a text). What validation adds to a page, Vite 7.3.8,
gzip level 9, zod 4.6.7, react-hook-form 7.95.0, @hookform/resolvers 7.1.2:

| form | with zod | compiled |
|---|---:|---:|
| email and password | 24,692 B | 443 B |
| the same, messages translated | 24,698 B | 463 B |
| five fields with messages | 24,783 B | 574 B |
| sign-up, two passwords compared | 24,732 B | 574 B |
| name and a list of tags | 24,688 B | 1,415 B |
| name and an address object | 24,689 B | 1,401 B |

The schema can be a constant of the file, at the top or inside the component,
built from zod and other constants of the file, or written in the call itself.
One built from a prop cannot be read. One whose messages are translated can, see
[messages from a translation function](#messages-from-a-translation-function).

It can also be put together from other modules. A name the schema uses, or the
schema itself, may be imported by name (`import { formSchema } from
'@/lib/schemas'`, `import { MAX_NAME, zEmail } from './limits'`): a constant
(`export const ROLES = ['admin', 'user'] as const`), a schema, or a schema
derived from an imported one (`account.pick({ email: true })`). Each module on
the way is read as text and never run. It has to hold the name as a `const`,
built from zod and constants in turn; `export { x } from` and `export * from`
are followed, a cast is dropped from what is read, and two modules may use one
name for different things. The module can be a file of the project, found by
the build's own resolver and the aliases of `tsconfig.json`, or a package of
the same repository linked into `node_modules`, read by its `exports` map
where that leads to source; an installed dependency is never read. A part
that is a function, a hook or a class, modules that do not share one copy of
zod, and a package that exports built CommonJS keep the call. Under webpack
and Rspack this needs the build's source scan to have finished, which it has
from 0.17.0. A part whose import nothing else in the file uses leaves the
import, so its module does not stay on the page for it.

Nothing is replaced on trust. Before a call is replaced, the build runs the
written check beside the real schema on documents made for that form (each
field missing, and holding each of some thirty values, and several fields
wrong at once) and compares zod's issues and returned data; a form that
differs keeps its call. `test/zod-resolver.test.js` holds the written
resolver to the package's `zodResolver` on generated forms.

The messages are the ones your copy of zod gives in Node and in development. Some
zod 4 releases (4.3.6 is one, 4.6.7 is not) are marked free of side effects, and a
bundler then drops their English messages: a production page that carries zod says
`Invalid input` for every rule without a message of its own. A compiled form says
`Too small: expected string to have >=1 characters` there too.

Carried: an object of strings (`min`, `max`, `length`, `email`, `regex`,
`uuid` and the other formats zod checks with a pattern, written as a check or
as the schema itself, `z.email()`; several `regex` checks on one field; `url()`, checked
with the browser's own URL parser as zod checks it, with nothing but `refine`
after it; `trim`, `toLowerCase` and `toUpperCase`
written before the checks or after them), numbers (`int`, written as a check or
as the schema itself, `z.int()`;
`min`, `max`, `gt`, `lt`, `positive`, and `z.coerce.number()`), booleans, enums, literals, optional
fields, nested objects and arrays of any of these (`min`, `max`, `length`,
`nonempty`), `nullable()`, `nullish()` and `optional()` around any of them in
any order, `default(value)` where the value is text, a number, a boolean,
null, or a list or an object of those and the field itself passes it
unchanged (the page fills it in for a missing key and for one that holds
undefined, as zod does), `z.any()` and `z.unknown()` (zod reports their key
where it is absent and takes it where it holds undefined, and so does the
page), loose objects (`z.looseObject`, `.loose()`, `.passthrough()`), whose
unknown keys are handed back after the fields as zod hands them back, unions of any of
these in a form, as a field, as an item of an array or as the whole form (`z.email().or(z.literal(''))`,
`z.union([a, b])`), discriminated unions whose options are named by texts,
numbers or booleans, whose errors are placed as the installed
`@hookform/resolvers` places them (5.1.0 to 7.1.2, and a later one whose zod resolver is the same; with any other version such
a form keeps zod), arrays whose items may be missing (`z.array(item.optional())`), records of any
names (`z.record(z.string(), value)`; one whose keys are held to more than
`z.string()`, or that is the whole form, keeps zod), and `refine` on any of them where its function reads its own argument
(`(v) => v.password === v.confirm`, with its message, `path` and `abort`) and
constants and functions of the project the build can copy, and strict objects (`z.strictObject`, `.strict()`), whose
unknown keys are named in one issue as zod names them, with zod 4. A refine's
function goes into the page as it is written, with TypeScript casts, `!` and
annotations taken out (`(m as Record<string, unknown>).parts` reads nothing
from outside). A refine that calls zod itself (`z.email().safeParse(v).success`)
is carried too, and gets the copy of zod the file imports; zod then stays in
that file, and the report says so. What a refine reads of its module, or of a
module that one imports by name, is copied beside it: functions, and constants
made of literals, patterns, lists, objects and sets. A list or an object other
code could change is refused unless it is written `as const`, and so are a
`let`, a call such as `Date.now()` and a pattern with the `g` or `y` flag. A
`refine` written in the file of the call that reads something else, a prop or a
value of the component (`(v) => v === projectName`), stays where it is written
and the compiled form calls it there. The build cannot run such a function: it
is taken only where what it returns is plainly no promise (a comparison, `!`,
`&&` and `||` of those, `includes`), and the build checks that it is called
for the same values, in the same order, as zod calls it. `superRefine` is
carried in a form where its function does nothing with its context but
`ctx.addIssue({ code: 'custom', message, path })`. A
schema may be made by a function of the project that returns it
(`const file = (kind) => z.object({ kind: z.literal(kind) })`), and a list may be
taken from the names of an object (`z.enum(Object.keys(LABELS))`, or through a
function of the project that returns them). Not carried, so the call stays as
written and zod stays on that page: a union read through `safeParse`, a discriminated union with `unionFallback`, a check written after
`nullable()` or `default()`, a default the field would refuse or rewrite, a
default inside an array's items, `catch`, `prefault`, `url()` with
`hostname`, `protocol` or `normalize` or with a rewrite such as `trim` after
it, an async `refine`, any other `superRefine` (`fatal`, another `code`), one read through `safeParse`,
a `transform` whose function takes more than the value, is async, or stands in
a union or before a `pipe`, `coerce` on anything but a number, a
rewrite such as `trim` between two checks, an object with a catchall of
its own (`.catchall(z.string())`), a strict object whose
message is a function of the keys, number formats other than `int`, a schema
exported from the file of the call or used elsewhere in it as a value, a schema built from anything but zod and constants of the file,
and a call that passes options. An application that changes zod's messages
as a whole (`z.config(...)`, a locale, a global error map) gets no call
replaced, since the build would learn messages the page does not show; the
report names the file that does it and each call left as written. The build
looks for that in the project's sources, not in build output: folders named
`dist`, `build` or `out`, and at the top of the project those names with a
suffix or prefix (`dist-lib`, `lib-dist`),
the folder the bundler writes into, and a bundle that holds zod's own
modules are not read. Up to 0.20.0 a `dist-lib` with zod in it left every
call as written without a line in the report.
`zodResolver: false` turns the rewrite off.

`nullable()`, `nullish()`, `default()`, `z.any()`, `z.unknown()` and loose
objects are carried from 0.19.0; until then a form with one of them kept its
call. From the same version a number that is not finite is reported in the
words of the application's own zod (4.3.6 says `received number` where 4.6.7
names the value), so a build on a zod that words it the earlier way no longer
keeps a form for that message alone.

#### Messages from a translation function

```tsx
function useLoginSchema() {
  const { t } = useTranslation()
  return useMemo(() => z.object({
    email: z.string().trim().pipe(z.email(t('validEmail'))),
    password: z.string().min(8, { message: t('tooShort') }),
  }), [t])
}
// in the component
const schema = useLoginSchema()
const form = useForm({ resolver: zodResolver(schema) })
```

The hook, its `useMemo` and every `t()` call stay where they are; the zod
expression alone becomes the list of messages, `[t('validEmail'), t('tooShort')]`,
and the compiled check reads them from there. A change of language reaches the
form as before. A message is a call given as a rule's message or under `message`
or `error`. An empty or missing text says what zod says in its place, which the
build asks the application's zod for each message. A message may also be a template that
reads the component (`Type "${name}" to confirm`), and so may the text a field has
to hold (`z.string().includes(name)`).

A call that chooses, `zodResolver(edit ? updateSchema : createSchema)`, is compiled
where both schemas are, each made of constants. A TypeScript `enum` of texts is read
as the object it is (`z.enum(Role)`).

The build follows the resolver's argument back through constants, a function of
the same file with one `return`, and React's `useMemo`, each used for nothing
else. A hook or a function of another module of the project that makes the schema
or a part of it (`usePasswordRule()`, `buildFormSchema(t)`) is copied into the file
of the form, without its zod expression, and what it reads is imported from where
that module has it: its imports by their own names, its functions and its constants
made of literals as copies. That module, and zod with it, is then loaded only where
something else needs it. Not carried: such a function with more than one `return`,
one that reads a value its module changes or zod itself, or one from another
package that imports something, a hook of the file that is exported, a schema chosen by an `if`, a message from a function of the file or an
imported one that is not called `t` or `translate` (it could give zod a function), a message that
is not a call (`messages.short`), and a call that gives anything but a message
(`min(minimum())`). `z.string()` with only rewrites, piped into a second string
schema as above, is carried; any other `pipe` is not.

#### An env module with zod

`createEnv` from `@t3-oss/env-nextjs` is read by most pages of an application that
uses it, and its zod schemas then keep zod on all of them. In a browser createEnv
asks only the `client` and `shared` fields and never looks at `server`. In a build
for a page those fields are written as compiled checks, the `server` schemas and
the names in them are left out, and createEnv itself runs as before: the same
values, the same issues (`code`, `path` and `message`), the same error for a server
name read in the browser. The build for a server is not touched.

Carried: what `safeParse` carries, and around it `optional()`, `nullable()`,
`default()`, `z.preprocess()` and `transform()` where the function reads nothing the
build cannot copy. Each field is compared with its own schema at build time. One
field that is not carried leaves the file as written, and the report names it.
Also left as written: a call with `extends`, `createFinalSchema`, `isServer` or
`onValidationError`, and versions before 0.13, which import zod themselves.

It is on under Vite's client build and under webpack and Rspack for the web, but
not for a Worker or Next's edge compiler, which need the server fields. A bundler
that does not say its output is for a page (esbuild, Rollup, Rolldown) needs
`zodEnv: true`. Under Turbopack it is on with `withAta` and Next.js 16 or later;
an earlier Next.js does not tell the loader a page from the edge. A module compiled this way that runs without a `window`
throws and says so.

#### Schemas nothing reads

A module often exports plain values beside its schemas (`export const ROLES =
[...]` next to `export const userSchema = z.object(...)`). A bundler cannot know
that `z.object()` has no effect, so a page that imports `ROLES` alone loads every
schema of the module, and zod with them. The build marks a top-level `const` made
of nothing but zod's builders as free of side effects, and the bundler then leaves
it out where nothing reads it. In six open source applications 271 modules export
both; bundled for their plain values alone with esbuild, zod leaves 127 of them.
In the others something that is read uses a schema.

A schema with `.meta()` or `.register()`, one built by another function or from a
value that is computed, and a call that configures zod (`z.config()`),
are left as written. `zodPure: false` turns the marks off.

A list or an object made of schemas is marked the same way, and so is a schema
made of one from another module of the project (`status.optional()`).

#### One plain value of a schema

A page often reads no more of a schema's module than a few strings: the names of
an enum, or the path of a route whose object also holds the schemas of its
answers. In a production build for a page these are written as the values they
are, and the import leaves the file, with zod where nothing else on the page
needs it:

```tsx
import { roleSchema } from './schema'      // z.enum(['admin', 'member'])
import { contract } from '@acme/contract'  // { notes: { get: { method, path, responses: { 200: z.array(...) } } } }

roleSchema.options.map(...)                // ["admin","member"]
roleSchema.enum.admin                      // "admin"
request(baseUrl, contract.notes.get)       // {"method":"GET","path":"/notes"}
```

An object is given to a function this way only where that function is in the same
file and does nothing with it but read such values by name. A read stays as
written where the text does not settle the value (a spread or a computed key in
the object, a value that is called for), where loading the module does something
else, and where a module of the project may change the value: one that assigns to
it, exports it again or takes it whole. Changes made in a way the sources do not
show, through a package for one, are not seen. This is done under Vite, webpack, Rspack and
Turbopack with `withAta`. `zodPure: false` turns it off, and so do `zodEnv: false`,
`zodSafeParse: false` and an application that configures zod's messages.

#### Where zod stays on the page

The compiled form takes zod out of a file. Where a module the file still
imports brings zod with it, the page keeps zod and the compiled check comes
on top of it. Three shapes of this were found in real applications: an env
module in the t3-env style, a registry of components that reaches a form the
build keeps, and a module of schemas and constants the file reads a constant
from. One form page with its application's env module beside it is 115,046 B
gzipped as written and 116,377 B with the form compiled (esbuild minified,
gzip level 9, ata-validator 1.65.0, zod 4.6.7).

So from 0.19.0, in a file built for a browser, a `zodResolver` or `safeParse`
call the build could compile is left as written when zod stays, and the page
is the 115,046 B it was. The report names the module:

```
[unplugin-ata] left as written: app/signup/Form.tsx:12 zodResolver(schema): compiled form would add bytes: zod stays through env.ts
```

The build reads this from the file's static imports as its own rewrite leaves
them, and from each module under it the same way, so a form under a form does
not keep zod for a schema the build takes out. A type import is not followed,
nor an import of a TypeScript file that no value is read from, a dynamic
`import()`, or a module that starts with `'use server'`.

Where the imports reach zod, the names decide. A module that needs zod for a
function or a schema the page never reads does not keep it: the bundler leaves
that part out, and the form is compiled. What a module runs when it is loaded
always counts, also behind a barrel, and so does a schema the build did not mark
(`zodPure`).

In a Next.js production build the pages decide as well. A component of a layout
can need zod while the form's own file does not, and then every page under that
layout keeps it. So a form is compiled only where zod leaves every page it is
on, each read with its layouts, slots, `_app` and the packages it imports, and
the report names the module and the page. (A file whose only rewrite is an
enum's `parse()` needs zod to leave one of its pages, see
[below](#zod-without-a-form-library-schemasafeparsevalue).) An import that is not found counts as
one that needs zod. `next dev` does not ask this, so there a form can be compiled
that the production build leaves as written. A page or layout added under a
persistent build cache is read when a file the form's answer rests on changes.
Other frameworks are decided by the form's own imports only.

Turbopack keeps an import of zod in a module a page loads, also where only code
nothing reads used it (seen in Next.js 16.5.3). So with `withAta` and Next.js 16
or later a production build writes such a module in two for the page: the part
that does not need zod, and the module itself, which takes that part from there.
An importer that reads only names of the first part gets the first part. Each
declaration stays in one place, so state and identity are kept, and what the
module runs when it is loaded runs as before. A module is left whole where that
cannot be told from its text, where what it runs needs zod, where a schema is
made from a value that could change (a list written `as const` cannot), and where the build rewrites the file
itself (it holds a `zodResolver`, a `safeParse`, a `createEnv` or a validator).
A client component that a server component renders loads its whole module, zod
included. `zodPure: false` turns this off. With an earlier Next.js the imports
alone decide under Turbopack.

The rule is asked where the build knows the code goes to a browser, by the
targets `smallFormats` reads. Where the target is not known (Rollup, Rolldown,
Bun, `unplugin-ata scan`) it is asked for a file that says `'use client'` or
imports `zodResolver`. A build for a server compiles as before.

What it does not see: zod that comes through an installed package, through a
layout or another component on the same page that the file does not import,
and zod that stays in the file itself for another call. These pages are
compiled as before. It reads imports, not the bundler's chunks, so it can also
leave a call where the bundler would have dropped zod from the module it
names. Before names were
read, on six open source applications, 74 client files had every call
compiled; the rule left 51 of them as written, and an esbuild bundle of each
file kept zod in 47 of those and dropped it from 4, all four through one
barrel file that re-exports a module whose zod is only read inside functions
the page never calls. In those applications, at commits pinned in November
2026, 23 of 167 `zodResolver` calls are compiled and drop zod: an esbuild
bundle of each of their files holds none of it. The rule leaves 50 as written,
and the other 94 are kept for a reason of their own (a module the build cannot
find, a name it cannot read, a function in the schema, a kind above that is
not carried).

`zodAlways: true` turns the rule off and compiles every call the build can
read.

### zod without a form library: `schema.safeParse(value)`

A file that checks a value with zod itself is compiled the same way:

```ts
import { z } from 'zod'

const signup = z.strictObject({
  email: z.email(),
  password: z.string().min(8).max(72),
  age: z.int().min(13).optional(),
  terms: z.literal(true),
})

export function check (values: unknown) {
  const result = signup.safeParse(values)
  if (result.success) return { data: result.data }
  const errors: Record<string, string> = {}
  for (const issue of result.error.issues) errors[issue.path.join('.')] = issue.message
  return { errors }
}
```

The schema becomes a constant with a `safeParse` of its own, the calls stay as
they are written, and the zod import leaves the file. What comes back is what
zod gives for the parts the file reads: `success`, `data` (unknown keys
dropped, strings rewritten as the schema says), and for each issue its `code`,
its `path` (a key as a string, an item of an array as a number) and its
`message`, in zod's order.

That is also the limit. The object is not a `ZodError` and an issue has no
other field, so a schema is replaced only where the build can see that nothing
else is read: every use of the schema in the file is `name.safeParse(one
argument)`, and each result is read through `success`, `data`, `error.issues`
and those three fields of an issue, directly, through a `const`, a
destructuring pattern, a `for...of`, or `map`, `filter`, `find`, `some`,
`every` and `forEach` with an arrow function. `error.flatten()` and
`z.flattenError(error)` without a mapper are carried too: each becomes a call
that makes the same `{ formErrors, fieldErrors }` from the issues, so
`result.error.flatten().fieldErrors` works as written. A result that is
returned, stored, spread or handed to a call keeps zod, and so do a flatten
with a mapper, `z.treeifyError(error)`, `z.prettifyError(error)`,
`error.format()`, `error.message`, `parseAsync`, `safeParseAsync` and a
schema that is exported or used as a value. The report names each schema left
as written and why, and `unplugin-ata scan` lists them without building.

Three things differ from zod and are not looked for by the build. A `Proxy`
that answers a read of a field and has no `has` trap holds no such field for
the page: a required one is refused, as zod refuses it, in the words for a
missing field, and an optional one, which zod reads, is left out. A `refine` that changes the value it is given changes a copy. And a
file that hands what `parse()` throws to a function that reads it by a name
only zod's error has is found by that name (`ZodError`, `flatten()`,
`_errors`, and `format()` in a `catch`), so a helper
in a package that asks for something else is not.

A schema that reads a list or an object is compiled where nothing in the
project changes that list or object after it is written, and one in a file
that gives a platform name the check reads another meaning (`const URL =
'/api'`) keeps zod. How long a text is, in characters or in code units, is
asked of the application's zod: 4.6.7 counts characters, 4.3.6 code units, so
an emoji is two there.

The schemas carried are the ones `zodResolver` carries, above, read from the
file or from a module of the project the same way, and as the whole schema also
a string, a number, a boolean, an enum, a literal or an array of these or of
objects (`z.email()`, `z.array(z.int())`). Where a file reads nothing but
`success`, the tables that word the issues are left out. Two more are refused here,
because a path is an array and not a joined name: a `refine` whose `path`
names an index, and one whose `path` leads into an array. An application that
sets zod's messages as a whole gets nothing replaced.

Before a schema is replaced the build holds it to zod's `safeParse` on the
documents it makes for a resolver and on values that are not objects at all,
comparing the verdict, the data and every issue with its path.
`test/zod-safe-parse.test.js` does the same on generated schemas and through
real builds.

The page copies the fields the schema names before it checks them, reading each
once, and hands back that copy. A field the value inherits is read as zod reads
it: the `name` of a `DOMException`, a getter of a class.
`test/zod-odd-values.test.js` compares such values, proxies, getters and texts of
every kind with zod's answers.

`schema.parse(value)` is compiled for a page of a Next.js production build where
the schema is an enum, a literal, or an object of simple fields such as the search
parameters of a page: strings, numbers, booleans, enums and literals under
`optional`, `nullable`, `default`, `catch`, `transform`, `pipe` and
`z.coerce.number()`. A field whose error can reach the caller has to be a plain
string, an enum or a literal; under a `catch(value)` it can have length and range
checks too. A `transform` has to read its argument alone, and `catch` and `default`
have to be given a value, not a function. The value comes back, or an error is thrown that
reads as zod's: its `name`, its class's name, `message`, `issues` with every
field, and `String(error)` and `JSON.stringify(error)`. Before a call is
replaced all of that is compared with what the zod your file resolves throws.
What it is not: an instance of zod's class, so `instanceof ZodError` is false,
and it has no `format()`, `flatten()` or `addIssue()`. The build cannot see who
catches it, so the call is left as written

- in development, in a server or edge build, and outside Next.js,
- where a module of a page it is on says `ZodError`, or a catch in its own file
  calls one of those methods. The files of installed packages are not searched
  for the name,
- where zod leaves none of its pages. Where it leaves some and stays on others,
  it is compiled, and the others carry the few hundred bytes of the check too.

Measured on the example above, minified and gzipped, zod 4.6.7:

| | as written | through the plugin |
|---|---|---|
| Vite | 24,976 B | 3,060 B |
| webpack | 23,730 B | 2,922 B |
| Rspack | 23,837 B | 3,071 B |
| esbuild | 93,062 B | 3,034 B |

esbuild keeps all of zod, its translations included, for `import { z } from 'zod'`.
Written `import * as z from 'zod'`, a similar four-field schema comes to 26,268 B
there. The other three drop what is not used for either spelling.

In a Next.js 16.4.6 application with two client pages, one with that schema
and one that imports its schema from `lib/` and reads
`error.flatten().fieldErrors`, the chunk that held zod (30,489 B under
Turbopack, 24,430 B under webpack) is gone, and all the client JavaScript of
the build together goes from 205,915 B to 180,859 B gzipped under Turbopack
and from 309,323 B to 290,142 B under webpack. Driven in Chrome with 23
documents typed into the two forms, the pages show the same result with and
without the plugin under both bundlers, and the JavaScript the signup page
loads over the wire goes from 166,420 B to 138,291 B under Turbopack and from
158,862 B to 136,282 B under webpack.

It costs build time: each schema is built with the application's zod and held
to it on a few hundred documents. On 200 files of one six-field schema each,
an esbuild build took 82 ms with `zodSafeParse: false` and about 1.4 s with
it, 7 ms a schema. A file whose `safeParse` is not zod's costs the parse it
would otherwise have been spared, 0.2 ms a file on 200 files.
`zodSafeParse: false` turns the rewrite off.

### rjsf: `<Form schema={schema} validator={validator} />`

A form from rjsf (`@rjsf/core` or a theme package) given the default
`validator` of `@rjsf/validator-ata` and a schema the build can read gets a
precompiled validator in its place, written by rjsf's own
`compileSchemaValidatorsCode` from the installed copy, so no build script is
needed:

```tsx
import Form from '@rjsf/core'
import validator from '@rjsf/validator-ata'
import schema from './signup.json'

export const Signup = () => <Form schema={schema} validator={validator} />
```

For a six-field signup form with React 19 and rjsf 6.11.0, the first load of a
minified esbuild build went from 207.8 KB to 159.5 KB gzipped (ata-validator
1.59.0). On two schemas with `$ref`, `oneOf`, `anyOf`,
`dependencies`, formats and defaults, 6000 generated documents gave the same
errors from both validators, in the same order, left the form's data the same,
and 400 server renders gave the same markup.

The element is rewritten when it has no spread attributes. The module is
written in the runtime's error order, which rjsf shows in its error list, and
fills defaults before the check, on a copy of the form's data, as rjsf's
runtime validator does. That needs ata-validator 1.59.0; with an older one the
form stays on the runtime validator. Importing `createPrecompiledValidator` leaves
the runtime validator out of the bundle from @rjsf/validator-ata 6.11.0. Once
no other use of `validator` is left, its import goes too.

Every use of the import that stays on the runtime is in the report with the
reason, as a `new Validator(...)` would be: a validator handed to a component
or an object rather than to a Form in the same file, a Form whose schema the
build cannot read, and each `customizeValidator()` call, which builds its
validator at run time. `unplugin-ata scan` reads files that name
`@rjsf/validator-ata` for the same list.

### A schema from a TypeScript type: `schemaOf<User>()`

```ts
import { Validator, schemaOf } from 'ata-validator'

interface User {
  /** @minimum 1 */
  id: number
  /** @format email */
  email: string
  /** @minLength 1 */
  name: string
  role: 'admin' | 'user'
}

const user = new Validator(schemaOf<User>())
```

The plugin reads `User` with the TypeScript checker and writes its JSON
Schema in place of the call; the `new Validator(...)` then compiles away like
any static schema, and a bare `schemaOf<User>()` becomes the schema as a
value, for an OpenAPI document or a form. The JSDoc tags on the properties
carry what a type cannot say: `@format`, `@minimum`, `@maximum`, `@minLength`,
`@maxLength`, `@maxItems`, `@pattern`, `@asType integer`. A type is a closed
object (`additionalProperties: false`) unless `types: { additionalProperties:
true }` is passed. The type must be named (an interface or a type alias, in
the file or imported with `import type`); an inline type literal, a name the
checker does not find, or a call with a value argument stops the build with a
message naming the file and line. Without the plugin, `schemaOf()` throws at
run time: it has no run-time form, and a loud error beats an empty schema.

This needs `ts-json-schema-generator` and `typescript`, optional peer
dependencies of the plugin (`npm install -D ts-json-schema-generator
typescript`), and ata-validator 1.61.0 for the `schemaOf` export. The program is
the calling file and what it imports, with the compiler options of the
nearest `tsconfig.json` above it (or `types: { tsconfig }`), so a type is
always the one that file sees. Building that program took 120 to 270 ms per
file that calls `schemaOf`, once per build, and about 5 ms per type, on
TypeScript 5.9 and 7.0; the generator is loaded only when a file names the
call.

What this is not: a validator generated from a type for its own sake (typia
does that, for every runtime, without a schema in between). Here the type is
one way to write the JSON Schema, and the schema is what ata compiles,
publishes and validates with, everywhere ata runs.

### Handed to a router or a form library: `body: check`

A validator handed over as a value, an argument of a call directly or inside
an object or array literal, is compiled away too, where the installed
ata-validator's compiled wrapper carries Standard Schema (1.60.0). Elysia,
Hono's validator helpers, TanStack Form and tRPC read a validator through
`~standard`, and the compiled wrapper answers that as the runtime does:

```ts
import { Elysia } from 'elysia'
import { Validator } from 'ata-validator'

const signup = new Validator(schema)
new Elysia().post('/signup', ({ body }) => body, { body: signup })
```

For the Elysia app above, built with `Bun.build` on Bun 1.4.0, the bundle went
from 940 KB to 441 KB, the process from 26.3 to 18.0 ms and its first two
requests from 8.1 to 4.3 ms (medians of 21 runs); the `new Function` calls
left in the bundle are Elysia's own. The same route on Hono 4 with
`sValidator('json', signup)` from `@hono/standard-validator`: 573 KB to 74 KB,
17.3 to 9.1 ms, 5.3 to 1.5 ms, and no `new Function` left at all.

What the consumer does with the value is not read: it gets `validate()`,
`isValidObject()`, `validateJSON()`, `isValidJSON()` and `~standard`, and
calling anything else on the compiled wrapper throws a TypeError rather than
answering differently. A use in the file itself that reads a property,
assigns, returns or exports the validator keeps the runtime.

A consumer the build knows reads `~standard` and nothing else, and an issue is
a message and a path. A validator handed only to such a consumer, and never
called by the file's own code, takes the wrapper that carries `~standard`
alone (`ata-validator/compiled-standard`, ata-validator 1.61.3 on), on a module
that writes its errors as a message and a path in schema order: no error
pipeline in the bundle. The build knows a consumer by the root of the call the
validator is handed to: a function imported from `@hono/standard-validator`,
`hono-openapi`, the TanStack Form packages, `@orpc/server` or
`@orpc/contract`, `@trpc/server` or `elysia`, reached directly, through a
namespace import, or through a chain of members, calls and top-level constants
(`app.post(path, handler, { body: v })` with `const app = new Elysia()`;
`publicProcedure.input(v)` with `const t = initTRPC.create()` and `const
publicProcedure = t.procedure`). `standardConsumers: ['my-router']` adds
packages; a chain whose root is not on the list takes the wrapper with errors
as before.
Bundled with esbuild and gzipped, ata-validator 1.61.3 and the plugin's 0.12.0
against 0.11.1, one validator with an email field, a length, a range
and a default:

| app | framework alone | ata runtime | plugin 0.11.1 | plugin 0.12.0 |
|---|---|---|---|---|
| Hono 4.13 route, `sValidator`, for Workers | 7.7 KB | 66.7 KB | 21.0 KB | 12.2 KB |
| Elysia 1.4 route, `{ body }` hook | 106.8 KB | 258.4 KB | 120.1 KB | 110.1 KB |
| tRPC 11 procedure, `.input()` | 4.6 KB | 156.1 KB | 18.0 KB | 7.8 KB |

The issues are the runtime's, held issue for issue in
`test/compile-away-standard.test.js`, and the Hono and Elysia apps above answer
the same requests with the same responses from both builds. tRPC is the one
consumer where the runtime and a compiled wrapper differ, and they did before
this change: tRPC looks for a `parse()` method before `~standard`, finds the
runtime's, and reports an invalid input through the error that method throws;
a compiled wrapper has no `parse()`, so tRPC reads `~standard` and the error
carries `issues`, as it does for any Standard Schema.

Any other option (`new Validator(schema, { coerceTypes: true })`), a schema
built at run time, or an instance passed around in those other ways stays as
written.

### `errorFields`, rich errors only where they are read

A `Validator` made without options gives rich errors: beside `keyword`,
`instancePath`, `schemaPath`, `params` and `message` each one carries a code,
a link, a preview of the value, a suggestion and more. A page that prints
`instancePath` and `message` under a field carries all of it and reads none.

With `errorFields: 'auto'` (the default) the build follows the result of
every `validate()` call through the file. Where each error is read only
through those five fields, the validator is written as if it had been given
`richErrors: false`. The five fields hold the same values in the same order
either way, so the code computes what it computed.

```js
const r = signup.validate(data)
if (!r.valid) show(r.errors.map((e) => e.instancePath + ' ' + e.message))
```

The build follows `valid`, `data` and `errors` of the result, by member or by
destructuring into a `const`; `length`, an index, `at()`, `for...of`, and
`map`, `forEach`, `filter`, `find`, `findLast`, `some`, `every`, `findIndex`,
`findLastIndex` and `flatMap` with an arrow function of the list; and the five
fields of an error, by member or by destructuring. Anything else keeps the
rich errors: the result, the list or an error handed to a function, returned,
spread, put in an object or an array, read by a computed key or through
another field, a name declared twice in its function, `validateJSON()`, and a
validator handed over as a value. So does a validator whose options name
`richErrors`, and `errorFields: 'all'` keeps them everywhere.

Measured on a six-field signup form with an email field, read as above,
esbuild minified, ata-validator 1.63.1: 4.53 KB gzipped with rich errors,
2.13 KB with this option. Held against the runtime on the 638 object schemas
of the JSON Schema Test Suite's draft 2020-12 and draft-07 required tests:
2147 documents through the IR's modules and through plans, 1934 through
standalone modules, the five fields compared in order. The answers were the
same with the option on and off. Ten of those documents, on five schemas that
reference the official meta-schema or use a location-independent identifier,
differ from the runtime either way on ata-validator 1.63.1, which is not
this option's doing and is not fixed by it.

The same reading decides one more thing. Where every `validate()` result of a
validator is read through `valid` and nothing else (`v.validate(d).valid`, a
`const` or a `{ valid }` pattern whose other fields are never touched), no
error is ever read, and the validator is written without its error functions,
as one that only calls `isValidObject()` is. `validate()` then answers
`{ valid }` from the verdict function, after the same defaults pass. On the
signup form above, esbuild minified, ata-validator 1.64.0: 1,905 B gzipped
before, 1,123 B now, against 1,107 B for the same file written with
`isValidObject()`. `errorFields: 'all'` keeps the error functions here too.

### The report: what stayed on the runtime, and why

A kept `new Validator(...)` is the one thing that keeps the runtime compiler
in the bundle, so the build says which ones it kept and why, once, at the end:

```
[unplugin-ata] compileAway: 3 validators compiled at build time, 1 kept on the runtime
[unplugin-ata] kept on the runtime: src/routes/orders.ts:14 the schema is not a value the build can read: an object literal, a const bound to one, the default import of a relative .json file, or defineSchema(...) around one
```

The reasons are the rules above, one sentence each: the schema is not readable
at build time; the validator is used in a way the compiled wrapper cannot
answer (a property read, an export, a return, a reassignment); the options are
not a literal, or name one a module cannot reproduce; the call has more than
two arguments; ata-validator declines to compile the schema standalone. With
every call replaced the last line says so: `the runtime compiler is out of the
bundle`. `report: false` turns the lines off. Programmatically, `compileAway()`
returns `kept` as `[{ line, reason }]` beside `replaced`.

A kept call is a warning and the other lines are informational. They go to the
bundler's own log: Vite's logger, webpack's and Rspack's infrastructure log,
the plugin context of Rollup and Rolldown, and under esbuild the console, by
the build's `logLevel` (a warning from `warning` up, the rest from `info` up;
a build that sets none is read as `warning`). A `zodResolver` call left as
written is listed the same way, with its reason, as an informational line.

### `idn-hostname` and `idn-email` on the runtime

The root import of ata-validator 2.0.0-rc.4 to rc.11 has the IDNA2008 checks in
every bundle. `ata-validator/v2`, which the plugin puts in a file it reads
whole, and the root import of the other 2.0 releases carry them only with
`import 'ata-validator/idna'`, and without it that Validator refuses a schema that asserts `idn-hostname` or `idn-email` on its
first call (`ata2: format idn-hostname, import 'ata-validator/idna'`). The
plugin writes that import into a file whose validator stays on the runtime, on
the 2.0 core or on the full entry, where the build reads one of the two
formats in the schema, in a document given to `addSchema()` or in the
`schemas` option. It reads them the way ata-validator does, as the value of a
`format` key anywhere in the JSON text, so a format behind a `$ref` counts.
`new Validator(schema, options)` and `ataResolver(schema, options)` are read.
Under the Vite dev server too, and in a build for a Worker, which takes the
same entry through the `workerd` or `edge-light` condition.

Nothing is written where the format is not ata-validator's check
(`assertFormat: false`, or a function of yours for the name in `formats`),
where the file already has the import, for a validator compiled at build time,
which holds its own checks, or in a build known to be for Node (esbuild's
`node` platform, a webpack or Rspack compiler for Node), which has IDNA2008
without it. A page with neither format gets no import and its bundle does not
change.

On a page with one `idn-hostname` field, minified by esbuild and gzipped, the
import added 2,661 bytes on the core and 2,551 on the full entry, measured on
ata-validator's unpublished 2.0 branch.

Not covered: a schema the build cannot read (the page is refused at run time
as before, and needs the import written by hand), and, on an entry without the checks, a plain `hostname`
format, which without the import rejects every name with an `xn--` label
whether or not it is valid. A page that must accept those imports
`ata-validator/idna` itself. The import has to run before the first validator
of the page checks a hostname: a file that validates a `hostname` while it
loads, ahead of the file that gets the import, leaves the later one refused.

### Bun, compiled ahead of time

Bun's ahead-of-time compiler (`bun build --compile --aot`, `Bun.build({ compile:
{ aot: true } })`, an open pull request as of October 2026) runs code a
library hands to `new Function` through an interpreter. A module the plugin
writes is plain JavaScript and compiles with the program, so under that
compiler a replaced `new Validator(schema)` costs what it costs on the JIT.
Measured through the plugin with the compiler's pull request build of
2026-10-24, 1024 distinct documents, 10% of them invalid: a ten-item order 121
to 126 ns a document, where the same check through the runtime `Validator`
is 492 (generated code, interpreted) or 80 (its interpreted engine). Inside a
Hono request (`app.fetch` with a `Request`, no socket, the same 1024 bodies,
one `--aot` executable): a route that only parses the body 1,221 to 1,229 ns,
the same route with the ata check 1,337 to 1,391, with the ata check and the
error list in the 400 response 1,494 to 1,508, with zod 4,522 to 4,554.

In that build every module is written for Bun's compiler: a closed object's
keys are read once and compared with the declared list in order (65 to 53 ns
on that order over a module built on Node), and a rejection is answered with
ata's one-pass error function, 3.8x cheaper than the default collector and
20% larger gzipped, a size an executable does not pay for. A schema compiled
from the `schemas` globs also gets `x.schema.bun.ts` beside `x.schema.js`:
the schema as a TypeScript type, `validate` and `isValid` with the type on
them, and `parse(text)`, which declares the type where it parses and has the
module check the content. It is a type for the program, not a faster path:
on that order with the pull request build of 2026-10-25, `parse` 564 to 574
ns against 570 to 578 for a plain parse and the module. Under the
ahead-of-time build an import of the module is sent to the `.bun.ts`, and
the generated `.d.ts` declares `parse`. Every check is the module's.
`bunTarget: false` leaves the `.bun.ts` out. Without the plugin, a project
reaches the same file through an `"aot"` condition in its `package.json`
`imports`, which that compiler reads and nothing else does:

```json
{ "imports": { "#schemas/*": { "aot": "./schemas/*.bun.ts", "default": "./schemas/*.js" } } }
```

The pull request carried its own typed validator (`validate<T>` from
`bun:bundle`) until 2026-10-25, and the plugin wrote the schema's rules as a
type for it; that validator left the pull request to return as a change of
its own, and the plugin writes nothing for it now.

`verify` adds the proof: at the end of the build every validator the plugin
compiled away is held against a runtime `Validator` built from the same schema
on 50 documents made from it, half with one rule broken, and a disagreement
fails the build with the document. This is `ata verify` inside the bundler. It
runs by default where the `CI` environment variable is set and not on local
builds; `verify: true` runs it everywhere.

For a validator written by `ir` (below), what is held is the module
ata-validator/ir writes for the schema under the `Validator`'s default
options, with its errors, whichever form the build puts in the bundle: a
module with other options, a verdict alone, or a plan. They come from one
reading of the schema, so a reference it cannot follow or a keyword it reads
another way shows there. The options a call passes are not part of the
check. Until 0.16.0 a build on `ir`, the default from ata-validator 1.63.1,
held no validator at all and the step passed without a line; it reports the
number it checked.

### `ir`, a smaller compiled validator

By default on ata-validator 1.63.1 and later (`ir: false` turns it off, `ir: true`
takes it on any ata-validator that has the entry), a validator the file only
calls (`validate()`, `isValidObject()`, never handed to other code) is compiled
by `ata-validator/ir` instead. The default waits for 1.63.1 because its module
writer is the one measured here: on 1.63.0 the modules were slower than the
compiled ones on 129 of 438 SchemaStore schemas by a fifth or more; from 1.63.1
on 51, and faster on 216 (warmed, against the schemas' own samples). Its module gives the same verdicts, the same
errors with every field in the same order, rich or plain, and fills the same
defaults; the helpers it needs come from `ata-validator/kernels`, imported once
however many validators a bundle has. Options other than `richErrors`,
`useDefaults` and `assertFormat`, and schemas the IR does not cover (custom
keywords or formats, `$vocabulary`, a `$ref` into another document; on
SchemaStore 48 of the 492 schemas that have sample documents), take the path
above.

Measured with esbuild (minified, gzip level 9) on form schemas with formats,
patterns and rich errors read:

| validators in the bundle | `ir: false` | `ir`, `table: false` | `ir`, `table: 'auto'` (default) |
|---|---|---|---|
| 1 | 11.0 KB | 4.3 KB | 4.3 KB (modules) |
| 3 | 12.7 KB | 5.6 KB | 5.5 KB (plans) |
| 10 | 17.6 KB | 8.4 KB | 5.8 KB (plans) |

On the 654 SchemaStore schemas both paths compile away, one validator per
bundle, the default bundle is 0.52 of the `ir: false` one at the median (0.38
to 0.67 from the 10th to the 90th percentile) and larger on none, 14.8 MB to
8.3 MB in all.

Each module carries functions that answer a valid document without gathering
errors, which `validate()` runs first. They cost about 6% of the module and
made `validate()` on valid documents about 20% faster at the median across
SchemaStore. Where the IR declines a schema's default fill, the module
carries ata-validator's generated one rather than the shared interpreted
pass. On the one-form bundle the two paths are within 1% of each other on
valid and invalid documents and on `isValidObject()`.

Across SchemaStore's sample documents, each call on a freshly copied
document, all schemas in one process: `validate()` with the errors of an
invalid document read takes 0.64 of the `ir: false` time at the median, and
is faster on 114 of 116 schemas and slower on none. `isValidObject()` on a
valid document takes 1.03 of it at the median (0.63 to 1.94 from the 10th to
the 90th percentile); the slowest, sil-kit's participant configuration,
measured 6.3 times there and 1.9 times in a process of its own. Loaded fresh
in a new process, bundled, with its first ten calls, the default module took
0.49 of the time at the median and was faster on all 48 schemas sampled,
mostly because there is less to load. The form bundles were run on 42000
generated documents and the SchemaStore modules on their sample and mutated
documents; every error list matched the runtime's, field for field and in
order.
Needs ata-validator 1.63.0 or later; with an older one the option does
nothing.

### `table`, many forms as data

A written module is fast and costs about 400 bytes gzipped a form. With
`table: 'auto'` (the default) the build also writes each validator as a plan
for one interpreter, compares the two for the files a page loads together,
and takes the plans where that comparison says the page comes out smaller; a
schema the plans do not cover keeps its module. The threshold was set on
Vite + React builds of 1 to 10 forms, plain and rich, with and without format
checks, where it never took the plans for the larger bundle. The verdicts,
errors and defaults are the same either way, and the build log says how many
files took plans.

What loads together is read from the project's own imports: each entry of
the build and each target of a dynamic `import()` starts a load, and the
files it imports statically belong to it. A file takes plans only if every
load that holds it is smaller for them. Up to 0.16.0 the comparison was made
once over every source under the root, which put the interpreter on each
page of a site with one form a page. Measured on such sites, first load
gzipped a page: four pages built with esbuild and code splitting, 4.4 KB
before and 2.7 to 3.9 KB now; a page that only asks `isValidObject()`,
bundled alone, 4.1 KB before and 0.65 now; six forms with an email field
behind three entries and three dynamic imports in Vite, 4.9 to 5.1 KB before
and 3.9 to 4.8 now. An application that loads its forms together takes plans
as before.

Imports are resolved through relative paths, Vite's `resolve.alias`, the
`paths` of the root's `tsconfig.json` or `jsconfig.json`, and the `@/`, `~/`
and `$lib` conventions. An import the build cannot follow leaves its target
in a load of its own, which keeps modules there. The entries are read from
Vite, Rollup, Rolldown, esbuild, webpack and Rspack; where an entry is not a
file of the project, as under Next.js, every file nothing imports counts as
one, a story or a script beside the application included, and `table: true`
takes plans regardless. `sharedErrors: 'auto'` is decided over the same
loads.

In a Vite + React application with ten six-field forms reading plain errors,
the validators add 2.02 KB gzipped to the first load, against 5.35 KB as
modules; with email and uri fields among them, 2.70 KB against 8.24. Plans
check email and uri with regular expressions that give the scanners' answers
on every string tested, in a third of the bytes. On a single form the build
keeps the written module, which there is the smaller (1.41 KB). A plan is
slower per call than a module (445 against 22 ns on a valid order form), so
'auto' takes none in a build known to be for a server (Vite's ssr, esbuild's
`platform: 'node'`, webpack and Rspack by target) or under `prefer: 'speed'`.
Rollup and Rolldown do not tell a plugin the target, and there a server build
says `prefer: 'speed'`. `table: false` keeps modules everywhere, and `table: true` takes plans
wherever they cover the schema.

### `prefer`, the nodes form

With ata-validator 2.0 a validator can also go out as the nodes form of
ata-validator/ir: the schema as a line of calls to one kernel,
`ata-validator/nodes`, that the page loads once. A page of many forms then
pays for each form about what its schema weighs. The form gives each error's
`instancePath` and `message` and nothing else, so the build takes it only for
a validator whose errors the code reads through those two fields (or not at
all), only for a schema the form covers, and only where it makes the files a
page loads together smaller than what the build writes otherwise, the
kernel counted at 2,784 bytes (`ata-validator/nodes` with every check) and a
margin of 250. `verify` holds each nodes module itself against the runtime.

A nodes module checks a document more slowly than a written one,
so `prefer: 'auto'` (the default) takes it for a browser target only and a
server keeps written modules; `prefer: 'bytes'` takes it on every target,
`prefer: 'speed'` never. Because the page carries the whole kernel, a few small
forms stay on what the build wrote before: on pages of one to five sign-in,
contact, address and profile forms (esbuild, minified, gzip level 9) the build
kept its written modules or plans on every page, where the nodes form would
have been 3,092 to 3,523 bytes against 1,268 to 2,671. A server that wants the form for a whole set
of schemas, kernel written for those schemas alone, uses `ata build --mode
nodes` of ata-validator.

#### The direct form

A validator can also be written as one function for each object of the schema,
with the checks of a text, a number and a list written once and called. It
answers as the runtime does, with each error's `instancePath` and `message`; a
validator asked for its verdict alone (`isValidObject()`, or `validate()` read
through `valid`) has no error text on the page. It needs ata-validator
2.0.0-rc.4.

By default a page takes it in place of table plans, where it is both smaller and
faster. With `prefer: 'bytes'` a page also takes it in place of written modules
wherever it is smaller, which costs some time on each check. `prefer: 'speed'`
never takes it. The build compares the forms for the files a page loads
together.

Pages of one schema (esbuild, minified, gzip level 9; medians of 5 processes,
Node 24, Apple M4 Pro; a valid document):

| schema, what the page reads | before | default | `prefer: 'bytes'` |
|---|---|---|---|
| product with lists, errors | 3,904 B, 872 ns | 1,207 B, 61 ns | 1,207 B, 61 ns |
| 30 fields, errors | 1,777 B, 2,406 ns | 1,265 B, 77 ns | 1,265 B, 78 ns |
| address, errors | 1,324 B, 15 ns | 1,324 B, 15 ns | 896 B, 65 ns |
| product with lists, verdict | 945 B, 29 ns | 945 B, 29 ns | 686 B, 49 ns |

A schema the form does not cover (an `errorMessage`, a default to fill, a
`multipleOf`, a reference cycle whose errors are read) is written as before, or
under `prefer: 'bytes'` as nodes with their kernel in the file, which takes
about ten times longer.

#### The server form

`prefer: 'speed'` also writes a validator as the verdict and the error programs
the runtime generates, in a build that is not known to be for a browser. It
answers as the runtime does, every error field included, and builds the errors
of a refused document when they are first read. It needs ata-validator 2.0.0
with `serverModuleFor` in `ata-validator/build`. The checks of
`@ata-project/keywords` are written into the same walk, with a version of that
package that has `keywordPlaces`; where they cannot be (behind a `$ref`, in
`allOf`, under an object or a list that may be absent) the validator is written
as before. So is a schema the form does not cover, and one with a default to
fill.

Six schemas without keywords (esbuild, `platform: 'node'`; medians of 13 rounds
in one process, Node 24, Apple M4 Pro), `prefer: 'speed'` before the form and
with it:

| schema | valid | refused, errors not read | refused, errors read | many errors read |
|---|---|---|---|---|
| sign-in | 39 to 27 ns | 106 to 7 ns | 102 to 55 ns | 135 to 73 ns |
| user | 36 to 29 ns | 60 to 8 ns | 60 to 57 ns | 424 to 354 ns |
| order with a list | 65 to 64 ns | 107 to 7 ns | 109 to 75 ns | 960 to 401 ns |
| 20 fields | 16 to 17 ns | 104 to 16 ns | 108 to 49 ns | 964 to 384 ns |
| two references | 10 to 9 ns | 122 to 10 ns | 124 to 91 ns | 392 to 274 ns |
| unions | 7 to 7 ns | 319 to 13 ns | 321 to 304 ns | 594 to 591 ns |

The bundle takes the error pipeline in, 126 to 145 KB unminified for these
against 14 to 43, which is why it is not the default. In one bundle of 40
validators, loading went from 3.6 to 7.0 ms and the first errors of all 40 from
6.1 to 12.5 ms.

## How it works

Output goes to disk, not to virtual modules. That is what makes the plugin
identical across bundlers and what lets TypeScript see the generated
declarations without any bundler-specific type plumbing.

Schemas compile on build start. On a schema change, Vite recompiles through
its HMR hook and Webpack, Rspack, Rollup and Rolldown through `watchChange`.
esbuild has no watch hook, so under `esbuild --watch` a schema edit alone does
not trigger a rebuild; the next build start compiles it.

`.ts` schemas load through [jiti](https://github.com/unjs/jiti). A schema
module exports the schema as `default` or as a named `schema`.

A schema the standalone compiler cannot represent is reported with a warning
and skipped; the ata-validator runtime API still validates it.

## Programmatic use

```js
import { compile } from '@ata-project/unplugin'

const { files, results } = await compile({ schemas: 'schemas/**/*.json', root: process.cwd() })
```

With the `zod` or `from` option, `compile()` writes each `<module>.validators.mjs`
already compiled: every export is its schema written out as checks, and the
file imports only the small helpers those checks use, never the validator
runtime. A script has no bundler behind it to compile the file later, and a
file left as `new Validator(schema)` is small only in a build that runs this
plugin. Imported by a build that does not, each validator brings the runtime
compiler with it: on a page that uses one validator, bundled with esbuild and
no plugin, 3.9 KB gzipped compiled against 142.8 KB as `new Validator`
(ata-validator 1.63.1). A server can import the same file.

Before `compile()` writes a validators file it holds it against the library
the schemas are written in. For each export it makes documents from the schema
(valid ones, ones with one rule broken, the two sides of every bound; 50 an
export, or `verify: <number>`), gives each to zod's `safeParse` (valibot's
`safeParse`, TypeBox's `Value.Check`) and to the written validator, and
compares the two verdicts. A difference throws with the document, and the file
is not written. `result.zod.verified` holds the counts. An export whose
refinements were dropped with `dropRefinements` is not compared. The documents
come from the schema, so the check sees what the schema's own rules reach; it
is not a proof. On 17 schemas of 41 fields it added about 30 ms to a 140 ms
compile. `verify: false` skips it. It needs ata-validator 1.61.0.

`compile({ ..., check: true })` writes nothing and returns in `stale` the
files a compile would write or change, for a CI step that fails when the
generated files were not regenerated:

```js
const { stale } = await compile({ zod: ['src/events/*.schema.ts'], check: true })
if (stale.length) { console.error('run the compile script:', stale); process.exit(1) }
```

Where there are many validators, `compile()` writes them as plans for one small
interpreter instead of as checks written out one by one, when that makes the
smaller bundle: it weighs all its files together, as the plugin does for an
application, and chooses plans when they save more than the interpreter costs.
Seven flat event schemas in one entry, bundled with esbuild and no plugin, come
to 2.8 KB gzipped as plans (12 KB before compression) against 10.5 KB as
written checks (139 KB). A plan is slower to run than written checks: on an
event of 44 optional fields a valid document takes about 1.0 µs against 0.6,
and a rejected one with its errors read 1.4 µs against 0.1. `table: false`
keeps written checks, `table: true` takes plans whatever the sizes; the result
of `compile()` says which was chosen (`table`).

`compiled: false` keeps the `new Validator(schema)` form, for a project whose
bundler runs the plugin and should make the choices it makes for a whole
application (shared errors, table plans). The plugin itself, inside a bundler,
writes that form and compiles it in the same build. A file the build cannot
compile whole is written in that form too, with a warning that says why.

## Tests

`npm test` compiles the same entry with Vite, Webpack, Rollup, Rolldown,
esbuild and Rspack, imports each bundle and runs the validator it contains. The
compileAway tests build a second entry with all six, check that neither the
runtime compiler nor the interpreter is in the output, and compare every answer
with `new Validator`; the decline rules are tested on their own.
The Bun target's end-to-end tests build an executable with `Bun.build({
compile: { aot: true } })` and run only when `BUN_AOT` names a Bun that has
`--aot`; the transform's output is checked without it.
The 2.0 core tests (test/feature-core.test.js) run only when `ATA_V2_TEST`
names an ata-validator checkout with `./v2/plugin-core`, which is not
published yet; they copy it into each fixture's `node_modules`, and skip
where that checkout has the 2.0 browser entry, which takes those files. The
browser entry tests (test/web-entry.test.js) run against the ata-validator
installed beside the plugin where it has `lib/core/entry.mjs`, and add a
sample of the suite's schemas when `ATA_V2_TEST` is set.

## Package name

The package is `@ata-project/unplugin`; the plugin registers itself in the
bundler as `unplugin-ata`, which is the name in log lines and in
`plugin.name`. The unscoped name is not available on npm.

## Relation to ata-vite

`ata-vite` is this plugin's Vite entry with the old name. It keeps working;
new projects can use either.

## License

MIT
