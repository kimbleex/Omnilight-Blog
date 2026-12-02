import { readdir, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { existsSync } from 'node:fs';

const PUBLIC_JS_BUDGET = 20 * 1024;
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const clientRoot = existsSync(join(projectRoot, 'dist/_astro')) ? join(projectRoot, 'dist') : join(projectRoot, 'dist/client');
const assetRoot = join(clientRoot, '_astro');

let assetNames;
try {
	assetNames = await readdir(assetRoot);
} catch (error) {
	if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
		fail('Production assets are missing. Run `pnpm build` before checking the public bundle.');
	}
	throw error;
}

const entryNames = assetNames.filter((name) => name.startsWith('SiteChrome') && name.endsWith('.js'));
if (entryNames.length !== 1) {
	fail(`Expected one public SiteChrome entry, found ${entryNames.length}.`);
}

const entryPath = join(assetRoot, entryNames[0]);
const eagerFiles = new Map();
await collectStaticDependencies(entryPath, eagerFiles);

const totalGzipBytes = [...eagerFiles.values()].reduce((total, file) => total + file.gzipBytes, 0);
const report = [...eagerFiles.entries()]
	.map(([filePath, file]) => `  ${formatBytes(file.gzipBytes)}  ${relative(clientRoot, filePath)}`)
	.join('\n');

console.log(`Public initial JavaScript: ${formatBytes(totalGzipBytes)} gzip`);
console.log(report);

if (totalGzipBytes > PUBLIC_JS_BUDGET) {
	fail(
		`Public initial JavaScript exceeds the ${formatBytes(PUBLIC_JS_BUDGET)} gzip budget ` +
		`by ${formatBytes(totalGzipBytes - PUBLIC_JS_BUDGET)}.`
	);
}

async function collectStaticDependencies(filePath, files) {
	const normalizedPath = normalize(filePath);
	if (files.has(normalizedPath)) return;
	if (!isInside(assetRoot, normalizedPath)) {
		fail(`Public entry imports an asset outside dist/client/_astro: ${normalizedPath}`);
	}

	const source = await readFile(normalizedPath);
	files.set(normalizedPath, {
		gzipBytes: gzipSync(source, { level: 9 }).byteLength
	});

	for (const specifier of findStaticImports(source.toString('utf8'))) {
		const dependencyPath = resolveStaticImport(normalizedPath, specifier);
		await collectStaticDependencies(dependencyPath, files);
	}
}

function findStaticImports(source) {
	const imports = [];
	const pattern = /(?:^|[;\n])\s*import\s*(?!\()(?:(?:[^;"']*?\bfrom\s*)?["']([^"']+)["'])/gu;
	for (const match of source.matchAll(pattern)) imports.push(match[1]);
	return imports;
}

function resolveStaticImport(importerPath, specifier) {
	const cleanSpecifier = specifier.split(/[?#]/u, 1)[0];
	if (cleanSpecifier.startsWith('.')) return resolve(dirname(importerPath), cleanSpecifier);
	if (cleanSpecifier.startsWith('/_astro/')) return join(clientRoot, cleanSpecifier);
	fail(`Unexpected non-local static import in the public entry: ${specifier}`);
}

function isInside(parentPath, childPath) {
	const pathFromParent = relative(parentPath, childPath);
	return pathFromParent === '' || (!pathFromParent.startsWith('..') && !isAbsolute(pathFromParent));
}

function formatBytes(bytes) {
	return `${(bytes / 1024).toFixed(2)} KiB`;
}

function fail(message) {
	console.error(`Public bundle check failed: ${message}`);
	process.exit(1);
}
