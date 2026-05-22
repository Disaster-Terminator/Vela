import type { HTMLAttributes, PropsWithChildren } from "react";
import { cn } from "../../lib/utils.js";

type BadgeProps = PropsWithChildren<
  HTMLAttributes<HTMLSpanElement> & {
    variant?: "default" | "secondary" | "outline" | "destructive" | "success";
  }
>;

export function Badge({ className, variant = "default", ...props }: BadgeProps) {
  return <span className={cn("vela-badge", `vela-badge-${variant}`, className)} {...props} />;
}
