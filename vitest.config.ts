import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['test/**/*.test.ts', 'vendor/shufersal-cart/test/**/*.test.ts'] },
});
