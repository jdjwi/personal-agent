// Flana Agent UI — built on Radix + shadcn/ui patterns (MIT). Look comes from the Flana design tokens in styles/theme.css.
import type { HTMLAttributes } from "react";
import { cn } from "./cn";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** outline: white card with a hairline border (16px). paper: borderless soft surface (24px). */
  variant?: "outline" | "paper";
}

export function Card({ variant = "outline", className, ...props }: CardProps) {
  return (
    <div
      className={cn(variant === "outline" ? "rounded-2xl border border-foreground-10 bg-background-primary p-4" : "rounded-3xl bg-paper p-5", className)}
      {...props}
    />
  );
}
