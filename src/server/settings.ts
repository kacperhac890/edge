import { eq } from "drizzle-orm";
import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from "@/lib/settings-schema";
import { getDb, schema } from "./db";

const KEY = "engine";

/** Stored settings are re-validated on every read; anything invalid falls back to defaults. */
export async function loadSettings(): Promise<Settings> {
  const db = await getDb();
  const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, KEY));
  if (!row) return DEFAULT_SETTINGS;
  const parsed = SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, ...(row.value as object) });
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export async function saveSettings(input: unknown): Promise<{ ok: true; settings: Settings } | { ok: false; errors: string[] }> {
  const parsed = SettingsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "ustawienia"}: ${i.message}`) };
  }
  const db = await getDb();
  const now = new Date().toISOString();
  await db
    .insert(schema.settings)
    .values({ key: KEY, value: parsed.data, updatedAt: now })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value: parsed.data, updatedAt: now } });
  return { ok: true, settings: parsed.data };
}
