"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type BlockId = "grass" | "dirt" | "stone" | "sand" | "wood" | "leaves" | "coal" | "plank";
type Terrain = BlockId | "water" | "snow";
type Inventory = Record<BlockId | "apple", number>;

type Tile = {
  height: number;
  terrain: Terrain;
  tree?: boolean;
  ore?: boolean;
};

type Mob = { id: number; x: number; y: number; dx: number; dy: number; kind: "slime" | "boar" };
type PolygonHit = { x: number; y: number; points: [number, number][] };

const WORLD_SIZE = 42;
const TILE_W = 54;
const TILE_H = 28;
const BLOCK_H = 18;
const SAVE_KEY = "cubefall-world-v2";

const BLOCKS: { id: BlockId; name: string; color: string; side: string; glyph: string }[] = [
  { id: "grass", name: "草方块", color: "#79b83c", side: "#4f7f30", glyph: "▦" },
  { id: "dirt", name: "泥土", color: "#9d6a3d", side: "#69462f", glyph: "▤" },
  { id: "stone", name: "圆石", color: "#858a88", side: "#575d5b", glyph: "◆" },
  { id: "sand", name: "沙砾", color: "#ddc37a", side: "#a4884d", glyph: "░" },
  { id: "wood", name: "原木", color: "#9a683b", side: "#5c3e27", glyph: "◎" },
  { id: "leaves", name: "树叶", color: "#4d963f", side: "#326b34", glyph: "♣" },
  { id: "coal", name: "煤矿", color: "#4c5151", side: "#292d2d", glyph: "✦" },
  { id: "plank", name: "木板", color: "#bc8446", side: "#75502d", glyph: "≡" },
];

const COLORS: Record<Terrain, { top: string; left: string; right: string }> = {
  grass: { top: "#78b83e", left: "#527d32", right: "#416a2c" },
  dirt: { top: "#9f6c40", left: "#73492f", right: "#5d3b28" },
  stone: { top: "#8b918f", left: "#626866", right: "#505654" },
  sand: { top: "#dfc779", left: "#b09758", right: "#927b4a" },
  wood: { top: "#a87543", left: "#754d2d", right: "#603d26" },
  leaves: { top: "#4d9b44", left: "#397d39", right: "#2e6934" },
  coal: { top: "#505655", left: "#383e3d", right: "#292d2d" },
  plank: { top: "#c38b4c", left: "#966336", right: "#754a2b" },
  water: { top: "#4ca5c9", left: "#307da3", right: "#286c91" },
  snow: { top: "#e7f1ee", left: "#b8cbca", right: "#97b1b4" },
};

function seededNoise(x: number, y: number, seed: number) {
  const n = Math.sin(x * 12.9898 + y * 78.233 + seed * 0.1337) * 43758.5453;
  return n - Math.floor(n);
}

function generateWorld(seed = 7319): Tile[][] {
  return Array.from({ length: WORLD_SIZE }, (_, x) =>
    Array.from({ length: WORLD_SIZE }, (_, y) => {
      const waves = Math.sin(x * 0.31) + Math.cos(y * 0.27) + Math.sin((x + y) * 0.16);
      const detail = seededNoise(x, y, seed) * 1.7;
      const h = Math.max(1, Math.min(6, Math.round(2.1 + waves * 0.7 + detail)));
      const edge = Math.min(x, y, WORLD_SIZE - 1 - x, WORLD_SIZE - 1 - y);
      const lake = waves + detail < -0.56 || edge < 2;
      const mountain = h >= 5;
      let terrain: Terrain = lake ? "water" : mountain ? "stone" : h <= 2 ? "sand" : "grass";
      if (mountain && seededNoise(x + 9, y + 4, seed) > 0.72) terrain = "snow";
      const tree = terrain === "grass" && seededNoise(x * 2, y * 3, seed) > 0.86;
      const ore = terrain === "stone" && seededNoise(x + 19, y + 31, seed) > 0.78;
      return { height: lake ? 1 : h, terrain, tree, ore };
    }),
  );
}

