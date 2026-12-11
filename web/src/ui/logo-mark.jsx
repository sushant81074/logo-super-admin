import { cn } from "@/lib/utils";
import { BrandBadge } from "@/ui/brand";

const sizes = { xs: "size-6", sm: "size-8", md: "size-10", lg: "size-12" };

// Our badge wherever a small logo appears.
export function LogoMark({ size = "md", className }) {
  return <BrandBadge className={cn(sizes[size], className)} />;
}
