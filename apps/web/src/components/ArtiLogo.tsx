import { cn } from "./ui";

export interface ArtiLogoMarkProps {
  readonly className?: string;
}

export function ArtiLogoMark({ className }: ArtiLogoMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      aria-hidden="true"
      className={cn("h-7 w-7 shrink-0", className)}
    >
      <rect width="48" height="48" rx="10" className="fill-zinc-950 dark:fill-black" />
      <rect
        x="1"
        y="1"
        width="46"
        height="46"
        rx="9"
        fill="none"
        className="stroke-zinc-800/40 dark:stroke-zinc-800"
        strokeWidth="2"
      />
      <circle cx="22.5" cy="25" r="9.5" fill="none" stroke="#F5F5F5" strokeWidth="4.5" />
      <path
        d="M32 15.5v19"
        fill="none"
        stroke="#F5F5F5"
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
