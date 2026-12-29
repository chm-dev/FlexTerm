// Presentation gate for opening a cwd in the OS file manager: Windows
// accepts drive-letter/UNC only, others absolute POSIX only. The backend
// re-checks existence/is_dir, so this is not the security boundary.

const DRIVE_PATH = /^[A-Za-z]:[\\/]/;
const UNC_PATH = /^\\\\[^\\]+\\[^\\]+/;
// Single leading slash only: `//server/share` is a UNC spelling, rejected
// on every platform.
const POSIX_ABSOLUTE_PATH = /^\/(?!\/)/;

// `__APP_PLATFORM__` (build-host `process.platform`, replaced at transform
// time) is the only reliable source in the production webview. try/catch
// because a `typeof` guard is rewritten with the value in some defines.
const BUILD_PLATFORM = (() => {
  try {
    return __APP_PLATFORM__;
  } catch {
    return '';
  }
})();

// User-agent fallback when no define/process is available.
const platformFromNavigator = () => {
  if (typeof navigator === 'undefined') return '';
  const signature = `${navigator.userAgent ?? ''} ${navigator.platform ?? ''}`;
  if (/win/i.test(signature)) return 'win32';
  if (/mac|iphone|ipad|ipod/i.test(signature)) return 'darwin';
  if (/linux|android|x11|cros/i.test(signature)) return 'linux';
  return '';
};

// `globalThis` read keeps webviews without a `process` global safe.
const platformFromProcess = () => {
  const proc = globalThis.process;
  return typeof proc?.platform === 'string' ? proc.platform : '';
};

// Define, then `process.platform`, then user agent. Never throws.
export function currentPlatform() {
  return BUILD_PLATFORM || platformFromProcess() || platformFromNavigator() || 'unknown';
}

// True when the platform's file manager can open `cwd` (explicit
// `platform` for deterministic cross-OS checks).
export function isExplorerOpenablePath(cwd, platform = currentPlatform()) {
  if (typeof cwd !== 'string') return false;
  const trimmed = cwd.trim();
  if (!trimmed) return false;
  const target = typeof platform === 'string' ? platform.toLowerCase() : '';
  if (target === 'win32') {
    return DRIVE_PATH.test(trimmed) || UNC_PATH.test(trimmed);
  }
  return POSIX_ABSOLUTE_PATH.test(trimmed);
}

// "Explorer" on Windows, neutral "File Manager" elsewhere.
export function fileManagerName(platform = currentPlatform()) {
  const target = typeof platform === 'string' ? platform.toLowerCase() : '';
  return target === 'win32' ? 'Explorer' : 'File Manager';
}

// Terminal context-menu / status-bar label.
export function openCurrentPathLabel(platform = currentPlatform()) {
  return platformIsWindows(platform)
    ? 'Open current path in Explorer'
    : 'Open in File Manager';
}

// Editor reveal tooltip.
export function revealFileLabel(filePath, platform = currentPlatform()) {
  return `Reveal ${filePath} in ${fileManagerName(platform)}`;
}

function platformIsWindows(platform) {
  return typeof platform === 'string' && platform.toLowerCase() === 'win32';
}

// Parent directory, either separator. Null for bare names/drive-relative
// paths; a root file yields the root itself (`C:\file` → `C:\`).
export function parentDirectoryPath(path) {
  if (typeof path !== 'string' || path === '') return null;
  const idx = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
  if (idx < 0) return null; // bare file name or drive-relative (`C:file`)
  if (idx === 0) return path[0]; // `/file` → `/`
  let parent = path.slice(0, idx);
  if (/^[A-Za-z]:$/.test(parent)) return parent + '\\';
  return parent;
}
