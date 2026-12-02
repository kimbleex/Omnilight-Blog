import type { Database } from '../db/client';
import { SiteConfigRepository } from './repository';
import { SiteConfigService } from './service';

export function createRuntimeSiteConfigService(database: Database): SiteConfigService {
	return new SiteConfigService(new SiteConfigRepository(database));
}
