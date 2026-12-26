import { existsSync } from 'node:fs';
import { defineConfig } from 'vite';
const has = (p: string) => existsSync(new URL(`./public/audio/${p}`, import.meta.url));
export default defineConfig(({ mode }) => ({
  root: import.meta.dirname,
  // __APP__ is replaced at build time so the server and robot code drops out of the app bundle
  // __AUDIO__ (app build only): which recordings are bundled, so the credits they require are always shown
  define: { __APP__: JSON.stringify(mode === 'app'), ...(mode === 'app' ? { __AUDIO__: JSON.stringify({ voice: has('r/praise_1.m4a'), letters: has('letters/a.mp3') }) } : {}) },
  build: { target: 'safari16.4', outDir: mode === 'app' ? 'dist-app' : 'dist', emptyOutDir: true },
  server: { port: 5174, proxy: { "/api": "http://127.0.0.1:8000" } },
}));
