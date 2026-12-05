// `pnpm install` (prepare): installs the husky hooks with an absolute
// core.hooksPath, the main checkout's .husky/_.
//
// Git keeps core.hooksPath in the configuration every work folder (git
// worktree) shares. Plain `husky` writes the relative `.husky/_`, which git
// resolves inside each work folder, where the generated hooks do not exist
// unless that folder ran its own install: pushes from work folders then skipped
// the pre-push checks without a word.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import husky from "husky";

let root = process.cwd();
try {
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    encoding: "utf8",
    windowsHide: true,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
  // The main checkout holds the shared .git folder.
  if (path.basename(common) === ".git" && existsSync(path.join(path.dirname(common), ".husky")))
    root = path.dirname(common);
} catch {
  // Not a git checkout (an unpacked package): husky reports it below.
}
const hooks = path.join(root, ".husky");
const problem = husky(hooks);
if (problem) console.log(problem);
else
  execFileSync("git", ["config", "core.hooksPath", path.join(hooks, "_")], {
    windowsHide: true,
    stdio: "inherit",
  });
