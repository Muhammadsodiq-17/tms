import { cookies } from "next/headers";
import { LOCALE_COOKIE, resolveLocale } from "@/lib/i18n";
import { documentMessages } from "@/lib/i18n/document-messages";

export default async function VerifyNotFound() {
  const store = await cookies();
  const d = documentMessages[resolveLocale(store.get(LOCALE_COOKIE)?.value)];
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-3 p-6" data-testid="verify-not-found">
      <h1 className="text-2xl font-bold tracking-tight">{d["verify.notFound.title"]}</h1>
      <p className="text-sm text-muted">{d["verify.notFound.text"]}</p>
    </main>
  );
}
