import type { APIRoute } from 'astro';

import { UnsupportedMediaTypeError, ValidationError } from '../../../../server/auth/errors';
import {
	handleApi,
	jsonResponse,
	requestMetadata,
	requireApiSession
} from '../../../../server/auth/http';
import { createRuntimeAssetService } from '../../../../server/assets/runtime';
import { MAX_IMAGE_UPLOAD_REQUEST_BYTES } from '../../../../server/assets/image';

export const prerender = false;

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'assets:write');
		const contentType = context.request.headers.get('content-type')?.toLocaleLowerCase() ?? '';
		if (!contentType.startsWith('multipart/form-data;')) {
			throw new UnsupportedMediaTypeError('图片上传必须使用 multipart/form-data。');
		}

		const contentLength = Number(context.request.headers.get('content-length') ?? 0);
		if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_UPLOAD_REQUEST_BYTES) {
			throw new ValidationError('单张图片不能超过 15 MB。');
		}

		const form = await context.request.formData();
		const value = form.get('file');
		if (!(value instanceof File)) throw new ValidationError('请选择要上传的图片。');

		const service = await createRuntimeAssetService(context.locals.database);
		try {
			const asset = await service.uploadImage({
				body: new Uint8Array(await value.arrayBuffer()),
				originalName: value.name,
				declaredMimeType: value.type
			}, actor, requestMetadata(context));
			return jsonResponse({ asset }, { status: asset.reused ? 200 : 201 });
		} finally {
			service.close();
		}
	}, context.request);
