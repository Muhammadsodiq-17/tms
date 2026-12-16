import type { Metadata } from "next";
import { cookies } from "next/headers";
import { LOCALE_COOKIE, resolveLocale } from "@/lib/i18n";
import { gpsMessages } from "@/lib/i18n/gps-messages";
import { getTrackingDeps, viewByToken } from "@/server/tracking/public-link";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function TrackPage({ params }: { params: Promise<{ token: string }> }) {
  const [{ token }, store] = await Promise.all([params, cookies()]);
  const m = gpsMessages[resolveLocale(store.get(LOCALE_COOKIE)?.value)];
  const view = /^[A-Za-z0-9_-]{43}$/.test(token)
    ? await viewByToken(getTrackingDeps().links, token, new Date())
    : null;

  return (
    <main className="mx-auto max-w-md space-y-4 px-4 py-8">
      <h1 className="text-2xl font-semibold">{m["track.title"]}</h1>
      {view === null ? (
        <p data-testid="track-invalid">{m["track.invalid"]}</p>
      ) : (
        <>
          <p data-testid="track-status" className="text-xl">{m[`status.${view.status}`]}</p>
          {view.position === null ? (
            <p data-testid="track-no-position">{m["track.noPosition"]}</p>
          ) : (
            <div data-testid="track-position" className="rounded-md border border-line p-4">
              <h2 className="font-semibold">{m["track.position"]}</h2>
              <p>
                {view.position.lat.toFixed(4)}, {view.position.lng.toFixed(4)}
              </p>
              <time dateTime={view.position.recordedAt.toISOString()}>
                {view.position.recordedAt.toLocaleString("en-GB", { timeZone: "Asia/Tashkent" })} (UTC+5)
              </time>
            </div>
          )}
        </>
      )}
    </main>
  );
}