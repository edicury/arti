import { Link } from "@tanstack/react-router";
import { GitFork } from "lucide-react";
import { Badge, cn } from "../../components/ui";
import { formatLineageLabel, type LineageParentInfo } from "./embed-helpers";

export interface LineageBadgeProps {
  readonly parent: LineageParentInfo | null | undefined;
  readonly className?: string | undefined;
}

export function LineageBadge({ parent, className }: LineageBadgeProps) {
  const label = formatLineageLabel(parent);
  const isAvailable =
    parent !== null &&
    parent !== undefined &&
    parent.available !== false &&
    (parent.title?.trim().length ?? 0) > 0;
  const parentSlug = isAvailable ? (parent.slug?.trim() ?? "") : "";

  const content = (
    <Badge
      variant="outline"
      className={cn(
        "gap-1.5 font-normal",
        isAvailable
          ? "text-zinc-700 dark:text-zinc-300"
          : "text-zinc-500 italic dark:text-zinc-400",
        parentSlug.length > 0 && "hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors",
        className,
      )}
    >
      <GitFork className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </Badge>
  );

  if (parentSlug.length > 0) {
    return (
      <Link to="/s/$slug" params={{ slug: parentSlug }} className="inline-flex max-w-full">
        {content}
      </Link>
    );
  }

  return content;
}
