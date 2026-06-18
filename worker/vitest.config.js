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
        bindings: {
          TEST_MIGRATIONS: migrations,
          VAPID_PUBLIC_KEY: 'BTest_public_key_placeholder',
          VAPID_PRIVATE_KEY: '{"kty":"EC","crv":"P-256","d":"test","x":"test","y":"test"}',
          VAPID_SUBJECT: 'mailto:test@example.com'
        }
      }
    })],
    test: {
      setupFiles: ['./test/apply-migrations.js']
    }
  }
})
