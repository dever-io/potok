import { build } from 'esbuild'
import { mkdir, writeFile } from 'node:fs/promises'

// MCP clients display a self-contained document. No external scripts, credentials or asset URLs.
const bundle = await build({
  entryPoints: ['src/mcpView.tsx'],
  outfile: 'dist/chat.js',
  bundle: true,
  write: false,
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  jsx: 'automatic',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
})
const content = (ext) => bundle.outputFiles.find((file) => file.path.endsWith(ext)).text
const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Flockwork</title><style>body{margin:0;font-family:sans-serif}*{box-sizing:border-box}${content('.css')}</style></head><body><div id="app"></div><script>${content('.js').replace(/<\/script/gi, '<\\/script')}</script></body></html>`
await mkdir('dist', { recursive: true })
await writeFile('dist/flockwork-tasks.html', html)
