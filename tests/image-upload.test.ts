import { describe, expect, it } from 'vitest';

import { ValidationError } from '../src/server/auth/errors';
import { detectImageType, MAX_IMAGE_BYTES, prepareImageUpload } from '../src/server/assets/image';

describe('image upload validation', () => {
	it('detects supported image signatures', () => {
		expect(detectImageType(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
			.toEqual({ mimeType: 'image/png', extension: 'png' });
		expect(detectImageType(Uint8Array.from([0xff, 0xd8, 0xff, 0x00])))
			.toEqual({ mimeType: 'image/jpeg', extension: 'jpg' });
		expect(detectImageType(new TextEncoder().encode('GIF89a')))
			.toEqual({ mimeType: 'image/gif', extension: 'gif' });
		expect(detectImageType(new TextEncoder().encode('RIFF0000WEBP')))
			.toEqual({ mimeType: 'image/webp', extension: 'webp' });
	});

	it('hashes a valid image and normalizes an empty clipboard filename', async () => {
		const image = await prepareImageUpload(
			Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]),
			'',
			'image/png'
		);

		expect(image.originalName).toBe('pasted-image.png');
		expect(image.contentHash).toMatch(/^[a-f0-9]{64}$/u);
		expect(image.byteSize).toBe(11);
	});

	it('rejects unsupported, mismatched, and oversized files', async () => {
		await expect(prepareImageUpload(Uint8Array.of(1, 2, 3), 'file.bin', 'image/png'))
			.rejects.toBeInstanceOf(ValidationError);
		await expect(prepareImageUpload(
			Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
			'image.png',
			'image/jpeg'
		)).rejects.toBeInstanceOf(ValidationError);
		await expect(prepareImageUpload(new Uint8Array(MAX_IMAGE_BYTES + 1), 'large.png', 'image/png'))
			.rejects.toBeInstanceOf(ValidationError);
	});
});
