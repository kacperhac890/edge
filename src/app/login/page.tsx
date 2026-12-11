import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/login-form";
import { Callout, PageHeader } from "@/components/ui";
import { canAct, loginEnabled } from "@/server/lib/guard";

export const metadata: Metadata = { title: "Logowanie" };

/** Only same-site paths are accepted as the return target. */
function safeNext(v: string | string[] | undefined): string {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.startsWith("/") && !s.startsWith("//") ? s : "/";
}

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const next = safeNext((await searchParams).next);
  if (await canAct()) redirect(next);
  return (
    <div className="max-w-md space-y-6">
      <PageHeader
        title="Logowanie"
        sub="Typy, kupony i statystyki są widoczne dla każdego. Uruchamianie analiz, zmiana ustawień i testy źródeł wymagają hasła administratora."
      />
      {loginEnabled() ? (
        <LoginForm next={next} />
      ) : (
        <Callout tone="warn" title="Logowanie nie jest skonfigurowane">
          Ustaw zmienną środowiskową EDGE_ADMIN_PASSWORD na serwerze, aby włączyć akcje administratora.
        </Callout>
      )}
    </div>
  );
}
