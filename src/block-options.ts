import type { ReadingProgressSettings } from "./settings";

/**
 * Options written inside a fenced block, as `key: value` lines.
 *
 * Unknown keys are collected so the block can tell the reader it ignored
 * something, rather than silently doing nothing.
 */
export interface ParsedOptions {
	values: Record<string, string>;
	unknown: string[];
}

export function parseOptions(source: string, known: readonly string[]): ParsedOptions {
	const values: Record<string, string> = {};
	const unknown: string[] = [];

	for (const rawLine of source.split("\n")) {
		const line = rawLine.trim();
		if (line.length === 0 || line.startsWith("#")) continue;

		const separator = line.indexOf(":");
		if (separator === -1) {
			unknown.push(line);
			continue;
		}

		const key = line.slice(0, separator).trim().toLowerCase();
		const value = line.slice(separator + 1).trim();
		if (key.length === 0) continue;

		if (!known.includes(key)) {
			unknown.push(key);
			continue;
		}
		values[key] = value;
	}

	return { values, unknown };
}

function bool(value: string | undefined, fallback: boolean): boolean {
	if (value === undefined) return fallback;
	const normalised = value.toLowerCase();
	if (["true", "yes", "on", "1", "show"].includes(normalised)) return true;
	if (["false", "no", "off", "0", "hide"].includes(normalised)) return false;
	return fallback;
}

function count(value: string | undefined, fallback: number, min: number): number {
	if (value === undefined) return fallback;
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
}

function text(value: string | undefined, fallback: string): string {
	const trimmed = value?.trim();
	return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

/** `deadline: none` (or any "off" word) drops the deadline set in settings. */
function deadline(value: string | undefined, fallback: string): string {
	if (value === undefined) return fallback;
	return ["false", "no", "off", "0", "hide", "none", ""].includes(value.toLowerCase()) ? "" : value;
}

/**
 * A label is either hidden, the built-in wording, or a custom template.
 * `label: false` hides it; `label: Page {current}` supplies a template.
 */
export type LabelOption = { kind: "hidden" } | { kind: "default" } | { kind: "custom"; template: string };

function label(value: string | undefined): LabelOption {
	if (value === undefined) return { kind: "default" };
	const normalised = value.toLowerCase();
	if (["false", "no", "off", "0", "hide"].includes(normalised)) return { kind: "hidden" };
	if (["true", "yes", "on", "1", "show"].includes(normalised)) return { kind: "default" };
	return { kind: "custom", template: value };
}

/** Options shared by both block types. */
export interface SharedOptions {
	showPercentage: boolean;
	label: LabelOption;
	color: string | null;
	height: number | null;
}

export const PROGRESS_KEYS = [
	"pages",
	"current",
	"status",
	"small",
	"large",
	"buttons",
	"plus",
	"minus",
	"set",
	"pace",
	"percent",
	"label",
	"color",
	"height",
	"file",
] as const;

export const GOAL_KEYS = [
	"goal",
	"tag",
	"words",
	"inprogress",
	"deadline",
	"percent",
	"label",
	"color",
	"height",
	"details",
] as const;

export interface ProgressOptions extends SharedOptions {
	/** Settings with any per-block property and step overrides applied. */
	settings: ReadingProgressSettings;
	showButtons: boolean;
	/** Show the advance buttons. */
	showPlus: boolean;
	/** Show the rewind buttons. */
	showMinus: boolean;
	/** Show the button that opens the page prompt. */
	showSet: boolean;
	/** Show the pace estimate drawn from the reading log. */
	showPace: boolean;
	/** Render another note's progress instead of the host note's. */
	file: string | null;
	unknown: string[];
}

export function progressOptions(
	source: string,
	base: ReadingProgressSettings,
): ProgressOptions {
	const { values, unknown } = parseOptions(source, PROGRESS_KEYS);

	return {
		settings: {
			...base,
			pagesProperty: text(values.pages, base.pagesProperty),
			currentPageProperty: text(values.current, base.currentPageProperty),
			statusProperty: text(values.status, base.statusProperty),
			smallStep: count(values.small, base.smallStep, 1),
			largeStep: count(values.large, base.largeStep, 1),
		},
		showButtons: bool(values.buttons, base.showButtons),
		showPlus: bool(values.plus, true),
		showMinus: bool(values.minus, base.showMinusButtons),
		showSet: bool(values.set, base.showSetButton),
		showPace: bool(values.pace, base.showPace),
		showPercentage: bool(values.percent, base.showPercentage),
		label: label(values.label),
		color: values.color ?? null,
		height: values.height === undefined ? null : count(values.height, 10, 1),
		file: values.file ?? null,
		unknown,
	};
}

export interface GoalOptions extends SharedOptions {
	settings: ReadingProgressSettings;
	showDetails: boolean;
	unknown: string[];
}

export function goalOptions(source: string, base: ReadingProgressSettings): GoalOptions {
	const { values, unknown } = parseOptions(source, GOAL_KEYS);

	return {
		settings: {
			...base,
			pageGoal: count(values.goal, base.pageGoal, 1),
			bookTag: text(values.tag, base.bookTag),
			wordsPerPage: count(values.words, base.wordsPerPage, 0),
			countBooksInProgress: bool(values.inprogress, base.countBooksInProgress),
			goalDeadline: deadline(values.deadline, base.goalDeadline),
		},
		showPercentage: bool(values.percent, base.showPercentage),
		label: label(values.label),
		showDetails: bool(values.details, base.showDetails),
		color: values.color ?? null,
		height: values.height === undefined ? null : count(values.height, 10, 1),
		unknown,
	};
}

export const DAYS_KEYS = ["month", "days", "tag", "color", "height"] as const;

export interface DaysOptions {
	settings: ReadingProgressSettings;
	/** A month as YYYY-MM, or null for the current one. */
	month: string | null;
	/** The last so many days up to today; wins over `month`. */
	days: number | null;
	color: string | null;
	height: number | null;
	/** Values the block could not use, worded for the reader. */
	problems: string[];
	unknown: string[];
}

export function daysOptions(source: string, base: ReadingProgressSettings): DaysOptions {
	const { values, unknown } = parseOptions(source, DAYS_KEYS);
	const problems: string[] = [];

	let month: string | null = null;
	if (values.month !== undefined) {
		const match = /^(\d{4})-(\d{2})$/.exec(values.month);
		if (match && Number(match[2]) >= 1 && Number(match[2]) <= 12) month = values.month;
		else problems.push(`Ignored month "${values.month}": write it as YYYY-MM.`);
	}

	let days: number | null = null;
	if (values.days !== undefined) {
		days = count(values.days, 0, 1) || null;
		if (days === null) problems.push(`Ignored days "${values.days}": write a whole number of days.`);
	}

	if (days !== null && month !== null) {
		problems.push(`Ignored month "${month}": the days option is used instead.`);
		month = null;
	}

	return {
		settings: { ...base, bookTag: text(values.tag, base.bookTag) },
		month,
		days,
		color: values.color ?? null,
		height: values.height === undefined ? null : count(values.height, 10, 1),
		problems,
		unknown,
	};
}
