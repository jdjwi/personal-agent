// Flana Agent UI — built on Radix + shadcn/ui patterns (MIT). Look comes from the Flana design tokens in styles/theme.css.
import { createElement, type HTMLAttributes } from "react";
import { cn } from "./cn";

export type TextSize = "micro" | "small" | "regular" | "large" | "xlarge";
export type TextColor = "primary" | "secondary" | "muted" | "warning" | "alert" | "accent";
export type TextWeight = "regular" | "book" | "bold";

const SIZE: Record<TextSize, string> = { micro: "text-xs", small: "text-sm", regular: "text-base", large: "text-lg", xlarge: "text-xl" };
const COLOR: Record<TextColor, string> = {
  primary: "text-foreground-primary",
  secondary: "text-foreground-secondary",
  muted: "text-foreground-muted",
  warning: "text-warning",
  alert: "text-alert-foreground",
  accent: "text-foreground-accent",
};
const WEIGHT: Record<TextWeight, string> = { regular: "font-normal", book: "font-book", bold: "font-medium" };
const CLAMP = { 1: "line-clamp-1", 2: "line-clamp-2", 3: "line-clamp-3" } as const;

export interface TextProps extends HTMLAttributes<HTMLElement> {
  as?: "p" | "span" | "div" | "label" | "li" | "dt" | "dd";
  size?: TextSize;
  color?: TextColor;
  weight?: TextWeight;
  truncate?: boolean;
  lineClamp?: keyof typeof CLAMP;
  tabNums?: boolean;
  htmlFor?: string;
}

export function Text({ as = "p", size = "small", color, weight, truncate, lineClamp, tabNums, className, ...props }: TextProps) {
  const cls = cn("m-0", SIZE[size], color && COLOR[color], weight && WEIGHT[weight], truncate && "truncate", lineClamp && CLAMP[lineClamp], tabNums && "tabular-nums", className);
  return createElement(as, { className: cls, ...props });
}

export type HeadingSize = "small" | "medium" | "large";
const HEADING: Record<HeadingSize, string> = { small: "text-xl", medium: "text-2xl", large: "text-3xl" };

export interface HeadingProps extends HTMLAttributes<HTMLHeadingElement> {
  level?: "h1" | "h2" | "h3" | "h4";
  size?: HeadingSize;
}

export function Heading({ level = "h2", size = "medium", className, ...props }: HeadingProps) {
  return createElement(level, { className: cn("m-0 text-balance font-medium text-foreground-primary", HEADING[size], className), ...props });
}
