import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { AlertCircle, CloudSun, ExternalLink, LogOut, Moon, RefreshCw, Sun, Sunrise, Sunset, Tags, type LucideIcon } from "lucide-react";
import { CalendarSelect } from "@/components/calendar/CalendarSelect";
import { useSyncedAgo } from "@/components/calendar/SyncLine";
import { PageHeader } from "@/components/PageHeader";
import { Segmented } from "@/components/Segmented";
import { CategoryManagerDialog } from "@/components/expenses/CategoryManagerDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAutostart, useSetAutostart } from "@/hooks/useAutostart";
import { useConfirm } from "@/hooks/useConfirm";
import {
  requestSync,
  SETTING_DEFAULT_CALENDAR,
  SETTING_TASKS,
  useEventCalendars,
  useIcloudAccount,
  useIcloudCalendars,
  useIcloudSignIn,
  useIcloudSignOut,
  useSaveSyncSetting,
  useSetCalendarShown,
  useSyncStatus,
} from "@/hooks/useIcloud";
import { useSettingsMap } from "@/hooks/useSettings";
import { HOLIDAYS_ENABLED_KEY, HOLIDAYS_OBSERVANCES_KEY } from "@/lib/holidays";
import { calendarNames } from "@/lib/icloud/sync";
import { useAmbientPrefs } from "@/lib/ambient";
import { formatClock, sunTimes } from "@/lib/sky";
import { DISPLAY_FONTS, useDisplayFont } from "@/lib/font";
import { systemReducesMotion, useMotion } from "@/lib/motion";
import { useSidebar } from "@/lib/sidebar";
import { useTheme, type Theme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const THEME_OPTIONS: { value: Theme; label: string; icon: LucideIcon }[] = [
  { value: "bright", label: "Bright", icon: Sun },
  { value: "sky", label: "Sky", icon: CloudSun },
  { value: "dark", label: "Dark", icon: Moon },
];

/** A titled slab holding a list of setting rows split by hairlines. */
function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id?: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="pane flex scroll-mt-14 flex-col px-6 pt-5 pb-1.5">
      <h2 className="font-display text-[19px] font-semibold tracking-[-0.02em]">{title}</h2>
      {description && <p className="mt-1 max-w-[60ch] text-sm text-muted-foreground">{description}</p>}
      <div className="mt-2 flex flex-col divide-y divide-foreground/10">{children}</div>
    </section>
  );
}

/**
 * One setting: what it is and what it does on the left, its control on the right (stacked on narrow
 * windows). `htmlFor` ties the name to a switch, so clicking the name flips it.
 */
function SettingRow({
  label,
  description,
  htmlFor,
  control,
  children,
}: {
  label: string;
  description?: ReactNode;
  htmlFor?: string;
  control: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="grid items-center gap-x-8 gap-y-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        {htmlFor ? (
          <Label htmlFor={htmlFor} className="text-sm font-medium">
            {label}
          </Label>
        ) : (
          <p className="text-sm font-medium">{label}</p>
        )}
        {description && <p className="mt-1 text-xs text-pretty text-muted-foreground">{description}</p>}
        {children}
      </div>
      <div className="flex sm:justify-end">{control}</div>
    </div>
  );
}

