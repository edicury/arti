import type { CardInputRequest } from "@arti/shared";
import { Check, Loader2, Send, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Button, cn } from "../ui";

export interface InlineInputResolverProps {
  readonly inputRequest: CardInputRequest;
  readonly isSubmitting?: boolean;
  readonly compact?: boolean;
  readonly onSubmit: (answer: string) => void | Promise<void>;
  readonly onFocusChange?: (focused: boolean) => void;
}

export function InlineInputResolver({
  inputRequest,
  isSubmitting = false,
  compact = false,
  onSubmit,
  onFocusChange,
}: InlineInputResolverProps) {
  const [textAnswer, setTextAnswer] = useState("");

  const handleTextSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    const trimmed = textAnswer.trim();
    if (trimmed.length === 0 || isSubmitting) return;
    setTextAnswer("");
    void onSubmit(trimmed);
  };

  if (inputRequest.kind === "approval") {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          disabled={isSubmitting}
          onClick={(e) => {
            e.stopPropagation();
            void onSubmit("Approved");
          }}
          className={cn(
            "bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-600 dark:text-white dark:hover:bg-emerald-500",
            compact && "h-7 px-2 text-[11px]",
          )}
        >
          {isSubmitting ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Check className="h-3 w-3" />
          )}
          <span>Approve</span>
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={isSubmitting}
          onClick={(e) => {
            e.stopPropagation();
            void onSubmit("Rejected");
          }}
          className={cn(
            "border-red-300 text-red-700 hover:bg-red-50 dark:border-red-900/70 dark:text-red-300 dark:hover:bg-red-950/50",
            compact && "h-7 px-2 text-[11px]",
          )}
        >
          <X className="h-3 w-3" />
          <span>Reject</span>
        </Button>
      </div>
    );
  }

  if (inputRequest.kind === "choice" && (inputRequest.options?.length ?? 0) > 0) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {(inputRequest.options ?? []).map((option) => (
          <button
            key={option}
            type="button"
            disabled={isSubmitting}
            onClick={(e) => {
              e.stopPropagation();
              void onSubmit(option);
            }}
            className={cn(
              "inline-flex items-center gap-1 rounded-md border border-amber-300/80 bg-white px-2.5 py-1 text-xs font-medium text-zinc-900 transition-colors hover:border-amber-500 hover:bg-amber-50 disabled:opacity-50 dark:border-amber-500/40 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-amber-400 dark:hover:bg-amber-950/50 cursor-pointer",
              compact && "px-2 py-0.5 text-[11px]",
            )}
          >
            <span>{option}</span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <form onSubmit={handleTextSubmit} className="flex items-center gap-1.5">
      <input
        type="text"
        value={textAnswer}
        onChange={(e) => setTextAnswer(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        onFocus={() => onFocusChange?.(true)}
        onBlur={() => onFocusChange?.(false)}
        placeholder="Type answer to unblock…"
        disabled={isSubmitting}
        aria-label="Answer agent question"
        className={cn(
          "min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-2.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-500 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500",
          compact ? "h-7 text-[11px]" : "h-8",
        )}
      />
      <Button
        type="submit"
        size="sm"
        onClick={(e) => e.stopPropagation()}
        disabled={isSubmitting || textAnswer.trim().length === 0}
        className={cn(compact && "h-7 px-2 text-[11px]")}
      >
        {isSubmitting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
        <span>{compact ? "Send" : "Send & Unblock"}</span>
      </Button>
    </form>
  );
}
