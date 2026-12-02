import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createRateLimiter } from "@/lib/rate-limit";
import { createGraveyardServer } from "./server";

describe("createGraveyardServer smoke", () => {
  it("lists exactly the four tools, each with a description", async () => {
    const server = createGraveyardServer({ rateLimiter: createRateLimiter(), registry: null });
    const client = new Client({ name: "smoke", version: "0.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["check_revival", "death_certificate", "list_revived", "scan_manifest"].sort(),
    );
    for (const t of tools) expect((t.description ?? "").length).toBeGreaterThan(0);

    await client.close();
    await server.close();
  });
});
