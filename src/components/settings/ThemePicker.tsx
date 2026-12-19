import { useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import logo from "@/assets/logo.png";
import nightLogo from "@/assets/logo-night.png";
import {
  AlertCircle,
  Box,
  Check,
  Cloud,
  CloudSun,
  Crown,
  Droplets,
  Fish,
  Flame,
  Flower2,
  Gem,
  Leaf,
  LoaderCircle,
  Moon,
  Mountain,
  Palette,
  Plus,
  RefreshCw,
  Shell,
  Snowflake,
  Sparkles,
  Star,
  Store,
  Sun,
  Trees,
  Waves,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PLAIN_ACCENT } from "@/components/ambient/SkyBackground";
import { useAmbientMinutes, useAmbientPrefs } from "@/lib/ambient";
import { isDayGlass, skyAt, sunTimes, type SunTimes } from "@/lib/sky";
import { BUILT_IN_THEMES, isSkyTheme, skyPalette, useTheme, type Theme } from "@/lib/theme";
import {
  fetchCatalog,
  packageBase,
  sceneLight,
  themeColors,
  useThemePackages,
  type CatalogEntry,
  type ThemeManifest,
} from "@/lib/themePackages";
import { cn } from "@/lib/utils";

/** A card's name, line and icon. */
interface ThemeInfo {
  value: Theme;
  label: string;
  note: string;
  icon: LucideIcon;
}

/** The built-in themes, always in Settings, in this order (lib/theme.ts BUILT_IN_THEMES). */
const BUILT_IN: ThemeInfo[] = [
  { value: "bright", label: "Bright", note: "The live sky in its new colours", icon: Sun },
  { value: "sky", label: "Sky", note: "The live sky in its original colours", icon: CloudSun },
  { value: "dark", label: "Dark", note: "Plain black with an orange accent", icon: Moon },
];

/** The icons a Marketplace theme can name in its theme.json ("icon"); anything else gets the palette. */
const PACKAGE_ICONS: Record<string, LucideIcon> = {
  fish: Fish,
  waves: Waves,
  droplets: Droplets,
  leaf: Leaf,
  flower: Flower2,
  trees: Trees,
  mountain: Mountain,
  snowflake: Snowflake,
  flame: Flame,
  sparkles: Sparkles,
  star: Star,
  moon: Moon,
  sun: Sun,
  cloud: Cloud,
  palette: Palette,
  crown: Crown,
  gem: Gem,
  box: Box,
  shell: Shell,
};

function packageInfo(manifest: ThemeManifest): ThemeInfo {
  return { value: manifest.id, label: manifest.name, note: manifest.note, icon: PACKAGE_ICONS[manifest.icon] ?? Palette };
}

/** The glass slabs and the ink on them. */
interface Glass {
  fill: string;
  edge: string;
  rim: string;
  ink: string;
  faint: string;
  /** White glass: the lit row is white. */
  light?: boolean;
  /** Day glass deepens the accent on its white glass (a light theme's accent is shown as it is). */
  deepen?: boolean;
}

/** The built-in glass (the values of .dark, .dark.plain and day glass in index.css). */
const GLASS = {
  smoke: { fill: "rgb(12 16 44 / 0.4)", edge: "rgb(255 255 255 / 0.26)", rim: "rgb(255 255 255 / 0.09)", ink: "rgb(241 244 255 / 0.8)", faint: "rgb(241 244 255 / 0.3)" },
  white: { fill: "rgb(255 255 255 / 0.72)", edge: "rgb(255 255 255 / 0.9)", rim: "rgb(0 0 0 / 0.07)", ink: "rgb(0 0 0 / 0.72)", faint: "rgb(0 0 0 / 0.22)", light: true, deepen: true },
  plain: { fill: "rgb(24 24 24 / 0.6)", edge: "rgb(255 255 255 / 0.16)", rim: "rgb(255 255 255 / 0.08)", ink: "rgb(249 249 249 / 0.8)", faint: "rgb(167 167 167 / 0.38)" },
} satisfies Record<string, Glass>;

/** A Marketplace theme's glass, from its theme.json (the sky themes' where it sets none). */
function packageGlass(manifest: ThemeManifest): Glass {
  const glass = manifest.glass ?? {};
  const ink = glass.foreground;
  return {
    fill: glass["glass-fill"] ?? glass.card ?? GLASS.smoke.fill,
    edge: glass["glass-edge"] ?? GLASS.smoke.edge,
    rim: glass["glass-rim"] ?? GLASS.smoke.rim,
    ink: ink ? `color-mix(in srgb, ${ink} 80%, transparent)` : GLASS.smoke.ink,
    faint: ink ? `color-mix(in srgb, ${ink} 30%, transparent)` : GLASS.smoke.faint,
    light: manifest.ink === "dark",
  };
}

/** What a theme looks like at a moment: everything the miniature window needs. */
interface Look {
  /** The window's background (the sky's gradient, black, or a theme's picture). */
  background: string;
  glow: { color: string; x: number; y: number; opacity: number } | null;
  /** 0-1: how much of the night's stars show. */
  stars: number;
  accent: string;
  glass: Glass;
  /** Whether the logo is the night artwork (as SkyOrb shows it). */
  night: boolean;
}

/** Mirrors SkyBackground (the sky, sun and stars) and the glass rules in index.css, for a built-in theme. */
function lookAt(theme: Theme, minutes: number, sun: SunTimes, nightStars: boolean, dayGlassOn: boolean): Look {
  const palette = skyPalette(theme);
  const sky = skyAt(minutes, true, sun, palette);
  if (!isSkyTheme(theme)) {
    // At night Dark wears the hour's light purple instead of the orange (and the night logo with it).
    const night = sky.phase === "Evening" || sky.phase === "Night";
    return { background: "#000000", glow: null, stars: 0, accent: night ? sky.accent : PLAIN_ACCENT, glass: GLASS.plain, night };
  }
  const stars = nightStars ? sky.stars : 0;
  return {
    background:
      palette === "classic"
        ? `linear-gradient(180deg, ${sky.top} 0%, ${sky.mid} 58%, ${sky.bottom} 100%)`
        : `linear-gradient(180deg, ${sky.top} 0%, ${sky.mid} 33%, ${sky.low} 67%, ${sky.bottom} 100%)`,
    glow: { color: sky.glow, x: sky.glowX, y: sky.glowY, opacity: sky.glowOpacity },
    stars,
    accent: sky.accent,
    glass: dayGlassOn && isDayGlass(minutes, sun) ? GLASS.white : GLASS.smoke,
    night: stars > 0.5,
  };
}

/**
 * A Marketplace theme at a moment: its picture (from `base`, where its files are), darkened for the night
 * and warmed for the golden hour as its colours are, or without one its colours as a gradient.
 */
function packageLook(manifest: ThemeManifest, base: string, minutes: number, sun: SunTimes): Look {
  const light = sceneLight(minutes, sun, manifest);
  const colors = themeColors(manifest, light);
  const shade = `rgb(4 18 26 / ${(0.62 * (1 - light.day)).toFixed(3)})`;
  const warmth = `rgb(255 140 50 / ${(0.1 * light.warm).toFixed(3)})`;
  return {
    background: manifest.preview
      ? `linear-gradient(${warmth}, ${warmth}), linear-gradient(${shade}, ${shade}), url("${base}${manifest.preview}?v=${manifest.version}") center / cover, ${colors.mid}`
      : `linear-gradient(180deg, ${colors.top} 0%, ${colors.mid} 33%, ${colors.low} 67%, ${colors.bottom} 100%)`,
    glow: null,
    stars: 0,
    accent: colors.accent,
    glass: packageGlass(manifest),
    night: skyAt(minutes, true, sun).stars > 0.5,
  };
}

/** A fixed scatter of stars over the upper sky: x %, y %, brightness. */
const STARS: [number, number, number][] = [
  [8, 9, 0.9], [21, 4, 0.5], [33, 14, 0.7], [46, 6, 1], [58, 11, 0.5], [67, 3, 0.8], [78, 9, 0.6],
  [91, 5, 0.9], [27, 24, 0.4], [52, 21, 0.6], [86, 19, 0.5], [71, 27, 0.35], [40, 30, 0.3], [95, 30, 0.45],
];

/**
 * A low-detail picture of the app in a theme, right now: the window's sky (or black), the sun's glow, the
 * stars, the sidebar and two panes of glass with a few lines of ink, and the theme's accent on the lit
 * details. Drawn with fixed colours, so each card shows its own theme whatever theme is on.
 */
function ThemePreview({ look }: { look: Look }) {
  const { glass } = look;
  // On white glass the accent is deepened, as index.css does with --sky-accent-deep.
  const accent = glass.deepen ? `oklch(from ${look.accent} calc(l * 0.7) calc(c * 1.3) h)` : look.accent;
  const slab: CSSProperties = {
    background: glass.fill,
    boxShadow: `inset 0 1px 0 ${glass.edge}, inset 0 0 0 1px ${glass.rim}`,
    backdropFilter: "blur(6px) saturate(150%)",
  };
  const line = (width: string, color = glass.faint): CSSProperties => ({ width, height: 3, borderRadius: 9, background: color });
  const { night } = look;
  /** A sidebar row: its icon, and for the lit one the slab behind it with the accent rim, as in Layout. */
  const navRow = (lit: boolean, key: number) => (
    <span
      key={key}
      className="flex h-[9px] w-full shrink-0 items-center justify-center rounded-full"
      style={
        lit
          ? {
              background: glass.light ? "rgb(255 255 255 / 0.75)" : "rgb(255 255 255 / 0.14)",
              boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${accent} 45%, transparent)`,
            }
          : undefined
      }
    >
      <span className="size-[4px] rounded-[1.5px]" style={{ background: lit ? accent : glass.faint }} />
    </span>
  );

  return (
    <div className="relative isolate aspect-[16/10] overflow-hidden rounded-[14px]" style={{ background: look.background }}>
      {look.glow && (
        <div
          className="absolute aspect-square w-[130%] rounded-full"
          style={{
            left: `${look.glow.x}%`,
            top: `${look.glow.y}%`,
            translate: "-50% -50%",
            opacity: look.glow.opacity,
            background: `radial-gradient(circle, ${look.glow.color} 0%, color-mix(in srgb, ${look.glow.color} 35%, transparent) 30%, transparent 68%)`,
          }}
        />
      )}
      {look.stars > 0.02 &&
        STARS.map(([x, y, brightness]) => (
          <span
            key={`${x}-${y}`}
            className="absolute size-[2px] rounded-full bg-white"
            style={{ left: `${x}%`, top: `${y}%`, opacity: brightness * look.stars }}
          />
        ))}

      <div className="absolute inset-0 grid grid-cols-[7%_minmax(0,1fr)] gap-[7px] p-[7px]">
        {/* The sidebar as in the app: the logo, the pages (Home lit), a hairline, then the three at its foot. */}
        <div className="flex flex-col items-center gap-[4px] rounded-full px-[2px] py-[5px]" style={slab}>
          <img
            src={night ? nightLogo : logo}
            alt=""
            className="mb-[3px] size-[8px] shrink-0 rounded-full"
            style={night ? { boxShadow: "0 0 4px 0 color-mix(in srgb, #cbbcff 55%, transparent)" } : undefined}
          />
          {[0, 1, 2, 3, 4].map((i) => navRow(i === 0, i))}
          <span className="mt-auto mb-[2px] h-px w-[70%] shrink-0" style={{ background: glass.faint }} />
          {[0, 1, 2].map((i) => navRow(false, i))}
        </div>

        <div className="flex min-w-0 flex-col gap-[7px]">
          {/* The greeting and the date, set straight on the sky. */}
          <div className="flex flex-col gap-[5px] pt-[4px] pl-[2px]">
            <span style={{ ...line("46%", "rgb(255 255 255 / 0.92)"), height: 7 }} />
            <span style={line("26%", "rgb(255 255 255 / 0.45)")} />
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-[5fr_4fr] gap-[7px]">
            {/* The day: a title, rows with a ring each, the first one done in the accent. */}
            <div className="flex flex-col gap-[9%] rounded-[8px] p-[9%]" style={slab}>
              <span style={line("52%", glass.ink)} />
              {[0, 1, 2].map((i) => (
                <span key={i} className="flex items-center gap-[7%]">
                  <span
                    className="size-[6px] shrink-0 rounded-full"
                    style={i === 0 ? { background: accent } : { boxShadow: `inset 0 0 0 1px ${glass.faint}` }}
                  />
                  <span style={line(i === 1 ? "58%" : "74%")} />
                </span>
              ))}
            </div>
            {/* A meter in the accent, then a few lines. */}
            <div className="flex flex-col gap-[10%] rounded-[8px] p-[10%]" style={slab}>
              <span style={line("60%", glass.ink)} />
              <span className="relative h-1 w-full overflow-hidden rounded-full" style={{ background: glass.faint }}>
                <span className="absolute inset-y-0 left-0 w-[64%] rounded-full" style={{ background: accent }} />
              </span>
              <span style={line("80%")} />
              <span style={line("50%")} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The hour and the stars and day glass settings, for the looks of the moment. */
function useLookMaker() {
  const minutes = useAmbientMinutes();
  const nightStars = useAmbientPrefs((state) => state.nightStars);
  const dayGlass = useAmbientPrefs((state) => state.dayGlass);
  const sun = sunTimes();
  return {
    builtIn: (theme: Theme) => lookAt(theme, minutes, sun, nightStars, dayGlass),
    pkg: (manifest: ThemeManifest, base: string) => packageLook(manifest, base, minutes, sun),
  };
}

/** A card's name and line, with its icon. */
function CardLabel({ info, chosen }: { info: ThemeInfo; chosen?: boolean }) {
  const Icon = info.icon;
  return (
    <div className="min-w-0 flex-1">
      <p className={cn("flex items-center gap-1.5 text-sm", chosen ? "font-semibold" : "font-medium")}>
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="truncate">{info.label}</span>
      </p>
      {info.note && <p className="mt-0.5 text-xs text-pretty text-muted-foreground">{info.note}</p>}
    </div>
  );
}

/**
 * Settings > Appearance > Theme: one card per theme (the built-in ones, then those added from the
 * Marketplace), each a small live picture of the app in that theme at this moment (the hour's sky, sun and
 * stars, and day glass when it is on), under it the theme's name. A radio group: arrows move the choice.
 */
export function ThemePicker({ className, "aria-labelledby": labelledBy }: { className?: string; "aria-labelledby"?: string }) {
  const theme = useTheme((state) => state.theme);
  const setTheme = useTheme((state) => state.setTheme);
  const installed = useTheme((state) => state.installed);
  const packages = useThemePackages((state) => state.packages);
  const looks = useLookMaker();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [marketOpen, setMarketOpen] = useState(false);

  // An added theme shows once its files are here (one carried over from 2.9.0 may still be downloading).
  const shown: { info: ThemeInfo; look: Look }[] = [
    ...BUILT_IN.filter((info) => BUILT_IN_THEMES.includes(info.value)).map((info) => ({ info, look: looks.builtIn(info.value) })),
    ...installed.flatMap((id) => {
      const manifest = packages[id];
      return manifest ? [{ info: packageInfo(manifest), look: looks.pkg(manifest, packageBase(id)) }] : [];
    }),
  ];

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (index + step + shown.length) % shown.length;
    const option = shown[next];
    if (!option) return;
    setTheme(option.info.value);
    refs.current[next]?.focus();
  };

  return (
    <div className={cn("grid grid-cols-3 gap-x-4 gap-y-5", className)}>
      {/* The themes are one radio group; the marketplace card after them is a plain button. */}
      <div role="radiogroup" aria-labelledby={labelledBy} className="contents">
        {shown.map(({ info, look }, index) => {
          const chosen = info.value === theme;
          return (
            <button
              key={info.value}
              ref={(node) => {
                refs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={chosen}
              tabIndex={chosen ? 0 : -1}
              onClick={() => setTheme(info.value)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className="group -m-1.5 flex min-w-0 flex-col gap-2.5 rounded-[20px] p-1.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <div
                className={cn(
                  "rounded-[14px] outline-2 outline-offset-[3px] transition-[outline-color,translate,scale] duration-200 ease-out group-active:scale-[0.98] motion-reduce:transition-none",
                  chosen
                    ? "outline-[var(--sky-accent)]"
                    : "outline-transparent group-hover:-translate-y-0.5 group-hover:outline-foreground/20 motion-reduce:group-hover:translate-y-0",
                )}
              >
                <ThemePreview look={look} />
              </div>
              <div className="flex items-start gap-2 px-0.5">
                <CardLabel info={info} chosen={chosen} />
                {/* The choice is marked by a tick as well as the accent outline. */}
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-px grid size-[18px] shrink-0 place-items-center rounded-full bg-sky-accent text-[var(--sky-accent-ink)] transition-[opacity,scale] duration-200 ease-out motion-reduce:transition-none",
                    chosen ? "opacity-100" : "scale-75 opacity-0",
                  )}
                >
                  <Check className="size-3" strokeWidth={3} />
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => setMarketOpen(true)}
        className="group -m-1.5 flex min-w-0 flex-col gap-2.5 rounded-[20px] p-1.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <div className="glass-well grid aspect-[16/10] place-items-center rounded-[14px] shadow-[inset_0_0_0_1px_var(--glass-rim)] outline-2 outline-offset-[3px] outline-transparent transition-[outline-color,translate,scale] duration-200 ease-out group-hover:-translate-y-0.5 group-hover:outline-foreground/20 group-active:scale-[0.98] motion-reduce:transition-none motion-reduce:group-hover:translate-y-0">
          <span className="grid size-10 place-items-center rounded-full bg-foreground/[0.08] text-foreground/80 shadow-[inset_0_1px_0_var(--glass-edge)] transition-colors duration-200 group-hover:bg-foreground/[0.12] group-hover:text-foreground">
            <Plus className="size-5" aria-hidden="true" />
          </span>
        </div>
        <div className="px-0.5">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <Store className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            More from Marketplace
          </p>
          <p className="mt-0.5 text-xs text-pretty text-muted-foreground">More themes to choose from</p>
        </div>
      </button>

      <MarketplaceDialog open={marketOpen} onOpenChange={setMarketOpen} />
    </div>
  );
}

/** A short reason a download failed, for the line under its card. */
function failure(error: unknown): string {
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return text.trim() || "Couldn't download this theme.";
}

/**
 * The theme marketplace: a floating panel listing the themes in the owner's theme repo (lib/themePackages.ts),
 * four to a row, each card as on the Settings page. Add downloads the theme, switches to it and closes the
 * panel, so its card is there, chosen, in Settings; once added, "Added" and Remove, and Update when the repo
 * has a newer version than the one downloaded.
 */
function MarketplaceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const catalog = useQuery({
    queryKey: ["theme-catalog"],
    queryFn: fetchCatalog,
    enabled: open,
    // Read afresh each time the panel opens (showing the last list meanwhile), so a theme or an update
    // pushed a moment ago is there.
    staleTime: 0,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/*
        Four themes to a row, each card as wide as on the Settings page (272px: the page's 896px less the
        pane's padding, in three columns 16px apart): 4 x 272 + 3 x 16 + the panel's 2 x 24 = 1184px.
        A smaller window narrows it to fit.
      */}
      <DialogContent className="w-[1184px] max-w-[calc(100%-2rem)] sm:max-w-[calc(100%-2rem)]">
        <DialogHeader>
          <DialogTitle>Marketplace</DialogTitle>
          <DialogDescription>More themes for Daylight.</DialogDescription>
        </DialogHeader>
        {catalog.isPending ? (
          <ul className="mt-1 grid grid-cols-4 gap-x-4 gap-y-6" aria-busy="true" aria-label="Loading themes">
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="flex min-w-0 flex-col gap-2.5">
                <div className="glass-well aspect-[16/10] animate-pulse rounded-[14px] motion-reduce:animate-none" />
                <div className="flex flex-col gap-1.5 px-0.5 pt-0.5">
                  <span className="h-3 w-24 rounded-full bg-foreground/10" />
                  <span className="h-2.5 w-40 rounded-full bg-foreground/[0.06]" />
                </div>
              </li>
            ))}
          </ul>
        ) : catalog.isError ? (
          <MarketMessage
            icon={AlertCircle}
            title="Couldn't reach the Marketplace"
            line={catalog.isRefetchError ? "Still no answer." : "Daylight needs the internet to list themes."}
            action={
              <Button variant="outline" size="sm" onClick={() => catalog.refetch()} disabled={catalog.isFetching}>
                {catalog.isFetching ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
                Try again
              </Button>
            }
          />
        ) : catalog.data.length ? (
          <ul className="mt-1 grid grid-cols-4 gap-x-4 gap-y-6">
            {catalog.data.map((entry) => (
              <MarketCard key={entry.manifest.id} entry={entry} onAdded={() => onOpenChange(false)} />
            ))}
          </ul>
        ) : (
          <MarketMessage icon={Store} title="No themes here yet" line="New themes will show up here." />
        )}
      </DialogContent>
    </Dialog>
  );
}

function MarketMessage({ icon: Icon, title, line, action }: { icon: LucideIcon; title: string; line: string; action?: React.ReactNode }) {
  return (
    <div className="glass-well flex min-h-56 flex-col items-center justify-center gap-3 rounded-[20px] px-6 py-10 text-center">
      <span className="grid size-11 place-items-center rounded-full bg-foreground/[0.08] text-muted-foreground">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <div>
        <p className="text-sm font-medium">{title}</p>
        <p className="mt-1 text-xs text-muted-foreground">{line}</p>
      </div>
      {action}
    </div>
  );
}

/** One theme in the Marketplace: its picture, name and line, and Add, or Added with Update and Remove. */
function MarketCard({ entry, onAdded }: { entry: CatalogEntry; onAdded: () => void }) {
  const { manifest, base } = entry;
  const id = manifest.id;
  const info = packageInfo(manifest);
  const looks = useLookMaker();
  const added = useTheme((state) => state.installed.includes(id));
  const install = useTheme((state) => state.install);
  const uninstall = useTheme((state) => state.uninstall);
  const have = useThemePackages((state) => state.packages[id]);
  const [busy, setBusy] = useState<"add" | "update" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const newer = added && !!have && manifest.version > have.version;

  const run = async (kind: "add" | "update" | "remove") => {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "remove") await uninstall(id);
      else await install(id, entry.source);
      if (kind === "add") onAdded();
    } catch (reason) {
      setError(failure(reason));
    } finally {
      setBusy(null);
    }
  };

  return (
    <li className="flex min-w-0 flex-col gap-2.5">
      <ThemePreview look={looks.pkg(manifest, base)} />
      <div className="px-0.5">
        <CardLabel info={info} />
      </div>
      <div className="flex items-center gap-2 px-0.5">
        {added ? (
          <>
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <span className="grid size-4 place-items-center rounded-full bg-sky-accent text-[var(--sky-accent-ink)]">
                <Check className="size-2.5" strokeWidth={3} aria-hidden="true" />
              </span>
              Added
            </span>
            <span className="ml-auto flex items-center gap-1">
              {newer && (
                <Button size="sm" onClick={() => run("update")} disabled={!!busy} aria-label={`Update ${info.label}`}>
                  {busy === "update" ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
                  {busy === "update" ? "Updating" : "Update"}
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => run("remove")} disabled={!!busy} aria-label={`Remove ${info.label}`}>
                Remove
              </Button>
            </span>
          </>
        ) : (
          <Button size="sm" onClick={() => run("add")} disabled={!!busy} aria-label={`Add ${info.label}`}>
            {busy === "add" ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
            {busy === "add" ? "Adding" : "Add theme"}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="flex items-start gap-1.5 px-0.5 text-xs text-destructive">
          <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}
    </li>
  );
}
