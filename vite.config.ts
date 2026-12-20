import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    target: ['es2017', 'chrome61'],
    cssTarget: 'chrome61',
    lib: { entry: 'index.tsx', formats: ['iife'], name: 'KitchenMaster', fileName: () => 'app.js', cssFileName: 'app' },
    rollupOptions: { output: {
      banner: '/*! Mediabunny by Vanilagy, MPL-2.0. Source: https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.7.tgz | https://mozilla.org/MPL/2.0/ */\nif(typeof Symbol==="function"&&!Symbol.asyncIterator){Object.defineProperty(Symbol,"asyncIterator",{value:Symbol.for("Symbol.asyncIterator")});}',
      inlineDynamicImports: true, assetFileNames: '[name][extname]' } },
    sourcemap: false,
    minify: 'esbuild',
  },
});

