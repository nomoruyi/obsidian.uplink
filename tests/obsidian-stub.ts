// Stand-in for the obsidian module in tests: only what the plugin's code touches.
import momentLib from "moment";

export const moment = momentLib;

export class TFile {
	path = "";
	basename = "";
	extension = "md";
	parent: unknown = null;
}

export class MarkdownView {}
export class PluginSettingTab {}
export class Setting {}
export class SecretComponent {}

export const notices: string[] = [];
export class Notice {
	constructor(message: string) {
		notices.push(message);
	}
}

/** Set `net.handler` in a test to answer the plugin's requests. */
export const net: { handler: (req: { url: string; body?: string }) => Promise<unknown> } = {
	handler: async () => {
		throw new Error("offline");
	},
};
export const requestUrl = (req: { url: string; body?: string }) => net.handler(req);