const defaultInventory: Inventory = {
  grass: 12,
  dirt: 18,
  stone: 8,
  sand: 8,
  wood: 4,
  leaves: 4,
  coal: 0,
  plank: 0,
  apple: 3,
};

function pointInPoly(px: number, py: number, poly: [number, number][]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function shade(hex: string, factor: number) {
  const v = hex.replace("#", "");
  const r = Math.min(255, Math.round(parseInt(v.slice(0, 2), 16) * factor));
  const g = Math.min(255, Math.round(parseInt(v.slice(2, 4), 16) * factor));
  const b = Math.min(255, Math.round(parseInt(v.slice(4, 6), 16) * factor));
  return `rgb(${r},${g},${b})`;
}

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const worldRef = useRef<Tile[][]>(generateWorld());
  const playerRef = useRef({ x: 20, y: 20, bob: 0 });
  const keysRef = useRef(new Set<string>());
  const hitRef = useRef<PolygonHit[]>([]);
  const selectedRef = useRef<BlockId>("grass");
  const inventoryRef = useRef<Inventory>({ ...defaultInventory });
  const mobsRef = useRef<Mob[]>([
    { id: 1, x: 17, y: 18, dx: 0.25, dy: 0.15, kind: "slime" },
    { id: 2, x: 24, y: 22, dx: -0.18, dy: 0.23, kind: "boar" },
    { id: 3, x: 27, y: 16, dx: -0.2, dy: -0.16, kind: "slime" },
  ]);
  const lastRef = useRef(0);
  const elapsedRef = useRef(42);
  const pendingDistanceRef = useRef(0);
  const lastStatsUiRef = useRef(0);
  const [started, setStarted] = useState(false);
  const [hasSave, setHasSave] = useState(false);
  const [paused, setPaused] = useState(false);
  const [crafting, setCrafting] = useState(false);
  const [guide, setGuide] = useState(true);
  const [selected, setSelected] = useState<BlockId>("grass");
  const [inventory, setInventory] = useState<Inventory>({ ...defaultInventory });
  const [health, setHealth] = useState(10);
  const [hunger, setHunger] = useState(9);
  const [timeLabel, setTimeLabel] = useState("清晨 06:42");
  const [biome, setBiome] = useState("草甸群系");
  const [toast, setToast] = useState("世界种子 #7319 · 已生成");
  const [stats, setStats] = useState({ mined: 0, placed: 0, distance: 0 });

  const selectedBlock = useMemo(() => BLOCKS.find((block) => block.id === selected)!, [selected]);

  const syncInventory = useCallback((next: Inventory) => {
    inventoryRef.current = next;
    setInventory({ ...next });
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((current) => (current === message ? "" : current)), 2100);
  }, []);

  const saveGame = useCallback(() => {
    try {
      const payload = {
        world: worldRef.current,
        player: playerRef.current,
        inventory: inventoryRef.current,
        stats,
        health,
        hunger,
        elapsed: elapsedRef.current,
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
      showToast("世界已保存到本机");
    } catch {
      showToast("存档失败：浏览器存储不可用");
    }
  }, [health, hunger, showToast, stats]);

  const loadGame = useCallback(() => {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (data.world?.length === WORLD_SIZE) worldRef.current = data.world;
      if (data.player) playerRef.current = data.player;
      if (data.inventory) syncInventory({ ...defaultInventory, ...data.inventory });
      if (data.stats) setStats(data.stats);
      if (typeof data.health === "number") setHealth(data.health);
      if (typeof data.hunger === "number") setHunger(data.hunger);
      if (typeof data.elapsed === "number") elapsedRef.current = data.elapsed;
      showToast("已继续上次的世界");
      return true;
    } catch {
      return false;
    }
  }, [showToast, syncInventory]);

  const selectBlock = useCallback((id: BlockId) => {
    selectedRef.current = id;
    setSelected(id);
  }, []);

  const eatApple = useCallback(() => {
    const inv = inventoryRef.current;
    if (inv.apple <= 0 || hunger >= 10) return showToast(inv.apple <= 0 ? "背包里没有苹果" : "你现在并不饿");
    syncInventory({ ...inv, apple: inv.apple - 1 });
    setHunger((v) => Math.min(10, v + 3));
    setHealth((v) => Math.min(10, v + 1));
    showToast("吃下苹果 · 饱食度恢复");
  }, [hunger, showToast, syncInventory]);

  const craft = useCallback((kind: "plank" | "torch" | "pick") => {
    const inv = inventoryRef.current;
    if (kind === "plank" && inv.wood >= 1) {
      syncInventory({ ...inv, wood: inv.wood - 1, plank: inv.plank + 4 });
      showToast("合成成功：木板 ×4");
      return;
    }
    if (kind === "torch" && inv.coal >= 1 && inv.wood >= 1) {
      syncInventory({ ...inv, coal: inv.coal - 1, wood: inv.wood - 1 });
      showToast("合成成功：火把 ×4（探索加成）");
      return;
    }
    if (kind === "pick" && inv.stone >= 3 && inv.wood >= 2) {
      syncInventory({ ...inv, stone: inv.stone - 3, wood: inv.wood - 2 });
      showToast("合成成功：石镐（采集加成）");
      return;
    }
    showToast("材料不足，先去采集吧");
  }, [showToast, syncInventory]);

  const useActionAt = useCallback((clientX: number, clientY: number, place: boolean) => {
    const canvas = canvasRef.current;
    if (!canvas || paused || !started) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * canvas.width;
    const y = ((clientY - rect.top) / rect.height) * canvas.height;
    const hit = [...hitRef.current].reverse().find((tile) => pointInPoly(x, y, tile.points));
    if (!hit) return;
    const tile = worldRef.current[hit.x]?.[hit.y];
    if (!tile) return;
    const distance = Math.hypot(hit.x - playerRef.current.x, hit.y - playerRef.current.y);
    if (distance > 4.6) return showToast("太远了，靠近一点");

    if (place) {
      const id = selectedRef.current;
      if (inventoryRef.current[id] <= 0) return showToast(`${BLOCKS.find((b) => b.id === id)?.name}数量不足`);
      if (tile.height >= 7 || Math.hypot(hit.x - playerRef.current.x, hit.y - playerRef.current.y) < 0.8) return;
      tile.height += 1;
      tile.terrain = id;
      tile.tree = false;
      syncInventory({ ...inventoryRef.current, [id]: inventoryRef.current[id] - 1 });
      setStats((s) => ({ ...s, placed: s.placed + 1 }));
      showToast(`放置了 ${BLOCKS.find((b) => b.id === id)?.name}`);
    } else {
      if (tile.terrain === "water" || tile.height <= 1) return showToast("这里不能继续采集");
      const mined: BlockId = tile.tree ? "wood" : tile.ore ? "coal" : tile.terrain === "snow" ? "stone" : tile.terrain as BlockId;
      tile.tree = false;
      tile.ore = false;
      tile.height -= 1;
      if (tile.height <= 2 && tile.terrain === "stone") tile.terrain = "dirt";
      syncInventory({ ...inventoryRef.current, [mined]: inventoryRef.current[mined] + 1 });
      setStats((s) => ({ ...s, mined: s.mined + 1 }));
      showToast(`获得 ${BLOCKS.find((b) => b.id === mined)?.name}`);
    }
  }, [paused, showToast, started, syncInventory]);

  useEffect(() => {
    const saved = localStorage.getItem(SAVE_KEY);
    if (saved) {
      setHasSave(true);
      setToast("检测到本机存档 · 可选择继续");
    }
  }, []);

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(event.key)) event.preventDefault();
      keysRef.current.add(event.key.toLowerCase());
      if (event.key >= "1" && event.key <= "8") selectBlock(BLOCKS[Number(event.key) - 1].id);
      if (event.key.toLowerCase() === "c") setCrafting((v) => !v);
      if (event.key.toLowerCase() === "e") eatApple();
      if (event.key === "Escape") setPaused((v) => !v);
    };
    const up = (event: KeyboardEvent) => keysRef.current.delete(event.key.toLowerCase());
    window.addEventListener("keydown", down, { passive: false });
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [eatApple, selectBlock]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.imageSmoothingEnabled = false;

    const drawDiamond = (ctx: CanvasRenderingContext2D, points: [number, number][], fill: string, stroke = "rgba(20,26,24,.35)") => {
      ctx.beginPath();
      ctx.moveTo(...points[0]);
      points.slice(1).forEach((p) => ctx.lineTo(...p));
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(canvas.clientWidth * ratio);
      canvas.height = Math.floor(canvas.clientHeight * ratio);
    };
    resize();
    window.addEventListener("resize", resize);
    let animation = 0;

    const frame = (now: number) => {
      const dt = Math.min(0.04, (now - (lastRef.current || now)) / 1000);
      lastRef.current = now;
      if (started && !paused) elapsedRef.current += dt;

      const p = playerRef.current;
      if (started && !paused) {
        let vx = 0;
        let vy = 0;
        const keys = keysRef.current;
        if (keys.has("w") || keys.has("arrowup")) { vx -= 1; vy -= 1; }
        if (keys.has("s") || keys.has("arrowdown")) { vx += 1; vy += 1; }
        if (keys.has("a") || keys.has("arrowleft")) { vx -= 1; vy += 1; }
        if (keys.has("d") || keys.has("arrowright")) { vx += 1; vy -= 1; }
        const length = Math.hypot(vx, vy) || 1;
        const currentTile = worldRef.current[Math.round(p.x)]?.[Math.round(p.y)];
        const speed = (keys.has("shift") ? 5.2 : 3.25) * (currentTile?.terrain === "water" ? 0.48 : 1);
        const nextX = Math.max(1.5, Math.min(WORLD_SIZE - 2.5, p.x + (vx / length) * speed * dt));
        const nextY = Math.max(1.5, Math.min(WORLD_SIZE - 2.5, p.y + (vy / length) * speed * dt));
        const nextTile = worldRef.current[Math.round(nextX)]?.[Math.round(nextY)];
        const heightDelta = Math.abs((nextTile?.height || 1) - (currentTile?.height || 1));
        if (heightDelta <= 2) {
          if (vx || vy) pendingDistanceRef.current += speed * dt;
          p.x = nextX;
          p.y = nextY;
        }
        if (now - lastStatsUiRef.current > 500 && pendingDistanceRef.current > 0) {
          const travelled = pendingDistanceRef.current;
          pendingDistanceRef.current = 0;
          lastStatsUiRef.current = now;
          setStats((s) => ({ ...s, distance: s.distance + travelled }));
        }
        p.bob = (vx || vy) ? Math.sin(now * 0.012) * 2 : 0;

        mobsRef.current.forEach((mob) => {
          mob.x += mob.dx * dt;
          mob.y += mob.dy * dt;
          if (mob.x < 5 || mob.x > WORLD_SIZE - 5) mob.dx *= -1;
          if (mob.y < 5 || mob.y > WORLD_SIZE - 5) mob.dy *= -1;
          if (seededNoise(Math.floor(now / 1800), mob.id, 99) > 0.92) {
            mob.dx += (seededNoise(mob.id, now, 3) - 0.5) * 0.06;
            mob.dy += (seededNoise(now, mob.id, 5) - 0.5) * 0.06;
          }
        });
      }

      const cycle = (elapsedRef.current % 180) / 180;
      const sun = Math.max(0.18, Math.sin(cycle * Math.PI * 2 - Math.PI / 2) * 0.5 + 0.55);
      const light = 0.42 + sun * 0.58;
      const skyTop = sun > 0.42 ? "#67a8b9" : "#182343";
      const skyBottom = sun > 0.42 ? "#d7c990" : "#3b3959";
      const gradient = context.createLinearGradient(0, 0, 0, canvas.height);
      gradient.addColorStop(0, skyTop);
      gradient.addColorStop(1, skyBottom);
      context.fillStyle = gradient;
      context.fillRect(0, 0, canvas.width, canvas.height);

      const scale = canvas.width < 900 ? 0.78 : 1;
      const tw = TILE_W * scale;
      const th = TILE_H * scale;
      const bh = BLOCK_H * scale;
      const centerX = canvas.width * 0.5;
      const centerY = canvas.height * (canvas.width < 700 ? 0.39 : 0.43);
      const project = (x: number, y: number, z: number) => ({
        x: centerX + ((x - p.x) - (y - p.y)) * tw / 2,
        y: centerY + ((x - p.x) + (y - p.y)) * th / 2 - z * bh,
      });

      hitRef.current = [];
      const radius = canvas.width < 700 ? 10 : 14;
      const minX = Math.max(0, Math.floor(p.x - radius));
      const maxX = Math.min(WORLD_SIZE - 1, Math.ceil(p.x + radius));
      const minY = Math.max(0, Math.floor(p.y - radius));
      const maxY = Math.min(WORLD_SIZE - 1, Math.ceil(p.y + radius));

      for (let sum = minX + minY; sum <= maxX + maxY; sum++) {
        for (let x = minX; x <= maxX; x++) {
          const y = sum - x;
          if (y < minY || y > maxY) continue;
          const tile = worldRef.current[x][y];
          const z = tile.height;
          const top = project(x, y, z);
          if (top.x < -tw || top.x > canvas.width + tw || top.y < -120 || top.y > canvas.height + 120) continue;
          const colors = COLORS[tile.ore ? "coal" : tile.terrain];
          const pts: [number, number][] = [
            [top.x, top.y - th / 2], [top.x + tw / 2, top.y],
            [top.x, top.y + th / 2], [top.x - tw / 2, top.y],
          ];
          const bottom = top.y + Math.max(bh, z * bh * 0.62);
          drawDiamond(context, [[top.x - tw / 2, top.y], [top.x, top.y + th / 2], [top.x, bottom + th / 2], [top.x - tw / 2, bottom]], shade(colors.left, light));
          drawDiamond(context, [[top.x + tw / 2, top.y], [top.x, top.y + th / 2], [top.x, bottom + th / 2], [top.x + tw / 2, bottom]], shade(colors.right, light));
          drawDiamond(context, pts, shade(colors.top, light));

          if (tile.terrain === "grass" && seededNoise(x, y, 4) > 0.52) {
            context.fillStyle = shade("#477a31", light);
            context.fillRect(top.x - 6 * scale, top.y - 1, 3 * scale, 4 * scale);
            context.fillRect(top.x + 5 * scale, top.y + 2, 2 * scale, 3 * scale);
          }
          if (tile.terrain === "water") {
            context.strokeStyle = `rgba(207,240,237,${0.35 + sun * 0.25})`;
            context.beginPath();
            context.moveTo(top.x - tw * 0.24, top.y);
            context.lineTo(top.x, top.y + th * 0.24);
            context.stroke();
          }
          if (tile.tree) {
            const trunk = project(x, y, z + 1.5);
            context.fillStyle = shade("#6e492d", light);
            context.fillRect(trunk.x - 4 * scale, trunk.y, 8 * scale, 24 * scale);
            const crown = project(x, y, z + 3.15);
            drawDiamond(context, [[crown.x, crown.y - 18 * scale], [crown.x + 24 * scale, crown.y], [crown.x, crown.y + 18 * scale], [crown.x - 24 * scale, crown.y]], shade("#4d913b", light));
            context.fillStyle = shade("#397331", light);
            context.fillRect(crown.x - 18 * scale, crown.y, 36 * scale, 24 * scale);
          }
          hitRef.current.push({ x, y, points: pts });

          const mob = mobsRef.current.find((m) => Math.round(m.x) === x && Math.round(m.y) === y);
          if (mob) {
            const mp = project(mob.x, mob.y, z + 0.45);
            const color = mob.kind === "slime" ? "#74d96d" : "#b96958";
            context.fillStyle = shade(color, light);
            context.fillRect(mp.x - 10 * scale, mp.y - 14 * scale, 20 * scale, 16 * scale);
            context.fillStyle = "#17201f";
            context.fillRect(mp.x - 6 * scale, mp.y - 9 * scale, 3 * scale, 3 * scale);
            context.fillRect(mp.x + 3 * scale, mp.y - 9 * scale, 3 * scale, 3 * scale);
          }
        }
      }

      const playerTile = worldRef.current[Math.round(p.x)]?.[Math.round(p.y)];
      const pp = project(p.x, p.y, (playerTile?.height || 2) + 0.72);
      context.fillStyle = "rgba(17,24,23,.28)";
      context.beginPath();
      context.ellipse(pp.x, pp.y + 18 * scale, 13 * scale, 6 * scale, 0, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = shade("#273c3b", light);
      context.fillRect(pp.x - 7 * scale, pp.y - 9 * scale + p.bob, 14 * scale, 20 * scale);
      context.fillStyle = shade("#d79b6b", light);
      context.fillRect(pp.x - 7 * scale, pp.y - 22 * scale + p.bob, 14 * scale, 13 * scale);
      context.fillStyle = "#18201f";
      context.fillRect(pp.x - 4 * scale, pp.y - 18 * scale + p.bob, 3 * scale, 3 * scale);
      context.fillStyle = "#e2a62f";
      context.fillRect(pp.x + 8 * scale, pp.y - 5 * scale + p.bob, 4 * scale, 16 * scale);

      const px = Math.round(p.x);
      const py = Math.round(p.y);
      const tile = worldRef.current[px]?.[py];
      const nextBiome = tile?.terrain === "water" ? "浅海群系" : tile?.terrain === "sand" ? "金色海岸" : tile?.height >= 5 ? "霜岩高地" : "草甸群系";
      if (now % 700 < 24) {
        setBiome(nextBiome);
        const totalMinutes = Math.floor(cycle * 24 * 60 + 360) % (24 * 60);
        const hours = Math.floor(totalMinutes / 60);
        const mins = totalMinutes % 60;
        const period = hours < 6 ? "深夜" : hours < 9 ? "清晨" : hours < 17 ? "白昼" : hours < 20 ? "黄昏" : "夜晚";
        setTimeLabel(`${period} ${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`);
      }

      if (minimapRef.current && now % 500 < 24) {
        const mini = minimapRef.current;
        const mc = mini.getContext("2d");
        if (mc) {
          const cell = mini.width / WORLD_SIZE;
          worldRef.current.forEach((column, x) => column.forEach((t, y) => {
            mc.fillStyle = COLORS[t.terrain].top;
            mc.fillRect(x * cell, y * cell, Math.ceil(cell), Math.ceil(cell));
          }));
          mc.fillStyle = "#fff4a8";
          mc.fillRect(p.x * cell - 2, p.y * cell - 2, 5, 5);
        }
      }

      animation = requestAnimationFrame(frame);
    };
    animation = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(animation);
      window.removeEventListener("resize", resize);
    };
  }, [paused, started]);

  useEffect(() => {
    if (!started || paused) return;
    const hungerTimer = window.setInterval(() => {
      setHunger((current) => {
        const next = Math.max(0, current - 1);
        if (next === 0) setHealth((h) => Math.max(1, h - 1));
        return next;
      });
    }, 42000);
    const saveTimer = window.setInterval(() => {
      try { localStorage.setItem(SAVE_KEY, JSON.stringify({ world: worldRef.current, player: playerRef.current, inventory: inventoryRef.current, stats, health, hunger, elapsed: elapsedRef.current })); } catch { /* local storage may be disabled */ }
    }, 20000);
    return () => { clearInterval(hungerTimer); clearInterval(saveTimer); };
  }, [health, hunger, paused, started, stats]);

  const moveTouch = (key: string, active: boolean) => {
    if (active) keysRef.current.add(key);
    else keysRef.current.delete(key);
  };

  return (
    <main className="game-shell">
      <canvas
        ref={canvasRef}
        className="world-canvas"
        data-testid="world-canvas"
        aria-label="方界纪元像素世界游戏画布"
        onMouseDown={(event) => useActionAt(event.clientX, event.clientY, event.button === 2)}
        onContextMenu={(event) => event.preventDefault()}
      />

      <header className="topbar pixel-panel">
        <div className="brand">
          <span className="brand-cube" aria-hidden="true">◆</span>
          <div><strong>方界纪元</strong><small>CUBEFALL · 生存世界</small></div>
        </div>
        <div className="world-status" aria-live="polite">
          <span><i className="sun-dot" />{timeLabel}</span>
          <span>⌖ {biome}</span>
          <span className="desktop-only">XYZ {Math.round(playerRef.current.x)} / {Math.round(playerRef.current.y)} / {worldRef.current[Math.round(playerRef.current.x)]?.[Math.round(playerRef.current.y)]?.height || 0}</span>
        </div>
        <div className="top-actions">
          <button onClick={() => setGuide(true)} aria-label="打开操作指南">?</button>
          <button onClick={saveGame} aria-label="保存世界">▣</button>
          <button onClick={() => setPaused((v) => !v)} aria-label="暂停游戏">Ⅱ</button>
        </div>
      </header>

      <section className="vitals pixel-panel" aria-label="生存状态">
        <div className="vital-row"><span className="vital-label">生命</span><div className="pips hearts">{Array.from({ length: 10 }, (_, i) => <i key={i} className={i < health ? "full" : ""}>♥</i>)}</div></div>
        <div className="vital-row"><span className="vital-label">饱食</span><div className="pips food">{Array.from({ length: 10 }, (_, i) => <i key={i} className={i < hunger ? "full" : ""}>●</i>)}</div></div>
        <button className="eat-button" onClick={eatApple}>吃苹果 <b>×{inventory.apple}</b></button>
      </section>

      <aside className="quest-panel pixel-panel desktop-only">
        <div className="panel-title"><span>探索手册</span><small>{Math.min(3, Number(stats.mined >= 5) + Number(inventory.plank >= 4) + Number(stats.placed >= 3))}/3</small></div>
        <div className={`quest ${stats.mined >= 5 ? "done" : ""}`}><i>{stats.mined >= 5 ? "✓" : "1"}</i><div><b>初次采集</b><small>破坏任意方块 {Math.min(5, stats.mined)}/5</small></div></div>
        <div className={`quest ${inventory.plank >= 4 ? "done" : ""}`}><i>{inventory.plank >= 4 ? "✓" : "2"}</i><div><b>制作木板</b><small>打开工作台完成合成</small></div></div>
        <div className={`quest ${stats.placed >= 3 ? "done" : ""}`}><i>{stats.placed >= 3 ? "✓" : "3"}</i><div><b>第一座庇护所</b><small>放置方块 {Math.min(3, stats.placed)}/3</small></div></div>
        <div className="mini-wrap"><canvas ref={minimapRef} width="126" height="126" aria-label="世界小地图"/><span>地图 · 北 ↑</span></div>
      </aside>

      <div className={`toast ${toast ? "show" : ""}`} role="status">{toast}</div>
      <div className="crosshair" aria-hidden="true"><i/><i/></div>

      <section className="hotbar-wrap">
        <button className="craft-button pixel-panel" onClick={() => setCrafting(true)}><span>⚒</span><b>工作台</b><small>C</small></button>
        <div className="hotbar pixel-panel" aria-label="快捷物品栏">
          {BLOCKS.map((block, index) => (
            <button key={block.id} className={selected === block.id ? "selected" : ""} onClick={() => selectBlock(block.id)} aria-label={`选择${block.name}`}>
              <span className="slot-key">{index + 1}</span><i style={{ "--block-color": block.color, "--block-side": block.side } as React.CSSProperties}>{block.glyph}</i><b>{inventory[block.id]}</b>
            </button>
          ))}
        </div>
        <div className="selected-label"><b>{selectedBlock.name}</b><span>左键采集 · 右键放置</span></div>
      </section>

      <div className="touch-controls" aria-label="触屏控制">
        <div className="dpad">
          <button onPointerDown={() => moveTouch("w", true)} onPointerUp={() => moveTouch("w", false)}>▲</button>
          <button onPointerDown={() => moveTouch("a", true)} onPointerUp={() => moveTouch("a", false)}>◀</button>
          <button onPointerDown={() => moveTouch("s", true)} onPointerUp={() => moveTouch("s", false)}>▼</button>
          <button onPointerDown={() => moveTouch("d", true)} onPointerUp={() => moveTouch("d", false)}>▶</button>
        </div>
        <div className="touch-actions"><button onClick={() => setCrafting(true)}>⚒</button><button onClick={eatApple}>●</button></div>
      </div>

      {!started && (
        <div className="overlay start-overlay">
          <div className="start-card pixel-panel">
            <div className="logo-mark"><span>◆</span><i>◆</i></div>
            <p className="eyebrow">程序生成 · 自由建造 · 本机存档</p>
            <h1>方界纪元</h1>
            <p>一片由方块构成的未知群岛正在等待你。采集资源、制作工具、修建庇护所，在昼夜交替中探索自己的故事。</p>
            <div className="start-features"><span>▦ 42×42 世界</span><span>☼ 动态昼夜</span><span>⚒ 生存合成</span></div>
            <button className="primary-button" onClick={() => { setStarted(true); setGuide(false); showToast("欢迎来到方界纪元"); }}>生成新世界 <kbd>ENTER</kbd></button>
            {hasSave && <button className="secondary-button" onClick={() => { loadGame(); setStarted(true); setGuide(false); }}>继续上次存档</button>}
            <small className="legal">原创浏览器像素沙盒原型 · 世界数据仅保存在此设备</small>
          </div>
        </div>
      )}

      {started && guide && (
        <div className="overlay soft-overlay" onMouseDown={() => setGuide(false)}>
          <div className="guide-card pixel-panel" onMouseDown={(e) => e.stopPropagation()}>
            <button className="close" onClick={() => setGuide(false)}>×</button>
            <p className="eyebrow">冒险者手册</p><h2>开始探索</h2>
            <div className="guide-grid"><div><kbd>W A S D</kbd><b>移动</b><small>Shift 可加速奔跑</small></div><div><kbd>左键</kbd><b>采集</b><small>靠近目标方块后操作</small></div><div><kbd>右键</kbd><b>放置</b><small>使用当前快捷栏方块</small></div><div><kbd>C / E</kbd><b>合成 / 进食</b><small>数字键 1—8 切换物品</small></div></div>
            <button className="primary-button" onClick={() => setGuide(false)}>我准备好了</button>
          </div>
        </div>
      )}

      {started && paused && (
        <div className="overlay soft-overlay">
          <div className="pause-card pixel-panel"><p className="eyebrow">世界已暂停</p><h2>篝火旁休息片刻</h2><button className="primary-button" onClick={() => setPaused(false)}>返回世界</button><button className="secondary-button" onClick={saveGame}>保存世界</button><button className="secondary-button" onClick={() => setGuide(true)}>查看操作</button></div>
        </div>
      )}

      {started && crafting && (
        <div className="overlay soft-overlay" onMouseDown={() => setCrafting(false)}>
          <div className="craft-card pixel-panel" onMouseDown={(e) => e.stopPropagation()}>
            <button className="close" onClick={() => setCrafting(false)}>×</button><p className="eyebrow">随身工作台</p><h2>制作配方</h2>
            <div className="recipes">
              <button onClick={() => craft("plank")}><i className="recipe-icon wood">◎</i><span><b>橡木木板 ×4</b><small>原木 ×1</small></span><em>{inventory.wood >= 1 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("torch")}><i className="recipe-icon torch">†</i><span><b>火把 ×4</b><small>煤矿 ×1 · 原木 ×1</small></span><em>{inventory.coal >= 1 && inventory.wood >= 1 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("pick")}><i className="recipe-icon stone">⚒</i><span><b>石镐</b><small>圆石 ×3 · 原木 ×2</small></span><em>{inventory.stone >= 3 && inventory.wood >= 2 ? "可制作" : "材料不足"}</em></button>
            </div>
            <p className="craft-tip">提示：高地会生成煤矿；树木可提供原木。</p>
          </div>
        </div>
      )}
    </main>
  );
}
