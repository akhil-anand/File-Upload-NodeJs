import { readFileSync, writeFileSync } from 'node:fs'

const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
const source = read('BACKEND_FLOW.md')
const readme = read('README.md')
const diagrams = [...source.matchAll(/^## (.+)\n\n(```mermaid\n[\s\S]*?^```$)/gm)]
if (!diagrams.length) throw new Error('No Mermaid diagrams found in BACKEND_FLOW.md')

const start = '<!-- BACKEND_FLOW:START -->'
const end = '<!-- BACKEND_FLOW:END -->'
const first = readme.indexOf(start)
const last = readme.indexOf(end)
if (first < 0 || last < first) throw new Error('Missing or misplaced README markers')

const body = diagrams.map(([, title, diagram]) => '### ' + title + '\n\n' + diagram).join('\n\n')
const updated = readme.slice(0, first + start.length) + '\n\n' + body + '\n\n' + readme.slice(last)
if (updated !== readme) {
  if (process.argv.includes('--check'))
    throw new Error('Run npm run docs:generate to refresh README.md')
  writeFileSync('README.md', updated)
}
