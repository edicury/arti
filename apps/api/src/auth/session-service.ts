import { randomBytes } from "node:crypto";
import { type ArtiDb, sessions, users, workspaces } from "@arti/db";
import { ALL_API_SCOPES, createSessionId, createUserId, createWorkspaceId } from "@arti/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { ApiConfig } from "../config.js";
import { conflict, forbidden, unauthorized } from "../errors.js";
import { DEFAULT_ACCESS_TOKEN_TTL_SECONDS, signAccessToken } from "./jwt.js";
import { hashPassword, sha256Token, verifyPassword } from "./password.js";
import { LoginRateLimiter } from "./rate-limiter.js";

const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface SessionServiceDeps {
  readonly db: ArtiDb;
  readonly config: ApiConfig;
  readonly rateLimiter?: LoginRateLimiter | undefined;
}

export interface AuthUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly workspaceId: string;
  readonly createdAt: string;
}

export interface AuthSessionResult {
  readonly user: AuthUser;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresIn: number;
}

export interface RegisterInput {
  readonly email: string;
  readonly name: string;
  readonly password: string;
  readonly userAgent?: string | undefined;
  readonly ipAddress?: string | undefined;
}

export interface LoginInput {
  readonly email: string;
  readonly password: string;
  readonly userAgent?: string | undefined;
  readonly ipAddress?: string | undefined;
}

export interface RefreshInput {
  readonly rawRefreshToken: string;
  readonly userAgent?: string | undefined;
  readonly ipAddress?: string | undefined;
}

export interface LogoutInput {
  readonly rawRefreshToken: string;
}

