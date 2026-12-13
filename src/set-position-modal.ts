import { App, Modal, Setting, TFile } from "obsidian";
import { formatPercent } from "./bar";
import { finishBook, pageAt, parsePositionInput, readBookState, writePosition } from "./progress";
import type { ReadingProgressSettings } from "./settings";

/**
 * Prompts for a new position and writes it.
 *
 * The field takes a page, a relative move or a percentage; for a book tracked
 * by percentage it takes a percentage or a relative move. The step buttons
 * exist for phones, whose numeric keyboard has no plus or per cent key.
 */
export class SetPositionModal extends Modal {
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
		const total = state.total ?? 0;
		const byPercent = state.percent !== null;
		// Positions in the field are in the book's own unit.
		const current = state.percent ?? state.current;
		const max = byPercent ? 100 : total;

		this.setTitle(file.basename);

		let input: HTMLInputElement | null = null;
		let preview: HTMLElement | null = null;
		const target = () => {
			const raw = input?.value ?? "";
			if (!byPercent) return parsePositionInput(raw, current, max);
			// A bare number is already a percentage here, so "40", "40%" and "40.5" all work.
			const text = raw.trim().replace(/%$/, "");
			return parsePositionInput(/^\d+(\.\d+)?$/.test(text) ? `${text}%` : text, current, max);
		};

		const refresh = () => {
			const position = target();
			preview?.setText(
				position === null
					? byPercent
						? "Enter a percentage."
						: "Enter a page number."
					: byPercent
						? `${position}% \u00b7 about page ${pageAt(position, total).toLocaleString()} of ${total.toLocaleString()}`
						: `Page ${position.toLocaleString()} of ${total.toLocaleString()} \u00b7 ${formatPercent(total > 0 ? position / total : 0)}`,
			);
			preview?.toggleClass("is-invalid", position === null);
		};

		const submit = () => {
			const position = target();
			if (position === null) return;
			this.close();
			void writePosition(this.app, file, position, settings);
		};

		new Setting(contentEl)
			.setName(byPercent ? "Percentage" : "Page")
			.setDesc(
				byPercent
					? "A percentage such as 40, or a move such as +5 or -2."
					: "A page number, a move such as +15 or -5, or a percentage such as 40%.",
			)
			.addText((text) => {
				input = text.inputEl;
				text.setValue(String(current)).onChange(refresh);
				input.inputMode = "numeric";
				input.enterKeyHint = "done";
				input.addEventListener("keydown", (event) => {
					if (event.key === "Enter" && !event.isComposing) {
						event.preventDefault();
						submit();
					}
				});
			});

		const steps = [...new Set([-settings.largeStep, -settings.smallStep, settings.smallStep, settings.largeStep])];
		const unit = byPercent ? "%" : "";
		const row = contentEl.createDiv({ cls: "reading-progress-buttons reading-progress-modal-steps" });
		for (const step of steps) {
			const button = row.createEl("button", {
				text: `${step > 0 ? `+${step}` : String(step)}${unit}`,
				cls: "reading-progress-button",
			});
			button.addEventListener("click", () => {
				if (!input) return;
				const next = Math.min(Math.max((target() ?? current) + step, 0), max);
				input.value = String(next);
				refresh();
			});
		}

		preview = contentEl.createDiv({ cls: "reading-progress-modal-preview" });

		new Setting(contentEl)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((button) =>
				button.setButtonText("Mark finished").onClick(() => {
					this.close();
					void finishBook(this.app, file, settings);
				}),
			)
			.addButton((button) => button.setButtonText("Set").setCta().onClick(submit));

		refresh();
		// Focus after the modal has taken focus itself, or the selection is lost.
		window.setTimeout(() => {
			input?.focus();
			input?.select();
		}, 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