export default function SettingsPage() {
  const { theme, setTheme } = useTheme();
  const { preference: motion, setPreference: setMotion } = useMotion();
  const { font: displayFont, setFont: setDisplayFont } = useDisplayFont();
  const { compact: compactSidebar, setCompact: setCompactSidebar } = useSidebar();
  const nightStars = useAmbientPrefs((state) => state.nightStars);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const setNightStars = useAmbientPrefs((state) => state.setNightStars);
  const dayGlass = useAmbientPrefs((state) => state.dayGlass);
  const setDayGlass = useAmbientPrefs((state) => state.setDayGlass);
  const autostart = useAutostart();
  const setAutostart = useSetAutostart();
  const sun = sunTimes();

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-3">
      <PageHeader title="Settings" summary="How Daylight looks, and what it does when Windows starts." />

      <SettingsSection title="Appearance">
        <SettingRow
          label="Theme"
          description="Bright and Sky show the live sky, Bright in its new colours and Sky in the original ones. Dark is plain black with an orange accent."
          control={
            <Segmented
              aria-label="Theme"
              value={theme}
              onChange={setTheme}
              options={THEME_OPTIONS.map(({ value, label, icon: Icon }) => ({
                value,
                label: (
                  <>
                    <Icon className="size-4" />
                    {label}
                  </>
                ),
              }))}
            />
          }
        />
        <SettingRow
          label="Display font"
          description="For the greeting, titles and big numbers. Everything else stays in the body font."
          control={
            <Segmented
              aria-label="Display font"
              value={displayFont}
              onChange={setDisplayFont}
              options={DISPLAY_FONTS.map(({ value, label, family }) => ({
                value,
                // Each name is set in its own face, so the choice shows what it looks like.
                label: (
                  <span className="text-[17px] leading-none" style={{ fontFamily: family, fontWeight: value === "sora" ? 600 : 400 }}>
                    {label}
                  </span>
                ),
              }))}
            />
          }
        />
        <SettingRow
          label="Animations"
          description={
            motion === "system"
              ? systemReducesMotion()
                ? "Windows has animation effects turned off, so Daylight keeps still too. Choose On to animate Daylight anyway."
                : "Follows Windows: animation effects are on."
              : motion === "on"
                ? "Daylight animates even if Windows has animation effects turned off."
                : "Daylight keeps still: changes fade in briefly instead of moving."
          }
          control={
            <Segmented
              aria-label="Animations"
              value={motion}
              onChange={setMotion}
              options={[
                { value: "system", label: "Follow Windows" },
                { value: "on", label: "On" },
                { value: "off", label: "Off" },
              ]}
            />
          }
        />
        <SettingRow
          label="Small sidebar"
          htmlFor="small-sidebar"
          description="Shows only icons in a thin rail; hover an icon to see its name."
          control={<Switch id="small-sidebar" checked={compactSidebar} onCheckedChange={setCompactSidebar} />}
        />
      </SettingsSection>

      <SettingsSection title="Sky" description="With the Sky theme, Daylight paints the window with the real sky over Bangkok, hour by hour.">
        <SettingRow
          label="Today in Bangkok"
          description="The sky brightens and fades around these times."
          control={
            <p className="flex items-center gap-5 text-sm">
              <span className="flex items-center gap-1.5">
                <Sunrise className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="text-muted-foreground">Sunrise</span>
                <span className="font-semibold tabular-nums">{formatClock(sun.sunrise)}</span>
              </span>
              <span className="flex items-center gap-1.5">
                <Sunset className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="text-muted-foreground">Sunset</span>
                <span className="font-semibold tabular-nums">{formatClock(sun.sunset)}</span>
              </span>
            </p>
          }
        />
        <SettingRow
          label="Twinkling stars at night"
          htmlFor="night-stars"
          description="Turns only the stars on or off; the sky itself always follows the time of day."
          control={<Switch id="night-stars" checked={nightStars} onCheckedChange={setNightStars} />}
        />
        <SettingRow
          label="White glass by day"
          htmlFor="day-glass"
          description="While the sun is up, panels turn to white glass with black text. Off keeps them dark all day."
          control={<Switch id="day-glass" checked={dayGlass} onCheckedChange={setDayGlass} />}
        />
      </SettingsSection>

      <CalendarSection />

      <SettingsSection title="Expenses">
        <SettingRow
          label="Categories"
          description="Add, rename, recolour, reorder or archive expense categories, and set a monthly budget for each."
          control={
            <Button variant="outline" onClick={() => setCategoriesOpen(true)}>
              <Tags className="size-4" />
              Manage categories
            </Button>
          }
        />
        <CategoryManagerDialog open={categoriesOpen} onOpenChange={setCategoriesOpen} />
      </SettingsSection>

      <SettingsSection title="Startup">
        <SettingRow
          label="Launch Daylight when I sign in to Windows"
          htmlFor="autostart"
          description="It starts hidden in the system tray. Click the tray icon to open it."
          control={
            <Switch
              id="autostart"
              checked={autostart.data ?? false}
              onCheckedChange={(checked) => setAutostart.mutate(checked)}
              disabled={autostart.isPending || setAutostart.isPending}
            />
          }
        >
          {(autostart.isError || setAutostart.isError) && (
            <p className="mt-1 text-xs text-destructive">
              Could not change the startup setting: {String(autostart.error ?? setAutostart.error)}
            </p>
          )}
        </SettingRow>
      </SettingsSection>
    </div>
  );
}

