import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const srcDir = path.join(rootDir, "src");
const distDir = path.join(rootDir, "dist");

const REQUIRED_FILES = ["index.html", "styles.css", "app.js", "card-export.js", "favicon.svg"];

export function buildStaticSite() {
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });

  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  const copied = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(distDir, entry.name);
    fs.copyFileSync(srcPath, dstPath);
    const stat = fs.statSync(dstPath);
    copied.push({ name: entry.name, bytes: stat.size });
  }

  for (const reqFile of REQUIRED_FILES) {
    if (!fs.existsSync(path.join(distDir, reqFile))) {
      throw new Error(`Build verification failed: missing dist/${reqFile}`);
    }
  }

  return { distDir, copied };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { copied } = buildStaticSite();
  const totalBytes = copied.reduce((acc, f) => acc + f.bytes, 0);
  console.log(`[CouncilGrid build] Built ${copied.length} static assets -> dist/ (${(totalBytes / 1024).toFixed(1)} KB)`);
  for (const f of copied) {
    console.log(`  - ${f.name} (${f.bytes} bytes)`);
  }
}
