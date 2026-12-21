import { execFileSync, spawn } from "node:child_process";
import { resolve } from "node:path";
import { ROOT_DIR } from "./src/config.ts";
import {
  applyZipUpdate,
  checkForUpdates,
  getLocalGitHead,
  isGitRepository,
  reinstallDependencies,
} from "./src/updater.ts";

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForPidExit(pid: number, timeoutMs = 8_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && isPidAlive(pid)) {
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function runRestartHelper(args: string[]): Promise<void> {
  const pidArg = args.find((a) => a.startsWith("--wait-pid="));
  const portArg = args.find((a) => a.startsWith("--port="));
  const waitPid = pidArg ? Number(pidArg.slice("--wait-pid=".length)) : 0;
  const port = portArg ? portArg.slice("--port=".length).trim() : "3333";

  if (Number.isInteger(waitPid) && waitPid > 0) {
    await waitForPidExit(waitPid);
  }

  const child = spawn(process.execPath, [resolve(ROOT_DIR, "gui.ts")], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: port,
    },
    detached: true,
    stdio: "ignore",
  });
  child.unref();
}

async function runInteractiveUpdate(args: string[]): Promise<void> {
  const force = args.includes("--force");

  if (isGitRepository(ROOT_DIR)) {
    const head = getLocalGitHead(ROOT_DIR);
    if (head?.dirty) {
      console.error(
        "\nThis folder is a Git repository with uncommitted changes.\nCommit or stash your changes first before updating."
      );
      process.exit(1);
    }

    const beforePkg = execFileSync(
      "git",
      ["rev-parse", "HEAD"],
      { cwd: ROOT_DIR, encoding: "utf-8" }
    ).trim();

    console.log("Git repository detected — pulling latest changes from origin...");
    execFileSync("git", ["pull", "--ff-only"], {
      cwd: ROOT_DIR,
      stdio: "inherit",
    });

    const afterPkg = execFileSync(
      "git",
      ["rev-parse", "HEAD"],
      { cwd: ROOT_DIR, encoding: "utf-8" }
    ).trim();

    if (beforePkg === afterPkg) {
      console.log("\nYou already have the latest version!");
      return;
    }

    const changedFiles = execFileSync(
      "git",
      ["diff", "--name-only", `${beforePkg}..${afterPkg}`],
      { cwd: ROOT_DIR, encoding: "utf-8" }
    );
    if (/^package(-lock)?\.json$/m.test(changedFiles)) {
      console.log("Dependencies changed — updating npm packages...");
      reinstallDependencies(ROOT_DIR);
    }

    console.log("\nUpdated Stonks successfully!");
    return;
  }

  console.log("Checking GitHub for updates...");
  const check = await checkForUpdates({ force: true });
  if (!check.updateAvailable && !force) {
    console.log(
      `You already have the latest version (v${check.currentVersion} · ${check.latestShortSha}).`
    );
    return;
  }

  console.log(`New version found: ${check.latestShortSha} — ${check.latestMessage}`);
  const result = await applyZipUpdate({
    onStatus: (msg) => console.log(`  ${msg}`),
  });

  console.log(
    `\nUpdated to ${result.shortSha} (${result.filesUpdated} files updated` +
      `${result.depsReinstalled ? ", npm packages refreshed" : ""}).`
  );
  console.log("Your watchlist, settings, and reports were preserved.");
}

const args = process.argv.slice(2);
if (args.includes("--start-gui")) {
  runRestartHelper(args).catch((err) => {
    console.error("Restart helper failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
} else {
  runInteractiveUpdate(args).catch((err) => {
    console.error("\nUpdate failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
