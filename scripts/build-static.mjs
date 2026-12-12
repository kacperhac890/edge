/**
 * Builds EDGE as a static snapshot (GitHub Pages) into out/.
 *   EDGE_BASE_PATH=/edge node scripts/build-static.mjs
 * A snapshot has no server: the API routes and the login page are set aside
 * for the build and put back afterwards. Data comes from the local database.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const aside = path.join(root, ".static-aside");
const serverOnly = ["src/app/api", "src/app/login"];

/**
 * Next writes a page's prefetch segments into folders (`__next.coupons/$d$date/__PAGE__.txt`)
 * while the client asks for them by one dotted name (`__next.coupons.$d$date.__PAGE__.txt`).
 * A server maps one to the other; static hosting cannot, so the files get the dotted names.
 */
function flattenSegments(dir) {
  let n = 0;
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (!e.isDirectory()) continue;
      if (!e.name.startsWith("__next.")) {
        walk(p);
        continue;
      }
      (function lift(seg, prefix) {
        for (const f of fs.readdirSync(seg, { withFileTypes: true })) {
          const q = path.join(seg, f.name);
          if (f.isDirectory()) lift(q, `${prefix}.${f.name}`);
          else {
            fs.renameSync(q, path.join(d, `${prefix}.${f.name}`));
            n++;
          }
        }
      })(p, e.name);
      fs.rmSync(p, { recursive: true, force: true });
    }
  })(dir);
  console.log(`static export: ${n} prefetch segment files renamed for static hosting`);
}

fs.rmSync(aside, { recursive: true, force: true });
fs.mkdirSync(aside);
const moved = [];
try {
  for (const rel of serverOnly) {
    const from = path.join(root, rel);
    if (!fs.existsSync(from)) continue;
    const to = path.join(aside, rel.replaceAll("/", "__"));
    fs.renameSync(from, to);
    moved.push([to, from]);
  }
  const r = spawnSync("npx", ["next", "build"], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, NEXT_PUBLIC_EDGE_STATIC: "1", EDGE_SCHEDULER: "off" },
  });
  process.exitCode = r.status ?? 1;
  if (r.status === 0) flattenSegments(path.join(root, "out"));
} finally {
  for (const [to, from] of moved) fs.renameSync(to, from);
  fs.rmSync(aside, { recursive: true, force: true });
}
