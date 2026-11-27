import logo from "@/assets/logo.png";
import nightLogo from "@/assets/logo-night.png";
import { useAmbientMinutes } from "@/lib/ambient";
import { skyAt, sunTimes } from "@/lib/sky";
import { isSkyTheme, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

/** The night logo's light purple, for its soft glow. */
const MOON = "#cbbcff";

/**
 * The Daylight logo. By day it is the original artwork, untouched. After dark (once the sky is mostly
 * stars, or on Dark while its accent is the night purple) it becomes the night logo (owner's artwork,
 * 2026-11-27: lilac rings deepening to indigo) with a soft glow.
 */
export function SkyOrb({ className }: { className?: string }) {
  const minutes = useAmbientMinutes();
  const sky = useTheme((state) => isSkyTheme(state.theme));
  const hourSky = skyAt(minutes, true, sunTimes());
  // Sky: once its sky is mostly stars. Dark: while it wears the Sky theme's night purple (its Evening and
  // Night phases, see SkyBackground), so the logo and the accent turn together.
  const night = sky ? hourSky.stars > 0.5 : hourSky.phase === "Evening" || hourSky.phase === "Night";

  if (!night) {
    return <img src={logo} alt="" aria-hidden="true" className={cn("block size-7 shrink-0", className)} />;
  }

  return (
    <span aria-hidden="true" className={cn("relative isolate block size-7 shrink-0", className)}>
      <img src={nightLogo} alt="" className="absolute inset-0 size-full" />
      <span className="absolute inset-0 -z-10 rounded-full" style={{ boxShadow: `0 0 12px 1px color-mix(in srgb, ${MOON} 55%, transparent)` }} />
    </span>
  );
}
