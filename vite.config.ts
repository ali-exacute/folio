import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const prodCsp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src http: https: ws: wss:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-src 'none'",
  "media-src 'self' blob:"
].join('; ');

const devCsp = prodCsp.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'");

function cspPlugin() {
  return {
    name: 'folio-csp',
    transformIndexHtml(_html: string, ctx: { server?: unknown }) {
      return [{
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: ctx.server ? devCsp : prodCsp },
        injectTo: 'head-prepend' as const,
      }];
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), cspPlugin()],
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 700 },
  server: { port: 4173, strictPort: true },
  preview: { port: 4174, strictPort: true },
});