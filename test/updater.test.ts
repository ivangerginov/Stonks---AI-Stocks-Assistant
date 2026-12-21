import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const {
  applyZipUpdate,
  checkForUpdates,
  compareVersionState,
  copyUpdateFiles,
  isProtectedPath,
  readInstalledVersion,
} = await import("../src/updater.ts");

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("updater path protection", () => {
  it("protects all user data, runtime files, shortcuts, node_modules, and .git", () => {
    assert.equal(isProtectedPath("alerts.json"), true);
    assert.equal(isProtectedPath("ALERTS.JSON"), true);
    assert.equal(isProtectedPath("settings.json"), true);
    assert.equal(isProtectedPath("alert_state.json"), true);
    assert.equal(isProtectedPath("scan_checkpoint.json"), true);
    assert.equal(isProtectedPath(".stonks-version.json"), true);
    assert.equal(isProtectedPath("stonks.log"), true);
    assert.equal(isProtectedPath("Stonks.lnk"), true);
    assert.equal(isProtectedPath("reports/latest_stage2.json"), true);
    assert.equal(isProtectedPath("node_modules/yahoo-finance2/index.js"), true);
    assert.equal(isProtectedPath(".git/HEAD"), true);
    assert.equal(isProtectedPath("stage2_prompt_2026-12-21.md"), true);
    assert.equal(isProtectedPath("deep_dive_CPRT.md"), true);
    assert.equal(isProtectedPath("debug_test.ts"), true);

    assert.equal(isProtectedPath("gui.ts"), false);
    assert.equal(isProtectedPath("gui.html"), false);
    assert.equal(isProtectedPath("src/updater.ts"), false);
    assert.equal(isProtectedPath("public/app.js"), false);
    assert.equal(isProtectedPath("package.json"), false);
    assert.equal(isProtectedPath("Update.bat"), false);
  });
});

