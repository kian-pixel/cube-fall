import assert from "node:assert/strict";
import test from "node:test";

async function render(path = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(`http://localhost${path}`, { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders the 3D Cubefall menu and metadata", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<html lang="zh-CN">/i);
  assert.match(html, /<title>方界纪元 · 3D 第一人称方块生存<\/title>/i);
  assert.match(html, /data-testid="voxel-world-canvas"/);
  assert.match(html, /创建新世界/);
  assert.match(html, /经典等距版/);
  assert.match(html, /区块世界/);
  assert.match(html, /动作战斗/);
  assert.match(html, /本地多存档/);
  assert.match(html, /og:image/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape|react-loading-skeleton/i);
});

test("exposes accessible 3D menu controls", async () => {
  const response = await render();
  const html = await response.text();
  assert.match(html, /aria-label="关闭音乐与音效"/);
  assert.match(html, /aria-label="游戏主菜单"/);
  assert.match(html, /方界纪元首页/);
});

test("keeps the classic isometric game at the legacy route", async () => {
  const response = await render("/legacy");
  const html = await response.text();
  assert.match(html, /data-testid="world-canvas"/);
  assert.match(html, /生成新世界/);
  assert.match(html, /触屏操作模式/);
  assert.match(html, /选择石镐/);
  assert.match(html, /远行日志/);
  assert.match(html, /晨雾序曲/);
});
