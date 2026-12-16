import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The obsidian package ships types only; tests of code that imports it get a stand-in.
export default defineConfig({
	test: {
		alias: { obsidian: fileURLToPath(new URL("./tests/obsidian-stub.ts", import.meta.url)) },
	},
});
