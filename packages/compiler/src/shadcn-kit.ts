export const SHADCN_VIRTUAL_MODULES = [
  "utils",
  "accordion",
  "alert",
  "avatar",
  "badge",
  "button",
  "card",
  "checkbox",
  "dialog",
  "dropdown-menu",
  "input",
  "label",
  "progress",
  "scroll-area",
  "select",
  "separator",
  "sheet",
  "slider",
  "switch",
  "table",
  "tabs",
  "textarea",
  "tooltip",
] as const;

export type ShadcnVirtualModuleName = (typeof SHADCN_VIRTUAL_MODULES)[number];

const CN_HELPER = `function cn(...inputs) {
  const out = [];
  for (const item of inputs) {
    if (!item) continue;
    if (typeof item === "string" || typeof item === "number") {
      out.push(String(item));
    } else if (Array.isArray(item)) {
      const nested = cn(...item);
      if (nested) out.push(nested);
    } else if (typeof item === "object") {
      for (const [k, v] of Object.entries(item)) {
        if (v) out.push(k);
      }
    }
  }
  return out.join(" ");
}`;

const SHADCN_MODULES: Readonly<Record<ShadcnVirtualModuleName, string>> = {
  utils: `export ${CN_HELPER}
`,

  accordion: `import * as React from "react";
import { jsx, jsxs } from "react/jsx-runtime";

${CN_HELPER}

const AccordionContext = React.createContext({ value: [], toggle: () => {} });
const AccordionItemContext = React.createContext({ value: "", open: false });

export function Accordion({ type = "single", collapsible = false, defaultValue, value: controlled, onValueChange, className, children, ...props }) {
  const toArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
  const [internal, setInternal] = React.useState(() => toArray(defaultValue));
  const active = controlled !== undefined ? toArray(controlled) : internal;

  const toggle = React.useCallback((itemValue) => {
    let next;
    const isOpen = active.includes(itemValue);
    if (type === "multiple") {
      next = isOpen ? active.filter((v) => v !== itemValue) : [...active, itemValue];
    } else {
      next = isOpen ? (collapsible ? [] : active) : [itemValue];
    }
    if (controlled === undefined) setInternal(next);
    if (onValueChange) onValueChange(type === "multiple" ? next : (next[0] ?? ""));
  }, [active, collapsible, controlled, onValueChange, type]);

  return jsx(AccordionContext.Provider, {
    value: { value: active, toggle },
    children: jsx("div", { "data-slot": "accordion", className: cn("w-full", className), ...props, children }),
  });
}

export function AccordionItem({ value, className, children, ...props }) {
  const ctx = React.useContext(AccordionContext);
  const open = ctx.value.includes(value);
  return jsx(AccordionItemContext.Provider, {
    value: { value, open },
    children: jsx("div", {
      "data-slot": "accordion-item",
      "data-state": open ? "open" : "closed",
      className: cn("border-b border-border last:border-b-0", className),
      ...props,
      children,
    }),
  });
}

export function AccordionTrigger({ className, children, ...props }) {
  const ctx = React.useContext(AccordionContext);
  const item = React.useContext(AccordionItemContext);
  return jsxs("button", {
    type: "button",
    "data-slot": "accordion-trigger",
    "data-state": item.open ? "open" : "closed",
    "aria-expanded": item.open,
    onClick: () => ctx.toggle(item.value),
    className: cn(
      "flex w-full flex-1 items-center justify-between py-4 text-left text-sm font-medium transition-all hover:underline",
      className,
    ),
    ...props,
    children: [
      children,
      jsx("span", {
        "aria-hidden": "true",
        className: cn("ml-2 shrink-0 text-muted-foreground transition-transform duration-200", item.open && "rotate-180"),
        children: "\\u25BE",
      }),
    ],
  });
}

export function AccordionContent({ className, children, ...props }) {
  const item = React.useContext(AccordionItemContext);
  if (!item.open) return null;
  return jsx("div", {
    "data-slot": "accordion-content",
    "data-state": "open",
    className: cn("pb-4 pt-0 text-sm text-muted-foreground", className),
    ...props,
    children,
  });
}
`,

  alert: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

const ALERT_VARIANTS = {
  default: "bg-card text-card-foreground border-border",
  destructive: "border-destructive/50 text-destructive bg-destructive/10",
};

export function Alert({ className, variant = "default", ...props }) {
  return jsx("div", {
    role: "alert",
    "data-slot": "alert",
    className: cn(
      "relative w-full rounded-lg border px-4 py-3 text-sm grid gap-1",
      ALERT_VARIANTS[variant] ?? ALERT_VARIANTS.default,
      className,
    ),
    ...props,
  });
}

export function AlertTitle({ className, ...props }) {
  return jsx("h5", {
    "data-slot": "alert-title",
    className: cn("font-medium leading-none tracking-tight", className),
    ...props,
  });
}

export function AlertDescription({ className, ...props }) {
  return jsx("div", {
    "data-slot": "alert-description",
    className: cn("text-sm opacity-90 [&_p]:leading-relaxed", className),
    ...props,
  });
}
`,

  avatar: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

export function Avatar({ className, ...props }) {
  return jsx("span", {
    "data-slot": "avatar",
    className: cn("relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full bg-muted", className),
    ...props,
  });
}

export function AvatarImage({ className, src, alt = "", ...props }) {
  const [failed, setFailed] = React.useState(false);
  if (!src || failed) return null;
  return jsx("img", {
    "data-slot": "avatar-image",
    src,
    alt,
    onError: () => setFailed(true),
    className: cn("aspect-square h-full w-full object-cover", className),
    ...props,
  });
}

export function AvatarFallback({ className, ...props }) {
  return jsx("span", {
    "data-slot": "avatar-fallback",
    className: cn("flex h-full w-full items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground", className),
    ...props,
  });
}
`,

  badge: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

const BADGE_VARIANTS = {
  default: "border-transparent bg-primary text-primary-foreground",
  secondary: "border-transparent bg-secondary text-secondary-foreground",
  destructive: "border-transparent bg-destructive text-destructive-foreground",
  outline: "text-foreground border-border",
};

export function badgeVariants({ variant = "default", className } = {}) {
  return cn(
    "inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold transition-colors",
    BADGE_VARIANTS[variant] ?? BADGE_VARIANTS.default,
    className,
  );
}

export function Badge({ className, variant = "default", ...props }) {
  return jsx("span", {
    "data-slot": "badge",
    className: badgeVariants({ variant, className }),
    ...props,
  });
}
`,

  button: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

const BUTTON_VARIANTS = {
  default: "bg-primary text-primary-foreground shadow-xs hover:opacity-90",
  destructive: "bg-destructive text-destructive-foreground shadow-xs hover:opacity-90",
  outline: "border border-input bg-background shadow-xs hover:bg-accent hover:text-accent-foreground",
  secondary: "bg-secondary text-secondary-foreground shadow-xs hover:opacity-80",
  ghost: "hover:bg-accent hover:text-accent-foreground",
  link: "text-primary underline-offset-4 hover:underline",
};

const BUTTON_SIZES = {
  default: "h-9 px-4 py-2",
  sm: "h-8 rounded-md px-3 text-xs",
  lg: "h-10 rounded-md px-6",
  icon: "h-9 w-9",
};

export function buttonVariants({ variant = "default", size = "default", className } = {}) {
  return cn(
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
    BUTTON_VARIANTS[variant] ?? BUTTON_VARIANTS.default,
    BUTTON_SIZES[size] ?? BUTTON_SIZES.default,
    className,
  );
}

export const Button = React.forwardRef(function Button(
  { className, variant = "default", size = "default", type = "button", ...props },
  ref,
) {
  return jsx("button", {
    ref,
    type,
    "data-slot": "button",
    className: buttonVariants({ variant, size, className }),
    ...props,
  });
});
`,

  card: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

export function Card({ className, ...props }) {
  return jsx("div", {
    "data-slot": "card",
    className: cn("rounded-xl border border-border bg-card text-card-foreground shadow-sm", className),
    ...props,
  });
}

export function CardHeader({ className, ...props }) {
  return jsx("div", {
    "data-slot": "card-header",
    className: cn("flex flex-col space-y-1.5 p-6", className),
    ...props,
  });
}

export function CardTitle({ className, ...props }) {
  return jsx("h3", {
    "data-slot": "card-title",
    className: cn("font-semibold leading-none tracking-tight", className),
    ...props,
  });
}

export function CardDescription({ className, ...props }) {
  return jsx("p", {
    "data-slot": "card-description",
    className: cn("text-sm text-muted-foreground", className),
    ...props,
  });
}

export function CardAction({ className, ...props }) {
  return jsx("div", {
    "data-slot": "card-action",
    className: cn("self-start justify-self-end", className),
    ...props,
  });
}

export function CardContent({ className, ...props }) {
  return jsx("div", {
    "data-slot": "card-content",
    className: cn("p-6 pt-0", className),
    ...props,
  });
}

export function CardFooter({ className, ...props }) {
  return jsx("div", {
    "data-slot": "card-footer",
    className: cn("flex items-center p-6 pt-0", className),
    ...props,
  });
}
`,

  checkbox: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

export const Checkbox = React.forwardRef(function Checkbox(
  { className, checked: controlled, defaultChecked = false, onCheckedChange, disabled, ...props },
  ref,
) {
  const [internal, setInternal] = React.useState(Boolean(defaultChecked));
  const isChecked = controlled !== undefined ? Boolean(controlled) : internal;

  const toggle = () => {
    if (disabled) return;
    const next = !isChecked;
    if (controlled === undefined) setInternal(next);
    if (onCheckedChange) onCheckedChange(next);
  };

  return jsx("button", {
    ref,
    type: "button",
    role: "checkbox",
    "aria-checked": isChecked,
    "data-slot": "checkbox",
    "data-state": isChecked ? "checked" : "unchecked",
    disabled,
    onClick: toggle,
    className: cn(
      "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-primary shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
      isChecked ? "bg-primary text-primary-foreground" : "bg-background",
      className,
    ),
    ...props,
    children: isChecked ? jsx("span", { "aria-hidden": "true", className: "text-[10px] leading-none", children: "\\u2713" }) : null,
  });
});
`,

  dialog: `import * as React from "react";
import { jsx, jsxs } from "react/jsx-runtime";

${CN_HELPER}

const DialogContext = React.createContext({ open: false, setOpen: () => {} });

export function Dialog({ open: controlled, defaultOpen = false, onOpenChange, children }) {
  const [internal, setInternal] = React.useState(defaultOpen);
  const open = controlled !== undefined ? controlled : internal;
  const setOpen = React.useCallback((next) => {
    if (controlled === undefined) setInternal(next);
    if (onOpenChange) onOpenChange(next);
  }, [controlled, onOpenChange]);
  return jsx(DialogContext.Provider, { value: { open, setOpen }, children });
}

export function DialogTrigger({ children, asChild, onClick, ...props }) {
  const { setOpen } = React.useContext(DialogContext);
  const handleClick = (e) => {
    if (onClick) onClick(e);
    setOpen(true);
  };
  if (asChild && React.isValidElement(children)) {
    return React.cloneElement(children, { onClick: handleClick });
  }
  return jsx("button", { type: "button", onClick: handleClick, ...props, children });
}

export function DialogPortal({ children }) {
  return children;
}

export function DialogOverlay({ className, ...props }) {
  const { setOpen } = React.useContext(DialogContext);
  return jsx("div", {
    "data-slot": "dialog-overlay",
    onClick: () => setOpen(false),
    className: cn("fixed inset-0 z-50 bg-black/50 backdrop-blur-xs", className),
    ...props,
  });
}

export function DialogContent({ className, children, ...props }) {
  const { open, setOpen } = React.useContext(DialogContext);
  if (!open) return null;
  return jsxs("div", {
    className: "fixed inset-0 z-50 flex items-center justify-center p-4",
    children: [
      jsx(DialogOverlay, {}),
      jsxs("div", {
        role: "dialog",
        "aria-modal": "true",
        "data-slot": "dialog-content",
        className: cn(
          "relative z-50 grid w-full max-w-lg gap-4 rounded-lg border border-border bg-background p-6 shadow-lg",
          className,
        ),
        ...props,
        children: [
          children,
          jsx("button", {
            type: "button",
            "aria-label": "Close",
            onClick: () => setOpen(false),
            className: "absolute right-4 top-4 rounded-sm opacity-70 hover:opacity-100 text-sm",
            children: "\\u2715",
          }),
        ],
      }),
    ],
  });
}

export function DialogHeader({ className, ...props }) {
  return jsx("div", { "data-slot": "dialog-header", className: cn("flex flex-col space-y-1.5 text-center sm:text-left", className), ...props });
}

export function DialogFooter({ className, ...props }) {
  return jsx("div", { "data-slot": "dialog-footer", className: cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2", className), ...props });
}

export function DialogTitle({ className, ...props }) {
  return jsx("h2", { "data-slot": "dialog-title", className: cn("text-lg font-semibold leading-none tracking-tight", className), ...props });
}

export function DialogDescription({ className, ...props }) {
  return jsx("p", { "data-slot": "dialog-description", className: cn("text-sm text-muted-foreground", className), ...props });
}

export function DialogClose({ children, asChild, onClick, ...props }) {
  const { setOpen } = React.useContext(DialogContext);
  const handleClick = (e) => {
    if (onClick) onClick(e);
    setOpen(false);
  };
  if (asChild && React.isValidElement(children)) {
    return React.cloneElement(children, { onClick: handleClick });
  }
  return jsx("button", { type: "button", onClick: handleClick, ...props, children });
}
`,

  "dropdown-menu": `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

const DropdownContext = React.createContext({ open: false, setOpen: () => {} });

export function DropdownMenu({ open: controlled, defaultOpen = false, onOpenChange, children }) {
  const [internal, setInternal] = React.useState(defaultOpen);
  const open = controlled !== undefined ? controlled : internal;
  const setOpen = React.useCallback((next) => {
    if (controlled === undefined) setInternal(next);
    if (onOpenChange) onOpenChange(next);
  }, [controlled, onOpenChange]);
  return jsx(DropdownContext.Provider, {
    value: { open, setOpen },
    children: jsx("div", { "data-slot": "dropdown-menu", className: "relative inline-block text-left", children }),
  });
}

export function DropdownMenuTrigger({ children, asChild, onClick, ...props }) {
  const { open, setOpen } = React.useContext(DropdownContext);
  const handleClick = (e) => {
    if (onClick) onClick(e);
    setOpen(!open);
  };
  if (asChild && React.isValidElement(children)) {
    return React.cloneElement(children, { onClick: handleClick, "aria-expanded": open });
  }
  return jsx("button", { type: "button", "aria-expanded": open, onClick: handleClick, ...props, children });
}

export function DropdownMenuContent({ className, align = "start", ...props }) {
  const { open } = React.useContext(DropdownContext);
  if (!open) return null;
  return jsx("div", {
    role: "menu",
    "data-slot": "dropdown-menu-content",
    className: cn(
      "absolute z-50 mt-1 min-w-36 overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md",
      align === "end" ? "right-0" : "left-0",
      className,
    ),
    ...props,
  });
}

export function DropdownMenuItem({ className, onSelect, onClick, disabled, ...props }) {
  const { setOpen } = React.useContext(DropdownContext);
  return jsx("button", {
    type: "button",
    role: "menuitem",
    disabled,
    "data-slot": "dropdown-menu-item",
    onClick: (e) => {
      if (disabled) return;
      if (onClick) onClick(e);
      if (onSelect) onSelect(e);
      setOpen(false);
    },
    className: cn(
      "relative flex w-full cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50",
      className,
    ),
    ...props,
  });
}

export function DropdownMenuLabel({ className, ...props }) {
  return jsx("div", { "data-slot": "dropdown-menu-label", className: cn("px-2 py-1.5 text-xs font-semibold text-muted-foreground", className), ...props });
}

export function DropdownMenuSeparator({ className, ...props }) {
  return jsx("div", { role: "separator", "data-slot": "dropdown-menu-separator", className: cn("-mx-1 my-1 h-px bg-border", className), ...props });
}

export function DropdownMenuGroup({ className, ...props }) {
  return jsx("div", { role: "group", "data-slot": "dropdown-menu-group", className, ...props });
}

export function DropdownMenuShortcut({ className, ...props }) {
  return jsx("span", { "data-slot": "dropdown-menu-shortcut", className: cn("ml-auto text-xs tracking-widest opacity-60", className), ...props });
}
`,

  input: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

export const Input = React.forwardRef(function Input({ className, type = "text", ...props }, ref) {
  return jsx("input", {
    ref,
    type,
    "data-slot": "input",
    className: cn(
      "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
      className,
    ),
    ...props,
  });
});
`,

  label: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

export const Label = React.forwardRef(function Label({ className, ...props }, ref) {
  return jsx("label", {
    ref,
    "data-slot": "label",
    className: cn("text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70", className),
    ...props,
  });
});
`,

  progress: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

export function Progress({ className, value = 0, max = 100, ...props }) {
  const pct = Math.max(0, Math.min(100, (Number(value) / (Number(max) || 100)) * 100));
  return jsx("div", {
    role: "progressbar",
    "aria-valuemin": 0,
    "aria-valuemax": max,
    "aria-valuenow": value,
    "data-slot": "progress",
    className: cn("relative h-2 w-full overflow-hidden rounded-full bg-primary/20", className),
    ...props,
    children: jsx("div", {
      "data-slot": "progress-indicator",
      className: "h-full bg-primary transition-all",
      style: { width: \`\${pct}%\` },
    }),
  });
}
`,

  "scroll-area": `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

export function ScrollArea({ className, children, ...props }) {
  return jsx("div", {
    "data-slot": "scroll-area",
    className: cn("relative overflow-auto", className),
    ...props,
    children,
  });
}

export function ScrollBar({ className, orientation = "vertical", ...props }) {
  return jsx("div", {
    "data-slot": "scroll-bar",
    "data-orientation": orientation,
    className: cn("hidden", className),
    ...props,
  });
}
`,

  select: `import * as React from "react";
import { jsx, jsxs } from "react/jsx-runtime";

${CN_HELPER}

const SelectContext = React.createContext({ value: "", setValue: () => {}, open: false, setOpen: () => {} });

export function Select({ value: controlled, defaultValue = "", onValueChange, children }) {
  const [internal, setInternal] = React.useState(defaultValue);
  const [open, setOpen] = React.useState(false);
  const value = controlled !== undefined ? controlled : internal;
  const setValue = React.useCallback((next) => {
    if (controlled === undefined) setInternal(next);
    if (onValueChange) onValueChange(next);
    setOpen(false);
  }, [controlled, onValueChange]);

  return jsx(SelectContext.Provider, {
    value: { value, setValue, open, setOpen },
    children: jsx("div", { "data-slot": "select", className: "relative inline-block w-full", children }),
  });
}

export function SelectTrigger({ className, children, ...props }) {
  const { open, setOpen } = React.useContext(SelectContext);
  return jsxs("button", {
    type: "button",
    role: "combobox",
    "aria-expanded": open,
    "data-slot": "select-trigger",
    onClick: () => setOpen(!open),
    className: cn(
      "flex h-9 w-full items-center justify-between rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
      className,
    ),
    ...props,
    children: [children, jsx("span", { "aria-hidden": "true", className: "ml-2 opacity-60", children: "\\u25BE" })],
  });
}

export function SelectValue({ placeholder = "Select..." }) {
  const { value } = React.useContext(SelectContext);
  return jsx("span", { "data-slot": "select-value", children: value || placeholder });
}

export function SelectContent({ className, children, ...props }) {
  const { open } = React.useContext(SelectContext);
  if (!open) return null;
  return jsx("div", {
    role: "listbox",
    "data-slot": "select-content",
    className: cn(
      "absolute left-0 right-0 z-50 mt-1 max-h-60 overflow-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md",
      className,
    ),
    ...props,
    children,
  });
}

export function SelectItem({ value, className, children, ...props }) {
  const ctx = React.useContext(SelectContext);
  const selected = ctx.value === value;
  return jsx("button", {
    type: "button",
    role: "option",
    "aria-selected": selected,
    "data-slot": "select-item",
    onClick: () => ctx.setValue(value),
    className: cn(
      "flex w-full cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent hover:text-accent-foreground",
      selected && "bg-accent text-accent-foreground font-medium",
      className,
    ),
    ...props,
    children,
  });
}

export function SelectGroup({ className, ...props }) {
  return jsx("div", { role: "group", "data-slot": "select-group", className, ...props });
}

export function SelectLabel({ className, ...props }) {
  return jsx("div", { "data-slot": "select-label", className: cn("px-2 py-1.5 text-xs font-semibold text-muted-foreground", className), ...props });
}

export function SelectSeparator({ className, ...props }) {
  return jsx("div", { role: "separator", "data-slot": "select-separator", className: cn("-mx-1 my-1 h-px bg-border", className), ...props });
}
`,

  separator: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

export function Separator({ className, orientation = "horizontal", decorative = true, ...props }) {
  return jsx("div", {
    role: decorative ? "none" : "separator",
    "aria-orientation": decorative ? undefined : orientation,
    "data-slot": "separator",
    "data-orientation": orientation,
    className: cn(
      "shrink-0 bg-border",
      orientation === "horizontal" ? "h-px w-full" : "h-full w-px",
      className,
    ),
    ...props,
  });
}
`,

  sheet: `import * as React from "react";
import { jsx, jsxs } from "react/jsx-runtime";

${CN_HELPER}

const SheetContext = React.createContext({ open: false, setOpen: () => {} });

const SIDE_CLASSES = {
  right: "inset-y-0 right-0 h-full w-3/4 max-w-sm border-l",
  left: "inset-y-0 left-0 h-full w-3/4 max-w-sm border-r",
  top: "inset-x-0 top-0 border-b",
  bottom: "inset-x-0 bottom-0 border-t",
};

export function Sheet({ open: controlled, defaultOpen = false, onOpenChange, children }) {
  const [internal, setInternal] = React.useState(defaultOpen);
  const open = controlled !== undefined ? controlled : internal;
  const setOpen = React.useCallback((next) => {
    if (controlled === undefined) setInternal(next);
    if (onOpenChange) onOpenChange(next);
  }, [controlled, onOpenChange]);
  return jsx(SheetContext.Provider, { value: { open, setOpen }, children });
}

export function SheetTrigger({ children, asChild, onClick, ...props }) {
  const { setOpen } = React.useContext(SheetContext);
  const handleClick = (e) => {
    if (onClick) onClick(e);
    setOpen(true);
  };
  if (asChild && React.isValidElement(children)) {
    return React.cloneElement(children, { onClick: handleClick });
  }
  return jsx("button", { type: "button", onClick: handleClick, ...props, children });
}

export function SheetClose({ children, asChild, onClick, ...props }) {
  const { setOpen } = React.useContext(SheetContext);
  const handleClick = (e) => {
    if (onClick) onClick(e);
    setOpen(false);
  };
  if (asChild && React.isValidElement(children)) {
    return React.cloneElement(children, { onClick: handleClick });
  }
  return jsx("button", { type: "button", onClick: handleClick, ...props, children });
}

export function SheetContent({ side = "right", className, children, ...props }) {
  const { open, setOpen } = React.useContext(SheetContext);
  if (!open) return null;
  return jsxs("div", {
    className: "fixed inset-0 z-50",
    children: [
      jsx("div", { onClick: () => setOpen(false), className: "fixed inset-0 bg-black/50" }),
      jsxs("div", {
        role: "dialog",
        "aria-modal": "true",
        "data-slot": "sheet-content",
        className: cn(
          "fixed z-50 flex flex-col gap-4 bg-background p-6 shadow-lg border-border",
          SIDE_CLASSES[side] ?? SIDE_CLASSES.right,
          className,
        ),
        ...props,
        children: [
          children,
          jsx("button", {
            type: "button",
            "aria-label": "Close",
            onClick: () => setOpen(false),
            className: "absolute right-4 top-4 rounded-sm opacity-70 hover:opacity-100 text-sm",
            children: "\\u2715",
          }),
        ],
      }),
    ],
  });
}

export function SheetHeader({ className, ...props }) {
  return jsx("div", { "data-slot": "sheet-header", className: cn("flex flex-col space-y-2 text-left", className), ...props });
}

export function SheetFooter({ className, ...props }) {
  return jsx("div", { "data-slot": "sheet-footer", className: cn("mt-auto flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2", className), ...props });
}

export function SheetTitle({ className, ...props }) {
  return jsx("h2", { "data-slot": "sheet-title", className: cn("text-lg font-semibold text-foreground", className), ...props });
}

export function SheetDescription({ className, ...props }) {
  return jsx("p", { "data-slot": "sheet-description", className: cn("text-sm text-muted-foreground", className), ...props });
}
`,

  slider: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

export function Slider({ className, value: controlled, defaultValue = [50], min = 0, max = 100, step = 1, onValueChange, disabled, ...props }) {
  const [internal, setInternal] = React.useState(defaultValue);
  const current = controlled !== undefined ? controlled : internal;
  const numeric = Array.isArray(current) ? (current[0] ?? min) : Number(current);

  const handleChange = (e) => {
    const next = [Number(e.target.value)];
    if (controlled === undefined) setInternal(next);
    if (onValueChange) onValueChange(next);
  };

  return jsx("input", {
    type: "range",
    "data-slot": "slider",
    min,
    max,
    step,
    disabled,
    value: numeric,
    onChange: handleChange,
    className: cn("w-full accent-primary cursor-pointer disabled:cursor-not-allowed disabled:opacity-50", className),
    ...props,
  });
}
`,

  switch: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

export const Switch = React.forwardRef(function Switch(
  { className, checked: controlled, defaultChecked = false, onCheckedChange, disabled, ...props },
  ref,
) {
  const [internal, setInternal] = React.useState(Boolean(defaultChecked));
  const isChecked = controlled !== undefined ? Boolean(controlled) : internal;

  const toggle = () => {
    if (disabled) return;
    const next = !isChecked;
    if (controlled === undefined) setInternal(next);
    if (onCheckedChange) onCheckedChange(next);
  };

  return jsx("button", {
    ref,
    type: "button",
    role: "switch",
    "aria-checked": isChecked,
    "data-slot": "switch",
    "data-state": isChecked ? "checked" : "unchecked",
    disabled,
    onClick: toggle,
    className: cn(
      "inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
      isChecked ? "bg-primary" : "bg-input",
      className,
    ),
    ...props,
    children: jsx("span", {
      className: cn(
        "pointer-events-none block h-4 w-4 rounded-full bg-background shadow-lg ring-0 transition-transform",
        isChecked ? "translate-x-4" : "translate-x-0",
      ),
    }),
  });
});
`,

  table: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

export function Table({ className, ...props }) {
  return jsx("div", {
    "data-slot": "table-container",
    className: "relative w-full overflow-x-auto",
    children: jsx("table", {
      "data-slot": "table",
      className: cn("w-full caption-bottom text-sm", className),
      ...props,
    }),
  });
}

export function TableHeader({ className, ...props }) {
  return jsx("thead", { "data-slot": "table-header", className: cn("[&_tr]:border-b", className), ...props });
}

export function TableBody({ className, ...props }) {
  return jsx("tbody", { "data-slot": "table-body", className: cn("[&_tr:last-child]:border-0", className), ...props });
}

export function TableFooter({ className, ...props }) {
  return jsx("tfoot", { "data-slot": "table-footer", className: cn("border-t bg-muted/50 font-medium [&>tr]:last:border-b-0", className), ...props });
}

export function TableRow({ className, ...props }) {
  return jsx("tr", { "data-slot": "table-row", className: cn("border-b border-border transition-colors hover:bg-muted/50", className), ...props });
}

export function TableHead({ className, ...props }) {
  return jsx("th", { "data-slot": "table-head", className: cn("h-10 px-2 text-left align-middle font-medium text-muted-foreground", className), ...props });
}

export function TableCell({ className, ...props }) {
  return jsx("td", { "data-slot": "table-cell", className: cn("p-2 align-middle", className), ...props });
}

export function TableCaption({ className, ...props }) {
  return jsx("caption", { "data-slot": "table-caption", className: cn("mt-4 text-sm text-muted-foreground", className), ...props });
}
`,

  tabs: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

const TabsContext = React.createContext({ value: "", setValue: () => {} });

export function Tabs({ value: controlled, defaultValue = "", onValueChange, className, children, ...props }) {
  const [internal, setInternal] = React.useState(defaultValue);
  const value = controlled !== undefined ? controlled : internal;
  const setValue = React.useCallback((next) => {
    if (controlled === undefined) setInternal(next);
    if (onValueChange) onValueChange(next);
  }, [controlled, onValueChange]);

  return jsx(TabsContext.Provider, {
    value: { value, setValue },
    children: jsx("div", { "data-slot": "tabs", className: cn("flex flex-col gap-2", className), ...props, children }),
  });
}

export function TabsList({ className, ...props }) {
  return jsx("div", {
    role: "tablist",
    "data-slot": "tabs-list",
    className: cn("inline-flex h-9 w-fit items-center justify-center rounded-lg bg-muted p-1 text-muted-foreground", className),
    ...props,
  });
}

export function TabsTrigger({ value, className, ...props }) {
  const ctx = React.useContext(TabsContext);
  const active = ctx.value === value;
  return jsx("button", {
    type: "button",
    role: "tab",
    "aria-selected": active,
    "data-slot": "tabs-trigger",
    "data-state": active ? "active" : "inactive",
    onClick: () => ctx.setValue(value),
    className: cn(
      "inline-flex items-center justify-center whitespace-nowrap rounded-md px-3 py-1 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
      active && "bg-background text-foreground shadow-xs",
      className,
    ),
    ...props,
  });
}

export function TabsContent({ value, className, ...props }) {
  const ctx = React.useContext(TabsContext);
  if (ctx.value !== value) return null;
  return jsx("div", {
    role: "tabpanel",
    "data-slot": "tabs-content",
    className: cn("mt-2 focus-visible:outline-none", className),
    ...props,
  });
}
`,

  textarea: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

export const Textarea = React.forwardRef(function Textarea({ className, ...props }, ref) {
  return jsx("textarea", {
    ref,
    "data-slot": "textarea",
    className: cn(
      "flex min-h-16 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
      className,
    ),
    ...props,
  });
});
`,

  tooltip: `import * as React from "react";
import { jsx } from "react/jsx-runtime";

${CN_HELPER}

const TooltipContext = React.createContext({ open: false, setOpen: () => {} });

export function TooltipProvider({ children }) {
  return children;
}

export function Tooltip({ children }) {
  const [open, setOpen] = React.useState(false);
  return jsx(TooltipContext.Provider, {
    value: { open, setOpen },
    children: jsx("span", {
      "data-slot": "tooltip",
      className: "relative inline-flex",
      onMouseEnter: () => setOpen(true),
      onMouseLeave: () => setOpen(false),
      onFocus: () => setOpen(true),
      onBlur: () => setOpen(false),
      children,
    }),
  });
}

export function TooltipTrigger({ children, asChild, ...props }) {
  if (asChild && React.isValidElement(children)) {
    return children;
  }
  return jsx("span", { "data-slot": "tooltip-trigger", ...props, children });
}

export function TooltipContent({ className, children, ...props }) {
  const { open } = React.useContext(TooltipContext);
  if (!open) return null;
  return jsx("span", {
    role: "tooltip",
    "data-slot": "tooltip-content",
    className: cn(
      "pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-primary px-2.5 py-1 text-xs text-primary-foreground shadow-md",
      className,
    ),
    ...props,
    children,
  });
}
`,
};

const SHADCN_MODULE_SET = new Set<string>(SHADCN_VIRTUAL_MODULES);

export function isShadcnVirtualModuleName(name: string): name is ShadcnVirtualModuleName {
  return SHADCN_MODULE_SET.has(name);
}

export function getShadcnModuleSource(moduleName: string): string | null {
  const normalized = moduleName.endsWith(".js") ? moduleName.slice(0, -3) : moduleName;
  if (!isShadcnVirtualModuleName(normalized)) {
    return null;
  }
  return SHADCN_MODULES[normalized];
}

export const SHADCN_THEME_CSS = `:root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.145 0 0);
  --card: oklch(1 0 0);
  --card-foreground: oklch(0.145 0 0);
  --popover: oklch(1 0 0);
  --popover-foreground: oklch(0.145 0 0);
  --primary: oklch(0.205 0 0);
  --primary-foreground: oklch(0.985 0 0);
  --secondary: oklch(0.97 0 0);
  --secondary-foreground: oklch(0.205 0 0);
  --muted: oklch(0.97 0 0);
  --muted-foreground: oklch(0.556 0 0);
  --accent: oklch(0.97 0 0);
  --accent-foreground: oklch(0.205 0 0);
  --destructive: oklch(0.577 0.245 27.325);
  --destructive-foreground: oklch(0.985 0 0);
  --border: oklch(0.922 0 0);
  --input: oklch(0.922 0 0);
  --ring: oklch(0.708 0 0);
  --radius: 0.625rem;
  --chart-1: oklch(0.646 0.222 41.116);
  --chart-2: oklch(0.6 0.118 184.704);
  --chart-3: oklch(0.398 0.07 227.392);
  --chart-4: oklch(0.828 0.189 84.429);
  --chart-5: oklch(0.769 0.188 70.08);
}

.dark,
[data-theme="dark"] {
  --background: oklch(0.145 0 0);
  --foreground: oklch(0.985 0 0);
  --card: oklch(0.205 0 0);
  --card-foreground: oklch(0.985 0 0);
  --popover: oklch(0.205 0 0);
  --popover-foreground: oklch(0.985 0 0);
  --primary: oklch(0.922 0 0);
  --primary-foreground: oklch(0.205 0 0);
  --secondary: oklch(0.269 0 0);
  --secondary-foreground: oklch(0.985 0 0);
  --muted: oklch(0.269 0 0);
  --muted-foreground: oklch(0.708 0 0);
  --accent: oklch(0.269 0 0);
  --accent-foreground: oklch(0.985 0 0);
  --destructive: oklch(0.704 0.191 22.216);
  --destructive-foreground: oklch(0.985 0 0);
  --border: oklch(1 0 0 / 12%);
  --input: oklch(1 0 0 / 15%);
  --ring: oklch(0.556 0 0);
  --chart-1: oklch(0.488 0.243 264.376);
  --chart-2: oklch(0.696 0.17 162.48);
  --chart-3: oklch(0.769 0.188 70.08);
  --chart-4: oklch(0.627 0.265 303.9);
  --chart-5: oklch(0.645 0.246 16.439);
}

@layer base {
  *,
  *::before,
  *::after {
    border-color: var(--border);
  }

  body {
    background-color: var(--background);
    color: var(--foreground);
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
}
`;
