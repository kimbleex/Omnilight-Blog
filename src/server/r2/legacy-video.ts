import { basename } from 'node:path/posix';

import { objectUrl } from './config';

const LEGACY_VIDEO_URL = /https?:\/\/[^\s"'<>)}%]+\.(?:mp4|m4v|mov|webm|ogv)(?:\?[^\s"'<>)}]*)?/giu;

export interface LegacyVideoAsset {
	originalName: string;
	objectKey: string;
}

export interface LegacyVideoReplacement {
	from: string;
	to: string;
}

export interface LegacyVideoRewrite {
	markdown: string;
	replacements: LegacyVideoReplacement[];
	missingUrls: string[];
}

export function rewriteLegacyVideoUrls(
	markdown: string,
	assets: LegacyVideoAsset[],
	publicBaseUrl: string,
	legacyOrigin: string
): LegacyVideoRewrite {
	const origin = new URL(legacyOrigin).origin;
	const assetsByName = new Map<string, LegacyVideoAsset>();
	for (const asset of assets) {
		const key = asset.originalName.toLocaleLowerCase('en-US');
		if (assetsByName.has(key)) {
			throw new Error(`多个 R2 视频资源使用了相同文件名：${asset.originalName}`);
		}
		assetsByName.set(key, asset);
	}

	const replacements: LegacyVideoReplacement[] = [];
	const missingUrls = new Set<string>();
	const rewritten = markdown.replace(LEGACY_VIDEO_URL, (legacyUrl) => {
		if (!URL.canParse(legacyUrl) || new URL(legacyUrl).origin !== origin) return legacyUrl;
		const filename = filenameFromUrl(legacyUrl);
		const asset = filename ? assetsByName.get(filename.toLocaleLowerCase('en-US')) : undefined;
		if (!asset) {
			missingUrls.add(legacyUrl);
			return legacyUrl;
		}

		const replacement = objectUrl(publicBaseUrl, asset.objectKey);
		replacements.push({ from: legacyUrl, to: replacement });
		return replacement;
	});

	return { markdown: rewritten, replacements, missingUrls: [...missingUrls] };
}

function filenameFromUrl(value: string): string | null {
	try {
		return decodeURIComponent(basename(new URL(value).pathname));
	} catch {
		return null;
	}
}
