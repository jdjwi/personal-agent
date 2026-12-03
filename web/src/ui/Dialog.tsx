// Flana Agent UI — built on Radix + shadcn/ui patterns (MIT). Look comes from the Flana design tokens in styles/theme.css.
import type { ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Button } from "./Button";
import { cn } from "./cn";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

const WIDTH = { small: "max-w-[540px]", medium: "max-w-[660px]", large: "max-w-[800px]", xlarge: "max-w-[1100px]" } as const;

export interface DialogContentProps {
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  size?: keyof typeof WIDTH;
  children?: ReactNode;
  className?: string;
}

/**
 * Centered modal on a dim overlay. Radix keeps focus inside and returns it on close.
 * Below md it becomes a bottom sheet: full width, capped to the screen height, its body scrolls while the close
 * button stays put in the corner.
 */
export function DialogContent({ title, description, icon, size = "small", children, className }: DialogContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/20 pt-3 font-sans motion-safe:animate-fade-in md:grid md:place-items-center md:justify-normal md:p-6">
        <DialogPrimitive.Content
          {...(description === undefined ? { "aria-describedby": undefined } : {})}
          className={cn(
            "relative flex w-full flex-col border border-foreground-6 bg-background-primary text-sm font-book text-foreground-primary shadow-dialog outline-none",
            "max-h-[calc(100dvh-12px)] overflow-hidden rounded-t-[28px] border-b-0 md:max-h-none md:overflow-visible md:rounded-[32px] md:border-b",
            "motion-safe:animate-dialog-in",
            WIDTH[size],
            className,
          )}
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-5 pt-6 pb-[max(20px,env(safe-area-inset-bottom))] sm:p-8 md:overflow-visible">
            {icon && (
              <div aria-hidden className="mb-4 [&_svg]:size-8">
                {icon}
              </div>
            )}
            <header className="mb-5 pr-12">
              <DialogPrimitive.Title className="m-0 text-balance text-xl font-medium leading-tight sm:text-2xl">{title}</DialogPrimitive.Title>
              {description && <DialogPrimitive.Description className="m-0 mt-2 text-pretty text-sm text-foreground-secondary sm:text-base">{description}</DialogPrimitive.Description>}
            </header>
            {children}
          </div>
          <DialogPrimitive.Close asChild>
            <Button variant="ghost" round aria-label="닫기" className="absolute top-4 right-4 sm:top-6 sm:right-6">
              <X aria-hidden className="size-5" />
            </Button>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Overlay>
    </DialogPrimitive.Portal>
  );
}

/** Footer buttons. On phones the row sticks to the bottom of the sheet and the buttons share its width. */
export function DialogActions({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <footer
      className={cn(
        "mt-8 flex flex-wrap justify-end gap-2",
        "max-sm:sticky max-sm:-bottom-px max-sm:z-10 max-sm:-mx-5 max-sm:border-t max-sm:border-foreground-6 max-sm:bg-background-primary max-sm:px-5 max-sm:py-3 max-sm:*:flex-1",
        className,
      )}
    >
      {children}
    </footer>
  );
}