describe("updater copyUpdateFiles", () => {
  it("copies code files, detects dependency changes, and preserves user data", () => {
    const src = makeTempDir("stonks-upd-src-");
    const dst = makeTempDir("stonks-upd-dst-");

    // Seed target with old code + user data
    mkdirSync(join(dst, "src"), { recursive: true });
    mkdirSync(join(dst, "reports"), { recursive: true });
    mkdirSync(join(dst, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(dst, "package.json"), '{"version":"1.0.0"}', "utf-8");
    writeFileSync(join(dst, "gui.ts"), "old-gui", "utf-8");
    writeFileSync(join(dst, "gui.html"), "old-html", "utf-8");
    writeFileSync(join(dst, "src", "config.ts"), "old-cfg", "utf-8");
    writeFileSync(join(dst, "alerts.json"), '[{"symbol":"CPRT","target":45}]', "utf-8");
    writeFileSync(join(dst, "settings.json"), '{"secret":"keep"}', "utf-8");
    writeFileSync(join(dst, "reports", "r1.html"), "<h1>Report</h1>", "utf-8");
    writeFileSync(join(dst, "node_modules", "pkg", "index.js"), "keep-dep", "utf-8");
    writeFileSync(join(dst, "Stonks.lnk"), "keep-shortcut", "utf-8");

    // Seed extracted archive with new code + dummy conflicting protected files
    mkdirSync(join(src, "src"), { recursive: true });
    mkdirSync(join(src, "reports"), { recursive: true });
    writeFileSync(join(src, "package.json"), '{"version":"1.0.0"}', "utf-8");
    writeFileSync(join(src, "gui.ts"), "new-gui", "utf-8");
    writeFileSync(join(src, "gui.html"), "new-html", "utf-8");
    writeFileSync(join(src, "src", "config.ts"), "new-cfg", "utf-8");
    writeFileSync(join(src, "alerts.json"), "[]", "utf-8");
    writeFileSync(join(src, "settings.json"), "{}", "utf-8");
    writeFileSync(join(src, "reports", "r1.html"), "wiped", "utf-8");

    const res = copyUpdateFiles(src, dst);
    assert.equal(res.depsChanged, false);
    assert.equal(res.filesUpdated, 4);

    assert.equal(readFileSync(join(dst, "gui.ts"), "utf-8"), "new-gui");
    assert.equal(readFileSync(join(dst, "src", "config.ts"), "utf-8"), "new-cfg");
    assert.equal(readFileSync(join(dst, "alerts.json"), "utf-8"), '[{"symbol":"CPRT","target":45}]');
    assert.equal(readFileSync(join(dst, "settings.json"), "utf-8"), '{"secret":"keep"}');
    assert.equal(readFileSync(join(dst, "reports", "r1.html"), "utf-8"), "<h1>Report</h1>");
    assert.equal(readFileSync(join(dst, "node_modules", "pkg", "index.js"), "utf-8"), "keep-dep");
    assert.equal(readFileSync(join(dst, "Stonks.lnk"), "utf-8"), "keep-shortcut");

    // Now test depsChanged = true
    writeFileSync(join(src, "package.json"), '{"version":"1.1.0"}', "utf-8");
    const res2 = copyUpdateFiles(src, dst);
    assert.equal(res2.depsChanged, true);
  });

  it("rejects incomplete archives before modifying target", () => {
    const src = makeTempDir("stonks-upd-bad-");
    const dst = makeTempDir("stonks-upd-dst2-");
    writeFileSync(join(dst, "gui.ts"), "keep", "utf-8");
    writeFileSync(join(src, "gui.ts"), "bad", "utf-8");

    assert.throws(() => copyUpdateFiles(src, dst), /incomplete/i);
    assert.equal(readFileSync(join(dst, "gui.ts"), "utf-8"), "keep");
  });
});

describe("updater version comparison & git safety", () => {
  it("compares SHAs and handles fresh/older ZIP installs without version metadata", () => {
    assert.deepEqual(
      compareVersionState({
        localSha: "abc1234",
        localCodeMtimeMs: 1000,
        latestSha: "abc1234",
        latestDate: "2026-12-21T00:00:00Z",
      }),
      { updateAvailable: false, shouldSeedVersion: false }
    );
    assert.deepEqual(
      compareVersionState({
        localSha: "abc1234",
        localCodeMtimeMs: 1000,
        latestSha: "def5678",
        latestDate: "2026-12-21T00:00:00Z",
      }),
      { updateAvailable: true, shouldSeedVersion: false }
    );

    const latestIso = "2026-12-21T12:00:00Z";
    const latestMs = Date.parse(latestIso);

    // Older ZIP (10 minutes before latest commit)
    assert.deepEqual(
      compareVersionState({
        localSha: null,
        localCodeMtimeMs: latestMs - 10 * 60 * 1000,
        latestSha: "def5678",
        latestDate: latestIso,
      }),
      { updateAvailable: true, shouldSeedVersion: false }
    );

    // Fresh ZIP (downloaded after commit)
    assert.deepEqual(
      compareVersionState({
        localSha: null,
        localCodeMtimeMs: latestMs + 5 * 60 * 1000,
        latestSha: "def5678",
        latestDate: latestIso,
      }),
      { updateAvailable: false, shouldSeedVersion: true }
    );
  });

  it("refuses to run ZIP overwrite inside a Git repository", async () => {
    const dir = makeTempDir("stonks-upd-git-");
    mkdirSync(join(dir, ".git"), { recursive: true });
    await assert.rejects(() => applyZipUpdate({ rootDir: dir }), /Git repository/i);
  });

  it("checks mock GitHub endpoint and auto-seeds fresh ZIP version metadata", async () => {
    const dir = makeTempDir("stonks-upd-api-");
    writeFileSync(join(dir, "package.json"), '{"version":"1.2.3"}', "utf-8");
    writeFileSync(join(dir, "gui.ts"), "code", "utf-8");

    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          sha: "1234567890abcdef1234567890abcdef12345678",
          commit: {
            message: "Awesome update\n\nMore details",
            committer: { date: "2025-01-01T00:00:00Z" },
          },
        })
      );
    });

    await new Promise<void>((resolveP) => server.listen(0, "127.0.0.1", () => resolveP()));
    const addr = server.address() as { port: number };
    const prevUrl = process.env.STONKS_UPDATE_API_URL;
    process.env.STONKS_UPDATE_API_URL = `http://127.0.0.1:${addr.port}/commits/main`;

    try {
      const check = await checkForUpdates({ force: true, rootDir: dir });
      assert.equal(check.ok, true);
      assert.equal(check.currentVersion, "1.2.3");
      assert.equal(check.latestShortSha, "1234567");
      assert.equal(check.latestMessage, "Awesome update");
      assert.equal(check.updateAvailable, false);
      assert.equal(readInstalledVersion(dir)?.shortSha, "1234567");
    } finally {
      if (prevUrl === undefined) delete process.env.STONKS_UPDATE_API_URL;
      else process.env.STONKS_UPDATE_API_URL = prevUrl;
      await new Promise<void>((resolveP) => server.close(() => resolveP()));
    }
  });
});
