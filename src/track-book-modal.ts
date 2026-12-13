import { App, Modal, Setting, TFile, type TextComponent } from "obsidian";
import { pageAt, readBookState, trackBook } from "./progress";
import type { ReadingProgressSettings } from "./settings";

/** Asks for a book's length and position, then turns the note into a book. */
export class TrackBookModal extends Modal {
	private readonly file: TFile;
	private readonly settings: ReadingProgressSettings;

	constructor(app: App, file: TFile, settings: ReadingProgressSettings) {
		super(app);
		this.file = file;
		this.settings = settings;
	}

	onOpen(): void {
		const { contentEl, file, settings } = this;
		const state = readBookState(this.app.metadataCache.getFileCache(file), settings);

		this.setTitle(`Track ${file.basename} as a book`);

		let pages = "";
		let byPercent = state.percent !== null;
		let current = String(state.percent ?? state.current);

		const submit = () => {
			const total = Number.parseInt(pages.trim(), 10);
			if (!Number.isFinite(total) || total < 1) return;
			const position = Number.parseInt(current.trim(), 10);
			this.close();
			void trackBook(
				this.app,
				file,
				total,
				Number.isFinite(position) ? position : 0,
				settings,
				byPercent,
			);
		};

		const numeric = (el: HTMLInputElement) => {
			el.type = "number";
			el.min = "0";
			el.inputMode = "numeric";
			el.addEventListener("keydown", (event) => {
				if (event.key === "Enter" && !event.isComposing) {
					event.preventDefault();
					submit();
				}
			});
		};

		new Setting(contentEl)
			.setName("Total pages")
			.setDesc(`Written to the "${settings.pagesProperty}" property. This is what the book adds to the goal.`)
			.addText((text) => {
				text.setPlaceholder("435").onChange((value) => {
					pages = value;
				});
				numeric(text.inputEl);
				window.setTimeout(() => text.inputEl.focus(), 0);
			});

		new Setting(contentEl)
			.setName("Track progress by")
			.setDesc("Percentage suits e-readers, whose page numbers change with the font size.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("pages", "Page")
					.addOption("percent", "Percentage")
					.setValue(byPercent ? "percent" : "pages")
					.onChange((value) => {
						byPercent = value === "percent";
						// Carry the position across units, so a page is not written as a percentage.
						const total = Number.parseInt(pages.trim(), 10);
						const position = Number.parseInt(current.trim(), 10);
						const converted =
							Number.isFinite(total) && total > 0 && Number.isFinite(position)
								? byPercent
									? Math.min(Math.round((position / total) * 100), 100)
									: pageAt(Math.min(position, 100), total)
								: 0;
						current = String(converted);
						positionText?.setValue(current);
						describe();
					}),
			);

		let positionText: TextComponent | null = null;
		const position = new Setting(contentEl).addText((text) => {
			positionText = text;
			text.setValue(current).onChange((value) => {
				current = value;
			});
			numeric(text.inputEl);
		});
		const describe = () => {
			position
				.setName(byPercent ? "Current percentage" : "Current page")
				.setDesc(
					`Written to the "${byPercent ? settings.percentProperty : settings.currentPageProperty}" property.`,
				);
		};
		describe();

		contentEl.createDiv({
			cls: "reading-progress-modal-preview",
			text: `Also adds the #${settings.bookTag.replace(/^#/, "")} tag, so the book counts toward the goal.`,
		});

		new Setting(contentEl)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((button) => button.setButtonText("Track").setCta().onClick(submit));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
