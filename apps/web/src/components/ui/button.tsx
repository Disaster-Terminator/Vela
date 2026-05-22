import type { ButtonHTMLAttributes, PropsWithChildren } from "react";
import { cn } from "../../lib/utils.js";

type ButtonProps = PropsWithChildren<
  ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: "default" | "outline" | "ghost" | "destructive";
    size?: "default" | "sm" | "icon";
  }
>;

export function Button({ className, variant = "default", size = "default", ...props }: ButtonProps) {
  return <button className={cn("vela-button", `vela-button-${variant}`, `vela-button-${size}`, className)} {...props} />;
}
