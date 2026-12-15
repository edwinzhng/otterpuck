import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

const assets = [
  { url: "/", integrity: "sha256-shell", bundled: false },
  { url: "/chunk-abc123.js", integrity: "sha256-js", bundled: true },
];
const runtimeAssets = { "/models/arenas/city.glb": "city" };
const city = "https://game.test/models/arenas/city.glb?v=city";
const build = await Bun.build({
  entrypoints: ["src/offline-worker.ts"],
  target: "browser",
  format: "iife",
  define: {
    OFFLINE_VERSION: '"new"',
    OFFLINE_ASSETS: JSON.stringify(assets),
    OFFLINE_RUNTIME_ASSETS: JSON.stringify(runtimeAssets),
  },
});
const script = await build.outputs.at(0)?.text();
if (!build.success || !script) throw new Error("Worker compilation failed");

type WorkerEvent = {
  request: Request;
  waitUntil: (work: Promise<void>) => void;
  respondWith: (response: Promise<Response>) => void;
};
const createWorker = (
  failInstall = false,
  beforeWrite?: () => Promise<void>,
) => {
  const handlers = new Map<string, (event: WorkerEvent) => void>();
  const stores = new Map<string, Map<string, string>>([
    ["otterpuck-shell-old", new Map([["/", "old-shell"]])],
    ["otterpuck-offline-legacy", new Map([["/", "legacy-shell"]])],
    ["unrelated-cache", new Map()],
  ]);
  const requests: Request[] = [];
  const requestOptions: RequestInit[] = [];
  const network: string[] = [];
  const background: Promise<void>[] = [];
  let skipped = false;
  let claimed = false;
  class WorkerRequest extends Request {
    constructor(url: string, init?: RequestInit) {
      super(new URL(url, "https://game.test"), init);
      requestOptions.push(init ?? {});
    }
  }
  runInNewContext(script, {
    URL,
    Request: WorkerRequest,
    self: {
      location: { origin: "https://game.test" },
      skipWaiting: async (): Promise<void> => {
        skipped = true;
      },
      clients: {
        claim: async (): Promise<void> => {
          claimed = true;
        },
      },
      addEventListener: (
        name: string,
        handler: (event: WorkerEvent) => void,
      ): void => {
        handlers.set(name, handler);
      },
    },
    caches: {
      keys: async (): Promise<string[]> => [...stores.keys()],
      delete: async (name: string): Promise<boolean> => stores.delete(name),
      open: async (name: string) => {
        const store = stores.get(name) ?? new Map<string, string>();
        stores.set(name, store);
        return {
          addAll: async (incoming: Request[]): Promise<void> => {
            requests.push(...incoming);
            if (failInstall) throw new Error("Interrupted download");
            for (const request of incoming)
              store.set(
                new URL(request.url).pathname,
                `cached:${new URL(request.url).pathname}`,
              );
          },
          keys: async (): Promise<Request[]> =>
            [...store.keys()].map(
              (path): Request =>
                new Request(new URL(path, "https://game.test")),
            ),
          delete: async (request: Request): Promise<boolean> =>
            store.delete(
              new URL(request.url).pathname + new URL(request.url).search,
            ),
          match: async (
            key: string | Request,
          ): Promise<Response | undefined> => {
            const path =
              typeof key === "string"
                ? key
                : new URL(key.url).pathname + new URL(key.url).search;
            return store.has(path) ? new Response(store.get(path)) : undefined;
          },
          put: async (request: Request, response: Response): Promise<void> => {
            await beforeWrite?.();
            const url = new URL(request.url);
            store.set(`${url.pathname}${url.search}`, await response.text());
          },
        };
      },
    },
    fetch: async (request: Request): Promise<Response> => {
      network.push(request.url);
      return new Response("network");
    },
  });
  const dispatch = async (
    name: string,
    url = "https://game.test/",
    method = "GET",
    headers?: HeadersInit,
  ): Promise<Response | undefined> => {
    let work: Promise<void> | undefined;
    let response: Promise<Response> | undefined;
    handlers.get(name)?.({
      request: new Request(url, { method, headers }),
      waitUntil: (promise): void => {
        if (name === "fetch") background.push(promise);
        else work = promise;
      },
      respondWith: (promise): void => {
        response = promise;
      },
    });
    await work;
    return response;
  };
  return {
    stores,
    requests,
    requestOptions,
    network,
    background,
    skipped: (): boolean => skipped,
    claimed: (): boolean => claimed,
    dispatch,
  };
};

