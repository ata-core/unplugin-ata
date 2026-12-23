import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// Whether `file` finds an ata-validator of its own.
export function findsAta(file) {
  try { createRequire(file).resolve('ata-validator/package.json'); return true } catch { return false }
}

// How a file names what the build imports into it. A linked package of the
// repository may use zod and not depend on ata-validator, and then finds
// none: with pnpm a package sees its own dependencies alone, and the build
// stopped at the import. There the plugin's copy is named by its path.
export function ataSpecifier(spec, file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || findsAta(file) || !fs.existsSync(file)) return spec
  let at
  try { at = fileURLToPath(import.meta.resolve(spec)) } catch { return spec }
  const rel = path.relative(path.dirname(file), at).split(path.sep).join('/')
  // Another drive has no relative path.
  return path.isAbsolute(rel) ? spec : rel[0] === '.' ? rel : './' + rel
}
