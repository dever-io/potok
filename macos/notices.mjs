import { readFileSync, readdirSync } from 'node:fs'
const dependencies = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages
for (const [path, pkg] of Object.entries(dependencies)) {
  if (!path || pkg.dev) continue
  console.log(path.split('node_modules/').pop(), pkg.version, pkg.license)
  for (const file of readdirSync(path).filter((f) => /^(LICEN[SC]E|COPYING|NOTICE)(\..+)?$/i.test(f))) {
    console.log(readFileSync(path + '/' + file, 'utf8'))
  }
}