function generateRawRefreshToken(): string {
  return randomBytes(32).toString("base64url");
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export class SessionService {
  private readonly db: ArtiDb;
  private readonly config: ApiConfig;
  private readonly rateLimiter: LoginRateLimiter;

  constructor(deps: SessionServiceDeps) {
    this.db = deps.db;
    this.config = deps.config;
    this.rateLimiter = deps.rateLimiter ?? new LoginRateLimiter();
  }

  private async ensurePersonalWorkspace(userId: string, name: string): Promise<string> {
    const existing = await this.db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.ownerId, userId))
      .limit(1);

    if (existing[0] !== undefined) {
      return existing[0].id;
    }

    const workspaceId = createWorkspaceId();
    await this.db.insert(workspaces).values({
      id: workspaceId,
      slug: workspaceId,
      name: `${name}'s Workspace`,
      ownerId: userId,
    });
    return workspaceId;
  }

  private async issueSession(params: {
    user: AuthUser;
    familyId: string;
    userAgent?: string | undefined;
    ipAddress?: string | undefined;
  }): Promise<{ sessionId: string; result: AuthSessionResult }> {
    const sessionId = createSessionId();
    const rawRefreshToken = generateRawRefreshToken();
    const refreshTokenHash = sha256Token(rawRefreshToken);
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    await this.db.insert(sessions).values({
      id: sessionId,
      userId: params.user.id,
      familyId: params.familyId,
      refreshTokenHash,
      replacedBySessionId: null,
      userAgent: params.userAgent ?? null,
      ipAddress: params.ipAddress ?? null,
      expiresAt,
      revokedAt: null,
    });

    const accessToken = await signAccessToken(
      {
        userId: params.user.id,
        workspaceId: params.user.workspaceId,
        email: params.user.email,
        name: params.user.name,
        scopes: ALL_API_SCOPES,
      },
      this.config.jwtSecret,
      DEFAULT_ACCESS_TOKEN_TTL_SECONDS,
    );

    return {
      sessionId,
      result: {
        user: params.user,
        accessToken,
        refreshToken: rawRefreshToken,
        expiresIn: DEFAULT_ACCESS_TOKEN_TTL_SECONDS,
      },
    };
  }

  async register(input: RegisterInput): Promise<AuthSessionResult> {
    if (!this.config.allowRegistration) {
      throw forbidden("User registration is disabled");
    }

    const email = normalizeEmail(input.email);
    const name = input.name.trim();

    const existing = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing[0] !== undefined) {
      throw conflict("An account with this email already exists");
    }

    const passwordHash = await hashPassword(input.password);
    const userId = createUserId();
    const workspaceId = createWorkspaceId();
    const now = new Date();

    await this.db.insert(users).values({
      id: userId,
      email,
      name,
      passwordHash,
      createdAt: now,
      updatedAt: now,
    });

    await this.db.insert(workspaces).values({
      id: workspaceId,
      slug: workspaceId,
      name: `${name}'s Workspace`,
      ownerId: userId,
      createdAt: now,
      updatedAt: now,
    });

    const user: AuthUser = {
      id: userId,
      email,
      name,
      workspaceId,
      createdAt: now.toISOString(),
    };

    const { result } = await this.issueSession({
      user,
      familyId: createSessionId(),
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
    });

    return result;
  }

  async login(input: LoginInput): Promise<AuthSessionResult> {
    const email = normalizeEmail(input.email);
    this.rateLimiter.check({ email, ipAddress: input.ipAddress });

    const rows = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    const userRow = rows[0];

    if (userRow === undefined) {
      this.rateLimiter.recordFailure({ email, ipAddress: input.ipAddress });
      throw unauthorized("Invalid email or password");
    }

    const valid = await verifyPassword(userRow.passwordHash, input.password);
    if (!valid) {
      this.rateLimiter.recordFailure({ email, ipAddress: input.ipAddress });
      throw unauthorized("Invalid email or password");
    }

    this.rateLimiter.recordSuccess({ email, ipAddress: input.ipAddress });

    const workspaceId = await this.ensurePersonalWorkspace(userRow.id, userRow.name);
    const user: AuthUser = {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      workspaceId,
      createdAt: userRow.createdAt.toISOString(),
    };

    const { result } = await this.issueSession({
      user,
      familyId: createSessionId(),
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
    });

    return result;
  }

  async refresh(input: RefreshInput): Promise<AuthSessionResult> {
    if (input.rawRefreshToken.length === 0) {
      throw unauthorized("Refresh token is required");
    }

    const tokenHash = sha256Token(input.rawRefreshToken);
    const rows = await this.db
      .select()
      .from(sessions)
      .where(eq(sessions.refreshTokenHash, tokenHash))
      .limit(1);

    const sessionRow = rows[0];
    if (sessionRow === undefined) {
      throw unauthorized("Invalid refresh token");
    }

    if (sessionRow.replacedBySessionId !== null || sessionRow.revokedAt !== null) {
      await this.db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.familyId, sessionRow.familyId), isNull(sessions.revokedAt)));
      throw unauthorized("Refresh token reuse detected; session family revoked");
    }

    if (sessionRow.expiresAt.getTime() <= Date.now()) {
      await this.db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(eq(sessions.id, sessionRow.id));
      throw unauthorized("Refresh token expired");
    }

    const user = await this.getUserById(sessionRow.userId);
    if (user === null) {
      throw unauthorized("Account not found");
    }

    const { sessionId: newSessionId, result } = await this.issueSession({
      user,
      familyId: sessionRow.familyId,
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
    });

    await this.db
      .update(sessions)
      .set({ replacedBySessionId: newSessionId })
      .where(eq(sessions.id, sessionRow.id));

    return result;
  }

  async logout(input: LogoutInput): Promise<void> {
    if (input.rawRefreshToken.length === 0) {
      return;
    }

    const tokenHash = sha256Token(input.rawRefreshToken);
    const rows = await this.db
      .select({ familyId: sessions.familyId })
      .from(sessions)
      .where(eq(sessions.refreshTokenHash, tokenHash))
      .limit(1);

    const sessionRow = rows[0];
    if (sessionRow === undefined) {
      return;
    }

    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.familyId, sessionRow.familyId), isNull(sessions.revokedAt)));
  }

  async getUserById(userId: string): Promise<AuthUser | null> {
    const rows = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    const userRow = rows[0];
    if (userRow === undefined) {
      return null;
    }

    const workspaceId = await this.ensurePersonalWorkspace(userRow.id, userRow.name);
    return {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      workspaceId,
      createdAt: userRow.createdAt.toISOString(),
    };
  }
}

export function createSessionService(deps: SessionServiceDeps): SessionService {
  return new SessionService(deps);
}
