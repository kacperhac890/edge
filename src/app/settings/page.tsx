import type { Metadata } from "next";
import { SettingsForm } from "@/components/settings/settings-form";
import Link from "next/link";
import { LogoutButton } from "@/components/auth/logout-button";
import { Callout, PageHeader } from "@/components/ui";
import { STATIC_SITE } from "@/lib/links";
import { canAct, loginEnabled } from "@/server/lib/guard";
import { loadSettings } from "@/server/settings";

export const metadata: Metadata = { title: "Ustawienia" };

export default async function SettingsPage() {
  const [settings, admin] = await Promise.all([loadSettings(), canAct()]);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Ustawienia"
        sub="Parametry silnika analizy i generatora kuponów. Walidowane po stronie serwera."
        actions={admin && loginEnabled() ? <LogoutButton /> : undefined}
      />
      {STATIC_SITE ? (
        <Callout tone="info" title="Tylko do odczytu">
          To statyczna wersja strony: pokazuje ustawienia, z którymi powstała analiza. Zmienia się je w wersji z serwerem (lokalnie, <code className="rounded bg-surface-3 px-1">npm run dev</code>).
        </Callout>
      ) : !admin ? (
        <Callout tone="info" title="Tylko do odczytu">
          Zmiana ustawień wymaga hasła administratora.{" "}
          <Link href="/login?next=/settings" className="text-lime underline underline-offset-2">
            Zaloguj się
          </Link>
          .
        </Callout>
      ) : null}
      <SettingsForm initial={settings} readOnly={!admin} />
    </div>
  );
}
