export interface ReadingStats {
	wordCount: number;
	readingMinutes: number;
}

const cjkPattern = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const wordPattern = /[\p{Letter}\p{Number}]+/gu;

export function getReadingStats(markdown: string): ReadingStats {
	const readable = markdown
		.replace(/```[\s\S]*?```/gu, ' ')
		.replace(/~~~[\s\S]*?~~~/gu, ' ')
		.replace(/`[^`]*`/gu, ' ')
		.replace(/!\[[^\]]*\]\([^)]*\)/gu, ' ')
		.replace(/https?:\/\/\S+/giu, ' ');

	const cjkCharacters = readable.match(cjkPattern)?.length ?? 0;
	const latinWords = readable.replace(cjkPattern, ' ').match(wordPattern)?.length ?? 0;
	const wordCount = cjkCharacters + latinWords;
	const readingMinutes = Math.max(1, Math.ceil(cjkCharacters / 450 + latinWords / 220));

	return { wordCount, readingMinutes };
}
