import obsidianmd from "eslint-plugin-obsidianmd";

// The obsidianmd rules require TS type info, and its recommended config enables them
// globally (not just on *.ts). Turn them off for package.json so the recommended
// config's dependency / JSON checks (eslint-plugin-depend, @eslint/json) can lint it
// without the type-checked obsidianmd rules erroring on a non-TS file.
const obsidianRulesOff = Object.fromEntries(
	Object.keys(obsidianmd.rules ?? {}).map((name) => [`obsidianmd/${name}`, "off"]),
);

export default [
	{
		ignores: ["main.js", "node_modules/", "esbuild.config.mjs", "test/**"],
	},
	...obsidianmd.configs.recommended,
	{
		files: ["src/**/*.ts"],
		languageOptions: {
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname,
			},
		},
	},
	{
		files: ["package.json"],
		rules: {
			...obsidianRulesOff,
			// SilverBullet 3.0.1's checksum-pinned plug-compile.js imports js-yaml
			// by name. Keep the exception scoped to the build dependency manifest.
			"depend/ban-dependencies": [
				"error",
				{ presets: ["native", "microutilities", "preferred"], allowed: ["js-yaml"] },
			],
		},
	},
];