test("offline installation validates content and leaves the active version intact until activation", async (): Promise<void> => {
  const worker = createWorker();
  await worker.dispatch("install");
  expect(worker.skipped()).toBe(true);
  expect(worker.stores.has("otterpuck-shell-old")).toBe(true);
  expect(worker.requestOptions.map((options) => options.integrity)).toEqual(
    assets.map((asset): string => asset.integrity),
  );
  expect(worker.requestOptions.map((options) => options.cache)).toEqual([
    "no-cache",
    "force-cache",
  ]);
  await worker.dispatch("activate");
  expect(worker.claimed()).toBe(true);
  expect(worker.stores.has("otterpuck-shell-old")).toBe(false);
  expect(worker.stores.has("otterpuck-offline-legacy")).toBe(false);
  expect(worker.stores.has("unrelated-cache")).toBe(true);
});

test("an interrupted install discards only the incomplete new cache", async (): Promise<void> => {
  const worker = createWorker(true);
  await expect(worker.dispatch("install")).rejects.toThrow(
    "Interrupted download",
  );
  expect(worker.stores.has("otterpuck-shell-new")).toBe(false);
  expect(worker.stores.get("otterpuck-shell-old")?.get("/")).toBe("old-shell");
});

test("offline navigation is precached and large assets cache only after use", async (): Promise<void> => {
  const worker = createWorker();
  await worker.dispatch("install");
  expect(
    await (
      await worker.dispatch("fetch", "https://game.test/?installed=true")
    )?.text(),
  ).toBe("cached:/");
  expect(
    await (
      await worker.dispatch("fetch", "https://game.test/index.html")
    )?.text(),
  ).toBe("cached:/");
  expect(await (await worker.dispatch("fetch", city))?.text()).toBe("network");
  await Promise.all(worker.background);
  expect(await (await worker.dispatch("fetch", city))?.text()).toBe("network");
  expect(worker.network).toEqual([city]);
  expect(await worker.dispatch("fetch", "https://other.test/")).toBeUndefined();
  expect(
    await worker.dispatch("fetch", "https://game.test/", "POST"),
  ).toBeUndefined();
  expect(
    await worker.dispatch("fetch", "https://game.test/sw.js"),
  ).toBeUndefined();
});

test("a slow model cache does not hold up play and a failed write can retry", async (): Promise<void> => {
  const pending = Promise.withResolvers<void>();
  const worker = createWorker(false, () => pending.promise);
  const response = await worker.dispatch("fetch", city);
  expect(await response?.text()).toBe("network");
  expect(worker.background.length).toBe(1);
  pending.reject(new Error("Cache storage full"));
  await Promise.all(worker.background);
  expect(await (await worker.dispatch("fetch", city))?.text()).toBe("network");
  await Promise.all(worker.background);
  expect(worker.network).toEqual([city, city]);
});

test("the offline cache only handles complete, current asset URLs", async (): Promise<void> => {
  const worker = createWorker();
  const current = "/models/arenas/city.glb?v=city";
  const entries = new Map([
    [current, "cached city"],
    [`${current}-old`, "old city"],
  ]);
  worker.stores.set("otterpuck-assets-v1", entries);
  await worker.dispatch("activate");
  expect([...entries.keys()]).toEqual([current]);
  expect(await (await worker.dispatch("fetch", city))?.text()).toBe(
    "cached city",
  );
  expect(await worker.dispatch("fetch", `${city}-old`)).toBeUndefined();
  expect(
    await worker.dispatch("fetch", city, "GET", { Range: "bytes=0-1023" }),
  ).toBeUndefined();
  expect(worker.network).toEqual([]);
});
