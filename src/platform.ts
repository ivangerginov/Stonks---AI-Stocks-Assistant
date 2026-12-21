import {
  existsSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import {
  execFile,
  execFileSync,
  spawn,
  type ChildProcess,
} from "node:child_process";

/**
 * Atomically write a UTF-8 file by writing to a sibling temp file and renaming.
 */
export function writeFileAtomic(filePath: string, content: string): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  try {
    writeFileSync(tmpPath, content, "utf-8");
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore cleanup failure
    }
    throw err;
  }
}

/**
 * Fetch wrapper with an AbortController timeout so background jobs never hang.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 12_000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (init.signal) {
    if (init.signal.aborted) {
      controller.abort();
    } else {
      init.signal.addEventListener("abort", () => controller.abort(), { once: true });
    }
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Read UTF-8 text from the OS clipboard (Windows / macOS / Linux).
 */
export function readClipboardUtf8(): string {
  try {
    if (process.platform === "win32") {
      return execFileSync(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw",
        ],
        {
          encoding: "utf-8",
          windowsHide: true,
          timeout: 8_000,
          maxBuffer: 10 * 1024 * 1024,
        }
      );
    }
    if (process.platform === "darwin") {
      return execFileSync("pbpaste", [], {
        encoding: "utf-8",
        timeout: 8_000,
        maxBuffer: 10 * 1024 * 1024,
      });
    }
    try {
      return execFileSync("wl-paste", ["-n"], {
        encoding: "utf-8",
        timeout: 8_000,
        maxBuffer: 10 * 1024 * 1024,
      });
    } catch {
      return execFileSync("xclip", ["-o", "-selection", "clipboard"], {
        encoding: "utf-8",
        timeout: 8_000,
        maxBuffer: 10 * 1024 * 1024,
      });
    }
  } catch {
    return "";
  }
}

/**
 * Write UTF-8 text to the OS clipboard safely (never uses clip.exe OEM code page).
 */
export function writeClipboardUtf8(text: string): void {
  if (process.platform === "win32") {
    execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; [Console]::In.ReadToEnd() | Set-Clipboard",
      ],
      {
        input: text,
        encoding: "utf-8",
        windowsHide: true,
        timeout: 8_000,
        maxBuffer: 10 * 1024 * 1024,
      }
    );
    return;
  }
  if (process.platform === "darwin") {
    execFileSync("pbcopy", [], { input: text, encoding: "utf-8", timeout: 8_000 });
    return;
  }
  try {
    execFileSync("wl-copy", [], { input: text, encoding: "utf-8", timeout: 8_000 });
  } catch {
    execFileSync("xclip", ["-selection", "clipboard"], {
      input: text,
      encoding: "utf-8",
      timeout: 8_000,
    });
  }
}

export interface WindowsNotificationOptions {
  sync?: boolean;
  iconFile?: string;
}

/**
 * Show a Windows balloon notification using env vars (no string interpolation or literal `n).
 */
export function sendWindowsNotification(
  title: string,
  body: string,
  opts: WindowsNotificationOptions = {}
): void {
  if (process.platform !== "win32") return;

  const iconFile = opts.iconFile && existsSync(opts.iconFile) ? opts.iconFile : "";
  const durationSec = opts.sync ? 10 : 8;
  const psScript = `
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $notify = New-Object System.Windows.Forms.NotifyIcon
    $iconPath = $env:STONKS_NOTIFY_ICON
    if ($iconPath -and (Test-Path -LiteralPath $iconPath)) {
      $notify.Icon = New-Object System.Drawing.Icon($iconPath)
    } else {
      $notify.Icon = [System.Drawing.SystemIcons]::Information
    }
    $notify.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::Info
    $notify.BalloonTipTitle = [string]$env:STONKS_NOTIFY_TITLE
    $notify.BalloonTipText = [string]$env:STONKS_NOTIFY_BODY
    $notify.Visible = $true
    $notify.ShowBalloonTip(${durationSec * 1000})
    Start-Sleep -Seconds ${durationSec + 1}
    $notify.Dispose()
  `;

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    STONKS_NOTIFY_TITLE: String(title ?? ""),
    STONKS_NOTIFY_BODY: String(body ?? ""),
    STONKS_NOTIFY_ICON: iconFile,
  };

  const args = ["-NoProfile", "-WindowStyle", "Hidden", "-Command", psScript];
  if (opts.sync) {
    try {
      execFileSync("powershell", args, {
        env,
        stdio: "ignore",
        windowsHide: true,
      });
    } catch (err) {
      console.error("Windows notification failed:", err);
    }
    return;
  }

  execFile("powershell", args, { env, windowsHide: true }, () => {
    // ignore background notification errors
  });
}

function forceKillProcessTree(child: ChildProcess): void {
  const pid = child.pid;
  if (!pid) {
    try {
      child.kill("SIGKILL");
    } catch {
      // ignore
    }
    return;
  }

  if (process.platform === "win32") {
    execFile("taskkill", ["/PID", String(pid), "/T", "/F"], (err) => {
      if (err) {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }
    });
    return;
  }

  try {
    child.kill("SIGKILL");
  } catch {
    // ignore
  }
}

/**
 * Attempt a graceful stop first (writing "cancel\n" to stdin and SIGTERM on POSIX),
 * then escalate to taskkill / SIGKILL after gracefulMs if the child is still running.
 */
export function killProcessTree(
  child: ChildProcess,
  opts: { gracefulMs?: number } = {}
): void {
  const gracefulMs = opts.gracefulMs ?? 1500;
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  let exited = false;
  const timer = setTimeout(() => {
    if (!exited) {
      forceKillProcessTree(child);
    }
  }, gracefulMs);
  timer.unref();

  child.once("exit", () => {
    exited = true;
    clearTimeout(timer);
  });

  if (child.stdin && !child.stdin.destroyed && child.stdin.writable) {
    try {
      child.stdin.write("cancel\n");
      child.stdin.end();
    } catch {
      // ignore stdin errors
    }
  }

  if (process.platform !== "win32") {
    try {
      child.kill("SIGTERM");
    } catch {
      // ignore
    }
  }
}

/**
 * Open the local app URL in a dedicated browser app window (with OS fallback).
 */
export function openAppWindow(url: string): void {
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? "";
    const candidates = [
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      ...(localAppData
        ? [resolve(localAppData, "Google\\Chrome\\Application\\chrome.exe")]
        : []),
    ];

    for (const exe of candidates) {
      if (existsSync(exe)) {
        const proc = spawn(exe, [`--app=${url}`, "--window-size=1440,900"], {
          detached: true,
          stdio: "ignore",
        });
        proc.unref();
        return;
      }
    }

    const fallback = spawn("cmd", ["/c", "start", "", url], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    fallback.unref();
    return;
  }

  if (process.platform === "darwin") {
    const proc = spawn("open", [url], { detached: true, stdio: "ignore" });
    proc.unref();
    return;
  }

  const proc = spawn("xdg-open", [url], { detached: true, stdio: "ignore" });
  proc.unref();
}
