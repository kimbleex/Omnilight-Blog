import type { Paragraph, Root } from 'mdast';
import type { ContainerDirective, Directives } from 'mdast-util-directive';
import type { Node, Parent } from 'unist';

const admonitionTitles = {
	note: '说明',
	tip: '提示',
	important: '重要',
	caution: '注意',
	warning: '警告',
	danger: '危险'
} as const;

type AdmonitionType = keyof typeof admonitionTitles;
type MediaType = 'video' | 'audio';

interface MediaSource {
	type: MediaType;
	src: string;
	poster?: string;
}

export function remarkLegacyContent() {
	return (tree: Root) => transformChildren(tree);
}

function transformChildren(parent: Parent): void {
	for (let index = 0; index < parent.children.length; index += 1) {
		let node = parent.children[index];
		const media = mediaFromNode(node);

		if (media) {
			node = createMediaNode(media);
			parent.children[index] = node;
		}

		if (node.type === 'containerDirective') {
			transformContainerDirective(node as ContainerDirective);
		} else if (node.type === 'leafDirective' || node.type === 'textDirective') {
			transformUnknownDirective(node as Directives);
		}

		if ('children' in node && Array.isArray(node.children)) {
			transformChildren(node as Parent);
		}
	}
}

function transformContainerDirective(node: ContainerDirective): void {
	const type = isAdmonitionType(node.name) ? node.name : null;
	const className = type ? ['admonition', `admonition-${type}`] : ['markdown-directive'];
	node.data = {
		...node.data,
		hName: type ? 'aside' : 'div',
		hProperties: { className }
	};

	if (!type) return;
	const firstChild = node.children[0];
	if (firstChild?.type === 'paragraph' && firstChild.data?.directiveLabel) {
		firstChild.data = {
			...firstChild.data,
			hName: 'div',
			hProperties: { className: ['admonition-title'] }
		};
		return;
	}

	node.children.unshift({
		type: 'paragraph',
		children: [{ type: 'text', value: admonitionTitles[type] }],
		data: {
			hName: 'div',
			hProperties: { className: ['admonition-title'] }
		}
	});
}

function transformUnknownDirective(node: Directives): void {
	if (node.name === 'github' && transformGitHubDirective(node)) return;

	node.data = {
		...node.data,
		hName: node.type === 'textDirective' ? 'span' : 'div',
		hProperties: { className: ['markdown-directive'] }
	};
}

function transformGitHubDirective(node: Directives): boolean {
	const repo = node.attributes?.repo?.trim() ?? '';
	if (!/^[a-z\d](?:[a-z\d_.-]{0,38})\/[a-z\d_.-]+$/iu.test(repo)) return false;

	node.data = {
		...node.data,
		hName: 'a',
		hProperties: {
			className: ['github-repo-link'],
			href: `https://github.com/${repo}`
		}
	};
	node.children = [{ type: 'text', value: repo }];
	return true;
}

function mediaFromNode(node: Node): MediaSource | null {
	if (node.type === 'paragraph') {
		const paragraph = node as Paragraph;
		const value = paragraph.children.map(plainText).join('');
		if (!value || paragraph.children.some((child) => plainText(child) === null)) return null;
		return parseLiquidMedia(value);
	}

	if (node.type !== 'html' || !('value' in node) || typeof node.value !== 'string') return null;
	return parseLegacyMediaHtml(node.value);
}

function plainText(node: Node): string | null {
	if (node.type === 'text' && 'value' in node && typeof node.value === 'string') return node.value;
	if (node.type !== 'link' || !('children' in node) || !Array.isArray(node.children)) return null;
	const parts = node.children.map(plainText);
	return parts.some((part) => part === null) ? null : parts.join('');
}

function parseLiquidMedia(value: string): MediaSource | null {
	const match = value.trim().match(
		/^\{%\s*(video|audio)\s+(?:"([^"]+)"|'([^']+)'|([^\s%]+))(?:\s+[^%]*?)?\s*%\}$/iu
	);
	if (!match) return null;

	const src = match[2] ?? match[3] ?? match[4] ?? '';
	return isSafeMediaUrl(src) ? { type: match[1].toLowerCase() as MediaType, src } : null;
}

function parseLegacyMediaHtml(value: string): MediaSource | null {
	const html = value.trim();
	const tagMatch = html.match(/^<(video|audio|iframe)\b[\s\S]*?(?:\/>|>[\s\S]*?<\/\1\s*>)$/iu);
	if (!tagMatch) return null;

	const src = extractHtmlAttribute(html, 'src');
	if (!src || !isSafeMediaUrl(src)) return null;
	const sourceTag = tagMatch[1].toLowerCase();
	const inferredType = inferMediaType(src);
	const type = sourceTag === 'iframe' ? inferredType : sourceTag as MediaType;
	if (!type) return null;

	const poster = type === 'video' ? extractHtmlAttribute(html, 'poster') : undefined;
	return {
		type,
		src,
		...(poster && isSafeMediaUrl(poster) ? { poster } : {})
	};
}

function createMediaNode(media: MediaSource): Paragraph {
	return {
		type: 'paragraph',
		children: [{ type: 'text', value: media.type === 'video' ? '您的浏览器无法播放此视频。' : '您的浏览器无法播放此音频。' }],
		data: {
			hName: media.type,
			hProperties: {
				className: ['markdown-media', `markdown-${media.type}`],
				src: media.src,
				controls: true,
				preload: 'metadata',
				...(media.type === 'video' ? { playsInline: true, poster: media.poster } : {})
			}
		}
	};
}

function extractHtmlAttribute(html: string, name: string): string | null {
	const pattern = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'iu');
	const match = pattern.exec(html);
	return match ? (match[1] ?? match[2] ?? match[3] ?? '').trim() || null : null;
}

function inferMediaType(src: string): MediaType | null {
	const path = src.split(/[?#]/u, 1)[0].toLowerCase();
	if (/\.(?:mp4|m4v|mov|webm|ogv)$/u.test(path)) return 'video';
	if (/\.(?:mp3|wav|m4a|aac|flac|oga|ogg)$/u.test(path)) return 'audio';
	return null;
}

function isSafeMediaUrl(value: string): boolean {
	const src = value.trim();
	if (!src || /[\u0000-\u001f\u007f]/u.test(src) || src.startsWith('//')) return false;
	if (/^https?:\/\//iu.test(src)) return true;
	return !/^[a-z][a-z\d+.-]*:/iu.test(src) && !src.startsWith('#');
}

function isAdmonitionType(value: string): value is AdmonitionType {
	return Object.hasOwn(admonitionTitles, value);
}
