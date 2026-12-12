import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const version = "3.0.1";
const sha256 = "0b72c39a879e2c82c33e113548f44602368af9c3bcec2c0775c80c013f3b0b30";
const compilerDir = join(root, "dist", "silverbullet-tools");
const compiler = join(compilerDir, "plug-compile.mjs");
const output = join(root, "dist", "silverbullet", "Library", "Document Comments");

await mkdir(compilerDir, { recursive: true });
let bytes;
try {
	bytes = await readFile(compiler);
} catch (error) {
	if (error.code !== "ENOENT") throw error;
	const response = await fetch(
		`https://github.com/silverbulletmd/silverbullet/releases/download/${version}/plug-compile.js`,
		{ signal: AbortSignal.timeout(30000) },
	);
	if (!response.ok) throw new Error(`Could not download plug-compile: HTTP ${response.status}`);
	bytes = Buffer.from(await response.arrayBuffer());
}
if (createHash("sha256").update(bytes).digest("hex") !== sha256) {
	throw new Error("The SilverBullet plug compiler failed its SHA-256 check.");
}
await writeFile(compiler, bytes);
await mkdir(output, { recursive: true });
const result = spawnSync(process.execPath, [compiler, "--dist", output, "silverbullet/document-comments.plug.yaml"], {
	cwd: root,
	stdio: "inherit",
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

await Promise.all([
	copyFile(join(root, "silverbullet", "Document Comments.md"), join(output, "Document Comments.md")),
	copyFile(join(root, "LICENSE"), join(output, "LICENSE.txt")),
	copyFile(join(root, "node_modules", "better-result", "LICENSE"), join(output, "LICENSE-better-result.txt")),
]);

await build({
	entryPoints: [join(root, "silverbullet", "editor-annotations.ts")],
	outfile: join(output, "editor-annotations.js"),
	bundle: true,
	format: "esm",
	platform: "browser",
	target: "es2022",
	minify: true,
	legalComments: "eof",
});
