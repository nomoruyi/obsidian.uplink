import { setIcon, TFile } from "obsidian";
import type { MarkerKind } from "./core";

export type SectionAction = (
	kind: MarkerKind,
	file: TFile,
	line: number,
	button: HTMLElement,
) => void;

const BUTTONS: Record<MarkerKind, { icon: string; label: string }> = {
	reset: { icon: "rotate-ccw", label: "Reset checkboxes in this section" },
	tickets: { icon: "refresh-cw", label: "Refresh tickets" },
	prs: { icon: "refresh-cw", label: "Refresh pull requests" },
	sync: { icon: "refresh-cw", label: "Refresh tickets and pull requests in this section" },
};

export function createRefreshButton(
	kind: MarkerKind,
	onClick: (button: HTMLElement) => void,
): HTMLElement {
	const btn = createSpan({ cls: "uplink-button" });
	setIcon(btn, BUTTONS[kind].icon);
	btn.setAttribute("aria-label", BUTTONS[kind].label);
	btn.addEventListener("click", (e) => {
		e.preventDefault();
		e.stopPropagation();
		onClick(btn);
	});
	return btn;
}
