import { App, CachedMetadata, Notice, TFile, getAllTags, moment } from "obsidian";
import type { ReadingProgressSettings } from "./settings";
import { updateLog } from "./history";

/** Obsidian hands frontmatter over as `any`; nothing in it can be assumed. */
type Frontmatter = Record<string, unknown>;

/** A book note's reading state, as derived from its frontmatter. */
export interface BookState {
	/** Total length, or null when the note does not declare a usable page count. */
	total: number | null;
	/**
	 * Current page. Absent or unparseable values read as 0. For a book tracked
	 * by percentage this is the page that percentage corresponds to.
	 */
	current: number;
	/** Position in percent when the note tracks progress that way, otherwise null. */
	percent: number | null;
	/** Raw status value, if any. */
	status: string | null;
	/** Fraction read in [0, 1]. Zero when the total is unknown. */
	fraction: number;
}

/**
 * Coerce a frontmatter value to a non-negative integer.
 * Obsidian stores number properties as numbers, but hand-edited YAML and
 * imported notes routinely produce numeric strings such as "435".
 */
function toCount(value: unknown): number | null {
	if (typeof value === "number") {
		return Number.isFinite(value) ? Math.max(0, Math.round(value)) : null;
	}
	if (typeof value === "string") {
		const parsed = Number.parseFloat(value.trim());
		return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : null;
	}
	return null;
}

/**
 * The percentage a note records, or null when it tracks pages. Having the
 * property at all is what puts a book in percent mode, so a property added
 * but not yet filled in reads as 0%.
 */
function toPercent(
	frontmatter: Frontmatter | undefined,
	settings: ReadingProgressSettings,
): number | null {
	if (!frontmatter || !(settings.percentProperty in frontmatter)) return null;
	return Math.min(toCount(frontmatter[settings.percentProperty]) ?? 0, 100);
}

/** The page a percentage of a book corresponds to. */
export function pageAt(percent: number, total: number): number {
	return Math.round((percent / 100) * total);
}

export function readBookState(
	cache: CachedMetadata | null,
	settings: ReadingProgressSettings,
): BookState {
	const frontmatter = cache?.frontmatter;
	const total = toCount(frontmatter?.[settings.pagesProperty]);
	const percent = toPercent(frontmatter, settings);
	const rawStatus: unknown = frontmatter?.[settings.statusProperty];
	const status = typeof rawStatus === "string" ? rawStatus : null;
	const length = total !== null && total > 0 ? total : null;

	if (percent !== null) {
		return {
			total,
			current: length === null ? 0 : pageAt(percent, length),
			percent,
			status,
			fraction: length === null ? 0 : percent / 100,
		};
	}

	const current = toCount(frontmatter?.[settings.currentPageProperty]) ?? 0;
	const bounded = length === null ? current : Math.min(current, length);

	return {
		total,
		current: bounded,
		percent: null,
		status,
		fraction: length === null ? 0 : bounded / length,
	};
}

