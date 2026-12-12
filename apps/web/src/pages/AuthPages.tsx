import { Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle, CheckCircle2, ShieldCheck, Sparkles } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, Input } from "../components/ui";
import { ApiClientError, apiClient } from "../lib/api-client";
import { useAuth } from "../lib/auth";

function AuthShell({
  title,
  subtitle,
  children,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-4 py-12 dark:bg-zinc-950">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
            <Sparkles className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            {title}
          </h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{subtitle}</p>
        </div>
        <Card className="p-6">{children}</Card>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { authMode, isLoading, isAuthenticated, config, login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isLoading && (authMode === "local" || isAuthenticated)) {
      void navigate({ to: "/", replace: true });
    }
  }, [authMode, isAuthenticated, isLoading, navigate]);

  if (isLoading || authMode === "local" || isAuthenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 text-sm text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
        Redirecting to Studio…
      </div>
    );
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login({ email: email.trim(), password });
      await navigate({ to: "/", replace: true });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to sign in");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell title="Sign in to Arti" subtitle="Access your artifacts, versions, and API keys.">
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {error !== null && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="login-email" className="block text-sm font-medium">
            Email
          </label>
          <Input
            id="login-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="login-password" className="block text-sm font-medium">
            Password
          </label>
          <Input
            id="login-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
          />
        </div>

        <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
          {submitting ? "Signing in…" : "Sign in"}
        </Button>

        {config?.registrationEnabled !== false && (
          <p className="text-center text-sm text-zinc-500 dark:text-zinc-400">
            Don&apos;t have an account?{" "}
            <Link
              to="/register"
              className="font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              Create one
            </Link>
          </p>
        )}
      </form>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { authMode, isLoading, isAuthenticated, config, register } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isLoading && (authMode === "local" || isAuthenticated)) {
      void navigate({ to: "/", replace: true });
    }
  }, [authMode, isAuthenticated, isLoading, navigate]);

  if (isLoading || authMode === "local" || isAuthenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 text-sm text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
        Redirecting to Studio…
      </div>
    );
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await register({ name: name.trim(), email: email.trim(), password });
      await navigate({ to: "/", replace: true });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to create account");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell title="Create an Arti account" subtitle="Start hosting and versioning artifacts.">
      {config?.registrationEnabled === false ? (
        <div className="space-y-4 text-center">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Registration is disabled on this server. Contact your administrator for access.
          </p>
          <Link to="/login">
            <Button variant="outline" className="w-full">
              Back to Sign in
            </Button>
          </Link>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {error !== null && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="register-name" className="block text-sm font-medium">
              Name
            </label>
            <Input
              id="register-name"
              type="text"
              autoComplete="name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ada Lovelace"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="register-email" className="block text-sm font-medium">
              Email
            </label>
            <Input
              id="register-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ada@example.com"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="register-password" className="block text-sm font-medium">
              Password
            </label>
            <Input
              id="register-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
            />
          </div>

          <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
            {submitting ? "Creating account…" : "Create account"}
          </Button>

          <p className="text-center text-sm text-zinc-500 dark:text-zinc-400">
            Already have an account?{" "}
            <Link
              to="/login"
              className="font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              Sign in
            </Link>
          </p>
        </form>
      )}
    </AuthShell>
  );
}

interface OAuthConsentParams {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scope: string;
  readonly state: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: string;
  readonly resource: string;
  readonly responseType: string;
}

function readOAuthParams(): OAuthConsentParams {
  const search = typeof window !== "undefined" ? window.location.search : "";
  const params = new URLSearchParams(search);
  return {
    clientId: params.get("client_id") ?? "",
    redirectUri: params.get("redirect_uri") ?? "",
    scope: params.get("scope") ?? "artifacts:read",
    state: params.get("state") ?? "",
    codeChallenge: params.get("code_challenge") ?? "",
    codeChallengeMethod: params.get("code_challenge_method") ?? "S256",
    resource: params.get("resource") ?? "",
    responseType: params.get("response_type") ?? "code",
  };
}

