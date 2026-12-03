// Flana Agent UI — built on Radix + shadcn/ui patterns (MIT). Look comes from the Flana design tokens in styles/theme.css.
import { extendTailwindMerge } from "tailwind-merge";

/** shadcn/ui's cn helper: join class names, later Tailwind classes win. Knows our custom theme keys. */
const twMerge = extendTailwindMerge({
  extend: { theme: { "font-weight": ["book"], shadow: ["popover", "dialog"] } },
});

export function cn(...inputs: Array<string | false | null | undefined>): string {
  return twMerge(inputs.filter(Boolean).join(" "));
}
