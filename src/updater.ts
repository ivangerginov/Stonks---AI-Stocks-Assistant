import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { ROOT_DIR } from "./config.ts";
import { fetchWithTimeout, writeFileAtomic } from "./platform.ts";

export const GITHUB_OWNER = "ivangerginov";
export const GITHUB_REPO = "Stonks---AI-Stocks-Assistant";
export const GITHUB_BRANCH = "main";
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`;

const DEFAULT_COMMITS_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/commits/${GITHUB_BRANCH}`;
const DEFAULT_ARCHIVE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/archive/refs/heads/${GITHUB_BRANCH}.zip`;

const VERSION_FILENAME = ".stonks-version.json";
const CHECK_CACHE_TTL_MS = 10 * 60 * 1000;
const FRESH_ZIP_GRACE_MS = 2 * 60 * 1000;

const PROTECTED_DIRS = new Set(["reports", "node_modules", ".git"]);
const PROTECTED_FILES = new Set([
  "alerts.json",
  "settings.json",
  "alert_state.json",
  "scan_checkpoint.json",
  ".stonks-version.json",
  "stonks.log",
  "run_alerts.bat",
]);

const CODE_MTIME_PROBES = [
  "gui.ts",
  "gui.html",
  "public/app.js",
  "src/config.ts",
  "screen_local.ts",
];

const REQUIRED_ARCHIVE_FILES = [
  "package.json",
  "gui.ts",
  "gui.html",
  "src/config.ts",
];

export interface InstalledVersionInfo {
  commitSha: string;
  shortSha: string;
  commitDate: string;
  commitMessage: string;
  updatedAt: string;
}

export interface UpdateCheckResult {
  ok: true;
  currentVersion: string;
  currentSha: string | null;
  currentShortSha: string | null;
  latestSha: string;
  latestShortSha: string;
  latestDate: string;
  latestMessage: string;
  updateAvailable: boolean;
  isGitRepo: boolean;
  gitDirty?: boolean;
  checkedAt: string;
  repoUrl: string;
}

export interface ApplyUpdateResult {
  ok: true;
  commitSha: string;
  shortSha: string;
  commitDate: string;
  commitMessage: string;
  filesUpdated: number;
  depsReinstalled: boolean;
}

let cachedCheck: { at: number; result: UpdateCheckResult } | null = null;

export function clearUpdateCheckCache(): void {
  cachedCheck = null;
}

export function isProtectedPath(relPosixPath: string): boolean {
  const normalized = relPosixPath.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
  if (!normalized) return true;

  const firstSeg = normalized.split("/")[0];
  if (PROTECTED_DIRS.has(firstSeg)) return true;

  // Root-level file protections
  if (!normalized.includes("/")) {
    if (PROTECTED_FILES.has(normalized)) return true;
    if (normalized.endsWith(".lnk")) return true;
    if (normalized.startsWith("stage2_prompt_") && normalized.endsWith(".md")) return true;
    if (normalized.startsWith("deep_dive_") && normalized.endsWith(".md")) return true;
    if (normalized.startsWith("debug_") && normalized.endsWith(".ts")) return true;
  }

  return false;
}

export function readPackageVersion(rootDir: string = ROOT_DIR): string {
  try {
    const pkgPath = resolve(rootDir, "package.json");
    if (!existsSync(pkgPath)) return "1.0.0";
    const parsed = JSON.parse(readFileSync(pkgPath, "utf-8")) as { version?: unknown };
    return typeof parsed.version === "string" && parsed.version.trim()
      ? parsed.version.trim()
      : "1.0.0";
  } catch {
    return "1.0.0";
  }
}

export function isGitRepository(rootDir: string = ROOT_DIR): boolean {
  return existsSync(resolve(rootDir, ".git"));
}

export function readInstalledVersion(
  rootDir: string = ROOT_DIR
): InstalledVersionInfo | null {
  const filePath = resolve(rootDir, VERSION_FILENAME);
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as Record<string, unknown>;
    const sha = typeof parsed.commitSha === "string" ? parsed.commitSha.trim() : "";
    if (!sha) return null;
    return {
      commitSha: sha,
      shortSha:
        typeof parsed.shortSha === "string" && parsed.shortSha.trim()
          ? parsed.shortSha.trim()
          : sha.slice(0, 7),
      commitDate: typeof parsed.commitDate === "string" ? parsed.commitDate : "",
      commitMessage: typeof parsed.commitMessage === "string" ? parsed.commitMessage : "",
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    };
  } catch {
    return null;
  }
}

export function writeInstalledVersion(
  info: InstalledVersionInfo,
  rootDir: string = ROOT_DIR
): void {
  const filePath = resolve(rootDir, VERSION_FILENAME);
  writeFileAtomic(filePath, JSON.stringify(info, null, 2) + "\n");
}

export function getLocalGitHead(
  rootDir: string = ROOT_DIR
): { sha: string; dirty: boolean } | null {
  if (!isGitRepository(rootDir)) return null;
  try {
    const sha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: rootDir,
      encoding: "utf-8",
      timeout: 3_000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!sha) return null;
    const status = execFileSync("git", ["status", "--porcelain"], {
      cwd: rootDir,
      encoding: "utf-8",
      timeout: 3_000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return { sha, dirty: status.length > 0 };
  } catch {
    return null;
  }
}

export function getLatestLocalCodeMtimeMs(rootDir: string = ROOT_DIR): number {
  let maxMs = 0;
  for (const rel of CODE_MTIME_PROBES) {
    try {
      const st = statSync(resolve(rootDir, rel));
      if (st.mtimeMs > maxMs) maxMs = st.mtimeMs;
    } catch {
      // ignore missing file
    }
  }
  return maxMs;
}

export function compareVersionState(opts: {
  localSha: string | null;
  localCodeMtimeMs: number;
  latestSha: string;
  latestDate: string;
}): { updateAvailable: boolean; shouldSeedVersion: boolean } {
  if (opts.localSha) {
    return {
      updateAvailable: opts.localSha.toLowerCase() !== opts.latestSha.toLowerCase(),
      shouldSeedVersion: false,
    };
  }

  const latestMs = Date.parse(opts.latestDate);
  if (Number.isFinite(latestMs) && opts.localCodeMtimeMs > 0) {
    if (latestMs - opts.localCodeMtimeMs > FRESH_ZIP_GRACE_MS) {
      return { updateAvailable: true, shouldSeedVersion: false };
    }
    return { updateAvailable: false, shouldSeedVersion: true };
  }

  return { updateAvailable: false, shouldSeedVersion: true };
}

export async function checkForUpdates(
  opts: { force?: boolean; rootDir?: string } = {}
): Promise<UpdateCheckResult> {
  const rootDir = opts.rootDir ?? ROOT_DIR;
  const isDefaultRoot = rootDir === ROOT_DIR;

  if (
    isDefaultRoot &&
    !opts.force &&
    cachedCheck &&
    Date.now() - cachedCheck.at < CHECK_CACHE_TTL_MS
  ) {
    return cachedCheck.result;
  }

  const apiUrl = process.env.STONKS_UPDATE_API_URL || DEFAULT_COMMITS_API_URL;
  const resp = await fetchWithTimeout(
    apiUrl,
    {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "Stonks-App",
      },
    },
    10_000
  );

  if (!resp.ok) {
    throw new Error(`GitHub returned status ${resp.status} while checking for updates.`);
  }

  const data = (await resp.json()) as {
    sha?: unknown;
    commit?: {
      message?: unknown;
      committer?: { date?: unknown };
      author?: { date?: unknown };
    };
  };

  const latestSha = typeof data.sha === "string" ? data.sha.trim() : "";
  if (!latestSha) {
    throw new Error("Could not read latest commit hash from GitHub.");
  }

  const rawMsg = typeof data.commit?.message === "string" ? data.commit.message : "";
  const latestMessage = rawMsg.split(/\r?\n/)[0]?.trim() || "Latest update on main";
  const latestDate =
    typeof data.commit?.committer?.date === "string"
      ? data.commit.committer.date
      : typeof data.commit?.author?.date === "string"
      ? data.commit.author.date
      : "";

  const isGitRepo = isGitRepository(rootDir);
  const gitHead = isGitRepo ? getLocalGitHead(rootDir) : null;
  const installed = !isGitRepo ? readInstalledVersion(rootDir) : null;
  const localSha = gitHead?.sha ?? installed?.commitSha ?? null;

  const { updateAvailable, shouldSeedVersion } = compareVersionState({
    localSha,
    localCodeMtimeMs: getLatestLocalCodeMtimeMs(rootDir),
    latestSha,
    latestDate,
  });

  if (shouldSeedVersion && !isGitRepo) {
    try {
      writeInstalledVersion(
        {
          commitSha: latestSha,
          shortSha: latestSha.slice(0, 7),
          commitDate: latestDate,
          commitMessage: latestMessage,
          updatedAt: new Date().toISOString(),
        },
        rootDir
      );
    } catch {
      // non-fatal
    }
  }

  const currentSha = localSha ?? (shouldSeedVersion ? latestSha : null);
  const result: UpdateCheckResult = {
    ok: true,
    currentVersion: readPackageVersion(rootDir),
    currentSha,
    currentShortSha: currentSha ? currentSha.slice(0, 7) : null,
    latestSha,
    latestShortSha: latestSha.slice(0, 7),
    latestDate,
    latestMessage,
    updateAvailable,
    isGitRepo,
    ...(gitHead ? { gitDirty: gitHead.dirty } : {}),
    checkedAt: new Date().toISOString(),
    repoUrl: GITHUB_REPO_URL,
  };

  if (isDefaultRoot) {
    cachedCheck = { at: Date.now(), result };
  }

  return result;
}

function filesDiffer(pathA: string, pathB: string): boolean {
  const hasA = existsSync(pathA);
  const hasB = existsSync(pathB);
  if (hasA !== hasB) return true;
  if (!hasA) return false;
  return !readFileSync(pathA).equals(readFileSync(pathB));
}

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

export function copyUpdateFiles(
  extractedRoot: string,
  targetRoot: string
): { filesUpdated: number; depsChanged: boolean } {
  for (const reqRel of REQUIRED_ARCHIVE_FILES) {
    if (!existsSync(resolve(extractedRoot, reqRel))) {
      throw new Error(`Downloaded update archive is incomplete (missing ${reqRel}).`);
    }
  }

  const depsChanged =
    filesDiffer(
      resolve(extractedRoot, "package.json"),
      resolve(targetRoot, "package.json")
    ) ||
    filesDiffer(
      resolve(extractedRoot, "package-lock.json"),
      resolve(targetRoot, "package-lock.json")
    );

  const allFiles = walkFiles(extractedRoot);
  let filesUpdated = 0;

  for (const srcFile of allFiles) {
    const relPosix = relative(extractedRoot, srcFile).replace(/\\/g, "/");
    if (isProtectedPath(relPosix)) continue;
    const dstFile = resolve(targetRoot, relPosix);
    mkdirSync(dirname(dstFile), { recursive: true });
    copyFileSync(srcFile, dstFile);
    filesUpdated++;
  }

  return { filesUpdated, depsChanged };
}

export function extractZipArchive(zipPath: string, destDir: string): void {
  mkdirSync(destDir, { recursive: true });
  if (process.platform === "win32") {
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        "Expand-Archive -LiteralPath $env:STONKS_ZIP -DestinationPath $env:STONKS_DEST -Force",
      ],
      {
        env: {
          ...process.env,
          STONKS_ZIP: zipPath,
          STONKS_DEST: destDir,
        },
        timeout: 60_000,
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
  } else {
    execFileSync("unzip", ["-q", "-o", zipPath, "-d", destDir], {
      timeout: 60_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
  }
}

export function reinstallDependencies(targetRoot: string): void {
  if (process.platform === "win32") {
    execFileSync(
      "cmd.exe",
      ["/d", "/s", "/c", "npm ci --no-audit --no-fund || npm install --no-audit --no-fund"],
      {
        cwd: targetRoot,
        timeout: 180_000,
        stdio: "inherit",
      }
    );
    return;
  }

  try {
    execFileSync("npm", ["ci", "--no-audit", "--no-fund"], {
      cwd: targetRoot,
      timeout: 180_000,
      stdio: "inherit",
    });
  } catch {
    execFileSync("npm", ["install", "--no-audit", "--no-fund"], {
      cwd: targetRoot,
      timeout: 180_000,
      stdio: "inherit",
    });
  }
}

export async function applyZipUpdate(
  opts: {
    rootDir?: string;
    allowGitRepo?: boolean;
    skipNpm?: boolean;
    onStatus?: (msg: string) => void;
  } = {}
): Promise<ApplyUpdateResult> {
  const rootDir = opts.rootDir ?? ROOT_DIR;
  const status = opts.onStatus ?? (() => {});

  if (isGitRepository(rootDir) && !opts.allowGitRepo) {
    throw new Error(
      "This folder is a Git repository — run git pull instead so your local commits aren't overwritten."
    );
  }

  status("Checking GitHub for the latest version...");
  const check = await checkForUpdates({ force: true, rootDir });

  const archiveUrl = process.env.STONKS_UPDATE_ARCHIVE_URL || DEFAULT_ARCHIVE_URL;
  const workDir = mkdtempSync(join(tmpdir(), "stonks-upd-"));

  try {
    const zipPath = join(workDir, "update.zip");
    const extractDir = join(workDir, "extract");

    status(`Downloading latest update (${check.latestShortSha})...`);
    const resp = await fetchWithTimeout(
      archiveUrl,
      {
        headers: {
          "User-Agent": "Stonks-App",
        },
      },
      60_000
    );
    if (!resp.ok) {
      throw new Error(`Could not download update archive (HTTP ${resp.status}).`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length === 0) {
      throw new Error("Downloaded update archive is empty.");
    }
    writeFileSync(zipPath, buf);

    status("Extracting update files...");
    extractZipArchive(zipPath, extractDir);

    const entries = readdirSync(extractDir, { withFileTypes: true }).filter((e) =>
      e.isDirectory()
    );
    if (entries.length !== 1) {
      throw new Error("Unexpected update archive structure.");
    }
    const extractedRoot = join(extractDir, entries[0].name);

    status("Applying code updates (keeping your watchlist, settings & reports)...");
    const { filesUpdated, depsChanged } = copyUpdateFiles(extractedRoot, rootDir);

    let depsReinstalled = false;
    if (depsChanged && !opts.skipNpm) {
      status("Dependencies changed — running npm install...");
      reinstallDependencies(rootDir);
      depsReinstalled = true;
    }

    writeInstalledVersion(
      {
        commitSha: check.latestSha,
        shortSha: check.latestShortSha,
        commitDate: check.latestDate,
        commitMessage: check.latestMessage,
        updatedAt: new Date().toISOString(),
      },
      rootDir
    );

    if (rootDir === ROOT_DIR) {
      clearUpdateCheckCache();
    }

    return {
      ok: true,
      commitSha: check.latestSha,
      shortSha: check.latestShortSha,
      commitDate: check.latestDate,
      commitMessage: check.latestMessage,
      filesUpdated,
      depsReinstalled,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
