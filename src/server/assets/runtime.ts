import type { Database } from '../db/client';
import { AssetRepository } from './repository';
import { AssetService } from './service';
import { createRuntimeImageStorage } from './storage';

export async function createRuntimeAssetService(database: Database): Promise<AssetService> {
	return new AssetService(
		new AssetRepository(database),
		await createRuntimeImageStorage()
	);
}
