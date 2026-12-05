import { randomUUID } from 'node:crypto';
import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { VitePWA } from 'vite-plugin-pwa';
import { publicConfiguration } from './scripts/config.mjs';

export default defineConfig(({ mode }) => {
  // Validate configuration before Vite exposes any VITE_ variables to the client.
  publicConfiguration(loadEnv(mode, process.cwd(), ''));
  return {
    define: { __PWA_VERSION__: JSON.stringify(`0.14.0+${Date.now().toString(36)}${randomUUID().slice(0, 4)}`) },
    plugins: [vue(), VitePWA({
      strategies: 'injectManifest', srcDir: 'src', filename: 'sw.ts',
      registerType: 'prompt', injectRegister: false,
      includeAssets: ['icon.svg', 'icons/*.png'],
      manifest: {
        id: '/', name: 'NextTime 验证版', short_name: 'NextTime', lang: 'zh-CN',
        start_url: '/validation', scope: '/', display: 'standalone',
        background_color: '#f5f2eb', theme_color: '#f5f2eb',
        description: 'NextTime PWA 技术验证',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,png,jpg,svg,webmanifest}'],
        globIgnores: ['cloudkit-redirect-callback.html', 'mapkit-diagnostics.html', 'assets/mapkit-diagnostics-*', 'amap-test.html', 'assets/amap-test-*'],
      },
    }), {
      name: 'product-manifest-entry',
      enforce: 'post',
      transformIndexHtml: {
        order: 'post',
        handler: (html, { path }) => ['/index.html', '/memories.html', '/mapkit-diagnostics.html', '/amap-test.html'].includes(path)
          ? html.replace(/<link rel="manifest" href="\/manifest\.webmanifest">/, '')
          : html,
      },
    }],
    build: { target: 'es2022', sourcemap: false, rollupOptions: { input: { main: 'index.html', memories: 'memories.html', validation: 'validation.html', 'amap-test': 'amap-test.html' } } },
  };
});
