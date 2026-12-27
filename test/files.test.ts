import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  collectProjectExtensions,
  extensionOf,
  FilesService,
  listProjectDirectory,
  readProjectFile,
  searchProjectFiles,
  type ProjectRoot,
} from "../server/files";

function write(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

async function scenario(projects: ProjectRoot[], dir: string): Promise<void> {
  // Tree: dirs first, ignored entries and symlinks skipped, nested path works.
  const rootList = await listProjectDirectory(projects[0]!, "");
  assert.deepEqual(rootList.entries.map((e) => e.name), ["node_modules", "src", "big.txt", "binary.dat", "README.md"]);
  assert.equal(rootList.entries[0]!.type, "dir");
  assert.equal(rootList.entries.find((e) => e.name === "README.md")!.ext, "md");
  const srcList = await listProjectDirectory(projects[0]!, "src");
  assert.equal(srcList.path, "src");
  assert.deepEqual(srcList.entries.map((e) => e.path), ["src/deep", "src/app.ts"]);
  const deep = await listProjectDirectory(projects[0]!, "src/deep");
  assert.deepEqual(deep.entries.map((e) => e.path), ["src/deep/util.go"]);
  await assert.rejects(() => listProjectDirectory(projects[0]!, "../projectB"), /路径不在项目目录内/);
  await assert.rejects(() => listProjectDirectory(projects[0]!, "linkdir"), /路径不在项目目录内/);
  await assert.rejects(() => readProjectFile(projects[0]!, "escape.txt"), /路径不在项目目录内/);

  // Read: normal text file, binary detection, truncation.
  const read = await readProjectFile(projects[0]!, "src/app.ts");
  assert.equal(read.path, "src/app.ts");
  assert.equal(read.name, "app.ts");
  assert.equal(read.ext, "ts");
  assert.equal(read.binary, false);
  assert.equal(read.truncated, false);
  assert.ok(read.content.includes("needle in ts"));
  const binary = await readProjectFile(projects[0]!, "binary.dat");
  assert.equal(binary.binary, true);
  assert.equal(binary.content, "");
  const big = await readProjectFile(projects[0]!, "big.txt");
  assert.equal(big.truncated, true);
  assert.equal(big.content.length, 65536);
  await assert.rejects(() => readProjectFile(projects[0]!, "src"), /不是文件/);

  // Content search: skips ignored dirs, binary and oversized files; case-insensitive; highlights.
  // 4 files mention needle: projectA/README.md, projectA/src/app.ts, projectA/src/deep/util.go, projectB/notes.txt
  const all = await searchProjectFiles(projects, { query: "needle" });
  assert.equal(all.totalFiles, 4);
  assert.ok(all.files.some((f) => f.path === "README.md" && f.projectName === "projectA"));
  assert.ok(all.files.some((f) => f.path === "src/deep/util.go"));
  assert.ok(!all.files.some((f) => f.path.includes("node_modules")));
  assert.ok(!all.files.some((f) => f.path.includes(".git")));
  assert.ok(!all.files.some((f) => f.path === "binary.dat"));
  assert.ok(!all.files.some((f) => f.path === "big.txt"));
  const notes = all.files.find((f) => f.path === "notes.txt")!;
  assert.equal(notes.matchCount, 2);
  assert.equal(notes.matches.length, 2);
  assert.equal(notes.matches[0]!.line, 2);
  for (const range of notes.matches[0]!.highlights) {
    assert.equal(notes.matches[0]!.text.slice(range.start, range.end).toLowerCase(), "needle");
  }
  // Case-insensitive query
  const upper = await searchProjectFiles(projects, { query: "NEEDLE in TS" });
  assert.equal(upper.totalFiles, 1);
  assert.equal(upper.files[0]!.path, "src/app.ts");
  // Extension filter
  const onlyGo = await searchProjectFiles(projects, { query: "needle", extensions: ["go"] });
  assert.deepEqual(onlyGo.files.map((f) => f.path), ["src/deep/util.go"]);
  const onlyMdTs = await searchProjectFiles(projects, { query: "needle", extensions: [".md", "ts"] });
  assert.deepEqual(onlyMdTs.files.map((f) => f.path).sort(), ["README.md", "src/app.ts"]);
  // Project filter
  const onlyB = await searchProjectFiles(projects.filter((p) => p.key === "pk-b"), { query: "needle" });
  assert.deepEqual(onlyB.files.map((f) => f.path), ["notes.txt"]);
  assert.equal(onlyB.files[0]!.projectName, "projectB");
  // Limit and truncation flag
  const limited = await searchProjectFiles(projects, { query: "needle", limit: 1 });
  assert.equal(limited.files.length, 1);
  assert.equal(limited.truncated, true);
  assert.equal(limited.totalFiles, 1);
  // Empty / no match / empty projects
  const none = await searchProjectFiles(projects, { query: "zzzz-no-such-text" });
  assert.equal(none.totalFiles, 0);
  assert.equal(none.files.length, 0);
  const noProjects = await searchProjectFiles([], { query: "needle" });
  assert.equal(noProjects.totalFiles, 0);

  // Directory listing cap: >800 entries sets truncated and returns the first 800.
  const many = path.join(dir, "many");
  fs.mkdirSync(many, { recursive: true });
  for (let i = 0; i < 805; i++) fs.writeFileSync(path.join(many, "f" + String(i).padStart(3, "0") + ".txt"), "x");
  const manyList = await listProjectDirectory({ key: "pk-many", name: "many", root: many, kind: null }, "");
  assert.equal(manyList.entries.length, 800);
  assert.equal(manyList.truncated, true);
  const emptyDir = path.join(dir, "empty");
  fs.mkdirSync(emptyDir, { recursive: true });
  const emptyList = await listProjectDirectory({ key: "pk-empty", name: "empty", root: emptyDir, kind: null }, "");
  assert.equal(emptyList.entries.length, 0);
  assert.equal(emptyList.truncated, false);

  // Extension collection
  const exts = await collectProjectExtensions(projects);
  const map = new Map(exts.extensions.map((e) => [e.ext, e.count]));
  assert.equal(map.get("ts"), 1);
  assert.equal(map.get("go"), 1);
  assert.equal(map.get("md"), 1);
  assert.equal(map.get("txt"), 2);
  assert.equal(map.get("py"), 1);
  assert.equal(map.has("js"), false); // node_modules ignored
  assert.equal(map.has("dat"), true);

  // FilesService project listing via a fake Paseo API; missing directories are dropped.
  const fakePaseo = {
    projects: {
      list: async () => ({
        projects: [
          { projectId: "pk-a", projectDisplayName: "Project A", projectRootPath: projects[0]!.root, projectKind: "git" },
          { projectId: "pk-b", projectCustomName: "Custom B", projectRootPath: projects[1]!.root, projectKind: "non_git" },
          { projectId: "pk-gone", projectDisplayName: "Gone", projectRootPath: "/definitely/missing/dir" },
        ],
      }),
    },
  };
  const service = new FilesService();
  const listed = await service.listProjects(fakePaseo);
  assert.deepEqual(listed.map((p) => p.key), ["pk-b", "pk-a"]); // sorted by name: Custom B, Project A
  assert.equal(listed[0]!.name, "Custom B");
  const project = await service.requireProject(fakePaseo, "pk-a");
  assert.equal(project.root, projects[0]!.root);
  await assert.rejects(() => service.requireProject(fakePaseo, "missing"), /未找到项目/);
  const selected = await service.searchProjects(fakePaseo, ["pk-b"]);
  assert.deepEqual(selected.map((p) => p.key), ["pk-b"]);
  const serviceExts = await service.extensions(fakePaseo, ["pk-b"]);
  assert.ok(serviceExts.extensions.some((e) => e.ext === "txt"));
  await assert.rejects(() => new FilesService().requireProject({}, "pk-a"), /未找到项目/);
}

async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "session-hub-files-"));
  try {
    const projectA = path.join(dir, "projectA");
    const projectB = path.join(dir, "projectB");
    fs.mkdirSync(projectA, { recursive: true });
    fs.mkdirSync(projectB, { recursive: true });
    write(projectA, "README.md", "# Project A\nfind the needle in docs\n");
    write(projectA, "src/app.ts", "export function hello() {\n  return 'needle in ts';\n}\n");
    write(projectA, "src/deep/util.go", "package util\n// Needle here too\nfunc Main() {}\n");
    write(projectA, "node_modules/pkg/index.js", "needle should be ignored\n");
    write(projectA, ".git/config", "needle in git config\n");
    write(projectA, "binary.dat", "needle\u0000binary\n");
    write(projectA, "big.txt", "needle\n" + "x".repeat(1_100_000));
    write(projectB, "notes.txt", "another line\nsecond needle line\nthird needle line\n");
    write(projectB, "script.py", "print('no match here')\n");
    // Symlink escaping the project root must never be followed.
    fs.symlinkSync("/etc/hosts", path.join(projectA, "escape.txt"));
    fs.symlinkSync(projectB, path.join(projectA, "linkdir"));

    assert.equal(extensionOf("app.TS"), "ts");
    assert.equal(extensionOf("Makefile"), "");
    assert.equal(extensionOf(".env"), "");

    const projects: ProjectRoot[] = [
      { key: "pk-a", name: "projectA", root: projectA, kind: null },
      { key: "pk-b", name: "projectB", root: projectB, kind: null },
    ];
    await scenario(projects, dir);

    // Hidden entries are omitted by default and included (except .git) when showHidden is on.
    const hiddenDir = path.join(dir, "hidden-check");
    fs.mkdirSync(path.join(hiddenDir, ".hidden-dir"), { recursive: true });
    fs.writeFileSync(path.join(hiddenDir, ".env"), "SECRET=1\n");
    fs.writeFileSync(path.join(hiddenDir, ".hidden-dir", "inside.txt"), "x\n");
    fs.mkdirSync(path.join(hiddenDir, ".git"), { recursive: true });
    fs.writeFileSync(path.join(hiddenDir, ".git", "config"), "x\n");
    fs.writeFileSync(path.join(hiddenDir, "visible.txt"), "ok\n");
    const hiddenProject: ProjectRoot = { key: "pk-hidden", name: "hidden-check", root: hiddenDir, kind: null };
    const defaultListing = await listProjectDirectory(hiddenProject, "");
    assert.deepEqual(defaultListing.entries.map((e) => e.name), ["visible.txt"]);
    const shownListing = await listProjectDirectory(hiddenProject, "", true);
    assert.deepEqual(shownListing.entries.map((e) => e.name).sort(), [".env", ".hidden-dir", "visible.txt"]);
    assert.equal(shownListing.entries.some((e) => e.name === ".git"), false);
    console.log("files tests passed");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
