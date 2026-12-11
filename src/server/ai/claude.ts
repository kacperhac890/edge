import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { env } from "../env";
import { guardNarrative, NarrativeSchema, type FactSheet, type Narrative } from "../engine/narrative";
import { logger } from "../lib/logger";

/**
 * Claude as the interpretation layer — never as the source of truth.
 * It receives a fact sheet computed by the engine and must cite fact ids for
 * every statement. Output is schema-constrained, then checked by
 * guardNarrative(); any failure falls back to the deterministic template.
 */

const SYSTEM = `Jesteś analitykiem sportowym w produkcie EDGE. Piszesz sekcję "WHY THIS PICK?" po polsku.

Zasady bezwzględne:
- Korzystasz WYŁĄCZNIE z faktów w arkuszu (facts, alternatives, model, pick). Nie dodajesz wiedzy spoza arkusza: żadnych nazwisk, wyników, kontuzji, statystyk ani kontekstu, których tam nie ma.
- Każde zdanie w polach why, form, absences, lossScenario i marketChoice wskazuje w "facts" identyfikatory faktów, na których się opiera. Każda liczba w zdaniu musi występować w cytowanych faktach.
- Jeśli w faktach jest zdanie "Brak potwierdzonych informacji o kontuzjach", przytocz je dosłownie w polu absences.
- Nie przedstawiaj typu jako pewnego. Prawdopodobieństwa to estymacje modelu.
- Pisz konkretnie i zwięźle: bez ogólników typu "drużyna jest w dobrej formie" — zawsze z liczbą z arkusza.
- why: 2–5 najważniejszych argumentów ZA typem (fakty supports = "pick").
- lossScenario: co może sprawić, że typ przegra (fakty supports = "against" i naturalna zmienność).
- marketChoice: dlaczego ten rynek, a nie alternatywy (użyj alternatives, cytuj ich id).`;

let client: Anthropic | null = null;
function getClient() {
  if (!client) client = new Anthropic({ apiKey: env.anthropicKey, maxRetries: 2, timeout: 60_000 });
  return client;
}

export function claudeAvailable() {
  return Boolean(env.anthropicKey);
}

export async function claudeNarrative(fs: FactSheet): Promise<{ narrative: Narrative; model: string } | { error: string }> {
  try {
    const response = await getClient().beta.messages.parse({
      model: env.anthropicModel,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(NarrativeSchema) },
      system: SYSTEM,
      messages: [{ role: "user", content: `Arkusz faktów (JSON):\n${JSON.stringify(fs)}` }],
    });
    if (response.stop_reason === "refusal") return { error: "Model odmówił odpowiedzi" };
    const parsed = response.parsed_output;
    if (!parsed) return { error: "Odpowiedź nie pasuje do schematu" };
    const guard = guardNarrative(parsed, fs);
    if (!guard.ok) return { error: `Odrzucono przez strażnika faktów: ${guard.reason}` };
    return { narrative: parsed, model: response.model };
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return { error: "Limit zapytań Anthropic API" };
    if (e instanceof Anthropic.AuthenticationError) return { error: "Nieprawidłowy klucz Anthropic API" };
    if (e instanceof Anthropic.APIError) return { error: `Anthropic API ${e.status ?? ""}: ${e.message}` };
    logger.error("claude narrative failed", e);
    return { error: "Błąd połączenia z Anthropic API" };
  }
}
