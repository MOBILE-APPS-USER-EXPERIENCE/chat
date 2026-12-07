import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const outputDirectory = path.join(root, "dist");
const iconPath = "/pwa-icon.png";

await mkdir(outputDirectory, { recursive: true });
await copyFile(
  path.join(root, "assets", "images", "logo_v0001.png"),
  path.join(outputDirectory, iconPath.slice(1)),
);

const manifest = {
  name: "Campus Chat",
  short_name: "Chat",
  lang: "de",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#364d63",
  theme_color: "#364d63",
  icons: [
    {
      src: iconPath,
      sizes: "1024x1024",
      type: "image/png",
    },
  ],
};

await writeFile(
  path.join(outputDirectory, "manifest.webmanifest"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nestedFiles = await Promise.all(
    entries.map(async (entry) => {
      const filePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        return listFiles(filePath);
      }
      return [filePath];
    }),
  );
  return nestedFiles.flat();
}

const files = (await listFiles(outputDirectory))
  .filter((filePath) => path.basename(filePath) !== "service-worker.js")
  .sort();
const hash = createHash("sha256");

hash.update(await readFile(new URL(import.meta.url)));
for (const filePath of files) {
  hash.update(path.relative(outputDirectory, filePath).replaceAll(path.sep, "/"));
  hash.update(await readFile(filePath));
}

const cacheName = `chat-app-shell-${hash.digest("hex").slice(0, 12)}`;
const precacheUrls = [
  "/",
  ...files.map((filePath) =>
    `/${path.relative(outputDirectory, filePath).replaceAll(path.sep, "/")}`,
  ),
];

const serviceWorker = `const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${JSON.stringify(precacheUrls)};
const PRECACHED_PATHS = new Set(PRECACHE_URLS.map((url) => new URL(url, self.location.origin).pathname));

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => Promise.all(
        cacheNames
          .filter((name) => name.startsWith("chat-app-shell-") && name !== CACHE_NAME)
          .map((name) => caches.delete(name)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request);
        return cached || await cache.match("/index.html") || Response.error();
      }
    })());
    return;
  }

  if (!PRECACHED_PATHS.has(url.pathname)) {
    return;
  }
  event.respondWith(
    caches.open(CACHE_NAME)
      .then((cache) => cache.match(url.pathname))
      .then((cached) => cached || fetch(request)),
  );
});
`;

await writeFile(
  path.join(outputDirectory, "service-worker.js"),
  serviceWorker,
);

for (const htmlPath of files.filter((filePath) => filePath.endsWith(".html"))) {
  const html = await readFile(htmlPath, "utf8");
  if (html.includes('rel="manifest"')) {
    continue;
  }
  const updatedHtml = html.replace(
    "</head>",
    '<link rel="manifest" href="/manifest.webmanifest"/><meta name="theme-color" content="#364d63"/></head>',
  );
  await writeFile(htmlPath, updatedHtml);
}
