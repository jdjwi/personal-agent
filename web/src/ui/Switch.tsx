// Flana Agent UI — built on Radix + shadcn/ui patterns (MIT). Look comes from the Flana design tokens in styles/theme.css.
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "./cn";

export interface SwitchProps extends ComponentPropsWithoutRef<typeof SwitchPrimitive.Root> {
  size?: "small" | "medium";
}

export const Switch = forwardRef<ElementRef<typeof SwitchPrimitive.Root>, SwitchProps>(({ size = "medium", className, ...props }, ref) => {
  const small = size === "small";
  return (
    <SwitchPrimitive.Root
      ref={ref}
      className={cn(
        "peer inline-flex shrink-0 cursor-pointer items-center rounded-full border-0 bg-foreground-8 p-0.5 transition-colors",
        "data-[state=checked]:bg-background-accent disabled:cursor-not-allowed disabled:opacity-50",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground-primary",
        small ? "h-4 w-[26px]" : "h-5 w-8",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          "pointer-events-none block rounded-full bg-background-primary shadow-[0_1px_4px_rgb(0_0_0/0.18)] transition-transform data-[state=unchecked]:translate-x-0",
          small ? "size-3 data-[state=checked]:translate-x-2.5" : "size-4 data-[state=checked]:translate-x-3",
        )}
      />
    </SwitchPrimitive.Root>
  );
});
Switch.displayName = "Switch";
