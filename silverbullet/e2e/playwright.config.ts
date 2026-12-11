import { defineConfig } from "@playwright/test";

export default defineConfig({
	testDir: ".",
	testMatch: "**/*.spec.ts",
	timeout: 45_000,
	expect: { timeout: 12_000 },
	use: {
		baseURL: process.env.SB_TEST_URL || "http://127.0.0.1:31272",
		channel: process.env.SB_TEST_BROWSER_CHANNEL,
		trace: "retain-on-failure",
	},
	outputDir: "../../dist/silverbullet-playwright",
});
