import type { Database } from '../db/client';
import { TaxonomyRepository } from './repository';
import { TaxonomyService } from './service';

export function createRuntimeTaxonomyService(database: Database): TaxonomyService {
	return new TaxonomyService(new TaxonomyRepository(database));
}
