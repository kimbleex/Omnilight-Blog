import type { APIRoute } from 'astro';
import { getFileContent } from '../../server/public/file';

export const GET: APIRoute = async () => new Response(JSON.stringify((await getFileContent()).search), {
	headers: { 'content-type': 'application/json; charset=utf-8' }
});
