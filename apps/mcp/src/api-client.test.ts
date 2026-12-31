import { describe, expect, it } from "vitest";
import { McpApiClient } from "./api-client.js";

describe("McpApiClient.inspectArtifact", () => {
  it.each([{ width: 640, height: 400 }, "mobile", undefined] as const)(
    "sends viewport %j to the API unchanged",
    async (viewport) => {
      let sent: Record<string, unknown> = {};
      const client = new McpApiClient({
        apiOrigin: "http://api",
        fetchFn: async (_url, init) => {
          sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return Response.json({ error: { code: "UNAVAILABLE", message: "off" } }, { status: 503 });
        },
      });
      const result = await client.inspectArtifact({ artifactId: "art_1", viewport });
      expect(result.status).toBe("inspector_unavailable");
      expect(sent.viewport).toEqual(viewport);
    },
  );
});
