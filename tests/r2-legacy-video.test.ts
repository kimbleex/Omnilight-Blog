import { describe, expect, it } from 'vitest';

import { rewriteLegacyVideoUrls } from '../src/server/r2/legacy-video';

describe('legacy R2 video rewrites', () => {
	it('rewrites matching legacy video URLs and preserves unrelated external files', () => {
		const result = rewriteLegacyVideoUrls(
			'{% video "https://legacy.example.com/BlogIMG/demo/start.mp4" %}\n' +
			'[download](https://legacy.example.com/tool.zip)',
			[{ originalName: 'start.mp4', objectKey: 'media/video/ab/hash.mp4' }],
			'https://r2.example.com',
			'https://legacy.example.com'
		);

		expect(result.markdown).toContain('https://r2.example.com/media/video/ab/hash.mp4');
		expect(result.markdown).toContain('https://legacy.example.com/tool.zip');
		expect(result.replacements).toHaveLength(1);
		expect(result.missingUrls).toEqual([]);
	});

	it('reports a legacy video without a matching R2 object', () => {
		const result = rewriteLegacyVideoUrls(
			'<iframe src="https://legacy.example.com/missing.webm"></iframe>',
			[],
			'https://r2.example.com',
			'https://legacy.example.com'
		);

		expect(result.replacements).toEqual([]);
		expect(result.missingUrls).toEqual(['https://legacy.example.com/missing.webm']);
	});
});
