import type { SiteLocale } from '../config/site';

export interface SearchResult {
	id: string;
	title: string;
	slug: string;
	snippet: string;
	category: string | null;
	publishedAt: string;
}

export function renderSearchResults(
	container: HTMLElement,
	status: HTMLElement,
	items: SearchResult[],
	query: string,
	locale: SiteLocale
): void {
	const fragment = document.createDocumentFragment();
	for (const result of items) {
		const link = document.createElement('a');
		link.className = 'search-result';
		link.href = `/posts/${encodeURIComponent(result.slug)}`;
		link.title = result.title;

		const meta = document.createElement('span');
		meta.className = 'search-result-meta';
		const time = document.createElement('time');
		time.dateTime = result.publishedAt;
		time.textContent = formatSearchDate(result.publishedAt, locale);
		meta.appendChild(time);
		if (result.category) {
			const category = document.createElement('span');
			category.textContent = result.category;
			meta.appendChild(category);
		}

		const title = document.createElement('strong');
		appendHighlightedText(title, result.title, query);
		link.appendChild(meta);
		link.appendChild(title);
		if (result.snippet) {
			const snippet = document.createElement('p');
			appendHighlightedText(snippet, result.snippet, query);
			link.appendChild(snippet);
		}
		fragment.appendChild(link);
	}
	container.replaceChildren(status, fragment);
	status.hidden = true;
}

function appendHighlightedText(target: HTMLElement, value: string, query: string): void {
	const needle = query.trim();
	if (!needle) {
		target.textContent = value;
		return;
	}
	const lowerValue = value.toLocaleLowerCase();
	const lowerNeedle = needle.toLocaleLowerCase();
	let cursor = 0;
	let matchIndex = lowerValue.indexOf(lowerNeedle);
	while (matchIndex >= 0) {
		if (matchIndex > cursor) target.appendChild(document.createTextNode(value.slice(cursor, matchIndex)));
		const end = matchIndex + needle.length;
		const mark = document.createElement('mark');
		mark.textContent = value.slice(matchIndex, end);
		target.appendChild(mark);
		cursor = end;
		matchIndex = lowerValue.indexOf(lowerNeedle, cursor);
	}
	if (cursor < value.length) target.appendChild(document.createTextNode(value.slice(cursor)));
	if (!target.hasChildNodes()) target.textContent = value;
}

function formatSearchDate(value: string, locale: SiteLocale): string {
	return new Date(value).toLocaleDateString(locale, {
		year: 'numeric',
		month: 'short',
		day: 'numeric'
	});
}

