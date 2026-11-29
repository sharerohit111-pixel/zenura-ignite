import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const sourceMarkets = path.join(root, "markets");
const outputRoot = path.join(root, "dist", "markets-pwa", "site");
const outputMarkets = path.join(outputRoot, "markets");
const workerSource = path.join(sourceMarkets, "service-worker.js");

if (!fs.existsSync(workerSource)) {
  throw new Error("Missing canonical PWA service worker: markets/service-worker.js");
}

const worker = fs.readFileSync(workerSource, "utf8");
const shellMatch = worker.match(/const SHELL=\[([\s\S]*?)\]\.map/);
if (!shellMatch) throw new Error("Could not read the canonical PWA SHELL allowlist");
const shellPaths = [...shellMatch[1].matchAll(/"([^"]*)"/g)].map((match) => match[1].replaceAll("../crypto/icon.svg", "./zenura-icon.svg"));
if (!shellPaths.length) throw new Error("PWA shell allowlist is empty");

fs.rmSync(path.join(root, "dist", "markets-pwa"), { recursive: true, force: true });
fs.mkdirSync(outputMarkets, { recursive: true });

const excludedDirectories = new Set(["investing", "crypto", "__tests__", "tests"]);
const publicExtensions = /\.(html|css|js|mjs|json|webmanifest|svg)$/i;
function copyPublicTree(source, destination) {
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory() && excludedDirectories.has(entry.name.toLowerCase())) continue;
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      copyPublicTree(from, to);
    } else if (entry.isFile() && publicExtensions.test(entry.name) &&
               !/\.test\./i.test(entry.name) && !/\.cjs$/i.test(entry.name)) {
      fs.copyFileSync(from, to);
    }
  }
}
copyPublicTree(sourceMarkets, outputMarkets);

// The PWA artifact is intentionally isolated from the Crypto application.
// Supply a neutral local app icon and rewrite only copied PWA references.
const appIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#07111f"/><path d="M14 45 32 12l18 33H39l-7-13-7 13z" fill="#55d6ff"/><circle cx="32" cy="45" r="5" fill="#fff"/></svg>\n';
fs.writeFileSync(path.join(outputMarkets, "zenura-icon.svg"), appIcon);
function rewriteCopiedReferences(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      rewriteCopiedReferences(file);
    } else if (entry.isFile() && publicExtensions.test(entry.name)) {
      let content = fs.readFileSync(file, "utf8");
      content = content.replaceAll("../../crypto/icon.svg", "../zenura-icon.svg");
      content = content.replaceAll("../crypto/icon.svg", "./zenura-icon.svg");
      fs.writeFileSync(file, content);
    }
  }
}
rewriteCopiedReferences(outputMarkets);

// Root callback bridge preserves OAuth query parameters and URL fragments.
fs.writeFileSync(path.join(outputRoot, "index.html"), [
  "<!doctype html>",
  '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
  '<meta name="robots" content="noindex"><title>ZENURA IGNITE · Returning to Paper Trading</title></head>',
  '<body><p>Returning to ZENURA IGNITE…</p><script src="/auth-return-redirect.js"></script></body></html>',
  ""
].join("\n"));
fs.writeFileSync(path.join(outputRoot, "auth-return-redirect.js"),
  'window.location.replace("/markets/stocks/" + window.location.search + window.location.hash);\n'
);

for (const item of shellPaths) {
  if (!item) continue;
  const normalized = item.replace(/^\.\//, "");
  const resolved = item.endsWith("/")
    ? path.join(outputMarkets, normalized, "index.html")
    : path.join(outputMarkets, normalized);
  if (!fs.existsSync(resolved)) throw new Error("PWA shell dependency missing from artifact: " + item);
}

const artifactFiles = [];
function collectFiles(dir, prefix = "") {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) collectFiles(path.join(dir, entry.name), relative);
    else if (entry.isFile()) artifactFiles.push({ path: path.join(dir, entry.name), relative });
  }
}
collectFiles(outputRoot);
for (const file of artifactFiles) {
  if (/(^|\/)crypto(\/|$)/i.test(file.relative)) {
    throw new Error("Crypto content leaked into public PWA artifact: " + file.relative);
  }
  if (publicExtensions.test(file.relative)) {
    const content = fs.readFileSync(file.path, "utf8");
    if (/(?:\.\.?\/)+crypto\/|(?:^|["'(])\/?crypto\//i.test(content)) {
      throw new Error("Crypto asset reference found in public PWA artifact: " + file.relative);
    }
  }
}
console.log(JSON.stringify({
  output: "dist/markets-pwa/site",
  shellEntries: shellPaths.length,
  artifactFiles: artifactFiles.length,
  cryptoContent: 0,
  deploymentPerformed: false
}, null, 2));
