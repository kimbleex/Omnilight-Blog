import { describe, expect, it } from 'vitest';

import { extractMediaObjectKeys } from '../src/server/assets/references';

describe('asset reference extraction', () => {
	it('extracts unique R2 media object keys from Markdown and embedded media', () => {
		const imageHash = 'a'.repeat(64);
		const videoHash = 'b'.repeat(64);
		const fileHash = 'c'.repeat(64);
		const markdown = [
			`![cover](https://r2.example.com/media/image/aa/${imageHash}.webp)`,
			`<video src="https://r2.example.com/media/video/bb/${videoHash}.mp4"></video>`,
			`[attachment](https://r2.example.com/media/file/cc/${fileHash}.pdf)`,
			`![duplicate](/media/image/aa/${imageHash}.webp)`
		].join('\n\n');

		expect(extractMediaObjectKeys(markdown)).toEqual([
			`media/image/aa/${imageHash}.webp`,
			`media/video/bb/${videoHash}.mp4`,
			`media/file/cc/${fileHash}.pdf`
		]);
	});

	it('ignores URLs outside the managed content-addressed media namespace', () => {
		expect(extractMediaObjectKeys([
			'![external](https://example.com/photo.png)',
			'![legacy](https://r2.example.com/uploads/photo.png)',
			'media/image/not-a-hash/photo.png'
		].join('\n'))).toEqual([]);
	});
});
