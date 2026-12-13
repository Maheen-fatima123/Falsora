import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * Falsora mark: a scan frame (four corner brackets) around an iris,
 * cut by a horizontal scan line. Drawn in SVG so it stays sharp everywhere.
 */
export function FalsoraMark({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 40 40" className={cn("h-8 w-8 shrink-0", className)} aria-hidden="true">
      <defs>
        <linearGradient id={`fm-${id}`} x1="0" y1="0" x2="40" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6d4dff" />
          <stop offset="1" stopColor="#13c2a8" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="11" fill={`url(#fm-${id})`} />
      <g stroke="#fff" strokeWidth="2.4" strokeLinecap="round" fill="none">
        <path d="M9 15v-4a2 2 0 0 1 2-2h4" />
        <path d="M25 9h4a2 2 0 0 1 2 2v4" />
        <path d="M31 25v4a2 2 0 0 1-2 2h-4" />
        <path d="M15 31h-4a2 2 0 0 1-2-2v-4" />
      </g>
      <circle cx="20" cy="20" r="5.6" fill="none" stroke="#fff" strokeWidth="2.4" />
      <circle cx="20" cy="20" r="1.9" fill="#fff" />
      <path d="M6.5 20h7M26.5 20h7" stroke="#fff" strokeOpacity="0.75" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function FalsoraLogo({
  className,
  markClassName,
  tone = "default",
}: {
  className?: string;
  markClassName?: string;
  /** "light" for use on dark panels in either theme. */
  tone?: "default" | "light";
}) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <FalsoraMark className={markClassName} />
      <span
        className={cn(
          "font-heading text-xl font-semibold tracking-tight",
          tone === "light" ? "text-white" : "text-foreground"
        )}
      >
        falsora
      </span>
    </span>
  );
}
