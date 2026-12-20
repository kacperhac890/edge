"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, LoaderCircle, RotateCcw } from "lucide-react";
import { BOOKMAKER_LABEL, BOOKMAKERS, SPORT_LABEL, SPORTS } from "@/lib/domain";
import { DEFAULT_SETTINGS, type Settings } from "@/lib/settings-schema";
import { cx } from "../ui";

const FIELD: Record<string, string> = {
  legOddsMin: "Kurs zdarzenia — min.",
  legOddsMax: "Kurs zdarzenia — maks.",
  couponOddsMin: "Kurs kuponu — min.",
  couponOddsMax: "Kurs kuponu — maks.",
  minLegs: "Min. zdarzeń na kuponie",
  maxLegs: "Maks. zdarzeń na kuponie",
  maxCoupons: "Maks. kuponów dziennie",
  maxPerCompetition: "Maks. z jednej ligi",
  maxPerSport: "Maks. z jednej dyscypliny",
  minDataQuality: "Min. jakość danych",
  minEv: "Min. przewaga nad uczciwym kursem",
  maxOddsAgeMinutes: "Maks. wiek kursu",
  minMinutesToStart: "Min. czas do startu",
  enabledSports: "Dyscypliny",
  enabledBookmakers: "Bukmacherzy",
  analysisTime: "Godzina analizy",
  recheckMinutesBefore: "Ponowna weryfikacja",
  bankrollUnits: "Bankroll",
  stakeUnits: "Stawka",
  monthlyBudgetPln: "Miesięczny limit",
  shortLegOddsMin: "Krótki kupon — kurs zdarzenia min.",
  shortLegOddsMax: "Krótki kupon — kurs zdarzenia maks.",
  shortCouponOddsMin: "Krótki kupon — kurs min.",
  shortCouponOddsMax: "Krótki kupon — kurs maks.",
  shortMaxLegs: "Krótki kupon — maks. zdarzeń",
  shortMaxCoupons: "Krótkie kupony dziennie",
};
function friendly(e: string) {
  const i = e.indexOf(": ");
  if (i < 0) return e;
  const key = e.slice(0, i);
  let msg = e.slice(i + 2);
  if (/expected number|received null|NaN/i.test(msg)) msg = "podaj liczbę";
  else if (/too small|>=|at least/i.test(msg)) msg = "wartość za mała";
  else if (/too big|<=|at most/i.test(msg)) msg = "wartość za duża";
  else if (/^Invalid/i.test(msg)) msg = "nieprawidłowa wartość";
  return `${FIELD[key] ?? key}: ${msg}`;
}

type NumKey = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];

