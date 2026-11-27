import { useEffect, useState } from "react";
import { formatDistanceToNowStrict } from "date-fns";
import { AlertCircle, RefreshCw } from "lucide-react";
import { useSettingsMap } from "@/hooks/useSettings";
import { requestSync, SETTING_LAST_SYNC, useIcloudAccount, useSyncStatus } from "@/hooks/useIcloud";
import { cn } from "@/lib/utils";

/** "Synced 2 min ago", re-read every half minute. */
export function useSyncedAgo(): string | null {
  const settings = useSettingsMap();
  const live = useSyncStatus((state) => state.lastSync);
  const last = live ?? settings.data?.[SETTING_LAST_SYNC] ?? null;
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(id);
  }, []);
  if (!last) return null;
  const ms = Date.parse(last);
  if (!Number.isFinite(ms)) return null;
  return Date.now() - ms < 45_000 ? "just now" : `${formatDistanceToNowStrict(ms)} ago`;
}

/** Under the calendar: where the sync stands, with a way to run it now. */
export function SyncLine() {
  const account = useIcloudAccount();
  const { running, error } = useSyncStatus();
  const ago = useSyncedAgo();

  if (!account.data?.appleId) return null;

  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-foreground/70" aria-live="polite">
      {error ? (
        <span className="flex items-center gap-1.5 text-destructive">
          <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
          Apple Calendar didn't sync: {error}
        </span>
      ) : (
        <span>
          Apple Calendar · {running ? "syncing…" : ago ? `synced ${ago}` : "not synced yet"}
        </span>
      )}
      <button
        type="button"
        onClick={() => void requestSync()}
        disabled={running}
        className="flex items-center gap-1 rounded-full px-1.5 py-0.5 font-medium text-foreground/80 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
      >
        <RefreshCw className={cn("size-3", running && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
        Sync now
      </button>
    </p>
  );
}
