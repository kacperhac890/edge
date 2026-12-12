// Seals the GitHub token that lets the static page start an analysis.
// The token is encrypted with the analysis password (PBKDF2-SHA256 → AES-256-GCM)
// and handed to the static build as NEXT_PUBLIC_EDGE_DISPATCH; the page decrypts
// it in the browser only after the right password is typed
// (src/components/shell/static-analyze.tsx).
//
//   DISPATCH_TOKEN=… ANALYSE_PASSWORD=… node scripts/seal-dispatch.mjs
//
// In GitHub Actions the value goes to $GITHUB_ENV; elsewhere it is printed.
// Without a token or password nothing is sealed and the page keeps the
// "open on GitHub" button.
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";

const token = process.env.DISPATCH_TOKEN?.trim();
const password = process.env.ANALYSE_PASSWORD;
if (!token || !password) {
  console.log("seal-dispatch: brak klucza lub hasła — przycisk analizy otworzy GitHuba");
  process.exit(0);
}

const ITERATIONS = 600_000;
const salt = randomBytes(16);
const iv = randomBytes(12);
const key = pbkdf2Sync(password, salt, ITERATIONS, 32, "sha256");
const cipher = createCipheriv("aes-256-gcm", key, iv);
// WebCrypto expects the tag appended to the ciphertext.
const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final(), cipher.getAuthTag()]);
const sealed = [ITERATIONS, salt.toString("base64"), iv.toString("base64"), data.toString("base64")].join(".");

if (process.env.GITHUB_ENV) {
  appendFileSync(process.env.GITHUB_ENV, `NEXT_PUBLIC_EDGE_DISPATCH=${sealed}\n`);
  console.log("seal-dispatch: klucz zaszyfrowany hasłem dla przycisku analizy");
} else console.log(sealed);
