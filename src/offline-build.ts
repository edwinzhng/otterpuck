import { createHash } from "node:crypto";
import { offlineShell, runtimeContent } from "./offline-assets";

const assetRecord = async (
  url: string,
  bundled: boolean,
): Promise<{ url: string; integrity: string; bundled: boolean }> => {
  const bytes = await Bun.file(
    url === "/" ? "dist/index.html" : `dist${url}`,
  ).arrayBuffer();
  const hash = createHash("sha256").update(new Uint8Array(bytes));
  return {
    url,
    integrity: `sha256-${hash.digest("base64")}`,
    bundled,
  };
};

export const assetVersions = async (): Promise<Record<string, string>> =>
  Object.fromEntries(
    await Promise.all(
      runtimeContent.map(async (url): Promise<[string, string]> => {
        const bytes = await Bun.file(`public${url}`).arrayBuffer();
        return [
          url,
          createHash("sha256")
            .update(new Uint8Array(bytes))
            .digest("hex")
            .slice(0, 16),
        ];
      }),
    ),
  );

export const buildOfflineWorker = async (
  outputs: readonly string[],
  versions: Readonly<Record<string, string>>,
): Promise<void> => {
  const bundled = new Set(
    outputs
      .map((path): string => `/${path.split("/").at(-1)}`)
      .filter((path): boolean => path !== "/index.html"),
  );
  const urls = ["/", ...offlineShell, ...bundled].sort();
  const version = createHash("sha256");
  version.update(await Bun.file("src/offline-worker.ts").text());
  const assets = await Promise.all(
    urls.map((url) => assetRecord(url, bundled.has(url))),
  );
  version.update(JSON.stringify(assets));
  const worker = await Bun.build({
    entrypoints: ["src/offline-worker.ts"],
    outdir: "dist",
    naming: "sw.js",
    target: "browser",
    minify: true,
    define: {
      OFFLINE_VERSION: JSON.stringify(version.digest("hex").slice(0, 20)),
      OFFLINE_ASSETS: JSON.stringify(assets),
      OFFLINE_RUNTIME_ASSETS: JSON.stringify(versions),
    },
  });
  if (!worker.success) throw new Error(worker.logs.map(String).join("\n"));
  console.info(`Offline cache: ${assets.length} versioned resources`);
};
