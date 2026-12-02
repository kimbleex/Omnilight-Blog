import { ValidationError } from '../auth/errors';

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_IMAGE_UPLOAD_REQUEST_BYTES = MAX_IMAGE_BYTES + 64 * 1024;

export interface PreparedImage {
	body: Uint8Array;
	contentHash: string;
	mimeType: SupportedImageMime;
	extension: SupportedImageExtension;
	originalName: string;
	byteSize: number;
}

type SupportedImageMime = 'image/avif' | 'image/gif' | 'image/jpeg' | 'image/png' | 'image/webp';
type SupportedImageExtension = 'avif' | 'gif' | 'jpg' | 'png' | 'webp';

interface ImageType {
	mimeType: SupportedImageMime;
	extension: SupportedImageExtension;
}

export async function prepareImageUpload(
	body: Uint8Array,
	originalName: string,
	declaredMimeType: string
): Promise<PreparedImage> {
	if (body.byteLength === 0) throw new ValidationError('图片文件不能为空。');
	if (body.byteLength > MAX_IMAGE_BYTES) throw new ValidationError('单张图片不能超过 15 MB。');

	const detected = detectImageType(body);
	if (!detected) {
		throw new ValidationError('仅支持 PNG、JPEG、WebP、GIF 和 AVIF 图片。');
	}

	const normalizedDeclaredType = declaredMimeType.trim().toLocaleLowerCase('en-US');
	if (
		normalizedDeclaredType &&
		normalizedDeclaredType !== 'application/octet-stream' &&
		normalizedDeclaredType !== detected.mimeType &&
		!(normalizedDeclaredType === 'image/jpg' && detected.mimeType === 'image/jpeg')
	) {
		throw new ValidationError('图片声明的格式与实际内容不一致。');
	}

	return {
		body,
		contentHash: await sha256(body),
		mimeType: detected.mimeType,
		extension: detected.extension,
		originalName: normalizeOriginalName(originalName, detected.extension),
		byteSize: body.byteLength
	};
}

export function detectImageType(body: Uint8Array): ImageType | null {
	if (startsWith(body, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
		return { mimeType: 'image/png', extension: 'png' };
	}
	if (startsWith(body, [0xff, 0xd8, 0xff])) {
		return { mimeType: 'image/jpeg', extension: 'jpg' };
	}
	if (ascii(body, 0, 6) === 'GIF87a' || ascii(body, 0, 6) === 'GIF89a') {
		return { mimeType: 'image/gif', extension: 'gif' };
	}
	if (ascii(body, 0, 4) === 'RIFF' && ascii(body, 8, 4) === 'WEBP') {
		return { mimeType: 'image/webp', extension: 'webp' };
	}
	if (ascii(body, 4, 4) === 'ftyp') {
		const brands = ascii(body, 8, Math.min(body.byteLength - 8, 24));
		if (brands.includes('avif') || brands.includes('avis')) {
			return { mimeType: 'image/avif', extension: 'avif' };
		}
	}
	return null;
}

function startsWith(body: Uint8Array, signature: number[]): boolean {
	return signature.every((value, index) => body[index] === value);
}

function ascii(body: Uint8Array, offset: number, length: number): string {
	if (offset < 0 || length <= 0 || offset + length > body.byteLength) return '';
	return String.fromCharCode(...body.subarray(offset, offset + length));
}

async function sha256(body: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', body as Uint8Array<ArrayBuffer>);
	return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function normalizeOriginalName(value: string, extension: SupportedImageExtension): string {
	const filename = value
		.split(/[\\/]/u)
		.at(-1)
		?.replace(/[\u0000-\u001f\u007f]/gu, '')
		.trim();
	return (filename || `pasted-image.${extension}`).slice(0, 240);
}
