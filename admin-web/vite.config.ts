/// <reference types="vitest/config" />
import path from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import { playwright } from '@vitest/browser-playwright'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
    }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    silent: 'passed-only',
    unstubEnvs: true,
    setupFiles: ['./src/test-utils/setup.ts'],
    browser: {
      enabled: true,
      // 无外网下载 Playwright 浏览器时，可用本机已装浏览器跑测试：
      // VITEST_BROWSER_CHANNEL=msedge pnpm test
      provider: playwright(
        process.env.VITEST_BROWSER_CHANNEL
          ? { launchOptions: { channel: process.env.VITEST_BROWSER_CHANNEL } }
          : undefined
      ),
      instances: [{ browser: 'chromium' }],
      // 桌面端管理后台：固定视口，避免 md:/lg: 断点相关的可见性抖动
      viewport: { width: 1280, height: 800 },
    },
    coverage: {
      // include: ['src/**/*.{js,jsx,ts,tsx}'], // Uncomment to expand the report to all src/**/* so untested modules appear as 0% coverage.
      exclude: [
        'src/components/ui/**',
        'src/assets/**',
        'src/tanstack-table.d.ts',
        'src/routeTree.gen.ts',
        'src/test-utils/**',
        'src/routes/**',
      ],
    },
  },
})
