import type { UnpluginInstance } from 'unplugin'

export interface Options {
  /** Glob or globs, relative to the project root. Default: `**​/*.schema.json`. */
  schemas?: string | string[]
  /** Where generated files go. Default: next to each schema. */
  outDir?: string | null
  /** Module format of the generated validator. Default: `'esm'`. */
  format?: 'esm' | 'cjs'
  /** Emit the smaller abort-early validator. Default: `false`. */
  abortEarly?: boolean
  /** Emit a `.d.ts` next to each validator. Default: `true`. */
  types?: boolean
  /** Type name for schemas without `title` or `$id`. */
  nameFromFile?: (file: string) => string
  /**
   * Project root the globs resolve from. Read from the bundler when it has
   * one (Vite's root, Webpack's and Rspack's `context`, esbuild's
   * `absWorkingDir`); Rollup has none, so pass it there.
   */
  root?: string
  /** Aliases for imports inside `.ts` schema files. Vite's `resolve.alias` is picked up. */
  alias?: Record<string, string>
  /**
   * Replace `new Validator(schema)` with a validator compiled at build time
   * wherever the schema can be read without running code and the instance is
   * only used through validate(), isValidObject(), validateJSON() and
   * isValidJSON(), so the runtime compiler stays out of the bundle. Results are
   * the ones the runtime gives. Needs ata-validator 1.35.0 or later.
   * Default: `true`; `false` turns it off.
   */
  compileAway?: boolean
  /**
   * At the end of the build, log how many validators compileAway compiled at
   * build time and every `new Validator(...)` it kept on the runtime, with the
   * file, the line and the reason. Default: `true`; `false` turns it off.
   */
  report?: boolean
  /**
   * Packages, besides the ones the plugin knows, whose imported functions take
   * a validator and read only its `~standard`. A validator handed only to those
   * takes the wrapper that carries `~standard` alone.
   */
  standardConsumers?: string[]
  /**
   * Compile a validator that is only called (`validate()`, `isValidObject()`)
   * with ata-validator/ir instead: same verdicts, errors and defaults, a
   * smaller module, and helpers shared across a bundle through
   * ata-validator/kernels. A schema or option the IR does not cover keeps the
   * existing path. Needs ata-validator 1.63.0 or later;
   * with an older one it does nothing. `false` keeps the existing path.
   * @default true
   */
  ir?: boolean
  /**
   * Validators the IR compiles go out as plans for one shared table
   * interpreter (ata-validator/kernels) instead of code, where that makes the
   * bundle smaller: with 'auto' (the default) the build compares the two for
   * the whole application and takes plans only when they are smaller, which
   * on form schemas is from three or four forms on. A plan is many times slower
   * per call than code, so 'auto' takes none in a build known to be for a server
   * or under `prefer: 'speed'`. `true` always, `false`
   * never. Verdicts and errors are the same either way.
   */
  table?: boolean | 'auto'
  /**
   * Bytes or speed. A validator whose errors the code reads only through
   * `instancePath` and `message` (or not at all) can go out as the nodes form
   * of ata-validator/ir: a line of calls to one kernel the page loads once,
   * which keeps a page of many schemas small and checks a document more
   * slowly than a written module. 'auto' (the default) takes it for a
   * browser target only, and only for the files a page loads together where
   * it makes them smaller than what the build writes otherwise; a server
   * target keeps written modules. 'bytes' takes it on every target where it
   * is smaller, 'speed' never. Needs an ata-validator with `nodeModule`
   * (2.0.0); an older one keeps what it had.
   * @default 'auto'
   */
  prefer?: 'auto' | 'bytes' | 'speed'
  /**
   * A written module checks `email`, `uri` and `uri-reference` with
   * ata-validator's smaller regular expressions: the same answers as its
   * scanners, fewer bytes, tens of nanoseconds slower a check. 'auto' (the
   * default) takes them where the build knows the code goes to a browser
   * (webpack and Rspack by target, Vite outside an ssr build, esbuild by
   * platform, Turbopack by the loader's target). `true` always, `false`
   * never. Needs ata-validator 1.64.0; an older one keeps the scanners.
   */
  smallFormats?: boolean | 'auto'
  /**
   * With an ata-validator whose root import resolves, for a browser, to its
   * 2.0 browser entry, every validator a file leaves on the runtime whose
   * schema, options and addSchema() documents the build can read is asked of
   * that entry what pieces it needs, and the file gets their imports and one
   * Validator.use(). In every build not known to be for Node. An
   * ata-validator whose root is still the 1.x entry is left as it is.
   * `false` registers nothing.
   * @default true
   */
  features?: boolean
  /**
   * `zodResolver(schema)` from @hookform/resolvers/zod is compiled away where
   * the schema is written in the file from parts the build carries, and zod
   * leaves that page's bundle; the written resolver is held to zod at build
   * time before the call is replaced. `false` leaves every such call as
   * written. Default true.
   */
  zodResolver?: boolean
  /**
   * `schema.safeParse(value)` on a zod 4 schema is answered by a check
   * compiled at build time, and zod leaves that file's bundle, where every
   * use of the schema in the file is such a call and what it returns is read
   * only through `success`, `data`, the `code`, `path` and `message` of
   * each of `error.issues`, and `error.flatten()`. The compiled schema is held to zod's own
   * safeParse at build time before anything is replaced. In a Next.js
   * production build `schema.parse(value)` on an enum or a literal is compiled
   * for a page as well, and throws an error that reads as zod's. `false` leaves
   * every schema as written. Default true.
   */
  zodSafeParse?: boolean
  /**
   * A `zodResolver` or `safeParse` call in a file built for a browser is
   * left as written where zod stays on the page through a module the file
   * still imports (an env module, a registry of components, a module of
   * schemas and constants): the compiled check would be added to zod, not
   * put in its place. The report names the module. `true` compiles every
   * call the build can read, whatever else the page loads. Default false.
   */
  zodAlways?: boolean
  /**
   * Files whose `zodResolver`, `safeParse` and `parse` calls are left as
   * written, by path or glob from the project's root: `'app/signup/form.tsx'`,
   * `['app/admin/**']`. zod stays on the pages those files are on, so the
   * other calls of such a page are left as written too, unless `zodAlways` is
   * set.
   */
  zodSkip?: string | string[]
  /**
   * Mark a top-level constant that only builds a zod schema as free of side
   * effects, so a page that reads another export of its module does not load
   * zod for a schema nothing reads. Not done in a build for a server.
   * Default true.
   */
  zodPure?: boolean
  /**
   * In a build for a page, compile the `client` and `shared` fields of
   * `createEnv` from `@t3-oss/env-core`, `-nextjs` or `-nuxt` (0.13 or later)
   * and leave its `server` schemas out, so the env module does not keep zod
   * on every page. By default under Vite's client build and a webpack or
   * Rspack compiler for the web that is not Next's for the edge. `true` also
   * does it under esbuild, Rollup and Rolldown, `false` never. Under
   * Turbopack it needs `withAta` and Next.js 16.
   */
  zodEnv?: boolean
  /**
   * A folder the build writes to, from the project's root, which is not read
   * as source. Bundlers and `withAta` (Next's `distDir`) say it themselves.
   */
  outDir?: string
  /**
   * OpenAPI documents (3.0 or 3.1; JSON, or YAML with the `yaml` package) to
   * write request body validators for: `openapi.json` gives
   * `openapi.validators.mjs` and `.d.mts` beside it, one `<operation>Body`
   * validator per operation with a JSON body. The module is plain source a
   * server can import as it is; a page's build compiles each validator.
   */
  openapi?: string | { file: string; validatorOptions?: { richErrors?: boolean; useDefaults?: boolean; assertFormat?: boolean } } | Array<string | { file: string; validatorOptions?: { richErrors?: boolean; useDefaults?: boolean; assertFormat?: boolean } }>
  /**
   * Modules exporting zod 4 schemas, by glob: `'src/events/*.ts'` writes
   * `src/events/widget.validators.mjs` and `.d.mts` beside each, one
   * `{ validate, isValidObject }` per exported schema, converted with
   * `z.toJSONSchema(schema, { io: 'input' })` so an unknown key passes as it
   * passes `z.object`. A schema with a refine, transform, pipe or preprocess
   * fails the build by export and path, since the conversion would drop it
   * silently; `dropRefinements: true` takes them out knowingly.
   */
  zod?: string | string[] | { files: string | string[]; dropRefinements?: boolean; validatorOptions?: { richErrors?: boolean; useDefaults?: boolean } } | Array<string | { files: string | string[]; dropRefinements?: boolean; validatorOptions?: { richErrors?: boolean; useDefaults?: boolean } }>
  /**
   * Like `zod`, for modules exporting zod, valibot or TypeBox schemas, each
   * export by its own library: `'src/schemas/*.ts'`. valibot converts with
   * `@valibot/to-json-schema` (input mode), a TypeBox schema is JSON Schema as
   * written; a check, transform, registered format, custom kind or a
   * reference out of the document that a page cannot carry fails the build
   * by export and path.
   */
  from?: string | string[] | { files: string | string[]; dropRefinements?: boolean; validatorOptions?: { richErrors?: boolean; useDefaults?: boolean } } | Array<string | { files: string | string[]; dropRefinements?: boolean; validatorOptions?: { richErrors?: boolean; useDefaults?: boolean } }>
  /**
   * Under `Bun.build({ compile: { aot: true } })`, write a `.bun.ts` beside
   * each module compiled from the `schemas` globs: the schema as a TypeScript
   * type, the module's functions with the type on them, and a typed
   * `parse(text)`; an import of the module goes there in that build. Every
   * check is the module's. Taken from the build's `compile.aot` by default;
   * `true` writes it without the flag, `false` never. Needs ata-validator 1.61.0.
   */
  bunTarget?: boolean
  /**
   * At the end of the build, hold every validator compiled away against the
   * runtime on documents made from its schema (as `ata verify` does), and fail
   * the build on a disagreement. `'ci'` (the default) runs it where the CI
   * environment variable is set; `true` everywhere, a number that many
   * documents a schema (50 for `true`), `false` never. Needs ata-validator
   * 1.61.0; with an older one the default does nothing.
   */
  verify?: boolean | number | 'ci'
  /**
   * Where a replaced validator's error detail comes from. `'auto'` (default)
   * scans the project's sources at build start and writes modules compact
   * (their verdict and schema, with errors from `ata-validator/error-runtime`,
   * held once by the bundle) when all of them together save more than the
   * runtime adds; `true` writes every module that can be compact; `false`
   * never.
   * Needs ata-validator 1.50.0.
   */
  sharedErrors?: 'auto' | boolean
  /**
   * Which error fields a compiled validator carries. A validator made
   * without options gives rich errors. With `'auto'` (the default) the build
   * follows each `validate()` result through the file, and where every error
   * is read only through `keyword`, `instancePath`, `schemaPath`, `params`
   * and `message` it writes the validator as if it had been given
   * `richErrors: false`: those five fields hold the same values in the same
   * order, and the rich pipeline leaves the bundle. An error, the list or the
   * result that reaches code the build does not follow keeps the rich
   * errors, as does a validator whose options name `richErrors`. `'all'`
   * keeps rich errors everywhere.
   */
  errorFields?: 'auto' | 'all'
}

export interface CompileResult {
  files: string[]
  results: Array<{ changed: boolean; typeName: string | null; paths: { dir: string; mjs: string; dts: string } | null }>
}

/** Compile once, outside any bundler. */
/**
 * `compiled` (default true): with `zod` or `from`, write each validators file
 * already compiled, so that a build without the plugin carries no validator
 * runtime. `false` keeps the `new Validator(schema)` form for a bundler that
 * runs the plugin.
 *
 * `verify` (default true, with `zod` or `from`): before a validators file is
 * written, each export is held against the library its schema is written in,
 * on documents made from the schema (50 an export, or the number given), and
 * a difference in verdict throws and leaves the file unwritten. `false` skips
 * the check. Needs ata-validator 1.61.0.
 *
 * `check: true`: write nothing, and return in `stale` the files a compile
 * would write or change.
 */
export function compile(options?: Omit<Options, 'verify'> & { compiled?: boolean; verify?: boolean | number; check?: boolean }): Promise<CompileResult & { table: boolean; stale: string[] }>

declare const unplugin: UnpluginInstance<Options | undefined, boolean>
export default unplugin
