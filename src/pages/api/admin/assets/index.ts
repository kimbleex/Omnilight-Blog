import type { APIRoute } from 'astro';

import { ValidationError } from '../../../../server/auth/errors';
import { handleApi, jsonResponse, requireApiSession } from '../../../../server/auth/http';
import { assetListQuerySchema } from '../../../../server/assets/contracts';
import { createRuntimeAssetService } from '../../../../server/assets/runtime';

export const prerender = false;

export const GET: APIRoute = (context) =>
	handleApi(async () => {
		requireApiSession(context, 'assets:write');
		const parsed = assetListQuerySchema.safeParse({
			query: context.url.searchParams.get('query') ?? undefined,
			binding: context.url.searchParams.get('binding') ?? undefined,
			kind: context.url.searchParams.get('kind') ?? undefined,
			page: context.url.searchParams.get('page') ?? undefined,
			pageSize: context.url.searchParams.get('pageSize') ?? undefined
		});
		if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message);

		const service = await createRuntimeAssetService(context.locals.database);
		try {
			return jsonResponse(await service.list(parsed.data));
		} finally {
			service.close();
		}
	}, context.request);
