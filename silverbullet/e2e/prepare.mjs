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
	"An ordinary inline <!-- regular HTML comment --> remains visible.",
	"",
].join("\n");
const pages = [
	"Desktop.md", "Mobile.md", "Editing.md", "Replies.md", "Concurrent.md", "PhoneReply.md", "Blur.md", "ReplyConflict.md",
];
await Promise.all(pages.map((name) => writeFile(join(space, name), note)));
await writeFile(join(space, "index.md"), "# Test space\n");

const scrolledNote = [
	note,
	...Array.from({ length: 120 }, (_, index) => "Scrolling paragraph " + (index + 1) + ".\n"),
	"下方 <!--c:bottom01-->另一段原文<!--/c:bottom01--> 的内容。",
	'<!--co:bottom01 by:me at:2026-12-11T17:17:37.832Z status:open quote:"另一段原文"',
	"me (2026-12-11T17:17:37.832Z): 页尾的备注",
	"-->",
	"",
	...Array.from({ length: 10 }, (_, index) => "Closing paragraph " + (index + 1) + ".\n"),
].join("\n");
await writeFile(join(space, "Scrolling.md"), scrolledNote);

const dense = [
	note.replace("\n-->", "\nme: 第一条回复\nreader: 第二条回复\n-->"),
	...Array.from({ length: 3 }, (_, i) => [
		`原文 <!--c:near${i}-->附近的摘录${i}<!--/c:near${i}-->。`,
		`<!--co:near${i} by:me at:2026-12-11T17:17:37.832Z status:open quote:"附近的摘录${i}"`,
		"me: " + "不应被截断的长备注".repeat(i ? 2 : 10) + "最后几个字",
		"reader: 这一条回复需要直接可见",
		"-->",
		"",
	].join("\n")),
].join("\n");
await writeFile(join(space, "Dense.md"), dense);
await writeFile(join(space, "Switch.md"), dense);
const deletion = note.replace("\n-->", "\nreader: 第二条回复\nme: 第三条回复\n-->");
for (const name of ["Delete", "DeleteConflict", "DeletePhone"]) {
	await writeFile(join(space, name + ".md"), deletion);
}
