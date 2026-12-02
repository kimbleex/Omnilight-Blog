/// <reference types="astro/client" />

import type { RequestAuth } from './server/auth/types';
import type { Database } from './server/db/client';

declare global {
	namespace App {
		interface Locals {
			auth: RequestAuth;
			database: Database;
		}
	}
}

export {};
