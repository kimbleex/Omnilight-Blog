export interface FileSearchEntry {
	id: string;
	slug: string;
	title: string;
	category: string | null;
	publishedAt: string;
	excerpt: string;
	text: string;
	tags: string[];
}

export function searchFileIndex(entries: FileSearchEntry[], query: string, limit = 12) {
	const needle = query.trim().toLocaleLowerCase();
	if (!needle) return [];
	const terms = needle.split(/\s+/u);
	return entries
		.map((entry) => {
			const title = entry.title.toLocaleLowerCase();
			const haystack = `${title} ${entry.slug} ${entry.category ?? ''} ${entry.tags.join(' ')} ${entry.excerpt} ${entry.text}`.toLocaleLowerCase();
			const rank = title === needle ? 0 : title.startsWith(needle) ? 1 : title.includes(needle) ? 2 : 3;
			return { entry, rank, matches: terms.every((term) => haystack.includes(term)) };
		})
		.filter((item) => item.matches)
		.sort((a, b) => a.rank - b.rank || b.entry.publishedAt.localeCompare(a.entry.publishedAt))
		.slice(0, limit)
		.map(({ entry }) => {
			const source = entry.text.toLocaleLowerCase().includes(needle) ? entry.text : entry.excerpt || entry.text;
			const position = source.toLocaleLowerCase().indexOf(needle);
			const start = Math.max(0, position - 60);
			const snippet = `${start ? '…' : ''}${source.slice(start, start + 180)}${source.length > start + 180 ? '…' : ''}`;
			return { id: entry.id, title: entry.title, slug: entry.slug, category: entry.category, publishedAt: entry.publishedAt, snippet };
		});
}
