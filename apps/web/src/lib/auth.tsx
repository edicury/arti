import type {
  AuthMode,
  AuthSessionResponse,
  AuthUser,
  LoginRequest,
  PublicConfigResponse,
  RegisterRequest,
} from "@arti/shared";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { type ArtiApiClient, apiClient } from "./api-client";

export interface AuthContextValue {
  readonly config: PublicConfigResponse | null;
  readonly user: AuthUser | null;
  readonly authMode: AuthMode;
  readonly isLoading: boolean;
  readonly isAuthenticated: boolean;
  readonly login: (input: LoginRequest) => Promise<AuthSessionResponse>;
  readonly register: (input: RegisterRequest) => Promise<AuthSessionResponse>;
  readonly logout: () => Promise<void>;
  readonly refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  readonly children: ReactNode;
  readonly client?: ArtiApiClient;
}

export function AuthProvider({ children, client = apiClient }: AuthProviderProps) {
  const [config, setConfig] = useState<PublicConfigResponse | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const authMode: AuthMode = config?.authMode ?? "local";

  const refreshUser = useCallback(async (): Promise<void> => {
    try {
      const me = await client.getMe();
      setUser(me.user);
    } catch {
      setUser(null);
    }
  }, [client]);

  useEffect(() => {
    let active = true;

    async function bootstrap(): Promise<void> {
      setIsLoading(true);
      try {
        const publicConfig = await client.getConfig();
        if (!active) return;
        setConfig(publicConfig);

        if (publicConfig.authMode === "local") {
          try {
            const me = await client.getMe();
            if (!active) return;
            setUser(me.user);
          } catch {
            if (!active) return;
            setUser(null);
          }
        } else {
          try {
            const session = await client.refresh();
            if (!active) return;
            setUser(session.user);
          } catch {
            if (!active) return;
            client.setAccessToken(null);
            setUser(null);
          }
        }
      } catch {
        if (!active) return;
        setConfig(null);
        setUser(null);
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    void bootstrap();
    return () => {
      active = false;
    };
  }, [client]);

  const login = useCallback(
    async (input: LoginRequest): Promise<AuthSessionResponse> => {
      const session = await client.login(input);
      setUser(session.user);
      return session;
    },
    [client],
  );

  const register = useCallback(
    async (input: RegisterRequest): Promise<AuthSessionResponse> => {
      const session = await client.register(input);
      setUser(session.user);
      return session;
    },
    [client],
  );

  const logout = useCallback(async (): Promise<void> => {
    await client.logout();
    setUser(null);
  }, [client]);

  const isAuthenticated = authMode === "local" || user !== null;

  const value = useMemo<AuthContextValue>(
    () => ({
      config,
      user,
      authMode,
      isLoading,
      isAuthenticated,
      login,
      register,
      logout,
      refreshUser,
    }),
    [config, user, authMode, isLoading, isAuthenticated, login, register, logout, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === null) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
