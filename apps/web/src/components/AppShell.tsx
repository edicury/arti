import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { Layers, LogOut, Moon, Settings, Sparkles, Sun, User } from "lucide-react";
import type { ReactNode } from "react";
import { useAuth } from "../lib/auth";
import { useTheme } from "../lib/theme";
import { Badge, Button, cn } from "./ui";

export interface AppShellProps {
  readonly children: ReactNode;
  readonly fullBleed?: boolean;
}

export function AppShell({ children, fullBleed = false }: AppShellProps) {
  const { theme, toggleTheme } = useTheme();
  const { authMode, user, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const handleLogout = async (): Promise<void> => {
    await logout();
    await navigate({ to: "/login" });
  };

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/90 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-950/90">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link
              to="/"
              className="flex items-center gap-2 text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-white shadow-xs">
                <Sparkles className="h-4 w-4" />
              </span>
              <span>arti</span>
            </Link>

            <nav aria-label="Main navigation" className="flex items-center gap-1">
              <Link
                to="/"
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                  pathname === "/"
                    ? "bg-zinc-100 text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50"
                    : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-50",
                )}
              >
                <Layers className="h-4 w-4" />
                <span>Library</span>
              </Link>
              <Link
                to="/settings"
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                  pathname === "/settings"
                    ? "bg-zinc-100 text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50"
                    : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-50",
                )}
              >
                <Settings className="h-4 w-4" />
                <span>Settings</span>
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>

            {authMode === "local" ? (
              <Badge variant="secondary" className="gap-1.5 font-mono text-[11px]">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                <span>Local Mode</span>
              </Badge>
            ) : isAuthenticated && user !== null ? (
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="gap-1.5">
                  <User className="h-3 w-3" />
                  <span className="max-w-[140px] truncate">{user.name || user.email}</span>
                </Badge>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleLogout()}
                  aria-label="Sign out"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sign out</span>
                </Button>
              </div>
            ) : (
              <Link to="/login">
                <Button variant="primary" size="sm">
                  Sign in
                </Button>
              </Link>
            )}
          </div>
        </div>
      </header>

      <main
        className={cn(
          "flex-1",
          fullBleed ? "flex flex-col" : "mx-auto w-full max-w-7xl px-4 py-6 sm:px-6",
        )}
      >
        {children}
      </main>
    </div>
  );
}
