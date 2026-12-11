import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import {
  DEFAULT_GSTATIC_BASE_URL,
  injectGstaticIntoHtml,
} from './src/lib/gstaticUrl.ts';

function gstaticHtmlPlugin(): Plugin {
  return {
    name: 'sprite-hop-gstatic-html',
    transformIndexHtml(html) {
      const rawBase =
        process.env.VITE_GSTATIC_BASE_URL !== undefined
          ? process.env.VITE_GSTATIC_BASE_URL
          : DEFAULT_GSTATIC_BASE_URL;
      return injectGstaticIntoHtml(html, rawBase);
    },
  };
}

export default defineConfig({
  plugins: [react(), gstaticHtmlPlugin()],
  server: {
    hmr: process.env.DISABLE_HMR !== 'true',
    watch: process.env.DISABLE_HMR === 'true' ? null : {},
  },
});