/** Whether a note is a book, i.e. carries the configured tag. */
export function isBookNote(
	cache: CachedMetadata | null,
	settings: ReadingProgressSettings,
): boolean {
	if (!cache) return false;
	const wanted = settings.bookTag.replace(/^#/, "").toLowerCase();
	if (wanted.length === 0) return false;
	const tags = getAllTags(cache);
	if (!tags) return false;
	return tags.some((tag) => tag.replace(/^#/, "").toLowerCase() === wanted);
}

/**
 * Whether the note carries enough information for the progress commands to act
 * on it. A page count is required; without one there is nothing to clamp to.
 */
export function isTrackable(
	cache: CachedMetadata | null,
	settings: ReadingProgressSettings,
): boolean {
	const frontmatter = cache?.frontmatter;
	if (!frontmatter) return false;
	const total = toCount(frontmatter[settings.pagesProperty]);
	return total !== null && total > 0;
}

/**
 * Apply a new position to a note, clamped to the book's length, updating the
 * status property when the book starts or completes.
 *
 * Positions are in the note's own unit: percent for a note that has the
 * percentage property, pages otherwise. `resolve` receives the current
 * position and the largest allowed one, null when the page count is unknown.
 *
 * The next position is resolved inside the frontmatter transaction rather than
 * from the metadata cache, because the cache lags writes. Resolving outside
 * would make rapid relative moves — holding a repeatable hotkey, or clicking a
 * button faster than the vault reindexes — all read the same stale page and
 * collapse into a single step.
 *
 * Returns the position actually written, or null when the write was refused.
 */
async function applyPosition(
	app: App,
	file: TFile,
	resolve: (position: number, max: number | null) => number,
	settings: ReadingProgressSettings,
): Promise<number | null> {
	let written: number | null = null;
	let previous: number | null = null;
	let loggedPage: number | null = null;

	try {
		await app.fileManager.processFrontMatter(file, (frontmatter: Frontmatter) => {
			const total = toCount(frontmatter[settings.pagesProperty]);
			const length = total !== null && total > 0 ? total : null;
			const percentMode = toPercent(frontmatter, settings) !== null;
			const key = percentMode ? settings.percentProperty : settings.currentPageProperty;
			const max = percentMode ? 100 : length;
			const upper = max ?? Number.MAX_SAFE_INTEGER;

			const position = Math.min(toCount(frontmatter[key]) ?? 0, upper);
			const next = Math.min(Math.max(Math.round(resolve(position, max)), 0), upper);

			frontmatter[key] = next;

			if (settings.autoStatus && max !== null) {
				const status = frontmatter[settings.statusProperty];
				const blank = typeof status !== "string" || status.trim().length === 0;

				if (next >= max) {
					frontmatter[settings.statusProperty] = settings.finishedStatus;
				} else if (next === 0) {
					// Reset to the start: only demote a status this plugin manages,
					// so bespoke values such as "abandoned" survive untouched.
					if (status === settings.finishedStatus || status === settings.readingStatus) {
						frontmatter[settings.statusProperty] = settings.unreadStatus;
					}
				} else if (
					blank ||
					status === settings.unreadStatus ||
					status === settings.finishedStatus
				) {
					frontmatter[settings.statusProperty] = settings.readingStatus;
				}
			}

			previous = position;
			written = next;
			// The log is kept in pages whatever unit the note uses, so the pace and
			// the daily view can add books up. Without a length there is no page.
			loggedPage = percentMode ? (length === null ? null : pageAt(next, length)) : next;
		});
	} catch (error) {
		const message =
			error instanceof Error && error.name === "YAMLParseError"
				? `Reading Goal: could not update ${file.basename}. Its frontmatter is malformed.\n\n${error.message}`
				: `Reading Goal: could not update ${file.basename}.\n\n${String(error)}`;
		new Notice(message, 8000);
		console.error(message, error);
		return null;
	}

	if (settings.enableHistory && written !== previous && loggedPage !== null) {
		await recordHistory(app, file, loggedPage, settings);
	}

	return written;
}

/** Append or refresh today's line in the note's reading log. */
async function recordHistory(
	app: App,
	file: TFile,
	page: number,
	settings: ReadingProgressSettings,
): Promise<void> {
	const date = moment().format(settings.historyDateFormat);
	try {
		await app.vault.process(file, (content) =>
			updateLog(content, settings.historyHeading, date, page),
		);
	} catch (error) {
		new Notice(`Reading Goal: could not write the reading log for ${file.basename}.`, 6000);
		console.error(error);
	}
}

/** Move a note's position by a relative amount, in the note's own unit. */
export async function movePosition(
	app: App,
	file: TFile,
	delta: number,
	settings: ReadingProgressSettings,
): Promise<number | null> {
	return applyPosition(app, file, (position) => position + delta, settings);
}

/** Set a note's position, in the note's own unit: a page, or a percentage. */
export async function writePosition(
	app: App,
	file: TFile,
	target: number,
	settings: ReadingProgressSettings,
): Promise<number | null> {
	return applyPosition(app, file, () => target, settings);
}

/** Set a note's position to the end of the book. */
export async function finishBook(
	app: App,
	file: TFile,
	settings: ReadingProgressSettings,
): Promise<number | null> {
	return applyPosition(app, file, (position, max) => max ?? position, settings);
}

/**
 * Begin another pass through a finished book.
 *
 * Increments the re-read counter, returns to page zero and marks the book as
 * being read again, in one transaction so the note is never briefly
 * inconsistent. The counter is what lets a re-read still contribute to the
 * goal after the position has been reset.
 */
export async function startReread(
	app: App,
	file: TFile,
	settings: ReadingProgressSettings,
): Promise<number | null> {
	let passes: number | null = null;

	try {
		await app.fileManager.processFrontMatter(file, (frontmatter: Frontmatter) => {
			const previous = toCount(frontmatter[settings.rereadProperty]) ?? 0;
			passes = previous + 1;
			frontmatter[settings.rereadProperty] = passes;
			const key =
				toPercent(frontmatter, settings) === null
					? settings.currentPageProperty
					: settings.percentProperty;
			frontmatter[key] = 0;
			if (settings.autoStatus) {
				frontmatter[settings.statusProperty] = settings.readingStatus;
			}
		});
	} catch (error) {
		new Notice(`Reading Goal: could not start a re-read of ${file.basename}.`, 6000);
		console.error(error);
		return null;
	}

	return passes;
}

export interface GoalTotals {
	/** Pages counted toward the goal. */
	pagesRead: number;
	/** Books whose status matches the finished value. */
	booksFinished: number;
	/** Books with progress that are not finished. */
	booksInProgress: number;
	/** Every note carrying the book tag. */
	booksTotal: number;
	/** Extra passes counted, when re-reads contribute to the goal. */
	rereads: number;
}

/**
 * Sum reading progress across every book note in the vault.
 *
 * Finished books contribute their full page count. Books in progress
 * contribute their current position, so a book you are 300 pages into is not
 * worth zero until the day you finish it.
 *
 * A book being re-read has already been read through once per recorded
 * re-read, so it keeps its full length while the new pass is under way.
 * Starting a re-read therefore never lowers the total.
 */
export function collectGoalTotals(app: App, settings: ReadingProgressSettings): GoalTotals {
	const totals: GoalTotals = {
		pagesRead: 0,
		booksFinished: 0,
		booksInProgress: 0,
		booksTotal: 0,
		rereads: 0,
	};

	for (const file of app.vault.getMarkdownFiles()) {
		const cache = app.metadataCache.getFileCache(file);
		if (!isBookNote(cache, settings)) continue;

		totals.booksTotal += 1;

		const state = readBookState(cache, settings);
		const length = state.total ?? state.current;
		const rereads = toCount(cache?.frontmatter?.[settings.rereadProperty]) ?? 0;

		if (isFinished(state, settings)) {
			totals.booksFinished += 1;
			totals.pagesRead += length;
			if (settings.countRereads) {
				totals.rereads += rereads;
				totals.pagesRead += length * rereads;
			}
			continue;
		}

		if ((state.percent ?? state.current) > 0) totals.booksInProgress += 1;

		if (rereads > 0) {
			// Every pass before this one is complete. Counting distinct books,
			// that is the book once and the current pass adds nothing new.
			if (!settings.countRereads) {
				totals.pagesRead += length;
				continue;
			}
			totals.rereads += rereads - 1;
			totals.pagesRead += length * rereads;
		}

		if (settings.countBooksInProgress) totals.pagesRead += state.current;
	}

	return totals;
}

function isFinished(state: BookState, settings: ReadingProgressSettings): boolean {
	return (
		state.status === settings.finishedStatus ||
		state.fraction >= 1
	);
}

export interface BookEntry {
	file: TFile;
	state: BookState;
	finished: boolean;
}

/**
 * Every book the position commands can act on, most relevant first: books in
 * progress by recency, then unstarted books by name, then finished ones.
 */
export function listBooks(app: App, settings: ReadingProgressSettings): BookEntry[] {
	const books: BookEntry[] = [];

	for (const file of app.vault.getMarkdownFiles()) {
		const cache = app.metadataCache.getFileCache(file);
		if (!isBookNote(cache, settings) || !isTrackable(cache, settings)) continue;
		const state = readBookState(cache, settings);
		books.push({ file, state, finished: isFinished(state, settings) });
	}

	const rank = (book: BookEntry) => (book.finished ? 2 : (book.state.percent ?? book.state.current) > 0 ? 0 : 1);

	return books.sort((a, b) => {
		const byRank = rank(a) - rank(b);
		if (byRank !== 0) return byRank;
		if (rank(a) === 1) return a.file.basename.localeCompare(b.file.basename);
		return b.file.stat.mtime - a.file.stat.mtime;
	});
}

/**
 * Turn what was typed into the page prompt into a page number.
 *
 * Accepts an absolute page (`120`), a move relative to the current position
 * (`+15`, `-5`) or a percentage of the book (`40%`). Returns null for anything
 * else, so the prompt can refuse it instead of guessing.
 */
export function parsePositionInput(input: string, current: number, total: number): number | null {
	const text = input.replace(/\s+/g, "");
	let target: number;

	if (/^[+-]\d+$/.test(text)) {
		target = current + Number.parseInt(text, 10);
	} else if (/^\d+(\.\d+)?%$/.test(text)) {
		target = Math.round((Number.parseFloat(text) / 100) * total);
	} else if (/^\d+$/.test(text)) {
		target = Number.parseInt(text, 10);
	} else {
		return null;
	}

	return Math.min(Math.max(target, 0), total);
}

/**
 * Turn a plain note into a book: add the book tag, record its length and
 * position, and give it a status when it has none.
 *
 * With `byPercent`, `current` is a percentage and is written to the
 * percentage property, which is what makes the book track by percent.
 *
 * Returns false when the write was refused.
 */
export async function trackBook(
	app: App,
	file: TFile,
	pages: number,
	current: number,
	settings: ReadingProgressSettings,
	byPercent = false,
): Promise<boolean> {
	try {
		await app.fileManager.processFrontMatter(file, (frontmatter: Frontmatter) => {
			const wanted = settings.bookTag.replace(/^#/, "");
			const raw: unknown = frontmatter.tags;
			// A tags value may be a list or a comma- or space-separated string.
			const tags = Array.isArray(raw)
				? raw.map(String)
				: typeof raw === "string"
					? raw.split(/[,\s]+/).filter((tag) => tag.length > 0)
					: [];
			const tagged = tags.some(
				(tag) => tag.replace(/^#/, "").toLowerCase() === wanted.toLowerCase(),
			);
			if (wanted.length > 0 && !tagged) frontmatter.tags = [...tags, wanted];

			const max = byPercent ? 100 : pages;
			const position = Math.min(Math.max(Math.round(current), 0), max);
			frontmatter[settings.pagesProperty] = pages;
			if (byPercent) {
				frontmatter[settings.percentProperty] = position;
			} else {
				frontmatter[settings.currentPageProperty] = position;
				// A leftover percentage would otherwise take over from the page.
				delete frontmatter[settings.percentProperty];
			}

			const status: unknown = frontmatter[settings.statusProperty];
			const blank = typeof status !== "string" || status.trim().length === 0;
			if (settings.autoStatus && blank) {
				frontmatter[settings.statusProperty] =
					position >= max
						? settings.finishedStatus
						: position > 0
							? settings.readingStatus
							: settings.unreadStatus;
			}
		});
	} catch (error) {
		new Notice(`Reading Goal: could not set up ${file.basename} as a book.`, 6000);
		console.error(error);
		return false;
	}

	return true;
}
