import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

const scopedSrcAliasPlugin = (): Plugin => {
  return {
    enforce: 'pre',
    name: 'scoped-src-alias',
    resolveId(source, importer) {
      const isSrcImport = source === '#src' || source.startsWith('#src/')
      const isFromNodeModules = importer?.includes('node_modules') ?? false

      if (!isSrcImport || isFromNodeModules) {
        return null
      }

      return this.resolve(source.replace(/^#src/, resolve('src')), importer, { skipSelf: true })
    },
  }
}

const sqlWasmAssetPlugin = (): Plugin => {
  return {
    generateBundle() {
      this.emitFile({
        fileName: 'sql-wasm.wasm',
        name: 'sql-wasm.wasm',
        source: readFileSync(resolve('node_modules/sql.js/dist/sql-wasm.wasm')),
        type: 'asset',
      })
    },
    name: 'usage-pulse:sql-wasm-asset',
  }
}

const stubMissingOptionalPeerDependencyPlugin = (): Plugin => {
  return {
    enforce: 'pre',
    load(id) {
      if (!id.startsWith('__vite-optional-peer-dep')) {
        return null
      }

      return 'export default {}'
    },
    name: 'usage-pulse:stub-missing-optional-peer-dependency',
  }
}

const processEnvDefine = (envName: string): Record<string, string> => {
  return { [`process.env.${envName}`]: '"true"' }
}

export default defineConfig({
  main: {
    build: {
      externalizeDeps: false,
      rollupOptions: { external: ['sql.js'] },
    },
    define: {
      ...processEnvDefine('WS_NO_BUFFER_UTIL'),
      ...processEnvDefine('WS_NO_UTF_8_VALIDATE'),
    },
    plugins: [scopedSrcAliasPlugin(), sqlWasmAssetPlugin(), stubMissingOptionalPeerDependencyPlugin()],
  },
  preload: {
    build: { externalizeDeps: false },
    plugins: [scopedSrcAliasPlugin()],
  },
  renderer: {
    plugins: [react(), scopedSrcAliasPlugin()],
    resolve: {
      alias: [{ find: '#resource', replacement: resolve('resource') }],
    },
  },
})
