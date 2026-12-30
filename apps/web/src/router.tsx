import { createRootRoute, createRoute, createRouter, Outlet } from "@tanstack/react-router";
import type { EmbedChrome, EmbedTheme } from "./features/sharing/embed-helpers";
import { useAuth } from "./lib/auth";
import { LoginPage, OAuthConsentPage, RegisterPage } from "./pages/AuthPages";
import { BoardDetailPage } from "./pages/BoardDetailPage";
import { BoardsPage } from "./pages/BoardsPage";
import { DiffPage } from "./pages/DiffPage";
import { EmbedViewerPage } from "./pages/EmbedViewerPage";
import { LandingPage } from "./pages/LandingPage";
import { LibraryPage } from "./pages/LibraryPage";
import { PublicFolderPage } from "./pages/PublicFolderPage";
import { SettingsPage } from "./pages/SettingsPage";
import { ShareViewerPage } from "./pages/ShareViewerPage";
import { StudioPage } from "./pages/StudioPage";

const rootRoute = createRootRoute({
  component: () => <Outlet />,
});

function HomeRouteComponent() {
  const { authMode, isAuthenticated, isLoading } = useAuth();
  if (authMode === "multi-user" && !isAuthenticated && !isLoading) {
    return <LandingPage />;
  }
  return <LibraryPage />;
}

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: HomeRouteComponent,
});

const boardsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/boards",
  component: BoardsPage,
});

const boardDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/b/$boardId",
  component: function BoardDetailRouteComponent() {
    const { boardId } = boardDetailRoute.useParams();
    return <BoardDetailPage boardId={boardId} />;
  },
});

const studioRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/a/$id",
  component: function StudioRouteComponent() {
    const { id } = studioRoute.useParams();
    return <StudioPage artifactId={id} />;
  },
});

const studioVersionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/a/$id/v/$version",
  component: function StudioVersionRouteComponent() {
    const { id, version } = studioVersionRoute.useParams();
    const parsed = Number.parseInt(version, 10);
    return Number.isFinite(parsed) && parsed > 0 ? (
      <StudioPage artifactId={id} pinnedVersion={parsed} />
    ) : (
      <StudioPage artifactId={id} />
    );
  },
});

const diffRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/a/$id/diff",
  component: function DiffRouteComponent() {
    const { id } = diffRoute.useParams();
    return <DiffPage artifactId={id} />;
  },
});

const shareRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/s/$slug",
  component: function ShareRouteComponent() {
    const { slug } = shareRoute.useParams();
    return <ShareViewerPage slug={slug} />;
  },
});

const publicFolderRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/f/$slug",
  component: function PublicFolderRouteComponent() {
    const { slug } = publicFolderRoute.useParams();
    return <PublicFolderPage slug={slug} />;
  },
});

const embedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/embed/$slugOrId",
  validateSearch: (
    search: Record<string, unknown>,
  ): { theme: EmbedTheme | undefined; chrome: EmbedChrome | undefined } => ({
    theme: search.theme === "light" || search.theme === "dark" ? search.theme : undefined,
    chrome: search.chrome === "minimal" || search.chrome === "none" ? search.chrome : undefined,
  }),
  component: function EmbedRouteComponent() {
    const { slugOrId } = embedRoute.useParams();
    const { theme, chrome } = embedRoute.useSearch();
    return <EmbedViewerPage slugOrId={slugOrId} theme={theme} chrome={chrome} />;
  },
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsPage,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
});

const registerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/register",
  component: RegisterPage,
});

const oauthConsentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/oauth/consent",
  component: OAuthConsentPage,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  boardsRoute,
  boardDetailRoute,
  studioRoute,
  studioVersionRoute,
  diffRoute,
  shareRoute,
  publicFolderRoute,
  embedRoute,
  settingsRoute,
  loginRoute,
  registerRoute,
  oauthConsentRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
