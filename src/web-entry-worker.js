// The thread behind src/web-entry.js needs(): asks featuresFor() of the
// ata-validator copy a file resolves (its `ata-validator/features` export)
// which pieces a schema needs on that copy's 2.0 browser and worker entry.
//
// featuresFor() keeps no registration between questions, so one thread
// answers every question of a copy. A thread of its own so that IDNA2008,
// which ata-validator registers on globalThis, is never loaded into the
// build's process.
//
// The answer is the list featuresFor() returns, or its error's message as
// it is: the build shows that message to the user and never reads it.
import { parentPort, workerData } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'

const { index, port } = workerData
const api = import(pathToFileURL(index).href).then((m) => (typeof m.featuresFor === 'function' ? m.featuresFor : null))

async function needs({ schema, options, formats, docs }) {
  const featuresFor = await api
  if (featuresFor === null) return { refused: 'ata-validator/features of this copy has no featuresFor()' }
  // A check of the caller's for a format, as a stand-in: the function itself
  // does not cross into this thread.
  let o = options ? { ...options } : undefined
  if (formats.length) {
    const own = {}
    for (const n of formats) own[n] = () => true
    o = { ...(o || {}), formats: own }
  }
  const names = featuresFor(schema, o, docs)
  if (!Array.isArray(names) || !names.every((n) => typeof n === 'string')) return { refused: 'featuresFor() gave no list of names' }
  return { names: [...names].sort() }
}

parentPort.on('message', async ({ flag, question }) => {
  let answer
  try { answer = await needs(question) } catch (e) { answer = { refused: String(e && e.message) } }
  port.postMessage({ answer })
  Atomics.store(flag, 0, 1)
  Atomics.notify(flag, 0)
})
