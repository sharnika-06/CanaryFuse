"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const statusPath = path.join(root, "STATUS.md");
const minStatusPath = path.join(root, "MIN_STATUS.md");
const statePath = path.join(root, ".status-watch-state.json");
const startMarker = "<!-- CANARYFUSE_STATUS_WATCH_START -->";
const endMarker = "<!-- CANARYFUSE_STATUS_WATCH_END -->";
const ignoredDirectories = new Set([
  ".git",
  ".stellar",
  "dist",
  "graphify-out",
  "node_modules",
  "target",
]);
const codeExtensions = new Set([
  ".c",
  ".cc",
  ".cpp",
  ".cs",
  ".css",
  ".go",
  ".h",
  ".hpp",
  ".html",
  ".java",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".ps1",
  ".py",
  ".rs",
  ".sh",
  ".toml",
  ".ts",
  ".tsx",
  ".yaml",
  ".yml",
]);

function isCodePath(relativePath) {
  const normalized = relativePath.split(path.sep).join("/");
  const segments = normalized.split("/");

  if (normalized === ".status-watch-state.json") {
    return false;
  }

  if (segments.some((segment) => ignoredDirectories.has(segment))) {
    return false;
  }

  return codeExtensions.has(path.extname(normalized).toLowerCase());
}

function listCodeFiles(directory, relativeDirectory = "") {
  const files = [];

  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const relativePath = path.join(relativeDirectory, entry.name);
    const absolutePath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name)) {
        files.push(...listCodeFiles(absolutePath, relativePath));
      }
    } else if (entry.isFile() && isCodePath(relativePath)) {
      files.push(relativePath.split(path.sep).join("/"));
    }
  }

  return files.sort();
}

function updateDocument(filePath, content) {
  const current = fs.readFileSync(filePath, "utf8");
  const start = current.indexOf(startMarker);
  const end = current.indexOf(endMarker);
  const block = `${startMarker}\n${content}\n${endMarker}`;

  if ((start === -1) !== (end === -1) || (start !== -1 && end < start)) {
    throw new Error(`Invalid status watcher markers in ${filePath}`);
  }

  const updated =
    start === -1
      ? `${current.trimEnd()}\n\n${block}\n`
      : `${current.slice(0, start)}${block}${current.slice(end + endMarker.length)}`;

  if (updated !== current) {
    fs.writeFileSync(filePath, updated, "utf8");
  }
}

function readState() {
  if (!fs.existsSync(statePath)) {
    return {
      initializedAt: new Date().toISOString(),
      lastCodeChangeAt: null,
      latestChanges: [],
    };
  }

  return JSON.parse(fs.readFileSync(statePath, "utf8"));
}

function renderChangedFiles(changes) {
  if (changes.length === 0) {
    return "None recorded yet.";
  }

  return changes
    .map(({ file, action }) => `\`${file}\` (${action})`)
    .join(", ");
}

function refreshStatus(changes = []) {
  const now = new Date().toISOString();
  const state = readState();

  if (changes.length > 0) {
    state.lastCodeChangeAt = now;
    state.latestChanges = changes;
  }

  const files = listCodeFiles(root);
  state.lastRefreshedAt = now;
  state.monitoredFileCount = files.length;

  const lastChange = state.lastCodeChangeAt || "No code edit observed yet";
  const changedFiles = renderChangedFiles(state.latestChanges);

  updateDocument(
    statusPath,
    [
      "## Automatically refreshed code snapshot",
      "",
      "Maintained by `scripts/watch_status.js`. This records file changes and inventory; it does not infer feature completion.",
      "",
      `- Last code edit observed: ${lastChange}`,
      `- Latest changed files: ${changedFiles}`,
      `- Monitored source/config files: ${files.length}`,
      `- Snapshot refreshed: ${now}`,
    ].join("\n"),
  );
  updateDocument(
    minStatusPath,
    [
      "### Automatic change snapshot",
      `- Last code edit: ${lastChange}`,
      `- Latest changed files: ${changedFiles}`,
      `- Source/config files monitored: ${files.length}`,
      `- Refreshed: ${now}`,
    ].join("\n"),
  );

  fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

refreshStatus();

const pendingChanges = new Map();
let debounceTimer;
const watcher = fs.watch(root, { recursive: true }, (eventType, filename) => {
  if (filename === null) {
    console.warn("Status watcher received a change without a file name; skipped.");
    return;
  }

  const relativePath = path.normalize(String(filename));
  if (!isCodePath(relativePath)) {
    return;
  }

  const absolutePath = path.join(root, relativePath);
  const action = fs.existsSync(absolutePath)
    ? eventType === "rename"
      ? "added or renamed"
      : "modified"
    : "removed";
  pendingChanges.set(relativePath.split(path.sep).join("/"), action);

  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    const changes = Array.from(pendingChanges, ([file, action]) => ({ file, action }));
    pendingChanges.clear();
    refreshStatus(changes);
    console.log(`Updated STATUS.md and MIN_STATUS.md after ${changes.length} code/config change(s).`);
  }, 750);
});

watcher.on("error", (error) => {
  console.error("Status watcher failed:", error);
  watcher.close();
  process.exitCode = 1;
});

process.on("SIGINT", () => {
  clearTimeout(debounceTimer);
  watcher.close();
  console.log("Status watcher stopped.");
});

console.log(`Watching ${root} for code/config changes to refresh STATUS.md and MIN_STATUS.md.`);
