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

function resolveViteAllowedHosts(): string[] {
  const hosts: string[] = [];
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      const { hostname } = new URL(appUrl);
      if (hostname) hosts.push(hostname);
    } catch {
      // Ignore malformed APP_URL values
    }
  }
  return hosts;
}

export default defineConfig({
  plugins: [react(), gstaticHtmlPlugin()],
  server: {
    allowedHosts: resolveViteAllowedHosts(),
    hmr: process.env.DISABLE_HMR !== 'true',
    watch: process.env.DISABLE_HMR === 'true' ? null : {},
  },
});
