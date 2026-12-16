import { App, Editor, MarkdownView, TFile } from "obsidian";
import {
	relocateHeading,
	resetCheckboxLine,
	resolveRange,
	sectionChanges,
} from "./core";

/** The file's editor, when it is the active view and in source mode. */
function sourceEditor(app: App, file: TFile): Editor | null {
	const view = app.workspace.getActiveViewOfType(MarkdownView);
	return view && view.file?.path === file.path && view.getMode() === "source"
		? view.editor
		: null;
}

export async function currentLines(app: App, file: TFile): Promise<string[]> {
	const editor = sourceEditor(app, file);
	return (editor ? editor.getValue() : await app.vault.read(file)).split("\n");
}

/**
 * Re-reads the note, finds the heading again by its marker, and replaces the
 * section body with `transform(body)`. Returns true when something was written.
 */
export async function applyToSection(
	app: App,
	file: TFile,
	headingLine: number,
	token: string,
	transform: (body: string[]) => string[],
): Promise<boolean> {
	const editor = sourceEditor(app, file);
	if (editor) {
		const lines = editor.getValue().split("\n");
		const idx = relocateHeading(lines, headingLine, token);
		if (idx === null) return false;
		const range = resolveRange(lines, idx);
		const changes = sectionChanges(
			lines,
			range,
			transform(lines.slice(range.start, range.end)),
		);
		if (changes.length === 0) return false;
		// One transaction = one atomic undo step.
		editor.transaction({ changes });
		return true;
	}

	let written = false;
	await app.vault.process(file, (data) => {
		const lines = data.split("\n");
		const idx = relocateHeading(lines, headingLine, token);
		if (idx === null) return data;
		const range = resolveRange(lines, idx);
		const next = transform(lines.slice(range.start, range.end));
		if (sectionChanges(lines, range, next).length === 0) return data;
		written = true;
		return [
			...lines.slice(0, range.start),
			...next,
			...lines.slice(range.end),
		].join("\n");
	});
	return written;
}

export async function resetSection(
	app: App,
	file: TFile,
	headingLine: number,
	token: string,
): Promise<void> {
	await applyToSection(app, file, headingLine, token, (body) =>
		body.map(resetCheckboxLine),
	);
}
