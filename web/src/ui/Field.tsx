// Flana Agent UI — built on Radix + shadcn/ui patterns (MIT). Look comes from the Flana design tokens in styles/theme.css.
import { forwardRef, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "./cn";

export type FieldSize = "medium" | "large";

const field =
  "w-full border border-foreground-15 bg-background-primary font-sans text-sm leading-[1.4] text-foreground-primary outline-none transition-colors " +
  "placeholder:text-foreground-muted hover:border-foreground-20 focus-visible:border-foreground-40 " +
  "disabled:cursor-not-allowed disabled:bg-foreground-3 disabled:text-foreground-muted aria-invalid:border-alert " +
  // phones: 16px text so iOS doesn't zoom the page when the field gets focus
  "max-md:text-base";

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  /** medium: 36px row. large: 48px onboarding input. */
  size?: FieldSize;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(({ size = "medium", className, ...props }, ref) => (
  <input ref={ref} className={cn(field, size === "large" ? "min-h-12 rounded-3xl px-6 py-3 font-medium" : "h-9 rounded-[18px] px-3 max-md:h-10", className)} {...props} />
));
Input.displayName = "Input";

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, rows = 4, ...props }, ref) => (
  <textarea ref={ref} rows={rows} className={cn(field, "resize-y rounded-[18px] px-3.5 py-2", className)} {...props} />
));
Textarea.displayName = "Textarea";
