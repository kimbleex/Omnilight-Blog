import type { Database } from '../db/client';
import { SitePageRepository } from './repository';
import { SitePageService } from './service';

export function createRuntimeSitePageService(database: Database): SitePageService {
	return new SitePageService(new SitePageRepository(database));
}
