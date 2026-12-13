/**
 * Minimal stand-in for the parts of the Obsidian runtime that src/progress.ts
 * touches. Enough to exercise the real logic outside the app.
 */

// Type-only import of the real declarations, so the doubles stay assignable
// where plugin code expects Obsidian's own types. esbuild erases it, and at
// bundle time "obsidian" is aliased to this file.
import type { Vault } from "obsidian";

export class TFile {
	path: string;
	basename: string;
	name: string;
	extension = "md";
	// Present so the double stays structurally assignable to the real TFile;
	// nothing under test reads them.
	parent = null;
	vault = null as unknown as Vault;
	stat = { ctime: 0, mtime: 0, size: 0 };

	constructor(path: string) {
		this.path = path;
		this.name = path.replace(/^.*\//, "");
		this.basename = this.name.replace(/\.md$/, "");
	}
}

export interface CachedMetadata {
	frontmatter?: Record<string, unknown>;
}

export const notices: string[] = [];

export class Notice {
	constructor(message: string) {
		notices.push(message);
	}
}

export function getAllTags(cache: CachedMetadata): string[] | null {
	const raw = cache.frontmatter?.tags;
	if (!raw) return null;
	const list = Array.isArray(raw) ? raw : [raw];
	return list.map((tag) => `#${String(tag).replace(/^#/, "")}`);
}

export function parseLinktext(linktext: string): { path: string; subpath: string } {
	const index = linktext.indexOf("#");
	return index === -1
		? { path: linktext, subpath: "" }
		: { path: linktext.slice(0, index), subpath: linktext.slice(index) };
}

export function parseFrontMatterAliases(frontmatter: Record<string, unknown> | null | undefined): string[] | null {
	const raw = frontmatter?.aliases ?? frontmatter?.alias;
	if (Array.isArray(raw)) return raw.map((alias) => String(alias).trim());
	return typeof raw === "string" ? raw.split(",").map((alias) => alias.trim()) : null;
}

/** Fixed clock, so log dates are deterministic in tests. */
export const FIXED_DATE = "2026-09-01";

export function moment(): { format: (pattern: string) => string } {
	return { format: () => FIXED_DATE };
}

/** A vault of in-memory notes with frontmatter, mimicking the real APIs. */
export class FakeApp {
	private readonly files = new Map<string, Record<string, unknown>>();
	/** Set a path here to make processFrontMatter throw, as malformed YAML does. */
	malformed: string | null = null;

	add(path: string, frontmatter: Record<string, unknown>): TFile {
		this.files.set(path, { ...frontmatter });
		return new TFile(path);
	}

	frontmatterOf(path: string): Record<string, unknown> {
		const found = this.files.get(path);
		if (!found) throw new Error(`no such note: ${path}`);
		return found;
	}

	readonly metadataCache = {
		getFileCache: (file: TFile): CachedMetadata | null => {
			const frontmatter = this.files.get(file.path);
			return frontmatter ? { frontmatter } : null;
		},
		/** Exact paths and basenames; Obsidian's own matching is looser. */
		getFirstLinkpathDest: (linkpath: string): TFile | null => {
			const wanted = linkpath.toLowerCase();
			const path = [...this.files.keys()].find(
				(candidate) =>
					candidate.toLowerCase() === wanted ||
					candidate.toLowerCase() === `${wanted}.md` ||
					new TFile(candidate).basename.toLowerCase() === wanted,
			);
			return path === undefined ? null : new TFile(path);
		},
	};

	/** Note bodies, keyed by path. Only touched by the reading log. */
	private readonly bodies = new Map<string, string>();

	body(path: string): string {
		return this.bodies.get(path) ?? "";
	}

	setBody(path: string, content: string): void {
		this.bodies.set(path, content);
	}

	readonly vault = {
		getMarkdownFiles: (): TFile[] => [...this.files.keys()].map((path) => new TFile(path)),
		process: async (file: TFile, fn: (content: string) => string): Promise<string> => {
			const next = fn(this.bodies.get(file.path) ?? "");
			this.bodies.set(file.path, next);
			return next;
		},
	};

	readonly fileManager = {
		processFrontMatter: async (
			file: TFile,
			fn: (frontmatter: Record<string, unknown>) => void,
		): Promise<void> => {
			if (this.malformed === file.path) {
				const error = new Error("Nested mappings are not allowed");
				error.name = "YAMLParseError";
				throw error;
			}
			const frontmatter = this.files.get(file.path);
			if (!frontmatter) throw new Error(`no such note: ${file.path}`);
			fn(frontmatter);
		},
	};
}
