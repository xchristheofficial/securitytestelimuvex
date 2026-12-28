import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'], globalSetup: ['test/global-setup.ts'], testTimeout: 30_000, hookTimeout: 60_000, maxWorkers: 2,
    env: { PG_DEV_DATABASE: 'elimuvex_test', RATE_LIMIT: 'off', ALLOW_SCHOOL_SIGNUP: 'true', STORAGE_DIR: join(tmpdir(), 'elimuvex-test-files'), WEB_DIR: join(tmpdir(), 'no-web') },
  },
});
