#!/usr/bin/env node
// npx @ata-project/unplugin scan [directory] [--json]
// npx @ata-project/unplugin try [directory] [--json] [--keep] [-- build command]
import { statSync } from 'node:fs'

const USAGE = 'Usage: unplugin-ata scan [directory] [--json]\n       unplugin-ata try [directory] [--json] [--keep] [-- build command]'
const all = process.argv.slice(2)
const split = all.indexOf('--')
const args = split < 0 ? all : all.slice(0, split)
const help = args.includes('--help') || args.includes('-h')
const name = args[0]
if ((name !== 'scan' && name !== 'try') || help) {
  console.log(USAGE + `

scan  Reads a project and says which zodResolver and Validator calls the build
      would compile away, and for the others, why not. Nothing is written.
try   Builds a Next.js application that uses withAta twice, without the plugin
      and with it, and says what each page loads in both. The builds go to a
      folder of their own under .next, removed at the end unless --keep.`)
  process.exit(help ? 0 : 1)
}
// Before anything is loaded: both run files of the project, and an argument
// passed over would run them in place of what was asked for.
const refuse = (what) => { console.error(`unplugin-ata: ${what}\n${USAGE}`); process.exit(1) }
const flags = name === 'try' ? ['--json', '--keep'] : ['--json']
const rest = args.slice(1)
const flag = rest.find((a) => a.startsWith('-') && !flags.includes(a))
if (flag !== undefined) refuse(`unknown option ${flag}`)
const [dir = '.', more] = rest.filter((a) => !flags.includes(a))
if (more !== undefined) refuse(`one directory at a time, and ${more} is a second one`)
if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) refuse(`${dir} is not a directory`)
const command = split < 0 ? undefined : all.slice(split + 1).join(' ')
if (command !== undefined && name === 'scan') refuse('scan runs no build command')
if (command === '') refuse('no build command after --')
const json = rest.includes('--json')

const { scanProject, render } = await import('./scan.js')
if (name === 'scan') {
  const r = await scanProject(dir)
  console.log(json ? JSON.stringify(r, null, 2) : render(r))
} else {
  const { tryProject, render: show } = await import('./try.js')
  const r = await tryProject(dir, { command, keep: rest.includes('--keep'), log: (m) => console.error(m) })
  if (!r.result) { console.error(`unplugin-ata: ${r.refused || r.error}`); process.exit(1) }
  // What is left to zod is the scan's to say; a scan that fails takes no figure back.
  const scan = await scanProject(dir).catch(() => null)
  console.log(json ? JSON.stringify({ ...r.result, kept: scan && [...scan.zod.kept, ...scan.parse.kept] }, null, 2) : '\n' + show(r.result, scan))
}
