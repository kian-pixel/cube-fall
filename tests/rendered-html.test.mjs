import assert from "node:assert/strict";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders the Cubefall game shell and metadata", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<html lang="zh-CN">/i);
  assert.match(html, /<title>方界纪元 · 浏览器像素沙盒<\/title>/i);
  assert.match(html, /data-testid="world-canvas"/);
  assert.match(html, /生成新世界/);
  assert.match(html, /触屏操作模式/);
  assert.match(html, /选择石镐/);
  assert.match(html, /选择石剑/);
  assert.match(html, /选择营火/);
  assert.match(html, /选择熔炉/);
  assert.match(html, /选择铁剑/);
  assert.match(html, /远行日志/);
  assert.match(html, /晨雾序曲/);
  assert.match(html, /class="item-picture item-iron_sword"/);
  assert.match(html, /og:image/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape|react-loading-skeleton/i);
});

test("exposes accessible controls for the survival loop", async () => {
  const response = await render();
  const html = await response.text();
  assert.match(html, /aria-label="保存世界"/);
  assert.match(html, /aria-label="暂停游戏"/);
  assert.match(html, /aria-label="触屏操作模式"/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /aria-label="打开工作台"/);
  assert.match(html, /aria-label="关闭音乐与音效"/);
  assert.match(html, />攻击<\/button>/);
  assert.match(html, /aria-label="使用附近物件"/);
});
