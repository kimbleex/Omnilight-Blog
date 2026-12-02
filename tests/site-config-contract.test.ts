import { describe, expect, it } from 'vitest';

import { updateSiteConfigRequestSchema } from '../src/server/site-config/contracts';

const identity = {
	title: 'Omnilight',
	avatar: '/favicon.svg',
	avatarAssetId: null,
	avatarAlt: 'Avatar',
	adminTitle: 'Admin',
	adminName: 'Owner'
};
const assetId = '7c0c8a4e-2f2a-4a3b-9c51-0d4f4f6a1b2c';

describe('site config request', () => {
	it('accepts a background set, cleared or left out', () => {
		expect(updateSiteConfigRequestSchema.safeParse({
			...identity,
			background: 'https://r2.example.com/media/image/ab/ab.png',
			backgroundAssetId: assetId
		}).success).toBe(true);
		expect(updateSiteConfigRequestSchema.safeParse({
			...identity,
			background: null,
			backgroundAssetId: null
		}).success).toBe(true);
		expect(updateSiteConfigRequestSchema.safeParse(identity).success).toBe(true);
	});

	it('rejects a background URL without its asset and vice versa', () => {
		expect(updateSiteConfigRequestSchema.safeParse({
			...identity,
			background: 'https://r2.example.com/media/image/ab/ab.png',
			backgroundAssetId: null
		}).success).toBe(false);
		expect(updateSiteConfigRequestSchema.safeParse({
			...identity,
			backgroundAssetId: assetId
		}).success).toBe(false);
	});

	it('rejects a background that is not an absolute URL', () => {
		expect(updateSiteConfigRequestSchema.safeParse({
			...identity,
			background: 'javascript:alert(1)',
			backgroundAssetId: assetId
		}).success).toBe(false);
	});
});
