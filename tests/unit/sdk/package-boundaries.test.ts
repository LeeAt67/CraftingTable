import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

type PackageManifest = {
  name?: string;
  version?: string;
  private?: boolean;
  type?: string;
  sideEffects?: boolean;
  exports?: Record<string, unknown>;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

const root = process.cwd();

function readManifest(...segments: string[]): PackageManifest {
  return JSON.parse(
    readFileSync(resolve(root, ...segments, "package.json"), "utf8"),
  ) as PackageManifest;
}

const packages = [
  {
    name: "@craftingtable/agent-protocol",
    path: "packages/agent-protocol",
  },
  {
    name: "@craftingtable/agent",
    path: "packages/agent",
  },
  {
    name: "@craftingtable/agent-react",
    path: "packages/agent-react",
  },
] as const;

describe("agent package boundaries", () => {
  it("declares every source-derived runtime package", () => {
    const runtimePackages = [
      "agent-sse",
      "agent-model",
      "agent-core",
      "agent-tools",
      "agent-skills",
      "agent-observability",
    ] as const;

    for (const packageName of runtimePackages) {
      const manifest = readManifest("packages", packageName);

      expect(manifest.name).toBe(`@craftingtable/${packageName}`);
      expect(manifest.version).toBe("0.1.0");
      expect(manifest.type).toBe("module");
      expect(manifest.sideEffects).toBe(false);
    }
  });

  it("keeps the three public packages on lockstep ESM metadata", () => {
    for (const entry of packages) {
      const manifest = readManifest(entry.path);

      expect(manifest.name).toBe(entry.name);
      expect(manifest.version).toBe("0.1.0");
      expect(manifest.type).toBe("module");
      expect(manifest.sideEffects).toBe(false);
      expect(manifest.exports).toEqual({
        ".": {
          types: "./dist/index.d.ts",
          import: "./dist/index.js",
        },
      });
    }
  });

  it("keeps the browser protocol package independent from ai and react", () => {
    const manifest = readManifest("packages/agent-protocol");
    const allDependencies = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
    };

    expect(allDependencies).not.toHaveProperty("ai");
    expect(allDependencies).not.toHaveProperty("react");
    expect(allDependencies).not.toHaveProperty("@ai-sdk/react");
  });

  it("keeps the react package off the server sdk and on peer ai", () => {
    const manifest = readManifest("packages/agent-react");
    const allDependencies = {
      ...manifest.dependencies,
      ...manifest.peerDependencies,
    };

    expect(allDependencies).not.toHaveProperty("@craftingtable/agent");
    expect(manifest.peerDependencies).toMatchObject({
      ai: "^7.1.0",
      "@ai-sdk/react": "^4.0.195",
      react: "^19.0.0",
    });
  });

  it("declares package, gateway, and changeset scripts", () => {
    const manifest = readManifest();

    expect(manifest.scripts).toMatchObject({
      "check:boundaries":
        "vitest run tests/unit/sdk/package-boundaries.test.ts",
      "build:packages": expect.any(String),
      "test:gateway": expect.any(String),
      "dev:gateway": expect.any(String),
    });
    expect(existsSync(resolve(root, ".changeset/config.json"))).toBe(true);
  });

  it.skipIf(
    !existsSync(resolve(root, "apps/agent-gateway/package.json")),
  )("keeps the gateway private", () => {
    const manifest = readManifest("apps/agent-gateway");

    expect(manifest.private).toBe(true);
  });
});
