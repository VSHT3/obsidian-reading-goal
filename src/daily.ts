/**
 * Pages read on each day, worked out from the books' reading logs.
 *
 * A log line records the page reached on a day, so what was read that day is
 * the distance from the line before it. Kept free of Obsidian so it can be
 * tested directly.
 */

export interface BookLog {
	path: string;
	title: string;
	/** Length in pages, or null when unknown. */
	total: number | null;
	/** Log lines with their dates as YYYY-MM-DD, in any order. */
	entries: readonly { day: string; page: number }[];
}

export interface DayReading {
	path: string;
	title: string;
	total: number | null;
	/** Page the day started on. */
	from: number;
	/** Page the day ended on. */
	to: number;
	/** Pages read that day. */
	pages: number;
}

export interface ReadingDay {
	/** YYYY-MM-DD. */
	day: string;
	/** Pages read that day across every book. */
	pages: number;
	/** The books read that day, most pages first. */
	books: DayReading[];
}

/**
 * Every day from `first` to `last` (inclusive, YYYY-MM-DD) on which pages were
 * read, newest first.
 *
 * A book's first line counts from page 0. A line below the one before it is a
 * new pass when the book had reached its last page, and otherwise a step back
 * that reads nothing.
 */
export function readingDays(
	logs: readonly BookLog[],
	first: string,
	last: string,
): ReadingDay[] {
	const days = new Map<string, DayReading[]>();

	for (const log of logs) {
		const ordered = [...log.entries].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
		let previous = 0;

		for (const { day, page } of ordered) {
			let from = previous;
			if (page < previous) {
				from = log.total !== null && previous >= log.total ? 0 : page;
			}
			previous = page;
			if (page <= from || day < first || day > last) continue;

			const reading = days.get(day) ?? [];
			reading.push({ path: log.path, title: log.title, total: log.total, from, to: page, pages: page - from });
			days.set(day, reading);
		}
	}

	return [...days]
		.map(([day, books]) => ({
			day,
			pages: books.reduce((sum, book) => sum + book.pages, 0),
			books: books.sort((a, b) => b.pages - a.pages || a.title.localeCompare(b.title)),
		}))
		.sort((a, b) => (a.day < b.day ? 1 : -1));
}
