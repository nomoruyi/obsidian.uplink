import { Editor, MarkdownFileInfo, MarkdownView, Menu, Plugin } from "obsidian";
import {
	DEFAULT_SETTINGS,
	UplinkSettings,
	UplinkSettingTab,
} from "./src/settings";
import { livePreviewExtension } from "./src/livepreview";
import { readingModeProcessor } from "./src/reading";
import { resetSection } from "./src/section-edit";
import { SectionAction } from "./src/button";
import { SyncService } from "./src/sync/sync-service";
import { addMarker, headingLevel, isMarkedHeading, removeMarker } from "./src/core";

export default class UplinkPlugin extends Plugin {
	settings: UplinkSettings = DEFAULT_SETTINGS;

	async onload() {
		await this.loadSettings();
		const getToken = () => this.settings.markerToken;

		const sync = new SyncService(this.app, () => this.settings);

		const onAction: SectionAction = (kind, file, line, button) => {
			if (kind === "reset") {
				void resetSection(this.app, file, line, getToken());
				return;
			}
			button.addClass("is-busy");
			const done =
				kind === "sync"
					? sync.refreshNote(file, true, line)
					: sync.refreshSection(file, line, kind, true);
			void done.finally(() => button.removeClass("is-busy"));
		};

		this.registerEditorExtension(
			livePreviewExtension(this.app, getToken, onAction),
		);
		this.registerMarkdownPostProcessor(
			readingModeProcessor(this.app, getToken, onAction),
		);
		this.addSettingTab(new UplinkSettingTab(this.app, this));

		this.addCommand({
			id: "reset-section-under-cursor",
			name: "Reset section under cursor",
			editorCallback: (editor: Editor, ctx: MarkdownView | MarkdownFileInfo) => {
				const file = ctx.file;
				if (!file) return;
				const headingLine = this.findHeadingAtCursor(editor);
				if (headingLine === null) return;
				void resetSection(this.app, file, headingLine, getToken());
			},
		});

		this.addCommand({
			id: "toggle-reset-marker",
			name: "Toggle reset marker on heading under cursor",
			editorCallback: (editor: Editor) => {
				const cursor = editor.getCursor();
				const line = editor.getLine(cursor.line);
				if (headingLevel(line) === null) return;
				const token = getToken();
				const updated = isMarkedHeading(line, token)
					? removeMarker(line, token)
					: addMarker(line, token);
				editor.setLine(cursor.line, updated);
			},
		});

		this.addCommand({
			id: "sync-note",
			name: "Sync tickets and pull requests in this note",
			checkCallback: (checking: boolean) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== "md") return false;
				if (!checking) void sync.refreshNote(file, true);
				return true;
			},
		});

		this.registerEvent(
			this.app.workspace.on("file-open", (file) => void sync.maybeAutoRefresh(file)),
		);
		this.app.workspace.onLayoutReady(
			() => void sync.maybeAutoRefresh(this.app.workspace.getActiveFile()),
		);

		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu: Menu, editor: Editor) => {
				const cursor = editor.getCursor();
				const line = editor.getLine(cursor.line);
				if (headingLevel(line) === null) return;
				const token = getToken();
				const marked = isMarkedHeading(line, token);
				menu.addItem((item) =>
					item
						.setTitle(
							marked ? "Remove reset button" : "Add reset button to heading",
						)
						.setIcon("rotate-ccw")
						.onClick(() => {
							const updated = marked
								? removeMarker(line, token)
								: addMarker(line, token);
							editor.setLine(cursor.line, updated);
						}),
				);
			}),
		);
	}

	onunload() {}

	private findHeadingAtCursor(editor: Editor): number | null {
		for (let i = editor.getCursor().line; i >= 0; i--) {
			if (headingLevel(editor.getLine(i)) !== null) return i;
		}
		return null;
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}
