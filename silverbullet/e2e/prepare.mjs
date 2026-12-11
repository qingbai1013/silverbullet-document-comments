import { cp, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(process.argv[2] || "dist/silverbullet-e2e");
const space = join(root, "test-space");
await mkdir(space, { recursive: true });
await cp("dist/silverbullet/Library", join(space, "Library"), { recursive: true });
const configs = {
	"users.json": {},
	"server.json": {
		primaryUrl: "http://127.0.0.1:31272",
		runtimeApi: false,
		mcp: false,
	},
	"spaces.json": {
		"plugin-test": {
			name: "Document Comments Test",
			folder: "test-space",
			binding: { prefix: "" },
			access: "write",
			shell: { enabled: false },
			semanticSearch: false,
		},
	},
};
for (const [name, value] of Object.entries(configs)) {
	await writeFile(join(root, name), JSON.stringify(value));
}
const note = [
	"# Comment compatibility",
	"",
	"Obsidian <!--c:abc123-->旧批注原文<!--/c:abc123--> is here.",
	'<!--co:abc123 by:me at:2026-12-11T17:17:37.832Z status:open quote:"旧批注原文"',
	"me (2026-12-11T17:17:37.832Z): 来自 Obsidian",
	"-->",
	"",
	"Select this text to add a new comment.",
	"",
].join("\n");
await Promise.all(["Desktop.md", "Mobile.md"].map((name) => writeFile(join(space, name), note)));
await writeFile(join(space, "index.md"), "# Test space\n");
