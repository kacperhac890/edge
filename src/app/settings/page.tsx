import type { Metadata } from "next";
import { SettingsForm } from "@/components/settings/settings-form";
import { PageHeader } from "@/components/ui";
import { loadSettings } from "@/server/settings";

export const metadata: Metadata = { title: "Ustawienia" };

export default async function SettingsPage() {
  const settings = await loadSettings();
  return (
    <div className="space-y-6">
      <PageHeader title="Ustawienia" sub="Parametry silnika analizy i generatora kuponów. Walidowane po stronie serwera." />
      <SettingsForm initial={settings} />
    </div>
  );
}
