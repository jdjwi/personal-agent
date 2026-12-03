// Flana Agent UI — built on Radix + shadcn/ui patterns (MIT). Look comes from the Flana design tokens in styles/theme.css.
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef, type ReactNode } from "react";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { Check } from "lucide-react";
import { cn } from "./cn";

export const Menu = DropdownMenuPrimitive.Root;
export const MenuTrigger = DropdownMenuPrimitive.Trigger;

export const MenuContent = forwardRef<ElementRef<typeof DropdownMenuPrimitive.Content>, ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Content>>(
  ({ className, sideOffset = 6, align = "start", ...props }, ref) => (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        ref={ref}
        sideOffset={sideOffset}
        align={align}
        className={cn(
          "z-50 flex w-[268px] max-w-(--radix-dropdown-menu-content-available-width) max-h-(--radix-dropdown-menu-content-available-height) flex-col overflow-y-auto",
          "rounded-3xl border border-foreground-8 bg-background-primary p-2 font-sans text-sm font-book text-foreground-primary shadow-popover",
          "origin-(--radix-dropdown-menu-content-transform-origin) motion-safe:data-[state=open]:animate-menu-in motion-safe:data-[state=closed]:animate-menu-out",
          className,
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  ),
);
MenuContent.displayName = "MenuContent";

export interface MenuItemProps extends Omit<ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item>, "title"> {
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  checked?: boolean;
}

export const MenuItem = forwardRef<ElementRef<typeof DropdownMenuPrimitive.Item>, MenuItemProps>(({ title, description, icon, checked, className, ...props }, ref) => (
  <DropdownMenuPrimitive.Item
    ref={ref}
    className={cn(
      "flex w-full cursor-pointer select-none items-start gap-3 rounded-[18px] py-2 pr-2 pl-3 text-left outline-none transition-colors",
      "data-[highlighted]:bg-foreground-5 data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
      className,
    )}
    {...props}
  >
    {icon && <span className="mt-0.5 flex w-5 shrink-0 justify-center text-foreground-secondary">{icon}</span>}
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span>{title}</span>
      {description && <span className="text-foreground-muted">{description}</span>}
    </span>
    {checked && <Check aria-label="선택됨" className="mt-0.5 size-4 shrink-0" />}
  </DropdownMenuPrimitive.Item>
));
MenuItem.displayName = "MenuItem";

export function MenuSeparator({ className }: { className?: string }) {
  return <DropdownMenuPrimitive.Separator className={cn("mx-2 my-1 h-px bg-foreground-10", className)} />;
}
