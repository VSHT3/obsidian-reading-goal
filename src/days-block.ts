import { Keymap, MarkdownRenderChild, debounce, moment } from "obsidian";
import type ReadingProgressPlugin from "./main";
import { daysOptions, type DaysOptions } from "./block-options";
import { readingDays, type BookLog, type DayReading } from "./daily";
import { readLog } from "./history";
import { plural } from "./pace";
import { isBookNote, readBookState } from "./progress";

const ISO_DAY = "YYYY-MM-DD";

/**
 * What was read on each day, from the books' reading logs.
 *
 * Reading every log means reading every book note, so the block repaints on a
 * debounce like the goal block, and a slow read cannot fill a newer repaint.
 */
export class DaysBlock extends MarkdownRenderChild {
	private readonly plugin: ReadingProgressPlugin;
	private readonly sourcePath: string;
	private readonly source: string;
	private readonly scheduleRender: () => void;
	private generation = 0;

	constructor(
		containerEl: HTMLElement,
		plugin: ReadingProgressPlugin,
		sourcePath: string,
		source: string,
	) {
		super(containerEl);
		this.plugin = plugin;
		this.sourcePath = sourcePath;
		this.source = source;
		this.scheduleRender = debounce(() => void this.render(), 400, true);
	}

	onload(): void {
		const { metadataCache } = this.plugin.app;
		// Only a book note can change a log; "resolved" catches everything else.
		this.registerEvent(
			metadataCache.on("changed", (file) => {
				const { settings } = daysOptions(this.source, this.plugin.settings);
				if (isBookNote(metadataCache.getFileCache(file), settings)) this.scheduleRender();
			}),
		);
		this.registerEvent(this.plugin.app.metadataCache.on("resolved", this.scheduleRender));
		this.registerEvent(this.plugin.events.on("settings-changed", () => void this.render()));
		void this.render();
	}

	private async render(): Promise<void> {
		const generation = ++this.generation;
		const options = daysOptions(this.source, this.plugin.settings);
		const { settings } = options;

		const today = moment().startOf("day");
		const first = options.days
			? today.clone().subtract(options.days - 1, "days")
			: (options.month ? moment(options.month, "YYYY-MM", true) : today.clone()).startOf("month");
		const last = options.days ? today.clone() : first.clone().endOf("month");
		const title = options.days
			? options.days === 1
				? "Today"
				: `Last ${plural(options.days, "day")}`
			: first.format("MMMM YYYY");

		const logs = settings.enableHistory ? await this.collectLogs(options) : [];
		if (generation !== this.generation) return;

		const root = this.containerEl;
		root.empty();
		root.addClass("reading-progress", "reading-progress-days");

		if (!settings.enableHistory) {
			root.createDiv({
				cls: "reading-progress-empty",
				text: "Reading Goal: turn on Keep a dated reading log in the plugin settings to see what you read each day.",
			});
			this.renderProblems(root, options);
			return;
		}

		const days = readingDays(logs, first.format(ISO_DAY), last.format(ISO_DAY));
		const pages = days.reduce((sum, day) => sum + day.pages, 0);

		root.createDiv({
			cls: "reading-progress-label",
			text:
				days.length === 0
					? `${title}: no reading logged.`
					: options.days === 1
						? `${title}: ${plural(pages, "page")}.`
						: `${title}: ${plural(pages, "page")} on ${plural(days.length, "day")}.`,
		});

		for (const day of days) {
			const dayEl = root.createDiv({ cls: "reading-progress-day" });
			dayEl.createDiv({
				cls: "reading-progress-day-heading",
				text: `${moment(day.day, ISO_DAY).format("ddd D MMMM")} \u00b7 ${plural(day.pages, "page")}`,
			});
			for (const book of day.books) this.renderBook(dayEl, book, options);
		}

		this.renderProblems(root, options);
	}

	private async collectLogs(options: DaysOptions): Promise<BookLog[]> {
		const { app } = this.plugin;
		const { settings } = options;

		const books = app.vault
			.getMarkdownFiles()
			.filter((file) => isBookNote(app.metadataCache.getFileCache(file), settings));

		return Promise.all(
			books.map(async (file) => {
				const content = await app.vault.cachedRead(file);
				const entries = readLog(content, settings.historyHeading).flatMap((entry) => {
					const date = moment(entry.date, settings.historyDateFormat, true);
					return date.isValid() ? [{ day: date.format(ISO_DAY), page: entry.page }] : [];
				});
				const { total } = readBookState(app.metadataCache.getFileCache(file), settings);
				return { path: file.path, title: file.basename, total, entries };
			}),
		);
	}

	private renderBook(parent: HTMLElement, book: DayReading, options: DaysOptions): void {
		const row = parent.createDiv({ cls: "reading-progress-day-row" });

		const link = row.createEl("a", {
			cls: "internal-link reading-progress-day-title",
			text: book.title,
			href: book.path,
		});
		link.dataset.href = book.path;
		this.registerDomEvent(link, "click", (event) => {
			event.preventDefault();
			void this.plugin.app.workspace.openLinkText(book.path, this.sourcePath, Keymap.isModEvent(event));
		});

		const barCell = row.createDiv({ cls: "reading-progress-day-bar" });
		if (book.total !== null && book.total > 0) {
			// The pages read before the day, faint, then the day's own pages.
			const track = barCell.createDiv({ cls: "reading-progress-track" });
			const span = book.total;
			const height = options.height ?? options.settings.barHeight;
			track.style.height = `${height}px`;
			track.setAttrs({
				role: "img",
				"aria-label": `${book.title}: pages ${book.from.toLocaleString()} to ${book.to.toLocaleString()} of ${span.toLocaleString()}`,
			});

			const color = options.color || options.settings.barColor;
			for (const [cls, start, end] of [
				["reading-progress-day-before", 0, book.from],
				["reading-progress-day-gain", book.from, book.to],
			] as const) {
				const segment = track.createDiv({ cls: `reading-progress-fill reading-progress-day-segment ${cls}` });
				segment.style.left = `${((Math.min(start, span) / span) * 100).toFixed(2)}%`;
				segment.style.width = `${((Math.max(Math.min(end, span) - start, 0) / span) * 100).toFixed(2)}%`;
				if (color) segment.style.backgroundColor = color;
			}
		}

		const count = row.createDiv({ cls: "reading-progress-day-count", text: `+${book.pages.toLocaleString()}` });
		const of = book.total === null ? "" : ` of ${book.total.toLocaleString()}`;
		count.setAttr(
			"aria-label",
			`Page ${book.from.toLocaleString()} to ${book.to.toLocaleString()}${of}`,
		);
	}

	private renderProblems(root: HTMLElement, options: DaysOptions): void {
		for (const problem of options.problems) {
			root.createDiv({ cls: "reading-progress-empty", text: problem });
		}
		if (options.unknown.length > 0) {
			root.createDiv({
				cls: "reading-progress-empty",
				text: `Ignored unknown option${options.unknown.length > 1 ? "s" : ""}: ${options.unknown.join(", ")}.`,
			});
		}
	}
}
