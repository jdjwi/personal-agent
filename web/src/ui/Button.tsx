// Flana Agent UI — built on Radix + shadcn/ui patterns (MIT). Look comes from the Flana design tokens in styles/theme.css.
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { cn } from "./cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "transparent" | "toggle";
export type ButtonSize = "small" | "medium" | "large";

export interface ButtonStyle {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Icon-only circle. Give it an aria-label. */
  round?: boolean;
  /** Toggle variant: pressed. */
  active?: boolean;
  hasIcon?: boolean;
  className?: string;
}

const base =
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-transparent font-sans text-sm font-medium leading-5 text-foreground-primary " +
  "cursor-pointer transition-colors duration-150 disabled:pointer-events-none disabled:text-foreground-muted " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground-primary";

const variants: Record<Exclude<ButtonVariant, "toggle">, string> = {
  primary: "bg-foreground-primary text-background-primary hover:bg-foreground-90 disabled:bg-foreground-4",
  secondary: "border-foreground-10 bg-transparent hover:border-foreground-20",
  ghost: "bg-foreground-6 hover:bg-foreground-10",
  danger: "bg-alert-background text-alert-foreground hover:bg-alert/15",
  transparent: "bg-transparent hover:bg-foreground-6",
};

const sizes: Record<ButtonSize, { pill: string; round: string; icon: string; hit: string }> = {
  small: { pill: "h-[30px] px-3 text-[13px] gap-1", round: "size-[30px] p-0", icon: "pl-2", hit: "max-md:after:-inset-[5px]" },
  medium: { pill: "h-9 px-4", round: "size-9 p-0", icon: "pl-3", hit: "max-md:after:-inset-[2px]" },
  large: { pill: "h-11 px-6", round: "size-12 p-0", icon: "pl-4", hit: "" },
};

/** Phones: an invisible ring makes every button at least 40px to tap without changing how it looks. */
const hitArea = "relative max-md:after:absolute max-md:after:content-['']";

/** Class string alone, for links that should look like buttons. */
export function buttonClasses({ variant = "primary", size = "medium", round = false, active = false, hasIcon = false, className }: ButtonStyle = {}): string {
  const look = variant === "toggle" ? (active ? "bg-background-accent" : "bg-foreground-6 hover:bg-foreground-10") : variants[variant];
  const s = sizes[size];
  return cn(base, look, round ? s.round : cn(s.pill, hasIcon && s.icon), s.hit && hitArea, s.hit, className);
}

export interface ButtonProps extends Omit<ButtonStyle, "hasIcon">, ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: ReactNode;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant, size, round, active, icon, loading = false, className, children, disabled, type = "button", ...props }, ref) => {
    const lead = loading ? <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" /> : icon;
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        aria-pressed={variant === "toggle" ? !!active : undefined}
        className={buttonClasses({ variant, size, round, active, hasIcon: !!lead && !round, className })}
        {...props}
      >
        {lead}
        {children}
      </button>
    );
  },
);
Button.displayName = "Button";