const APP_PASSWORDS_URL = "https://account.apple.com/account/manage";

/**
 * Apple Calendar sync and Thai holidays. Signed out: the Apple ID + app-specific password form.
 * Signed in: the sync's state, which calendars show, where new events go, and tasks on/off.
 */
function CalendarSection() {
  const account = useIcloudAccount();
  const settings = useSettingsMap();
  const saveSetting = useSaveSyncSetting();
  const values = settings.data ?? {};
  const holidaysOn = values[HOLIDAYS_ENABLED_KEY] !== "0";

  // Opened from the Calendar page's "Sync with Apple Calendar" link.
  useEffect(() => {
    if (window.location.hash === "#calendar") document.getElementById("calendar")?.scrollIntoView({ block: "start" });
  }, []);

  return (
    <SettingsSection
      id="calendar"
      title="Calendar"
      description="Keep Daylight's calendar and Calendar on your iPhone in step, and show Thai holidays."
    >
      {account.data?.appleId ? <SignedInRows appleId={account.data.appleId} release={account.data.release} /> : <SignInRow />}
      <SettingRow
        label="Thai holidays"
        htmlFor="holidays"
        description="Public holidays, in English, on the calendar and on Home. From Google's calendar of Thai holidays, refreshed weekly."
        control={
          <Switch
            id="holidays"
            checked={holidaysOn}
            onCheckedChange={(checked) => saveSetting.mutate({ key: HOLIDAYS_ENABLED_KEY, value: checked ? "1" : "0" })}
          />
        }
      />
      <SettingRow
        label="Include observances"
        htmlFor="observances"
        description="Days that aren't days off, like Valentine's Day, Chinese New Year and Christmas. Set quieter, without the flag."
        control={
          <Switch
            id="observances"
            checked={values[HOLIDAYS_OBSERVANCES_KEY] === "1"}
            disabled={!holidaysOn}
            onCheckedChange={(checked) => saveSetting.mutate({ key: HOLIDAYS_OBSERVANCES_KEY, value: checked ? "1" : "0" })}
          />
        }
      />
    </SettingsSection>
  );
}

