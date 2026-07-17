import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { createPrecacheManifest } from "../build/sites-vite-plugin.ts";

const clientDirectory = new URL("../dist/client/", import.meta.url);

async function runBuiltServiceWorker({ fetchResponse, cachedResponses = new Map(), put } = {}) {
  const source = await readFile(new URL("sw.js", clientDirectory), "utf8");
  const listeners = new Map();
  const precached = [];
  const cache = {
    async addAll(paths) {
      precached.push(...paths);
    },
    async put(request, response) {
      if (put) return put(request, response);
      cachedResponses.set(request.url, response);
    },
  };
  const caches = {
    async open() {
      return cache;
    },
    async keys() {
      return [];
    },
    async delete() {
      return true;
    },
    async match(request) {
      const key = typeof request === "string" ? request : request.url;
      return cachedResponses.get(key);
    },
  };
  const self = {
    location: { origin: "https://cubefall.test" },
    clients: { async claim() {} },
    async skipWaiting() {},
    addEventListener(name, listener) {
      listeners.set(name, listener);
    },
  };

  vm.runInNewContext(source, {
    self,
    caches,
    fetch: fetchResponse ?? (async () => {
      throw new Error("offline");
    }),
    Request,
    Response,
    URL,
  });
  return { listeners, precached };
}

async function dispatchInstall(worker) {
  let completion;
  worker.listeners.get("install")({ waitUntil(promise) { completion = promise; } });
  await completion;
}

function dispatchFetch(worker, request) {
  let response;
  worker.listeners.get("fetch")({ request, respondWith(promise) { response = promise; } });
  return response;
}

test("precache manifest selection includes compiled JS and CSS only once", () => {
  const manifest = createPrecacheManifest([
    "assets/page-a.js",
    "assets/page-a.js",
    "assets/index-b.css",
    "assets/source.js.map",
    "game-key-art.png",
  ]);

  assert.deepEqual(manifest, [
    "/",
    "/assets/index-b.css",
    "/assets/page-a.js",
    "/favicon.svg",
    "/game-key-art.png",
    "/legacy",
    "/manifest.webmanifest",
  ]);
});

test("production build precaches every JS/CSS chunk including engine and voxel worker", async () => {
  const worker = await runBuiltServiceWorker();
  await dispatchInstall(worker);

  const assetNames = (await readdir(new URL("assets/", clientDirectory)))
    .filter((name) => /\.(?:css|js)$/.test(name));
  for (const name of assetNames) {
    assert.ok(worker.precached.includes(`/assets/${name}`), `${name} should be precached`);
  }
  assert.ok(worker.precached.some((path) => /^\/assets\/engine-[\w-]+\.js$/.test(path)));
  assert.ok(worker.precached.some((path) => /^\/assets\/voxel-worker-[\w-]+\.js$/.test(path)));
  assert.ok(worker.precached.includes("/game-key-art.png"));
});

test("offline HTML fallback is restricted to navigations", async () => {
  const shell = new Response("offline shell", { headers: { "content-type": "text/html" } });
  const worker = await runBuiltServiceWorker({ cachedResponses: new Map([["/", shell]]) });
  const navigation = {
    method: "GET",
    mode: "navigate",
    url: "https://cubefall.test/unvisited-route",
  };
  const asset = {
    method: "GET",
    mode: "cors",
    url: "https://cubefall.test/assets/missing.js",
  };

  assert.equal(await dispatchFetch(worker, navigation), shell);
  await assert.rejects(dispatchFetch(worker, asset), /offline/);
});

test("successful fetch does not settle until the runtime cache write finishes", async () => {
  let releasePut;
  const putFinished = new Promise((resolve) => { releasePut = resolve; });
  let putStarted = false;
  const worker = await runBuiltServiceWorker({
    fetchResponse: async () => new Response("export default 1", { status: 200 }),
    put: async () => {
      putStarted = true;
      await putFinished;
    },
  });
  const request = {
    method: "GET",
    mode: "cors",
    url: "https://cubefall.test/assets/runtime.js",
  };

  const responsePromise = dispatchFetch(worker, request);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(putStarted, true);
  let settled = false;
  void responsePromise.then(() => { settled = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);

  releasePut();
  const response = await responsePromise;
  assert.equal(await response.text(), "export default 1");
});

test("runtime cache quota failures do not replace a valid network response", async () => {
  const worker = await runBuiltServiceWorker({
    fetchResponse: async () => new Response("fresh response", { status: 200 }),
    put: async () => {
      throw new DOMException("full", "QuotaExceededError");
    },
  });
  const response = await dispatchFetch(worker, {
    method: "GET",
    mode: "cors",
    url: "https://cubefall.test/assets/runtime.js",
  });

  assert.equal(await response.text(), "fresh response");
});
