import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDbClient, type DbClient, migrateDb, seedLocalWorkspace } from "@arti/db";
import { LocalFsStorageAdapter } from "@arti/storage";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { parseApiConfig } from "./config.js";

const silent = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };

describe("workspace aliases and site addresses", () => {
  let dir: string;
  let client: DbClient;
  let call: (
    token: string,
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
    // biome-ignore lint/suspicious/noExplicitAny: responses are asserted field by field
  ) => Promise<{ status: number; body: any }>;
  let alice: string;
  let bob: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "arti-sites-"));
    client = createDbClient({ databaseUrl: "memory://" });
    await migrateDb(client);
    await seedLocalWorkspace(client.db);
    const app = createApp({
      db: client.db,
      storage: new LocalFsStorageAdapter(dir),
      logger: silent,
      config: parseApiConfig({
        DATABASE_URL: "memory://",
        AUTH_MODE: "multi-user",
        PREVIEW_ORIGIN: "https://preview.arti.test",
        PREVIEW_ISOLATION: "true",
        SITES_ORIGIN: "https://arti.test",
      }),
    });
    call = async (token, method, path, body, headers) => {
      const res = await app.request(`http://localhost${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(token === "" ? {} : { Authorization: `Bearer ${token}` }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: res.status, body: res.status === 204 ? null : await res.json() };
    };
    const register = async (name: string) =>
      (
        await call("", "POST", "/v1/auth/register", {
          email: `${name}@example.com`,
          name,
          password: "secure-password-123",
        })
      ).body.accessToken as string;
    alice = await register("alice");
    bob = await register("bob");
  });

  afterEach(async () => {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  });

  const create = async (token: string): Promise<string> =>
    (
      await call(token, "POST", "/v1/artifacts", {
        title: "Store",
        mimeType: "text/html",
        content: "x",
      })
    ).body.artifact.id;
  const publish = (token: string, id: string, body: unknown) =>
    call(token, "POST", `/v1/artifacts/${id}/publish`, body);
  const site = (label: string) => call("", "GET", `/v1/public/sites/${label}`);

  it("keeps aliases unique across workspaces and names unique within one", async () => {
    expect((await call(alice, "GET", "/v1/workspace")).body).toMatchObject({
      alias: null,
      sitesHost: "arti.test",
    });
    const store = await create(alice);
    expect((await publish(alice, store, { siteName: "store" })).status).toBe(400);

    expect((await call(alice, "PUT", "/v1/workspace", { alias: "acme" })).body.alias).toBe("acme");
    expect((await call(alice, "PUT", "/v1/workspace", { alias: "acme" })).status).toBe(200);
    expect((await call(bob, "PUT", "/v1/workspace", { alias: "acme" })).status).toBe(409);
    expect((await call(bob, "PUT", "/v1/workspace", { alias: "a-b" })).status).toBe(400);
    await call(bob, "PUT", "/v1/workspace", { alias: "bobco" });

    const published = await publish(alice, store, { siteName: "store" });
    expect(published.status).toBe(200);
    expect(published.body.siteUrl).toBe("https://store-acme.arti.test");
    expect((await publish(alice, await create(alice), { siteName: "store" })).status).toBe(409);
    expect((await publish(bob, await create(bob), { siteName: "store" })).body.siteUrl).toBe(
      "https://store-bobco.arti.test",
    );

    expect((await site("store-acme")).body).toEqual({
      access: "open",
      artifactId: store,
      slug: published.body.slug,
      title: "Store",
    });
  });

  it("resolves only published artifacts and frees the name when one is deleted", async () => {
    await call(alice, "PUT", "/v1/workspace", { alias: "acme" });
    const id = await create(alice);
    await publish(alice, id, { siteName: "store" });
    expect((await publish(alice, id, {})).body.siteUrl).toBe("https://store-acme.arti.test");

    await call(alice, "PATCH", `/v1/artifacts/${id}`, { visibility: "private" });
    expect((await site("store-acme")).body).toEqual({ access: "locked", hasPassword: false });
    for (const label of ["missing-acme", "store-other", "store", "x"]) {
      expect((await site(label)).status, label).toBe(404);
    }

    await call(alice, "DELETE", `/v1/artifacts/${id}`);
    const next = await create(alice);
    expect((await publish(alice, next, { siteName: "store" })).status).toBe(200);
    expect((await publish(alice, next, { siteName: null })).body.siteUrl).toBeUndefined();
    expect((await site("store-acme")).status).toBe(404);
  });

  describe("private sites", () => {
    const PASSWORD = "correct horse";
    let id: string;
    const unlock = (password: string, ip = "203.0.113.1") =>
      call(
        "",
        "POST",
        "/v1/public/sites/store-acme/unlock",
        { password },
        { "X-Forwarded-For": ip },
      );
    const visit = (accessToken: string) =>
      call("", "GET", "/v1/public/sites/store-acme", undefined, { "X-Site-Access": accessToken });

    beforeEach(async () => {
      await call(alice, "PUT", "/v1/workspace", { alias: "acme" });
      id = await create(alice);
      const res = await publish(alice, id, {
        visibility: "private",
        siteName: "store",
        sitePassword: PASSWORD,
      });
      expect(res.status).toBe(200);
      expect(res.body.artifact).toMatchObject({ visibility: "private", hasSitePassword: true });
      expect(JSON.stringify(res.body)).not.toContain("argon2");
    });

    it("opens only with the password, and never through the share link", async () => {
      expect((await site("store-acme")).body).toEqual({ access: "locked", hasPassword: true });
      expect((await unlock("wrong password")).status).toBe(401);

      const { status, body } = await unlock(PASSWORD);
      expect(status).toBe(200);
      const granted = (await visit(body.accessToken)).body;
      expect(granted).toMatchObject({ access: "granted", title: "Store" });
      expect(granted.previewUrl).toMatch(
        new RegExp(`^https://${id.slice(4)}\\.preview\\.arti\\.test/p/${id}/1\\?token=`),
      );

      const { slug } = (await call(alice, "GET", `/v1/artifacts/${id}`)).body.artifact;
      expect((await call("", "GET", `/v1/public/shares/${slug}`)).status).toBe(404);
      expect((await visit("garbage")).body.access).toBe("locked");
    });

    it("signs visitors out when the password changes and rejects tokens of other sites", async () => {
      const { accessToken } = (await unlock(PASSWORD)).body;
      const other = await create(alice);
      await publish(alice, other, {
        visibility: "private",
        siteName: "other",
        sitePassword: PASSWORD,
      });
      expect(
        (
          await call("", "GET", "/v1/public/sites/other-acme", undefined, {
            "X-Site-Access": accessToken,
          })
        ).body.access,
      ).toBe("locked");

      // Publishing again without a password keeps the current one.
      await publish(alice, id, { visibility: "private" });
      expect((await visit(accessToken)).body.access).toBe("granted");
      await publish(alice, id, { visibility: "private", sitePassword: "another password" });
      expect((await visit(accessToken)).body.access).toBe("locked");
      expect((await unlock(PASSWORD)).status).toBe(401);
    });

    it("limits guesses per visitor, even in parallel", async () => {
      const statuses = await Promise.all(
        Array.from({ length: 12 }, async (_, i) => (await unlock(`wrong ${i}`)).status),
      );
      expect(statuses.filter((status) => status === 401)).toHaveLength(5);
      expect(statuses.filter((status) => status === 429)).toHaveLength(7);
      expect((await unlock(PASSWORD)).status).toBe(429);
      expect((await unlock(PASSWORD, "203.0.113.2")).status).toBe(200);
    });

    it("refuses settings that would leave a private site open or unreachable", async () => {
      const fresh = await create(alice);
      for (const body of [
        { visibility: "private", siteName: "fresh" },
        { visibility: "private", sitePassword: PASSWORD },
        { visibility: "private", siteName: "fresh", sitePassword: "short" },
        { visibility: "public", siteName: "fresh", sitePassword: PASSWORD },
      ]) {
        expect((await publish(alice, fresh, body)).status, JSON.stringify(body)).toBe(400);
      }
    });
  });
});