function SignInRow() {
  const signIn = useIcloudSignIn();
  const [appleId, setAppleId] = useState("");
  const [password, setPassword] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!appleId.trim() || !password.trim()) return;
    signIn.mutate({ appleId, password }, { onSuccess: () => setPassword("") });
  }

  return (
    <div className="py-4">
      <p className="text-sm font-medium">Apple Calendar</p>
      <p className="mt-1 max-w-[62ch] text-xs text-pretty text-muted-foreground">
        Events you add here show on your iPhone and Mac, and theirs show here. Tasks with a due date go to their own
        calendar. Sign in with your Apple ID and an app-specific password, not your usual one: make it at Apple
        Account, under Sign-In and Security, App-Specific Passwords. The password is kept in Windows Credential Manager
        and only sent to Apple.
      </p>
      <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="apple-id">Apple ID</Label>
          <Input
            id="apple-id"
            type="email"
            autoComplete="username"
            placeholder="name@icloud.com"
            value={appleId}
            onChange={(event) => setAppleId(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="apple-password">App-specific password</Label>
          <Input
            id="apple-password"
            type="password"
            autoComplete="current-password"
            placeholder="xxxx-xxxx-xxxx-xxxx"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        <Button type="submit" disabled={signIn.isPending || !appleId.trim() || !password.trim()}>
          {signIn.isPending ? "Checking…" : "Connect"}
        </Button>
      </form>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <button
          type="button"
          onClick={() => void openUrl(APP_PASSWORDS_URL)}
          className="flex items-center gap-1 text-xs font-medium text-foreground/80 underline-offset-4 hover:text-foreground hover:underline"
        >
          Make an app-specific password
          <ExternalLink className="size-3" aria-hidden="true" />
        </button>
        {signIn.isError && (
          <p className="flex items-center gap-1.5 text-xs text-destructive" role="alert">
            <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
            {String(signIn.error instanceof Error ? signIn.error.message : signIn.error)}
          </p>
        )}
      </div>
    </div>
  );
}

function SignedInRows({ appleId, release }: { appleId: string; release: boolean }) {
  const { running, error } = useSyncStatus();
  const ago = useSyncedAgo();
  const signOut = useIcloudSignOut();
  const { confirm, dialog } = useConfirm();
  const calendars = useIcloudCalendars();
  const setShown = useSetCalendarShown();
  const { calendars: eventCalendars, defaultId } = useEventCalendars();
  const settings = useSettingsMap();
  const saveSetting = useSaveSyncSetting();
  const names = calendarNames(release);
  const tasksOn = settings.data?.[SETTING_TASKS] !== "0";
  const listed = (calendars.data ?? []).filter((calendar) => calendar.role !== "tasks");

  async function handleSignOut() {
    const ok = await confirm({
      title: "Stop syncing with Apple Calendar?",
      description:
        "Events from your iPhone and Mac leave Daylight. Events made in Daylight stay here, and stay on iCloud too. You can sign in again any time.",
      confirmLabel: "Sign out",
    });
    if (ok) signOut.mutate();
  }

  return (
    <>
      <SettingRow
        label="Apple Calendar"
        description={
          <>
            Signed in as <span className="font-medium text-foreground">{appleId}</span>.{" "}
            {running ? "Syncing…" : ago ? `Synced ${ago}.` : "Not synced yet."} Syncs every 5 minutes and right after
            you change something.
          </>
        }
        control={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void requestSync()} disabled={running}>
              <RefreshCw className={cn("size-4", running && "animate-spin motion-reduce:animate-none")} />
              Sync now
            </Button>
            <Button variant="ghost" onClick={() => void handleSignOut()} disabled={signOut.isPending}>
              <LogOut className="size-4" />
              Sign out
            </Button>
          </div>
        }
      >
        {error && (
          <p className="mt-2 flex items-start gap-1.5 text-xs text-destructive" role="alert">
            <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            {error}
          </p>
        )}
        {!release && (
          <p className="mt-2 text-xs text-muted-foreground">
            Test build: it only changes the “{names.events}” and “{names.tasks}” calendars. Your other calendars show
            here but stay view only.
          </p>
        )}
      </SettingRow>

      <SettingRow
        label="Calendars"
        description="Events from the calendars that are on show in Daylight."
        control={null}
      >
        {listed.length === 0 ? (
          <p className="mt-3 text-xs text-muted-foreground">{running ? "Reading your calendars…" : "No calendars yet. Sync to read them."}</p>
        ) : (
          <ul className="mt-3 flex flex-col">
            {listed.map((calendar) => (
              <li key={calendar.id} className="flex min-h-10 items-center gap-3">
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: calendar.color }} aria-hidden="true" />
                <label htmlFor={`calendar-${calendar.id}`} className="min-w-0 flex-1 truncate text-sm">
                  {calendar.name}
                  {!calendar.writable && <span className="ml-2 text-xs text-muted-foreground">view only</span>}
                </label>
                <Switch
                  id={`calendar-${calendar.id}`}
                  checked={calendar.shown}
                  onCheckedChange={(checked) => setShown.mutate({ id: calendar.id, shown: checked })}
                />
              </li>
            ))}
          </ul>
        )}
      </SettingRow>

      {eventCalendars.length > 0 && (
        <SettingRow
          label="New events go to"
          description="The calendar a new event starts in. Each event can still pick its own."
          control={
            <div className="w-56">
              <CalendarSelect
                id="default-calendar"
                value={defaultId === null ? "" : String(defaultId)}
                onChange={(value) => saveSetting.mutate({ key: SETTING_DEFAULT_CALENDAR, value })}
                calendars={eventCalendars}
              />
            </div>
          }
        />
      )}

      <SettingRow
        label="Tasks on Apple Calendar"
        htmlFor="tasks-to-icloud"
        description={`Tasks with a due date show in the “${names.tasks}” calendar, with ✓ in front once done, and can be edited there too: a ✓ typed in front of the title ticks a task off, deleting one takes its due date away, and a new event there becomes a task.`}
        control={
          <Switch
            id="tasks-to-icloud"
            checked={tasksOn}
            onCheckedChange={(checked) => saveSetting.mutate({ key: SETTING_TASKS, value: checked ? "1" : "0" })}
          />
        }
      />
      {dialog}
    </>
  );
}
