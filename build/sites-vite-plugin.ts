import { createHash } from "node:crypto";
import { access, cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Plugin } from "vite";

const PRECACHE_PLACEHOLDER = "[\"__CUBEFALL_PRECACHE_MANIFEST__\"]";
const CACHE_VERSION_PLACEHOLDER = "__CUBEFALL_CACHE_VERSION__";
const OFFLINE_SHELL = [
  "/",
  "/legacy",
  "/favicon.svg",
  "/game-key-art.png",
  "/manifest.webmanifest",
];

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

async function listFiles(directory: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...await listFiles(resolve(directory, entry.name), relativePath));
    } else if (entry.isFile()) {
      files.push(relativePath);
    }
  }
  return files;
}

export function createPrecacheManifest(files: string[]): string[] {
  const compiledAssets = files
    .map((file) => file.replaceAll("\\", "/").replace(/^\/+/, ""))
    .filter((file) => file.startsWith("assets/") && /\.(?:css|js)$/.test(file))
    .map((file) => `/${file}`);
  return [...new Set([...OFFLINE_SHELL, ...compiledAssets])].sort();
}

export function injectServiceWorkerManifest(source: string, manifest: string[]): string {
  const hasManifestPlaceholder = source.includes(PRECACHE_PLACEHOLDER);
  const hasVersionPlaceholder = source.includes(CACHE_VERSION_PLACEHOLDER);
  if (!hasManifestPlaceholder && !hasVersionPlaceholder) return source;
  if (!hasManifestPlaceholder || !hasVersionPlaceholder) {
    throw new Error("Service worker precache placeholders are incomplete");
  }
  const version = createHash("sha256").update(manifest.join("\n")).digest("hex").slice(0, 12);
  return source
    .replace(PRECACHE_PLACEHOLDER, JSON.stringify(manifest))
    .replace(CACHE_VERSION_PLACEHOLDER, version);
}

async function injectServiceWorker(clientDirectory: string): Promise<void> {
  const serviceWorkerPath = resolve(clientDirectory, "sw.js");
  if (!await exists(serviceWorkerPath)) return;
  const source = await readFile(serviceWorkerPath, "utf8");
  if (!source.includes(PRECACHE_PLACEHOLDER) && !source.includes(CACHE_VERSION_PLACEHOLDER)) return;
  const manifest = createPrecacheManifest(await listFiles(clientDirectory));
  await writeFile(serviceWorkerPath, injectServiceWorkerManifest(source, manifest));
}

// Packages Sites metadata and migrations after Vite finishes compiling.
export function sites(): Plugin {
  let root = process.cwd();

  return {
    name: "sites",
    apply: "build",
    configResolved(config) {
      root = config.root;
    },
    async closeBundle() {
      await injectServiceWorker(resolve(root, "dist", "client"));

      const outputDirectory = resolve(root, "dist", ".openai");
      const hostingConfig = resolve(root, ".openai", "hosting.json");
      const drizzleSource = resolve(root, "drizzle");

      await rm(outputDirectory, { recursive: true, force: true });
      await mkdir(outputDirectory, { recursive: true });

      if (await exists(hostingConfig)) {
        await cp(hostingConfig, resolve(outputDirectory, "hosting.json"));
      }
      if (await exists(drizzleSource)) {
        await cp(drizzleSource, resolve(outputDirectory, "drizzle"), {
          recursive: true,
        });
      }
    },
  };
}
