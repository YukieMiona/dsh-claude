import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    // From DSH 0.2.3-alpha.3 the package root of the primitives is an empty
    // Host entry; the components are the `/client` subpath, whose built file
    // only loads through the browser's module loader. In the page the Host
    // supplies the module under the root id, so the plugin keeps importing the
    // root; tests read the same components from the package source.
    alias: [{
      find: /^@deepseek-ai\/dsh-client-ui-primitives$/,
      replacement: fileURLToPath(new URL('./node_modules/@deepseek-ai/dsh-client-ui-primitives/src/client/index.ts', import.meta.url)),
    }],
  },
  test: {
    environment: 'node',
    // A shell exporting NODE_ENV=production loads React's production build,
    // which has no act(); tests always run against the development build.
    env: { NODE_ENV: 'test' },
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    // Empty HOME and no ANTHROPIC_* for every worker: see test/setup-env.ts.
    globalSetup: ['test/setup-env.ts'],
    server: {
      deps: {
        inline: ['@deepseek-ai/dsh-client-ui-primitives'],
      },
    },
    coverage: { enabled: false },
  },
})