export function SettingsForm({ initial, readOnly }: { initial: Settings; readOnly?: boolean }) {
  const router = useRouter();
  const [s, setS] = useState<Settings>(initial);
  const [status, setStatus] = useState<{ kind: "idle" | "saving" | "saved" | "error"; errors?: string[] }>({ kind: "idle" });
  const dirty = JSON.stringify(s) !== JSON.stringify(initial);
  const minLegs = Math.max(2, s.minLegs, Math.ceil(Math.log(s.couponOddsMin) / Math.log(s.legOddsMax) - 1e-9));

  const num = (k: NumKey) => ({
    value: Number.isFinite(s[k]) ? String(s[k]) : "",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setS((p) => ({ ...p, [k]: e.target.value === "" ? Number.NaN : Number(e.target.value.replace(",", ".")) })),
  });
  const toggle = <K extends "enabledSports" | "enabledBookmakers">(k: K, v: Settings[K][number]) =>
    setS((p) => {
      const list = p[k] as string[];
      return { ...p, [k]: list.includes(v) ? list.filter((x) => x !== v) : [...list, v] };
    });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setStatus({ kind: "saving" });
    try {
      const r = await fetch("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(s) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setStatus({ kind: "error", errors: ((j.errors as string[] | undefined) ?? [j.error ?? "Nie udało się zapisać ustawień"]).map(friendly) });
        return;
      }
      setS(j);
      setStatus({ kind: "saved" });
      router.refresh();
    } catch {
      setStatus({ kind: "error", errors: ["Brak połączenia z serwerem"] });
    }
  }

  return (
    <form onSubmit={save} noValidate>
      {/* A disabled fieldset locks every field and button for visitors without the admin password. */}
      <fieldset disabled={readOnly} className="m-0 min-w-0 space-y-6 border-0 p-0">
      <Group
        title="Kursy i kupony"
        note={Number.isFinite(minLegs) ? `Przy maks. kursie zdarzenia ${s.legOddsMax.toFixed(2).replace(".", ",")} kupon ≥ ${s.couponOddsMin.toFixed(2).replace(".", ",")} wymaga co najmniej ${minLegs} zdarzeń.` : "Uzupełnij kursy."}
      >
        <Num label="Kurs zdarzenia — min." step="0.01" {...num("legOddsMin")} />
        <Num label="Kurs zdarzenia — maks." step="0.01" {...num("legOddsMax")} />
        <Num label="Kurs kuponu — min." step="0.01" {...num("couponOddsMin")} />
        <Num label="Kurs kuponu — maks." step="0.01" {...num("couponOddsMax")} />
        <Num label="Min. zdarzeń na kuponie" step="1" {...num("minLegs")} />
        <Num label="Maks. zdarzeń na kuponie" step="1" {...num("maxLegs")} />
        <Num label="Maks. kuponów dziennie" step="1" {...num("maxCoupons")} />
        <Num label="Maks. z jednej ligi na kupon" step="1" {...num("maxPerCompetition")} />
        <Num label="Maks. z jednej dyscypliny na kupon" step="1" {...num("maxPerSport")} />
      </Group>

      <Group
        title="Kupony krótkie (2–3 zdarzenia)"
        note="Osobny rodzaj kuponu obok AKO: mniej zdarzeń o wyższym kursie, łącznie ok. 3,50. Te same wymagania — wyłącznie typy HIGH; zdarzenie trafia najwyżej na jeden kupon dnia. Własny limit dzienny."
      >
        <label className="col-span-full flex items-center gap-3">
          <input type="checkbox" checked={s.shortEnabled} onChange={(e) => setS((p) => ({ ...p, shortEnabled: e.target.checked }))} className="size-4 accent-[var(--lime)]" />
          <span className="text-sm text-ink-2">Twórz kupony krótkie</span>
        </label>
        <Num label="Kurs zdarzenia — min." step="0.01" {...num("shortLegOddsMin")} />
        <Num label="Kurs zdarzenia — maks." step="0.01" {...num("shortLegOddsMax")} />
        <Num label="Kurs kuponu — min." step="0.01" {...num("shortCouponOddsMin")} />
        <Num label="Kurs kuponu — maks." step="0.01" {...num("shortCouponOddsMax")} />
        <Num label="Maks. zdarzeń na kuponie" step="1" {...num("shortMaxLegs")} />
        <Num label="Maks. kuponów dziennie" step="1" {...num("shortMaxCoupons")} />
      </Group>

      <Group title="Progi jakości" note="Wyższe progi = mniej rekomendacji, ale lepiej uzasadnionych. Silnik nigdy nie obniża progów, żeby zbudować kupon.">
        <Num label="Min. jakość danych (0–1)" step="0.01" {...num("minDataQuality")} />
        <Num label="Min. przewaga nad uczciwym kursem, bez marży (np. −0,03)" step="0.005" {...num("minEv")} />
        <Num label="Maks. wiek kursu (min)" step="1" {...num("maxOddsAgeMinutes")} />
        <Num label="Min. czas do startu (min)" step="5" {...num("minMinutesToStart")} />
      </Group>

      <Group title="Dyscypliny">
        <div className="col-span-full flex flex-wrap gap-2">
          {SPORTS.map((x) => (
            <Chip key={x} on={s.enabledSports.includes(x)} onClick={() => toggle("enabledSports", x)}>
              {SPORT_LABEL[x]}
            </Chip>
          ))}
        </div>
      </Group>

      <Group title="Bukmacherzy" note="Kupon budowany jest zawsze u jednego bukmachera, z kursami potwierdzonymi u niego.">
        <div className="col-span-full flex flex-wrap gap-2">
          {BOOKMAKERS.map((x) => (
            <Chip key={x} on={s.enabledBookmakers.includes(x)} onClick={() => toggle("enabledBookmakers", x)}>
              {BOOKMAKER_LABEL[x]}
            </Chip>
          ))}
        </div>
      </Group>

      <Group title="Automatyzacja">
        <Num label="Ponowna weryfikacja przed startem (min)" step="5" {...num("recheckMinutesBefore")} />
        <label className="flex flex-col">
          <span className="mb-1.5 flex flex-1 items-end text-[0.8rem] text-ink-3">Uzasadnienia</span>
          <select value={s.narrative} onChange={(e) => setS((p) => ({ ...p, narrative: e.target.value as Settings["narrative"] }))} className="field">
            <option value="auto">Claude, gdy dostępny klucz (z weryfikacją faktów)</option>
            <option value="template">Tylko szablon deterministyczny</option>
          </select>
        </label>
      </Group>

      <Group title="Bankroll i odpowiedzialna gra" note="Statystyki liczone są w jednostkach. Ustaw budżet, którego utrata nie wpłynie na Twoje życie.">
        <Num label="Bankroll (jednostki)" step="1" {...num("bankrollUnits")} />
        <Num label="Stawka na kupon (jednostki)" step="0.1" {...num("stakeUnits")} />
        <Num label="Miesięczny limit budżetu (zł)" step="10" {...num("monthlyBudgetPln")} />
        <label className="flex items-center gap-3 self-end pb-2">
          <input type="checkbox" checked={s.applyStakeTax} onChange={(e) => setS((p) => ({ ...p, applyStakeTax: e.target.checked }))} className="size-4 accent-[var(--lime)]" />
          <span className="text-sm text-ink-2">Uwzględniaj 12% podatek od stawki</span>
        </label>
      </Group>

      <div className="sticky bottom-24 z-[var(--z-sticky)] bg-surface/95 shadow-[var(--shadow-pop)] backdrop-blur-md flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-line px-4 py-3 lg:bottom-4">
        <div className="min-w-0 text-[0.8rem]" aria-live="polite">
          {status.kind === "error" ? (
            <ul className="text-loss">
              {status.errors?.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          ) : status.kind === "saved" && !dirty ? (
            <span className="inline-flex items-center gap-1.5 text-win">
              <Check className="size-4" /> Zapisano. Nowe progi obowiązują od następnej analizy.
            </span>
          ) : (
            <span className="text-ink-3">{dirty ? "Masz niezapisane zmiany." : "Zmiany obowiązują od następnej analizy; opublikowane kupony się nie zmieniają."}</span>
          )}
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => setS(DEFAULT_SETTINGS)} className="press inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm text-ink-2 hover:bg-surface-2">
            <RotateCcw className="size-3.5" /> Domyślne
          </button>
          <button type="submit" disabled={!dirty || status.kind === "saving"} className="press inline-flex items-center gap-2 rounded-full bg-lime px-4.5 py-2 text-sm font-medium text-lime-ink disabled:opacity-40">
            {status.kind === "saving" ? <LoaderCircle className="size-4 animate-spin" /> : null}
            Zapisz
          </button>
        </div>
      </div>
      </fieldset>
    </form>
  );
}

function Group({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <fieldset className="card p-5 sm:p-6">
      <legend className="sr-only">{title}</legend>
      <h2 className="text-[0.95rem] font-medium text-ink">{title}</h2>
      {note ? <p className="mt-1 text-[0.8rem] text-ink-3">{note}</p> : null}
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{children}</div>
    </fieldset>
  );
}

function Num({ label, ...p }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col">
      <span className="mb-1.5 flex flex-1 items-end text-[0.8rem] text-ink-3">{label}</span>
      <input type="number" inputMode="decimal" {...p} className="field num" />
    </label>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx("press rounded-full px-3.5 py-1.5 text-[0.82rem] ring-1 ring-inset", on ? "bg-lime-dim text-lime ring-lime/35" : "text-ink-3 ring-line hover:text-ink-2")}
    >
      {children}
    </button>
  );
}
