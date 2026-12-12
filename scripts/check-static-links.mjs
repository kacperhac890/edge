/**
 * Checks a static snapshot (out/) for internal links that lead nowhere.
 *   node scripts/check-static-links.mjs [basePath]
 * Exits 1 when any link points at a page that was not generated.
 */
import fs from "node:fs";
import path from "node:path";

const out = path.resolve(import.meta.dirname, "..", "out");
const base = (process.argv[2] ?? process.env.EDGE_BASE_PATH ?? "").replace(/\/$/, "");
const pages = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".html")) pages.push(p);
  }
})(out);

const missing = new Map();
for (const page of pages) {
  const html = fs.readFileSync(page, "utf8");
  for (const m of html.matchAll(/href="([^"#?]*)/g)) {
    const href = m[1];
    if (!href.startsWith("/") || href.startsWith("//")) continue;
    if (base && !href.startsWith(`${base}/`) && href !== base) continue;
    const rel = decodeURIComponent(href.slice(base.length)).replace(/^\//, "");
    if (rel.startsWith("_next/")) continue;
    const target = path.join(out, rel);
    const ok = fs.existsSync(path.join(target, "index.html")) || (fs.existsSync(target) && fs.statSync(target).isFile()) || fs.existsSync(`${target}.html`);
    if (!ok) missing.set(href, path.relative(out, page));
  }
}
if (!pages.length) {
  console.log("no pages found in out/ — was the static build run?");
  process.exit(1);
}
console.log(`${pages.length} pages checked, ${missing.size} broken link targets`);
for (const [href, from] of [...missing].slice(0, 30)) console.log(`  ${href}  (from ${from})`);
process.exitCode = missing.size ? 1 : 0;
