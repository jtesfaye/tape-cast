// Builds main + preload with esbuild (bundled with Vite) and the renderer with Vite.
import { build as esbuild } from 'esbuild'
import { build as viteBuild } from 'vite'

export async function buildElectron() {
  const common = {
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    // node-pty is a native addon; bundling it breaks the .node load. Electron loads it from node_modules.
    external: ['electron', 'node-pty'],
    sourcemap: true,
    logLevel: 'info'
  }
  await esbuild({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main/main.cjs' })
  await esbuild({ ...common, entryPoints: ['src/preload/index.ts'], outfile: 'dist/preload/index.cjs' })
}

export async function buildAll() {
  await buildElectron()
  await viteBuild()
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await buildAll()
}
