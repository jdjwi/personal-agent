import { useState, type ReactNode } from "react";
import { Check, Copy, Info } from "lucide-react";
import { isMock } from "../api";
import { Button } from "../ui/Button";
import { Text } from "../ui/Text";
import { cn } from "../ui/cn";

/** Small composites built only from Flana primitives and theme tokens. */

export function Badge({ tone = "neutral", children, className }: { tone?: "neutral" | "accent" | "warning" | "alert"; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap",
        tone === "accent" && "bg-background-accent-soft text-foreground-accent",
        tone === "neutral" && "bg-foreground-5 text-foreground-secondary",
        tone === "warning" && "bg-warning-background text-foreground-primary",
        tone === "alert" && "bg-alert-background text-alert-foreground",
        className
      )}
    >
      {children}
    </span>
  );
}

export function Dot({ tone }: { tone: "accent" | "warning" | "alert" | "muted" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-1.5 shrink-0 rounded-full",
        tone === "accent" && "bg-background-accent",
        tone === "warning" && "bg-warning",
        tone === "alert" && "bg-alert",
        tone === "muted" && "bg-foreground-25"
      )}
    />
  );
}

/** The brand's own domain for a service URL (mcp.notion.com → notion.com, api.githubcopilot.com → github.com). */
export function brandHost(url: string): string {
  let h = "";
  try {
    h = new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
  if (h === "api.githubcopilot.com") return "github.com";
  return h.replace(/^(mcp|api|auth|access|oauth)\./, "");
}

/**
 * A service's logo, fetched at runtime by the agent from the brand's own site (/api/icon/site/<host>) — the repo ships no
 * company logos. Falls back to the first letter when there is no host, in mock mode, or when the icon can't be loaded.
 */
export function LogoTile({ name, host, logo, size = "medium" }: { name: string; host?: string; logo?: string; size?: "small" | "medium" }) {
  const src = logo && !logo.startsWith("/logos/") ? logo : host ? `./api/icon/site/${encodeURIComponent(host)}` : undefined;
  const [failed, setFailed] = useState(false);
  const box = size === "medium" ? "size-9 rounded-xl" : "size-7 rounded-[10px]";
  if (src && !failed && !isMock())
    return (
      <span aria-hidden className={cn("grid shrink-0 place-items-center overflow-hidden border border-foreground-8 bg-background-primary", box)}>
        <img src={src.replace(/^\//, "./")} alt="" onError={() => setFailed(true)} className={size === "medium" ? "size-[22px] object-contain" : "size-[18px] object-contain"} />
      </span>
    );
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center bg-foreground-5 font-medium text-foreground-secondary", box, size === "medium" ? "text-sm" : "text-xs")}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** One line to paste somewhere else, with a copy button. */
export function CopyLine({ text, label = "복사", wrap = false }: { text: string; label?: string; wrap?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 items-start gap-2 rounded-2xl bg-foreground-3 py-1.5 pr-1.5 pl-4">
      <code className={cn("min-w-0 flex-1 py-1.5 text-[13px] leading-5 text-foreground-primary", wrap ? "break-all whitespace-pre-wrap" : "truncate")}>{text}</code>
      <Button
        variant="transparent"
        size="small"
        icon={copied ? <Check aria-hidden className="size-3.5" /> : <Copy aria-hidden className="size-3.5" />}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
          } catch {
            /* clipboard blocked: the text is still selectable */
          }
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        }}
      >
        {copied ? "복사됨" : label}
      </Button>
    </div>
  );
}

export function Callout({ title, children, icon }: { title?: ReactNode; children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex gap-3 rounded-2xl bg-foreground-3 px-4 py-3.5">
      <span className="mt-0.5 text-foreground-secondary [&_svg]:size-4">{icon ?? <Info aria-hidden />}</span>
      <div className="flex min-w-0 flex-col gap-1.5">
        {title && <Text weight="bold">{title}</Text>}
        {children}
      </div>
    </div>
  );
}

/** Risks are said, not blocked: a quiet line each with a warning dot (risk policy). */
export function RiskList({ risks }: { risks: string[] }) {
  if (!risks.length) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {risks.map((r) => (
        <li key={r} className="flex items-baseline gap-2">
          <span className="relative -top-px">
            <Dot tone="warning" />
          </span>
          <Text as="span" color="secondary">
            {r}
          </Text>
        </li>
      ))}
    </ul>
  );
}

export function Progress({ value, total, className }: { value: number; total: number; className?: string }) {
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={value}
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-foreground-6", className)}
    >
      <div className="h-full rounded-full bg-background-accent transition-[width] duration-500" style={{ width: `${total ? (value / total) * 100 : 0}%` }} />
    </div>
  );
}

/** A selectable option row (radio), with the input radius. */
export function Option({
  selected,
  onSelect,
  title,
  description,
  leading,
  className,
}: {
  selected: boolean;
  onSelect: () => void;
  title: ReactNode;
  description?: ReactNode;
  leading?: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "flex w-full cursor-pointer items-center gap-3 rounded-[18px] border bg-background-primary px-4 py-3 text-left text-sm text-foreground-primary transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground-primary",
        selected ? "border-foreground-40 bg-foreground-2" : "border-foreground-10 hover:border-foreground-20",
        className
      )}
    >
      {leading}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{title}</span>
        {description && <span className="text-foreground-secondary">{description}</span>}
      </span>
      <span aria-hidden className={cn("grid size-4 shrink-0 place-items-center rounded-full border", selected ? "border-foreground-primary" : "border-foreground-20")}>
        {selected && <span className="size-2 rounded-full bg-foreground-primary" />}
      </span>
    </button>
  );
}

export function Label({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-foreground-primary">
      {children}
    </label>
  );
}

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-foreground-secondary underline decoration-foreground-20 underline-offset-[3px] hover:text-foreground-primary">
      {children}
    </a>
  );
}

export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-col items-stretch gap-4 sm:mb-8 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="flex min-w-0 flex-col gap-1.5">
        <h1 className="m-0 text-2xl font-medium text-balance text-foreground-primary">{title}</h1>
        {description && (
          <Text size="regular" color="secondary" className="text-pretty">
            {description}
          </Text>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** A rounded list with hairline rows (Luma's connector list). */
export function List({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("overflow-hidden rounded-2xl border border-foreground-10 bg-background-primary [&>*+*]:border-t [&>*+*]:border-foreground-6", className)}>{children}</div>;
}
