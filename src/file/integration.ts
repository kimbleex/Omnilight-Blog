import { createReadStream } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';

import { getCachedFileContent, loadFileContent } from './content';

const sharedPages = {
	'/': 'index.astro',
	'/archive': 'archive.astro',
	'/categories': 'categories.astro',
	'/tags': 'tags.astro',
	'/about': 'about.astro',
	'/friends': 'friends.astro',
	'/rss.xml': 'rss.xml.ts',
	'/sitemap.xml': 'sitemap.xml.ts'
};

export function fileContentIntegration(): AstroIntegration {
	return {
		name: 'omnilight-file-content',
		hooks: {
			'astro:config:setup': ({ injectRoute }) => {
				for (const [pattern, entry] of Object.entries(sharedPages)) {
					injectRoute({
						pattern,
						entrypoint: fileURLToPath(new URL(`../pages/${entry}`, import.meta.url)),
						prerender: true
					});
				}
			},
			'astro:route:setup': ({ route }) => { route.prerender = true; },
			'astro:server:setup': ({ server }) => {
				server.middlewares.use(async (request, response, next) => {
					if (!request.url?.startsWith('/blog-assets/')) return next();
					try {
						const path = new URL(request.url, 'http://localhost').pathname;
						const asset = (await getCachedFileContent()).assets.find((item) => item.url === path);
						if (!asset) { response.statusCode = 404; response.end(); return; }
						const types: Record<string, string> = {
							'.avif': 'image/avif', '.webp': 'image/webp', '.png': 'image/png',
							'.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
							'.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm',
							'.mp3': 'audio/mpeg', '.pdf': 'application/pdf'
						};
						response.setHeader('Content-Type', types[extname(asset.source).toLowerCase()] ?? 'application/octet-stream');
						createReadStream(asset.source).on('error', next).pipe(response);
					} catch (error) { next(error); }
				});
			},
			'astro:build:done': async ({ dir, logger }) => {
				const content = await loadFileContent();
				for (const asset of content.assets) {
					const destination = resolve(fileURLToPath(dir), asset.path);
					await mkdir(dirname(destination), { recursive: true });
					await copyFile(asset.source, destination);
				}
				logger.info(`Published ${content.posts.length} local posts and ${content.assets.length} local resources.`);
			}
		}
	};
}
