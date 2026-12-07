// Builds the emulator rule file from the repo's firestore.rules with the owner literal swapped for a SYNTHETIC uid.
// Never prints the original literal. Output: <outDir>/current.rules (gitignored).
const fs = require('fs'), path = require('path')
const [src, outDir] = process.argv.slice(2)
fs.mkdirSync(outDir, { recursive: true })
const text = fs.readFileSync(src, 'utf8')
const re = /function owner\(\) \{ return '([^']+)'; \}/
if (!re.test(text)) { console.error('owner() literal not found'); process.exit(1) }
const current = text.replace(re, "function owner() { return 'synthetic-owner-uid'; }")
if (!/function currentGen\(userId\)/.test(current) || !/match \/users\/\{userId\}\/meta\/\{docId\}/.test(current)) { console.error('server-reset rules not found in ' + src); process.exit(1) }
fs.writeFileSync(path.join(outDir, 'current.rules'), current)
console.log('rules written (owner literal replaced with synthetic uid)')
