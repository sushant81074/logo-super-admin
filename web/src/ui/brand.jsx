import { BASE } from "@/lib/base";
import { cn } from "@/lib/utils";

// Our brand on the control panel: the Hyper.EX.69 bunny badge and lettering
// (files from updated-superadmin/brand/make-assets.js, served from public/brand/).
export const BRAND = "HYPER.EX.69";
const file = (name) => `${BASE}brand/${name}`;

/** The badge with "HYPER.EX.69" beside it (white lettering, for the dark panel). */
export function BrandLogo({ className, light = false }) {
  return <img src={file(light ? "logo-light.svg" : "logo.svg")} alt={BRAND} draggable={false} className={cn("h-9 w-auto select-none", className)} />;
}

/** The round badge alone. */
export function BrandBadge({ className }) {
  return <img src={file("badge.svg")} alt={BRAND} draggable={false} className={cn("size-9 select-none", className)} />;
}

/** The badge over the lettering (sign-in). */
export function BrandStacked({ className }) {
  return <img src={file("stacked.svg")} alt={BRAND} draggable={false} className={cn("h-32 w-auto select-none", className)} />;
}
