import { cn } from "@inset/ui/lib/utils";

// The Inset mark, the original brand mark (also public/brand/inset-mark.svg): a frame open at its bottom-right corner, with
// a rounded square set into it. Drawn inline so no page preloads it.
export const InsetMark = ({ className }: { className?: string }) => (
  <svg
    viewBox="4 4 56 56"
    aria-hidden="true"
    className={cn("size-[22px] shrink-0", className)}
  >
    <g fill="#0069a8">
      <path d="M20 8H44C50.627 8 56 13.373 56 20V29H50V20C50 16.686 47.314 14 44 14H20C16.686 14 14 16.686 14 20V44C14 47.314 16.686 50 20 50H29V56H20C13.373 56 8 50.627 8 44V20C8 13.373 13.373 8 20 8Z" />
      <rect x="36" y="36" width="20" height="20" rx="6" />
    </g>
  </svg>
);

// The wordmark: the mark and "Inset" in a thin weight.
export const Wordmark = ({ className }: { className?: string }) => (
  <span
    className={cn(
      "flex items-center gap-2 text-[22px] leading-none font-light tracking-[-0.02em]",
      className
    )}
  >
    <InsetMark />
    Inset
  </span>
);

export const Logo = ({ className }: { className?: string }) => (
  <a href="/" aria-label="Inset, home" className={cn("rounded-md", className)}>
    <Wordmark />
  </a>
);
