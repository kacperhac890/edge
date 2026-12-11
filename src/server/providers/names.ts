import type { Bookmaker, Sport } from "@/lib/domain";

/** Name normalisation and fuzzy matching across sources (odds feeds ↔ calendar). */
const STOP = new Set(["fc", "sc", "cf", "ks", "afc", "club", "the", "de", "sk", "fk", "bc", "hc", "vc", "rc", "ac", "cd", "sv", "if", "bk", "kv", "kk", "hk", "vk", "tm", "pbc", "bbc", "ehc", "zkk", "kh", "mks", "gks", "aks", "kps", "handbold", "handball", "basket", "volley", "volei", "la", "le", "les", "el", "il", "lo", "der", "die"]);
/** Letters NFD does not decompose. */
const LETTERS: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", đ: "d", ð: "d", þ: "th", ı: "i", ł: "l" };

export function normName(s: string) {
  return s
    .toLowerCase()
    .replace(/[øæœßđðþıł]/g, (c) => LETTERS[c] ?? c)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t && !STOP.has(t))
    .join(" ");
}

export function nameSimilarity(a: string, b: string) {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.9;
  const ta = new Set(x.split(" "));
  const tb = new Set(y.split(" "));
  const inter = [...ta].filter((t) => tb.has(t) || [...tb].some((u) => u.length >= 4 && t.length >= 4 && (u.startsWith(t) || t.startsWith(u)))).length;
  return inter / Math.max(ta.size, tb.size);
}

export function mapBookmaker(raw: string): Bookmaker | null {
  const k = raw.toLowerCase().replace(/[^a-z]/g, "");
  if (k.startsWith("sts")) return "sts";
  if (k.startsWith("superbet")) return "superbet";
  if (k.startsWith("betclic")) return "betclic";
  if (k.includes("fortuna")) return "fortuna";
  if (k.startsWith("betfan")) return "betfan";
  if (k.startsWith("forbet")) return "forbet";
  if (k.startsWith("lvbet")) return "lvbet";
  if (k.startsWith("etoto")) return "etoto";
  if (k.startsWith("fuksiarz")) return "fuksiarz";
  return null;
}

export function mapSport(raw: string): Sport | null {
  const k = raw.toLowerCase();
  if (k.includes("table") && k.includes("tennis")) return "table_tennis";
  if (k.includes("soccer") || k === "football" || k.includes("piłka nożna") || k.includes("pilka nozna")) return "football";
  if (k.includes("basket")) return "basketball";
  if (k.includes("tennis")) return "tennis";
  if (k.includes("volley")) return "volleyball";
  if (k.includes("hockey")) return "hockey";
  if (k.includes("handball")) return "handball";
  if (k.includes("baseball")) return "baseball";
  if (k.includes("rugby")) return "rugby";
  if (k.includes("cricket")) return "cricket";
  if (k.includes("badminton")) return "badminton";
  return null;
}
