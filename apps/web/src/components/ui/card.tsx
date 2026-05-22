import type { HTMLAttributes, PropsWithChildren } from "react";
import { cn } from "../../lib/utils.js";

type DivProps = PropsWithChildren<HTMLAttributes<HTMLDivElement>>;

export function Card({ className, ...props }: DivProps) {
  return <section className={cn("vela-card", className)} {...props} />;
}

export function CardHeader({ className, ...props }: DivProps) {
  return <div className={cn("vela-card-header", className)} {...props} />;
}

export function CardTitle({ className, ...props }: DivProps) {
  return <h2 className={cn("vela-card-title", className)} {...props} />;
}

export function CardDescription({ className, ...props }: DivProps) {
  return <p className={cn("vela-card-description", className)} {...props} />;
}

export function CardContent({ className, ...props }: DivProps) {
  return <div className={cn("vela-card-content", className)} {...props} />;
}
