import { defineConfig } from 'vitest/config'
import { cloudflareTest, cloudflarePool, readD1Migrations } from '@cloudflare/vitest-pool-workers'
import { fileURLToPath } from 'node:url'

export default defineConfig(async () => {
  const migrationsPath = fileURLToPath(new URL('./migrations', import.meta.url))
  const migrations = await readD1Migrations(migrationsPath)

  return {
    plugins: [cloudflareTest({
      miniflare: {
        compatibilityDate: '2026-06-01',
        d1Databases: ['DB'],
        bindings: { TEST_MIGRATIONS: migrations }
      }
    })],
    test: {
      setupFiles: ['./test/apply-migrations.js'],
      pool: cloudflarePool({
        miniflare: {
          compatibilityDate: '2026-06-01',
          d1Databases: ['DB'],
          bindings: { TEST_MIGRATIONS: migrations }
        }
      })
    }
  }
})
