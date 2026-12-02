import type { Database } from '../db/client';
import { createRuntimeImageStorage } from '../assets/storage';
import { FriendRepository } from './repository';
import { FriendService } from './service';

export async function createRuntimeFriendService(database: Database): Promise<FriendService> {
	return new FriendService(new FriendRepository(database), await createRuntimeImageStorage());
}
