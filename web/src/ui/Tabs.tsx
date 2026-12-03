// Flana Agent UI — built on Radix + shadcn/ui patterns (MIT). Look comes from the Flana design tokens in styles/theme.css.
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { buttonClasses } from "./Button";
import { cn } from "./cn";

export const Tabs = forwardRef<ElementRef<typeof TabsPrimitive.Root>, ComponentPropsWithoutRef<typeof TabsPrimitive.Root>>(({ className, ...props }, ref) => (
  <TabsPrimitive.Root ref={ref} className={cn("flex w-full flex-col", className)} {...props} />
));
Tabs.displayName = "Tabs";

export const TabsList = forwardRef<ElementRef<typeof TabsPrimitive.List>, ComponentPropsWithoutRef<typeof TabsPrimitive.List>>(({ className, ...props }, ref) => (
  <TabsPrimitive.List ref={ref} className={cn("mb-5 flex w-full gap-2 overflow-x-auto p-0.5", className)} {...props} />
));
TabsList.displayName = "TabsList";

/** Each tab is an outlined pill; the selected one becomes a soft filled pill. */
export const TabsTrigger = forwardRef<ElementRef<typeof TabsPrimitive.Trigger>, ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={buttonClasses({
      variant: "secondary",
      className: cn("data-[state=active]:border-transparent data-[state=active]:bg-foreground-5 hover:bg-foreground-6", className),
    })}
    {...props}
  />
));
TabsTrigger.displayName = "TabsTrigger";

export const TabsContent = forwardRef<ElementRef<typeof TabsPrimitive.Content>, ComponentPropsWithoutRef<typeof TabsPrimitive.Content>>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content ref={ref} className={cn("min-w-0 outline-none motion-safe:animate-content-fade-in", className)} {...props} />
));
TabsContent.displayName = "TabsContent";
