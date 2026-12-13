import type { ReadingProgressSettings } from "./settings";

/**
 * The bundled Base, generated against the configured property names.
 *
 * The `bar` formula uses the core `html()` function, so the table renders a
 * progress bar even in vaults where this plugin is disabled. The final view is
 * the plugin's own Bases view type, which draws richer bars.
 */
export function baseTemplate(settings: ReadingProgressSettings): string {
	const pages = settings.pagesProperty;
	const current = settings.currentPageProperty;
	const percent = settings.percentProperty;
	const status = settings.statusProperty;
	const words = settings.wordsPerPage;

	// A book tracked by percentage has no page property; its page is worked out.
	return `filters:
  and:
    - file.hasTag("${settings.bookTag}")
formulas:
  page: 'if(${percent} || ${percent} == 0, (${pages} * ${percent} / 100).round(0), if(${current}, ${current}, 0))'
  percent: 'if(${pages}, ((formula.page / ${pages}) * 100).round(0) + "%", "")'
  remaining: 'if(${pages}, ${pages} - formula.page, "")'
  words: 'if(${pages}, ${pages} * ${words}, "")'
  bar: 'if(${pages}, html("<progress value=\\"" + formula.page + "\\" max=\\"" + ${pages} + "\\"></progress>"), "")'
properties:
  formula.page:
    displayName: Page
  note.${pages}:
    displayName: Length
  note.${status}:
    displayName: Status
  formula.bar:
    displayName: Progress
  formula.percent:
    displayName: "%"
  formula.remaining:
    displayName: Left
  formula.words:
    displayName: Words
views:
  - type: table
    name: Reading now
    filters:
      and:
        - '${status} == "${settings.readingStatus}"'
    order:
      - file.name
      - formula.bar
      - formula.percent
      - formula.page
      - note.${pages}
      - formula.remaining
    sort:
      - property: formula.percent
        direction: DESC
    summaries:
      formula.page: Sum
      formula.remaining: Sum

  - type: table
    name: Finished
    filters:
      and:
        - '${status} == "${settings.finishedStatus}"'
    order:
      - file.name
      - note.${pages}
    sort:
      - property: file.mtime
        direction: DESC
    summaries:
      note.${pages}: Sum
      formula.words: Sum

  - type: table
    name: To read
    filters:
      and:
        - '${status} == "${settings.unreadStatus}"'
    order:
      - file.name
      - note.${pages}
    sort:
      - property: file.name
        direction: ASC
    summaries:
      note.${pages}: Sum

  - type: cards
    name: Shelf
    order:
      - file.name
      - formula.percent

  - type: reading-progress
    name: Progress bars
    filters:
      and:
        - 'formula.page > 0'
`;
}
