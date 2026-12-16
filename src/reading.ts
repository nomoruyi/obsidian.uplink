import { App, MarkdownPostProcessorContext, TFile } from "obsidian";
import { headingMarker } from "./core";
import { createRefreshButton, SectionAction } from "./button";

export function readingModeProcessor(
	app: App,
	getToken: () => string,
	onAction: SectionAction,
) {
	return (el: HTMLElement, ctx: MarkdownPostProcessorContext): void => {
		const headings = el.findAll("h1, h2, h3, h4, h5, h6");
		const token = getToken();
		for (const h of headings) {
			const section = ctx.getSectionInfo(h);
			if (!section) continue;
			const rawLine = section.text.split("\n")[section.lineStart];
			const marker = headingMarker(rawLine, token);
			if (!marker) continue;
			const file = app.vault.getAbstractFileByPath(ctx.sourcePath);
			if (!(file instanceof TFile)) continue;
			const lineNo = section.lineStart;
			h.appendChild(
				createRefreshButton(marker.kind, (btn) =>
					onAction(marker.kind, file, lineNo, btn),
				),
			);
		}
	};
}
