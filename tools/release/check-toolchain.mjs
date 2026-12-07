// Release gate: the tools that RUN are the pinned ones (SC-R1 residual, L-SC-R1-03). It says nothing about dependencies.
//   node tools/release/check-toolchain.mjs    exit 0 = PASS, 1 = FAIL
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const PINNED = Object.freeze({ npm: '11.19.1', java: '21', firebase: '15.22.4' }) // Node: .nvmrc
export function toolchainProblems({ node, npm, java, firebase, nvmrc, engines }) {
  const out = []
  const want = String(nvmrc || '').trim()
  if (!/^\d+\.\d+\.\d+$/.test(want)) out.push('.nvmrc (nvmrc) does not name one Node version')
  else if (node !== `v${want}`) out.push(`node ${node} runs, .nvmrc pins ${want}`)
  if (!engines) out.push('engines.node is not set')
  if (npm !== PINNED.npm) out.push(`npm ${npm} runs, ${PINNED.npm} is pinned`)
  if (java !== PINNED.java) out.push(`java ${java} runs, ${PINNED.java} is pinned`)
  if (firebase !== PINNED.firebase) out.push(`firebase-tools ${firebase} runs, ${PINNED.firebase} is pinned`)
  return out
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const run = (c) => { try { return execSync(c, { stdio: ['ignore', 'pipe', 'pipe'], shell: true }).toString().trim() } catch { return null } }
  const j = run('java -version 2>&1') || ''
  const problems = toolchainProblems({
    node: process.version, npm: run('npm -v'), java: (j.match(/version "(\d+)/) || [])[1] || null, firebase: run('firebase --version'),
    nvmrc: fs.existsSync('.nvmrc') ? fs.readFileSync('.nvmrc', 'utf8') : '', engines: (JSON.parse(fs.readFileSync('package.json', 'utf8')).engines || {}).node,
  })
  for (const p of problems) console.log(`FAIL  ${p}`)
  console.log(problems.length ? `TOOLCHAIN: FAIL (${problems.length})` : 'TOOLCHAIN: PASS')
  process.exitCode = problems.length ? 1 : 0
}
