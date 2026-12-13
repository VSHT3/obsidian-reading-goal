import { type App, type TFile, parseFrontMatterAliases, parseLinktext } from "obsidian";

/** How many leading folders two paths share. */
function sharedFolders(a: string, b: string): number {
	const left = a.split("/").slice(0, -1);
	const right = b.split("/").slice(0, -1);
	let shared = 0;
	while (shared < left.length && left[shared] === right[shared]) shared += 1;
	return shared;
}

/**
 * The note a block's `file` option names: a note name, a path, a `[[link]]`,
 * or one of a note's aliases.
 *
 * A name or path wins over an alias, as it does for links. When several notes
 * share the alias, the one nearest the note holding the block is taken, so two
 * readers can keep same-named books in separate folders.
 */
export function resolveNote(app: App, name: string, sourcePath: string): TFile | null {
	const inner = name.trim().replace(/^\[\[/, "").replace(/\]\]$/, "");
	const { path } = parseLinktext(inner.split("|")[0].trim());

	const direct = app.metadataCache.getFirstLinkpathDest(path, sourcePath);
	if (direct) return direct;

	const wanted = path.toLowerCase();
	let best: TFile | null = null;
	let bestScore = -1;
	for (const file of app.vault.getMarkdownFiles()) {
		const aliases = parseFrontMatterAliases(app.metadataCache.getFileCache(file)?.frontmatter);
		if (!aliases?.some((alias) => alias.toLowerCase() === wanted)) continue;

		const score = sharedFolders(file.path, sourcePath);
		if (score > bestScore || (score === bestScore && best && file.path < best.path)) {
			best = file;
			bestScore = score;
		}
	}
	return best;
}
