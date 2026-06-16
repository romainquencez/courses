import { defineConfig } from 'vitest/config'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers'
import { fileURLToPath } from 'node:url'

export default defineConfig(async () => {
  const migrationsPath = fileURLToPath(new URL('./migrations', import.meta.url))
  const migrations = await readD1Migrations(migrationsPath)

  return {
    plugins: [cloudflareTest({
      // main permet au pool de résoudre la classe ListHub exportée par l'entrée.
      main: './src/index.js',
      miniflare: {
        compatibilityDate: '2026-06-01',
        d1Databases: ['DB'],
        durableObjects: { LIST_HUB: 'ListHub' },
        bindings: { TEST_MIGRATIONS: migrations }
      }
    })],
    test: {
      setupFiles: ['./test/apply-migrations.js']
    }
  }
})
