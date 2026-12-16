import { App, PluginSettingTab, SecretComponent, Setting } from "obsidian";
import type UplinkPlugin from "../main";
import { SYNC_ALL_TOKEN, SYNC_TOKENS } from "./core";

export interface UplinkSettings {
	markerToken: string;
	azureOrgUrl: string;
	azureProject: string;
	azureTeam: string;
	azureBoard: string;
	/** Comma or line separated. */
	workItemTypes: string;
	firstColumn: string;
	lastColumn: string;
	widerIterations: boolean;
	/** Name of the secret that holds the token; the token itself stays on the device. */
	azureSecret: string;
	/** "owner/name", comma or line separated. */
	githubRepos: string;
	githubSecret: string;
	staleDays: number;
	autoRefresh: boolean;
	noteNameFormat: string;
}

export const DEFAULT_SETTINGS: UplinkSettings = {
	markerToken: "reset",
	azureOrgUrl: "",
	azureProject: "",
	azureTeam: "",
	azureBoard: "Stories",
	workItemTypes: "User Story, Bug, Refactoring",
	firstColumn: "Planned",
	lastColumn: "Implementation",
	widerIterations: false,
	azureSecret: "",
	githubRepos: "",
	githubSecret: "",
	staleDays: 7,
	autoRefresh: true,
	noteNameFormat: "",
};

type KeysOf<T> = {
	[K in keyof UplinkSettings]: UplinkSettings[K] extends T ? K : never;
}[keyof UplinkSettings];

export class UplinkSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: UplinkPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl).setName("Checklist reset").setHeading();
		new Setting(containerEl)
			.setName("Marker token")
			.setDesc("Headings containing %%<token>%% get a reset button. Default: reset")
			.addText((text) =>
				text
					.setPlaceholder("reset")
					.setValue(this.plugin.settings.markerToken)
					.onChange(async (value) => {
						const token = value.trim();
						// "tickets", "prs" and "sync" are the markers of the synced lists.
						const taken = [...Object.values(SYNC_TOKENS), SYNC_ALL_TOKEN].includes(token);
						this.plugin.settings.markerToken = !token || taken ? "reset" : token;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Azure DevOps")
			.setDesc("Fills the list under a heading marked %%tickets%%.")
			.setHeading();
		this.text("Organisation URL", "", "azureOrgUrl", "https://dev.azure.com/your-organisation");
		this.text("Project", "", "azureProject");
		this.text("Team", "", "azureTeam");
		this.text("Board", "The board whose columns become the tags.", "azureBoard");
		this.text("Work item types", "Separated by commas.", "workItemTypes");
		this.text("First column", "Tickets from the first to the last column, in board order, are listed.", "firstColumn");
		this.text("Last column", "A ticket that moves past this column is ticked.", "lastColumn");
		this.toggle(
			"Also previous and next iteration",
			"Off: only tickets in the team's current iteration.",
			"widerIterations",
		);
		this.secret(
			"Token",
			"Personal access token with read access to work items. Kept on this device only, not in the vault.",
			"azureSecret",
		);

		new Setting(containerEl)
			.setName("GitHub")
			.setDesc("Fills the list under a heading marked %%prs%%.")
			.setHeading();
		this.text("Repositories", "owner/name, separated by commas.", "githubRepos", "owner/name");
		this.secret(
			"Token",
			"Personal access token that can read the pull requests of these repositories. Kept on this device only, not in the vault.",
			"githubSecret",
		);

		new Setting(containerEl).setName("Refresh").setHeading();
		this.toggle(
			"Refresh when the current note opens",
			"At most every 30 minutes. Needs the note name format below.",
			"autoRefresh",
		);
		this.text(
			"Note name format",
			"The moment.js format of your periodic note names, the same as in Periodic Notes. It tells which note is the current one (automatic refresh) and which is the previous one (unfinished sub-items are taken over). Empty switches both off.",
			"noteNameFormat",
			"[W]ww - gggg",
		);
		new Setting(containerEl)
			.setName("Stale after (days)")
			.setDesc("Open lines not updated for longer than this show their age. 0 switches the marker off.")
			.addText((text) =>
				text.setValue(String(this.plugin.settings.staleDays)).onChange(async (value) => {
					const days = Number.parseInt(value, 10);
					this.plugin.settings.staleDays =
						Number.isFinite(days) && days >= 0 ? days : DEFAULT_SETTINGS.staleDays;
					await this.plugin.saveSettings();
				}),
			);
	}

	private text(name: string, desc: string, key: KeysOf<string>, placeholder = ""): void {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc(desc)
			.addText((text) =>
				text
					.setPlaceholder(placeholder)
					.setValue(this.plugin.settings[key])
					.onChange(async (value) => {
						this.plugin.settings[key] = value.trim();
						await this.plugin.saveSettings();
					}),
			);
	}

	private toggle(name: string, desc: string, key: KeysOf<boolean>): void {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc(desc)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings[key]).onChange(async (value) => {
					this.plugin.settings[key] = value;
					await this.plugin.saveSettings();
				}),
			);
	}

	/** Stores the secret's name; Obsidian keeps the value in its secret storage. */
	private secret(name: string, desc: string, key: KeysOf<string>): void {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc(desc)
			.addComponent((el) =>
				new SecretComponent(this.app, el)
					.setValue(this.plugin.settings[key])
					.onChange(async (value) => {
						this.plugin.settings[key] = value;
						await this.plugin.saveSettings();
					}),
			);
	}
}
