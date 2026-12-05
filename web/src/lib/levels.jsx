import { Badge } from "@/ui/badge";
import { at } from "@/lib/base";

// A panel's state, as the provider's switch sets it.
export const LEVELS = {
  active: { label: "Live", variant: "success", help: "Everything works." },
  admin_locked: { label: "Admin locked", variant: "default", help: "Players carry on; the client's admins can't sign in or use their panel." },
  suspended: { label: "Suspended", variant: "destructive", help: "Closed to players and admins. Bets already placed still settle; live games disconnect." },
  unknown: { label: "Unknown", variant: "outline", help: "Not checked yet." },
};

export function LevelBadge({ level, reachable }) {
  if (reachable === false) return <Badge variant="destructive">Unreachable</Badge>;
  const item = LEVELS[level] ?? LEVELS.unknown;
  return <Badge variant={item.variant}>{item.label}</Badge>;
}

export const MODEL_LABEL = { white_label: "White label", sold: "Sold" };

export const ModelBadge = ({ model }) => <Badge variant={model === "white_label" ? "secondary" : "outline"}>{MODEL_LABEL[model] ?? model}</Badge>;

export const PRODUCT_LABEL = { games: "Games", matka: "Matka" };
export const ProductBadge = ({ product = "games" }) => <Badge variant="outline">{PRODUCT_LABEL[product] ?? product}</Badge>;

/** Where a client's own admin panel is served here (built in control mode). */
export const panelAdminPath = (product = "games") => at(product === "matka" ? "panel-admin-matka/" : "panel-admin/");
