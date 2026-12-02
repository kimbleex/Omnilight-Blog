import type { RateLimitBinding } from './types';

interface RateLimitBucket {
	count: number;
	resetAt: number;
}

export class LocalLoginRateLimiter implements RateLimitBinding {
	private readonly buckets = new Map<string, RateLimitBucket>();

	constructor(
		private readonly limitCount = 5,
		private readonly periodMs = 60_000
	) {}

	async limit({ key }: { key: string }): Promise<{ success: boolean }> {
		const now = Date.now();
		const current = this.buckets.get(key);

		if (!current || current.resetAt <= now) {
			this.buckets.set(key, { count: 1, resetAt: now + this.periodMs });
			return { success: true };
		}

		current.count += 1;
		return { success: current.count <= this.limitCount };
	}
}

export const localLoginRateLimiter = new LocalLoginRateLimiter();
