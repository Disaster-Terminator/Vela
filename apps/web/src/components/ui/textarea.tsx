import type { TextareaHTMLAttributes } from "react";
import { cn } from "../../lib/utils.js";

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn("vela-textarea", className)} {...props} />;
}
