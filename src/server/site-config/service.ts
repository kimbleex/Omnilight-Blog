import type { AuthSession, RequestMetadata } from '../auth/types';
import type { UpdateSiteConfigRequest } from './contracts';
import { SiteConfigRepository } from './repository';
import type { SiteIdentity } from './types';

export class SiteConfigService {
	constructor(private readonly repository: SiteConfigRepository) {}

	async get(): Promise<SiteIdentity> {
		return serialize(await this.repository.get());
	}

	async update(
		input: UpdateSiteConfigRequest,
		actor: AuthSession,
		metadata: RequestMetadata
	): Promise<SiteIdentity> {
		return serialize(await this.repository.update(input, {
			userId: actor.userId,
			requestId: metadata.requestId
		}));
	}
}

function serialize(value: Omit<SiteIdentity, 'updatedAt'> & { updatedAt: Date }): SiteIdentity {
	return { ...value, updatedAt: value.updatedAt.toISOString() };
}
