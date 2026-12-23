#!/usr/bin/env node
// npx @ata-project/unplugin scan [directory] [--json]
import { statSync } from 'node:fs'

const USAGE = 'Usage: unplugin-ata scan [directory] [--json]'
const args = process.argv.slice(2)
const help = args.includes('--help') || args.includes('-h')
if (args[0] !== 'scan' || help) {
  console.log(USAGE + '\n\nReads a project and says which zodResolver and Validator calls the build\nwould compile away, and for the others, why not. Nothing is written.')
  process.exit(help ? 0 : 1)
}
// Before the scan is loaded: a scan runs files of the project, and an argument
// passed over would run them in place of what was asked for.
const refuse = (what) => { console.error(`unplugin-ata: ${what}\n${USAGE}`); process.exit(1) }
const rest = args.slice(1)
const flag = rest.find((a) => a.startsWith('-') && a !== '--json')
if (flag !== undefined) refuse(`unknown option ${flag}`)
const [dir = '.', more] = rest.filter((a) => a !== '--json')
if (more !== undefined) refuse(`one directory at a time, and ${more} is a second one`)
if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) refuse(`${dir} is not a directory`)

const { scanProject, render } = await import('./scan.js')
const r = await scanProject(dir)
console.log(rest.includes('--json') ? JSON.stringify(r, null, 2) : render(r))
