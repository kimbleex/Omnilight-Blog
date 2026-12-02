import { isFileMode } from '../config/deployment';

export function homePageHref(page: number): string {
	return page <= 1 ? '/' : isFileMode ? `/page/${page}` : `/?page=${page}`;
}

export function taxonomyHref(kind: 'category' | 'tag', slug = '', page = 1): string {
	const base = kind === 'category' ? '/categories' : '/tags';
	if (isFileMode) {
		return `${base}${slug ? `/${encodeURIComponent(slug)}` : ''}${page > 1 ? `/page/${page}` : ''}`;
	}
	const params = new URLSearchParams();
	if (slug) params.set(kind, slug);
	if (page > 1) params.set('page', String(page));
	return `${base}${params.size ? `?${params}` : ''}`;
}