export function OAuthConsentPage() {
  const { authMode, isLoading, isAuthenticated, user } = useAuth();
  const params = useMemo(() => readOAuthParams(), []);
  const requestedScopes = useMemo(
    () =>
      params.scope
        .split(/\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    [params.scope],
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approvedRedirect, setApprovedRedirect] = useState<string | null>(null);

  const isMissingRequired =
    params.clientId.length === 0 ||
    params.redirectUri.length === 0 ||
    params.codeChallenge.length === 0;

  const handleApprove = async (): Promise<void> => {
    setError(null);
    setSubmitting(true);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json",
      };
      const token = apiClient.getAccessToken();
      if (token !== null && token.length > 0) {
        headers.Authorization = `Bearer ${token}`;
      }

      const response = await fetch("/oauth/authorize", {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify({
          response_type: params.responseType,
          client_id: params.clientId,
          redirect_uri: params.redirectUri,
          code_challenge: params.codeChallenge,
          code_challenge_method: params.codeChallengeMethod,
          scope: params.scope,
          state: params.state,
          resource: params.resource,
          approved: "true",
        }),
      });

      if (!response.ok) {
        const text = await response.text();
        throw new Error(text || `Authorization failed (${response.status})`);
      }

      const payload = (await response.json()) as { readonly redirectTo?: string };
      if (typeof payload.redirectTo === "string" && payload.redirectTo.length > 0) {
        setApprovedRedirect(payload.redirectTo);
        window.location.assign(payload.redirectTo);
      } else {
        throw new Error("Server did not return a redirect URL");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to authorize application");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeny = (): void => {
    if (params.redirectUri.length === 0) {
      return;
    }
    try {
      const url = new URL(params.redirectUri);
      url.searchParams.set("error", "access_denied");
      if (params.state.length > 0) {
        url.searchParams.set("state", params.state);
      }
      window.location.assign(url.toString());
    } catch {
      setError("Invalid redirect_uri");
    }
  };

  return (
    <AuthShell
      title="Authorize Application"
      subtitle="An external MCP client or tool is requesting access to your Arti workspace."
    >
      {isLoading ? (
        <p className="text-center text-sm text-zinc-500">Checking session…</p>
      ) : authMode === "multi-user" && !isAuthenticated ? (
        <div className="space-y-4 text-center">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Please sign in before approving this OAuth authorization request.
          </p>
          <Link to="/login">
            <Button variant="primary" className="w-full">
              Sign in to continue
            </Button>
          </Link>
        </div>
      ) : isMissingRequired ? (
        <div className="space-y-3 text-sm text-zinc-600 dark:text-zinc-400">
          <p className="font-medium text-red-600 dark:text-red-400">
            Invalid OAuth authorization request
          </p>
          <p>
            Missing required query parameters (<code>client_id</code>, <code>redirect_uri</code>, or{" "}
            <code>code_challenge</code>).
          </p>
          <Link to="/">
            <Button variant="outline" className="w-full">
              Return to Library
            </Button>
          </Link>
        </div>
      ) : (
        <div className="space-y-5">
          {error !== null && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {approvedRedirect !== null && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>Authorized! Redirecting back to client…</span>
            </div>
          )}

          <div className="space-y-2 rounded-lg border border-zinc-200 bg-zinc-50 p-3.5 text-sm dark:border-zinc-800 dark:bg-zinc-950/50">
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">Client ID</span>
              <code className="truncate font-mono text-xs">{params.clientId}</code>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">Redirect URI</span>
              <code className="max-w-[240px] truncate font-mono text-xs">{params.redirectUri}</code>
            </div>
            {user !== null && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400">Signed in as</span>
                <span className="font-medium">{user.email}</span>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Requested Scopes</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {requestedScopes.map((scope) => (
                <Badge key={scope} variant="outline" className="font-mono text-xs">
                  {scope}
                </Badge>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3 pt-1">
            <Button variant="outline" className="flex-1" onClick={handleDeny} disabled={submitting}>
              Deny
            </Button>
            <Button
              variant="primary"
              className="flex-1"
              onClick={() => void handleApprove()}
              disabled={submitting}
            >
              {submitting ? "Authorizing…" : "Approve"}
            </Button>
          </div>
        </div>
      )}
    </AuthShell>
  );
}
