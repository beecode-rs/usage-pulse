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

// sql.js undefines `module` inside its Emscripten glue on purpose, so that emcc's CommonJS
// re-export (`typeof module !== 'undefined' && (module.exports = Module)`) is skipped when
// loaded through require(). Rollup's CommonJS wrapper treats `module` as its own parameter,
// folds that guard to `true` and the re-export then throws at runtime. Drop the re-export.
const sqlJsBundleCompatPlugin = (): Plugin => {
  const reExportGuard = 'typeof module!=="undefined"&&(module.exports='

  return {
    enforce: 'pre',
    name: 'usage-pulse:sql-js-bundle-compat',
    transform(code, id) {
      if (!id.replaceAll('\\', '/').endsWith('sql.js/dist/sql-wasm.js')) {
        return null
      }

      if (!code.includes(reExportGuard)) {
        throw new Error(`sql.js glue changed: expected "${reExportGuard}" in ${id}`)
      }

      return { code: code.replace(reExportGuard, 'false&&('), map: null }
    },
  }
}

const processEnvDefine = (envName: string): Record<string, string> => {
  return { [`process.env.${envName}`]: '"true"' }
}

export default defineConfig({
  main: {
    build: { externalizeDeps: false },
    define: {
      ...processEnvDefine('WS_NO_BUFFER_UTIL'),
      ...processEnvDefine('WS_NO_UTF_8_VALIDATE'),
    },
    plugins: [
      scopedSrcAliasPlugin(),
      sqlWasmAssetPlugin(),
      stubMissingOptionalPeerDependencyPlugin(),
      sqlJsBundleCompatPlugin(),
    ],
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
