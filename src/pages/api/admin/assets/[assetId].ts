import type { APIRoute } from 'astro';

import {
	handleApi,
	parseUuidParam,
	requestMetadata,
	requireApiSession
} from '../../../../server/auth/http';
import { createRuntimeAssetService } from '../../../../server/assets/runtime';

export const prerender = false;

export const DELETE: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'assets:write');
		const assetId = parseUuidParam(context.params.assetId, 'assetId');
		const service = await createRuntimeAssetService(context.locals.database);
		try {
			await service.deleteAsset(assetId, actor, requestMetadata(context));
			return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
		} finally {
			service.close();
		}
	}, context.request);
