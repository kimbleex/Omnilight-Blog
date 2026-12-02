// @ts-check
import { defineConfig } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';

import { fileURLToPath } from 'node:url';
import { DEPLOYMENT_MODE, SITE_URL } from './config.ts';
import { fileContentIntegration } from './src/file/integration.ts';
import { syncRemoteConfig } from './scripts/sync-remote-config.ts';

if (!['FILE', 'REMOTE'].includes(DEPLOYMENT_MODE)) {
  throw new Error('DEPLOYMENT_MODE must be FILE or REMOTE.');
}
const fileMode = DEPLOYMENT_MODE === 'FILE';
syncRemoteConfig();

const astroCommand = process.argv.find((argument) =>
  ['build', 'check', 'dev', 'preview'].includes(argument)
) ?? 'default';

// https://astro.build/config
export default defineConfig({
  site: SITE_URL,
  srcDir: fileMode ? './src/file' : './src',
  output: fileMode ? 'static' : 'server',
  // Authentication sessions live in PostgreSQL; do not provision Astro's SESSION KV.
  session: false,

  integrations: fileMode ? [fileContentIntegration()] : [(await import('@astrojs/react')).default()],

  vite: {
    cacheDir: `node_modules/.vite/${astroCommand}`,
    plugins: [tailwindcss()],
    resolve: {
      alias: {
        '@public-content': fileURLToPath(new URL(fileMode ? './src/server/public/file.ts' : './src/server/public/remote.ts', import.meta.url)),
        '@site-chrome': fileURLToPath(new URL(fileMode ? './src/lib/file-site-chrome.ts' : './src/lib/site-chrome.ts', import.meta.url))
      },
      dedupe: ['react', 'react-dom']
    },
    optimizeDeps: {
      include: ['aws4fetch', 'lucide-react', 'react', 'react-dom', 'react-dom/server'],
      exclude: [
        '@codemirror/commands',
        '@codemirror/lang-markdown',
        '@codemirror/language',
        '@codemirror/search',
        '@codemirror/state',
        '@codemirror/view'
      ]
    }
  },

  adapter: fileMode ? undefined : (await import('@astrojs/cloudflare')).default()
});
