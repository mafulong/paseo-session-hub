import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FilesService, type ProjectListLike } from "../server/files";
import {
  getBranchChanges,
  getBranchDiff,
  getCommit,
  getCommitDiff,
  getDiff,
  getGitFile,
  getGitStatus,
  GitService,
  listBranches,
  listCommits,
  validateHash,
  validateRefName,
} from "../server/git";

function run(cwd: string, args: string[], env?: NodeJS.ProcessEnv): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
}

async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "session-hub-git-"));
  try {
    const noGlobal = path.join(dir, "no-global-config");
    const env: NodeJS.ProcessEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: noGlobal };
    const repo = path.join(dir, "repo");
    fs.mkdirSync(repo, { recursive: true });
    run(repo, ["init", "-q"], env);
    run(repo, ["config", "user.email", "tester@example.com"], env);
    run(repo, ["config", "user.name", "Tester"], env);
    run(repo, ["config", "commit.gpgsign", "false"], env);
    fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
    run(repo, ["add", "a.txt"], env);
    run(repo, ["commit", "-qm", "first commit"], env);

    fs.writeFileSync(path.join(repo, "a.txt"), "one\ntwo\n");
    fs.writeFileSync(path.join(repo, "staged.txt"), "staged\n");
    run(repo, ["add", "staged.txt"], env);
    fs.writeFileSync(path.join(repo, "untracked.txt"), "hello untracked\n");
    fs.writeFileSync(path.join(repo, "big-untracked.txt"), "x".repeat(300000) + "\n");

    const status = await getGitStatus(repo);
    assert.equal(status.noCommits, false);
    assert.ok(status.branch.length > 0);
    assert.ok(status.staged.some((c) => c.path === "staged.txt" && c.code === "A"));
    assert.ok(status.unstaged.some((c) => c.path === "a.txt" && c.code === "M"));
    assert.ok(status.untracked.some((c) => c.path === "untracked.txt" && c.code === "?"));
    assert.equal(status.staged.some((c) => c.path === "a.txt"), false);

    const unstaged = await getDiff(repo, { path: "a.txt" });
    assert.equal(unstaged.truncated, false);
    assert.ok(unstaged.diff.includes("+two"));
    const staged = await getDiff(repo, { path: "staged.txt", staged: true });
    assert.ok(staged.diff.includes("+staged"));
    const untracked = await getDiff(repo, { path: "untracked.txt", untracked: true });
    assert.ok(untracked.diff.includes("+hello untracked"));
    const truncated = await getDiff(repo, { path: "big-untracked.txt", untracked: true });
    assert.equal(truncated.truncated, true);
    assert.ok(truncated.diff.length <= 200000);

    await assert.rejects(() => getDiff(repo, { path: "../escape.txt" }), /路径必须在项目目录内/);
    await assert.rejects(() => getDiff(repo, { path: "/etc/hosts" }), /路径必须在项目目录内/);
    await assert.rejects(() => getDiff(repo, { untracked: true }), /请选择一个未跟踪文件/);
    await assert.rejects(() => getCommitDiff(repo, "--help"), /无效的 commit hash/);
    assert.equal(validateHash("abc1234"), "abc1234");
    assert.throws(() => validateHash("main"), /无效的 commit hash/);

    const commits = await listCommits(repo);
    assert.equal(commits.length, 1);
    assert.equal(commits[0]!.subject, "first commit");
    assert.equal(commits[0]!.author, "Tester");
    const hash = commits[0]!.hash;

    const commit = await getCommit(repo, hash);
    assert.equal(commit.subject, "first commit");
    assert.ok(commit.files.some((f) => f.path === "a.txt" && f.code === "A"));
    const commitDiff = await getCommitDiff(repo, hash);
    assert.ok(commitDiff.diff.includes("+one"));
    const commitFileDiff = await getCommitDiff(repo, hash, "a.txt");
    assert.ok(commitFileDiff.diff.includes("+one"));

    // GitService filters non-git projects and wraps projectKey.
    const nonGit = path.join(dir, "plain");
    fs.mkdirSync(nonGit, { recursive: true });
    const fakePaseo: ProjectListLike = {
      projects: {
        list: async () => ({
          projects: [
            { projectId: "git-1", projectDisplayName: "Repo", projectRootPath: repo, projectKind: "git" },
            { projectId: "plain-1", projectDisplayName: "Plain", projectRootPath: nonGit, projectKind: "directory" },
          ],
        }),
      },
    };
    const service = new GitService(new FilesService());
    const projects = await service.listProjects(fakePaseo);
    assert.deepEqual(projects.map((p) => p.key), ["git-1"]);
    const svcStatus = await service.status(fakePaseo, "git-1");
    assert.equal(svcStatus.projectKey, "git-1");
    assert.ok(svcStatus.unstaged.some((c) => c.path === "a.txt"));
    const svcCommits = await service.commits(fakePaseo, "git-1", 5);
    assert.equal(svcCommits.commits.length, 1);
    const svcCommit = await service.commit(fakePaseo, "git-1", hash);
    assert.equal(svcCommit.commit.shortHash, commits[0]!.shortHash);
    const svcDiff = await service.commitDiff(fakePaseo, "git-1", hash, "a.txt");
    assert.ok(svcDiff.diff.includes("+one"));

    // Full file viewing: working tree, commit snapshot, truncation, binary and safety.
    const workingFile = await getGitFile(repo, "a.txt");
    assert.equal(workingFile.ref, null);
    assert.equal(workingFile.binary, false);
    assert.equal(workingFile.truncated, false);
    assert.ok(workingFile.content.includes("two"));
    const untrackedFile = await getGitFile(repo, "untracked.txt");
    assert.ok(untrackedFile.content.includes("hello untracked"));
    const commitVersion = await getGitFile(repo, "a.txt", hash);
    assert.equal(commitVersion.ref, hash);
    assert.equal(commitVersion.content, "one\n");
    const bigFile = await getGitFile(repo, "big-untracked.txt");
    assert.equal(bigFile.truncated, true);
    assert.equal(bigFile.content.length, 65536);
    await assert.rejects(() => getGitFile(repo, "../escape.txt"), /路径必须在项目目录内/);
    await assert.rejects(() => getGitFile(repo, "missing-file.txt"), /文件不存在/);
    await assert.rejects(() => getGitFile(repo, "a.txt", "--bad"), /无效的 commit hash/);
    const svcFileView = await service.file(fakePaseo, "git-1", "a.txt");
    assert.equal(svcFileView.projectKey, "git-1");
    assert.ok(svcFileView.content.includes("two"));

    // Branch diff: feature branch compared with the original branch via merge-base.
    const originalBranch = (await getGitStatus(repo)).branch;
    run(repo, ["checkout", "-qb", "feature"], env);
    fs.writeFileSync(path.join(repo, "a.txt"), "one\ntwo\nthree\n");
    fs.writeFileSync(path.join(repo, "feature.txt"), "feature work\n");
    run(repo, ["add", "a.txt", "feature.txt"], env);
    run(repo, ["commit", "-qm", "feature commit"], env);
    const featureStatus = await getGitStatus(repo);
    assert.equal(featureStatus.branch, "feature");
    const branchInfo = await listBranches(repo);
    assert.equal(branchInfo.current, "feature");
    assert.ok(branchInfo.branches.includes("feature"));
    assert.ok(branchInfo.branches.includes(originalBranch));
    const branchChanges = await getBranchChanges(repo, originalBranch);
    assert.ok(branchChanges.files.some((f) => f.path === "feature.txt" && f.code === "A"));
    assert.ok(branchChanges.files.some((f) => f.path === "a.txt" && f.code === "M"));
    const branchDiff = await getBranchDiff(repo, originalBranch);
    assert.ok(branchDiff.diff.includes("+feature work"));
    const branchFileDiff = await getBranchDiff(repo, originalBranch, "feature.txt");
    assert.ok(branchFileDiff.diff.includes("+feature work"));
    assert.equal(branchFileDiff.diff.includes("a.txt"), false);
    assert.equal(validateRefName("origin/main"), "origin/main");
    assert.throws(() => validateRefName("-x"), /无效的分支名/);
    await assert.rejects(() => getBranchChanges(repo, "../bad"), /无效的分支名/);
    await assert.rejects(() => getBranchChanges(repo, "no-such-branch"), /基线分支不存在/);
    await assert.rejects(() => getBranchDiff(repo, originalBranch, "../escape.txt"), /路径必须在项目目录内/);
    const svcBranches = await service.branches(fakePaseo, "git-1");
    assert.ok(svcBranches.branches.includes("feature"));
    const svcBranchChanges = await service.branchChanges(fakePaseo, "git-1", originalBranch);
    assert.ok(svcBranchChanges.files.some((f) => f.path === "feature.txt"));
    const svcBranchDiff = await service.branchDiff(fakePaseo, "git-1", originalBranch, "feature.txt");
    assert.ok(svcBranchDiff.diff.includes("+feature work"));

    // Nested project directory inside a repo: paths stay repo-relative but scoped to the project.
    const outer = path.join(dir, "outer");
    const sub = path.join(outer, "packages", "app");
    fs.mkdirSync(sub, { recursive: true });
    run(outer, ["init", "-q"], env);
    run(outer, ["config", "user.email", "tester@example.com"], env);
    run(outer, ["config", "user.name", "Tester"], env);
    run(outer, ["config", "commit.gpgsign", "false"], env);
    fs.writeFileSync(path.join(outer, "root.txt"), "root\n");
    fs.writeFileSync(path.join(sub, "app.txt"), "v1\n");
    run(outer, ["add", "."], env);
    run(outer, ["commit", "-qm", "outer init"], env);
    fs.writeFileSync(path.join(outer, "root.txt"), "root changed\n");
    fs.writeFileSync(path.join(sub, "app.txt"), "v2\n");
    fs.writeFileSync(path.join(sub, "new.txt"), "new\n");
    const subStatus = await getGitStatus(sub);
    assert.ok(subStatus.unstaged.some((c) => c.path === "packages/app/app.txt"));
    assert.equal(subStatus.unstaged.some((c) => c.path === "root.txt"), false);
    assert.ok(subStatus.untracked.some((c) => c.path === "packages/app/new.txt"));
    const subDiff = await getDiff(sub, { path: "packages/app/app.txt" });
    assert.ok(subDiff.diff.includes("+v2"));
    await assert.rejects(() => getDiff(sub, { path: "root.txt" }), /路径必须在项目目录内/);
    const subUntracked = await getDiff(sub, { path: "packages/app/new.txt", untracked: true });
    assert.ok(subUntracked.diff.includes("+new"));
    const subCommits = await listCommits(sub);
    assert.equal(subCommits.length, 1);
    const subCommit = await getCommit(sub, subCommits[0]!.hash);
    assert.ok(subCommit.files.some((f) => f.path === "packages/app/app.txt"));
    assert.equal(subCommit.files.some((f) => f.path === "root.txt"), false);
    const subCommitDiff = await getCommitDiff(sub, subCommits[0]!.hash);
    assert.ok(subCommitDiff.diff.includes("+v1"));
    assert.equal(subCommitDiff.diff.includes("+root"), false);

    // gitignore: ignored files never appear as untracked changes (git status/diff respect .gitignore natively).
    const ignoredRepo = path.join(dir, "ignored-repo");
    fs.mkdirSync(ignoredRepo, { recursive: true });
    run(ignoredRepo, ["init", "-q"], env);
    run(ignoredRepo, ["config", "user.email", "tester@example.com"], env);
    run(ignoredRepo, ["config", "user.name", "Tester"], env);
    run(ignoredRepo, ["config", "commit.gpgsign", "false"], env);
    fs.writeFileSync(path.join(ignoredRepo, ".gitignore"), "*.log\nbuild/\n");
    fs.writeFileSync(path.join(ignoredRepo, "tracked.txt"), "tracked\n");
    run(ignoredRepo, ["add", "."], env);
    run(ignoredRepo, ["commit", "-qm", "init ignored repo"], env);
    fs.writeFileSync(path.join(ignoredRepo, "debug.log"), "ignored log\n");
    fs.mkdirSync(path.join(ignoredRepo, "build"), { recursive: true });
    fs.writeFileSync(path.join(ignoredRepo, "build", "out.js"), "ignored build\n");
    fs.writeFileSync(path.join(ignoredRepo, "visible.txt"), "visible\n");
    const ignoredStatus = await getGitStatus(ignoredRepo);
    assert.deepEqual(ignoredStatus.untracked.map((c) => c.path), ["visible.txt"]);
    run(ignoredRepo, ["add", "-f", "debug.log"], env);
    const forcedStatus = await getGitStatus(ignoredRepo);
    assert.ok(forcedStatus.staged.some((c) => c.path === "debug.log" && c.code === "A"));

    // Empty repository has branch info, no commits and an empty commit list.
    const emptyRepo = path.join(dir, "empty");
    fs.mkdirSync(emptyRepo, { recursive: true });
    run(emptyRepo, ["init", "-q"], env);
    const emptyStatus = await getGitStatus(emptyRepo);
    assert.equal(emptyStatus.noCommits, true);
    assert.deepEqual(await listCommits(emptyRepo), []);
    assert.ok(emptyStatus.branch.length > 0);
    assert.throws(
      () =>
        execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: emptyRepo,
          env,
          stdio: "ignore",
        }),
      /Command failed/,
    );
    console.log("git tests passed");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
