"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_INVENTORY,
  DEFAULT_SPAWN,
  SAVE_KEY_V2,
  SAVE_KEY_V3,
  TOOL_MAX_DURABILITY,
  WORLD_SIZE,
  applyDeathPenalty,
  craftItem,
  decodeSave,
  findSafeSpawn,
  generateWorld,
  mineTile,
  placeItem,
  seededNoise,
  type BlockId,
  type CraftKind,
  type GameStats,
  type Inventory,
  type ItemId,
  type SaveGameV3,
  type Terrain,
  type Tile,
  type ToolState,
} from "./game-rules";

type Mob = { id: number; x: number; y: number; dx: number; dy: number; kind: "slime" | "boar" };
type PolygonHit = { x: number; y: number; points: [number, number][] };

const TILE_W = 54;
const TILE_H = 28;
const BLOCK_H = 18;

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

const HOTBAR_ITEMS: { id: ItemId; name: string; color: string; side: string; glyph: string; key: string }[] = [
  ...BLOCKS.map((block, index) => ({ ...block, key: String(index + 1) })),
  { id: "torch", name: "火把", color: "#e8a738", side: "#8b5b2b", glyph: "†", key: "9" },
  { id: "stone_pickaxe", name: "石镐", color: "#8a918e", side: "#4d5552", glyph: "⚒", key: "0" },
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
  const spawnRef = useRef({ ...DEFAULT_SPAWN });
  const keysRef = useRef(new Set<string>());
  const hitRef = useRef<PolygonHit[]>([]);
  const targetRef = useRef<{ x: number; y: number; inRange: boolean } | null>(null);
  const selectedRef = useRef<ItemId>("grass");
  const inventoryRef = useRef<Inventory>({ ...DEFAULT_INVENTORY });
  const toolRef = useRef<ToolState>({ stonePickaxeDurability: 0 });
  const healthRef = useRef(10);
  const hungerRef = useRef(9);
  const statsRef = useRef<GameStats>({ mined: 0, placed: 0, distance: 0 });
  const mobsRef = useRef<Mob[]>([
    { id: 1, x: 17, y: 18, dx: 0.25, dy: 0.15, kind: "slime" },
    { id: 2, x: 24, y: 22, dx: -0.18, dy: 0.23, kind: "boar" },
    { id: 3, x: 27, y: 16, dx: -0.2, dy: -0.16, kind: "slime" },
  ]);
  const lastRef = useRef(0);
  const elapsedRef = useRef(42);
  const pendingDistanceRef = useRef(0);
  const lastStatsUiRef = useRef(0);
  const survivalTickRef = useRef(0);
  const [started, setStarted] = useState(false);
  const [hasSave, setHasSave] = useState(false);
  const [paused, setPaused] = useState(false);
  const [crafting, setCrafting] = useState(false);
  const [guide, setGuide] = useState(true);
  const [dead, setDead] = useState(false);
  const [touchMode, setTouchMode] = useState<"mine" | "place">("mine");
  const [selected, setSelected] = useState<ItemId>("grass");
  const [inventory, setInventory] = useState<Inventory>({ ...DEFAULT_INVENTORY });
  const [tool, setTool] = useState<ToolState>({ stonePickaxeDurability: 0 });
  const [health, setHealth] = useState(10);
  const [hunger, setHunger] = useState(9);
  const [timeLabel, setTimeLabel] = useState("清晨 06:42");
  const [biome, setBiome] = useState("草甸群系");
  const [positionLabel, setPositionLabel] = useState({ x: 20, y: 20, z: 4 });
  const [toast, setToast] = useState("世界种子 #7319 · 已生成");
  const [stats, setStats] = useState<GameStats>({ mined: 0, placed: 0, distance: 0 });
  const gameplayBlocked = paused || crafting || guide || dead;

  const selectedItem = useMemo(() => HOTBAR_ITEMS.find((item) => item.id === selected)!, [selected]);

  const syncInventory = useCallback((next: Inventory) => {
    inventoryRef.current = next;
    setInventory({ ...next });
  }, []);

  const syncTool = useCallback((next: ToolState) => {
    toolRef.current = next;
    setTool({ ...next });
  }, []);

  const syncHealth = useCallback((next: number) => {
    const safe = Math.max(0, Math.min(10, Math.round(next)));
    healthRef.current = safe;
    setHealth(safe);
    if (safe <= 0) {
      keysRef.current.clear();
      setDead(true);
    }
  }, []);

  const syncHunger = useCallback((next: number) => {
    const safe = Math.max(0, Math.min(10, Math.round(next)));
    hungerRef.current = safe;
    setHunger(safe);
  }, []);

  const syncStats = useCallback((updater: (current: GameStats) => GameStats) => {
    const next = updater(statsRef.current);
    statsRef.current = next;
    setStats(next);
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((current) => (current === message ? "" : current)), 2100);
  }, []);

  const persistGame = useCallback((notify = false) => {
    try {
      const payload: SaveGameV3 = {
        version: 3,
        world: worldRef.current,
        player: playerRef.current,
        spawn: spawnRef.current,
        inventory: inventoryRef.current,
        tool: toolRef.current,
        stats: statsRef.current,
        health: healthRef.current,
        hunger: hungerRef.current,
        elapsed: elapsedRef.current,
      };
      localStorage.setItem(SAVE_KEY_V3, JSON.stringify(payload));
      if (notify) showToast("世界已保存到本机");
      return true;
    } catch {
      if (notify) showToast("存档失败：浏览器存储不可用");
      return false;
    }
  }, [showToast]);

  const saveGame = useCallback(() => persistGame(true), [persistGame]);

  const applySave = useCallback((save: SaveGameV3) => {
    worldRef.current = save.world;
    playerRef.current = { ...save.player, bob: 0 };
    spawnRef.current = { ...save.spawn };
    elapsedRef.current = save.elapsed;
    syncInventory(save.inventory);
    syncTool(save.tool);
    syncStats(() => save.stats);
    syncHealth(save.health);
    syncHunger(save.hunger);
    setDead(save.health <= 0);
  }, [syncHealth, syncHunger, syncInventory, syncStats, syncTool]);

  const loadGame = useCallback(() => {
    let corruptFound = false;
    try {
      const candidates = [
        { key: SAVE_KEY_V3, migrated: false },
        { key: SAVE_KEY_V2, migrated: true },
      ];
      for (const candidate of candidates) {
        const raw = localStorage.getItem(candidate.key);
        if (!raw) continue;
        try {
          const decoded = decodeSave(JSON.parse(raw));
          if (!decoded) {
            corruptFound = true;
            continue;
          }
          applySave(decoded.save);
          if (decoded.migrated || candidate.migrated) {
            localStorage.setItem(SAVE_KEY_V3, JSON.stringify(decoded.save));
            showToast(corruptFound ? "新存档损坏，已从旧版备份恢复" : "旧存档已安全升级到 V3");
          } else {
            showToast("已继续上次的世界");
          }
          setHasSave(true);
          return true;
        } catch {
          corruptFound = true;
        }
      }
    } catch {
      corruptFound = true;
    }
    if (corruptFound) showToast("存档损坏，已回到安全的新世界");
    return false;
  }, [applySave, showToast]);

  const selectItem = useCallback((id: ItemId) => {
    selectedRef.current = id;
    setSelected(id);
  }, []);

  const eatApple = useCallback(() => {
    const inv = inventoryRef.current;
    if (inv.apple <= 0 || hungerRef.current >= 10) return showToast(inv.apple <= 0 ? "背包里没有苹果" : "你现在并不饿");
    syncInventory({ ...inv, apple: inv.apple - 1 });
    syncHunger(hungerRef.current + 3);
    syncHealth(healthRef.current + 1);
    showToast("吃下苹果 · 饱食度恢复");
  }, [showToast, syncHealth, syncHunger, syncInventory]);

  const craft = useCallback((kind: CraftKind) => {
    const result = craftItem(kind, inventoryRef.current, toolRef.current);
    if (result.ok) {
      syncInventory(result.inventory);
      syncTool(result.tool);
      if (kind === "torch") selectItem("torch");
      if (kind === "pick") selectItem("stone_pickaxe");
    }
    showToast(result.message);
  }, [selectItem, showToast, syncInventory, syncTool]);

  const findHitAt = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * canvas.width;
    const y = ((clientY - rect.top) / rect.height) * canvas.height;
    return [...hitRef.current].reverse().find((tile) => pointInPoly(x, y, tile.points)) ?? null;
  }, []);

  const updateTargetAt = useCallback((clientX: number, clientY: number) => {
    const hit = findHitAt(clientX, clientY);
    if (!hit) {
      targetRef.current = null;
      return null;
    }
    const distance = Math.hypot(hit.x - playerRef.current.x, hit.y - playerRef.current.y);
    targetRef.current = { x: hit.x, y: hit.y, inRange: distance <= 4.6 };
    return hit;
  }, [findHitAt]);

  const performActionAt = useCallback((clientX: number, clientY: number, place: boolean) => {
    if (gameplayBlocked || !started) return;
    const hit = updateTargetAt(clientX, clientY);
    if (!hit) return;
    const tile = worldRef.current[hit.x]?.[hit.y];
    if (!tile) return;
    const distance = Math.hypot(hit.x - playerRef.current.x, hit.y - playerRef.current.y);
    if (distance > 4.6) return showToast("太远了，靠近一点");

    if (place) {
      if (distance < 0.8 && selectedRef.current !== "torch") return showToast("不能在自己脚下放置方块");
      const result = placeItem(tile, selectedRef.current, inventoryRef.current);
      if (!result.ok) return showToast(result.message);
      worldRef.current[hit.x][hit.y] = result.tile;
      syncInventory(result.inventory);
      syncStats((current) => ({ ...current, placed: current.placed + 1 }));
      showToast(result.message);
    } else {
      const result = mineTile(tile, selectedRef.current, inventoryRef.current, toolRef.current);
      if (!result.ok) return showToast(result.message);
      worldRef.current[hit.x][hit.y] = result.tile;
      syncInventory(result.inventory);
      syncTool(result.tool);
      syncStats((current) => ({ ...current, mined: current.mined + 1 }));
      const name = result.mined ? HOTBAR_ITEMS.find((item) => item.id === result.mined)?.name : "资源";
      showToast(result.message.replace(String(result.mined), name || "资源"));
    }
  }, [gameplayBlocked, showToast, started, syncInventory, syncStats, syncTool, updateTargetAt]);

  useEffect(() => {
    const saved = localStorage.getItem(SAVE_KEY_V3) || localStorage.getItem(SAVE_KEY_V2);
    if (!saved) return;
    const timer = window.setTimeout(() => {
      setHasSave(true);
      setToast("检测到本机存档 · 可选择继续");
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(event.key)) event.preventDefault();
      if (event.key === "Escape" && started && !dead) {
        keysRef.current.clear();
        if (crafting) setCrafting(false);
        else if (guide) setGuide(false);
        else setPaused((value) => {
          const next = !value;
          if (next) persistGame(false);
          return next;
        });
        return;
      }
      if (!started || gameplayBlocked) return;
      keysRef.current.add(event.key.toLowerCase());
      if (event.key >= "1" && event.key <= "9") selectItem(HOTBAR_ITEMS[Number(event.key) - 1].id);
      if (event.key === "0") selectItem("stone_pickaxe");
      if (event.key.toLowerCase() === "c") { keysRef.current.clear(); setCrafting(true); }
      if (event.key.toLowerCase() === "e") eatApple();
    };
    const up = (event: KeyboardEvent) => keysRef.current.delete(event.key.toLowerCase());
    const clearKeys = () => keysRef.current.clear();
    window.addEventListener("keydown", down, { passive: false });
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clearKeys);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clearKeys);
    };
  }, [crafting, dead, eatApple, gameplayBlocked, guide, persistGame, selectItem, started]);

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
      if (started && !gameplayBlocked) elapsedRef.current += dt;

      const p = playerRef.current;
      if (started && !gameplayBlocked) {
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
          syncStats((current) => ({ ...current, distance: current.distance + travelled }));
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
      const visibleTorches: { x: number; y: number }[] = [];
      for (let tx = minX; tx <= maxX; tx++) {
        for (let ty = minY; ty <= maxY; ty++) {
          if (worldRef.current[tx][ty].object === "torch") visibleTorches.push({ x: tx, y: ty });
        }
      }
      const lightAt = (x: number, y: number) => {
        let torchLight = 0;
        for (const torchPosition of visibleTorches) {
          const glow = Math.max(0, 1 - Math.hypot(x - torchPosition.x, y - torchPosition.y) / 5.5);
          torchLight = Math.max(torchLight, glow);
        }
        return Math.min(1.25, light + (1 - sun) * torchLight * 0.95);
      };

      for (let sum = minX + minY; sum <= maxX + maxY; sum++) {
        for (let x = minX; x <= maxX; x++) {
          const y = sum - x;
          if (y < minY || y > maxY) continue;
          const tile = worldRef.current[x][y];
          const z = tile.height;
          const top = project(x, y, z);
          if (top.x < -tw || top.x > canvas.width + tw || top.y < -120 || top.y > canvas.height + 120) continue;
          const tileLight = lightAt(x, y);
          const colors = COLORS[tile.ore ? "coal" : tile.terrain];
          const pts: [number, number][] = [
            [top.x, top.y - th / 2], [top.x + tw / 2, top.y],
            [top.x, top.y + th / 2], [top.x - tw / 2, top.y],
          ];
          const bottom = top.y + Math.max(bh, z * bh * 0.62);
          drawDiamond(context, [[top.x - tw / 2, top.y], [top.x, top.y + th / 2], [top.x, bottom + th / 2], [top.x - tw / 2, bottom]], shade(colors.left, tileLight));
          drawDiamond(context, [[top.x + tw / 2, top.y], [top.x, top.y + th / 2], [top.x, bottom + th / 2], [top.x + tw / 2, bottom]], shade(colors.right, tileLight));
          drawDiamond(context, pts, shade(colors.top, tileLight));

          if (tile.terrain === "grass" && seededNoise(x, y, 4) > 0.52) {
            context.fillStyle = shade("#477a31", tileLight);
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
            context.fillStyle = shade("#6e492d", tileLight);
            context.fillRect(trunk.x - 4 * scale, trunk.y, 8 * scale, 24 * scale);
            const crown = project(x, y, z + 3.15);
            drawDiamond(context, [[crown.x, crown.y - 18 * scale], [crown.x + 24 * scale, crown.y], [crown.x, crown.y + 18 * scale], [crown.x - 24 * scale, crown.y]], shade("#4d913b", tileLight));
            context.fillStyle = shade("#397331", tileLight);
            context.fillRect(crown.x - 18 * scale, crown.y, 36 * scale, 24 * scale);
          }
          if (tile.object === "torch") {
            const torchPoint = project(x, y, z + 0.9);
            const glow = context.createRadialGradient(torchPoint.x, torchPoint.y - 8 * scale, 0, torchPoint.x, torchPoint.y - 8 * scale, 26 * scale);
            glow.addColorStop(0, "rgba(255,220,111,.55)");
            glow.addColorStop(1, "rgba(255,174,54,0)");
            context.fillStyle = glow;
            context.fillRect(torchPoint.x - 28 * scale, torchPoint.y - 36 * scale, 56 * scale, 56 * scale);
            context.fillStyle = "#704526";
            context.fillRect(torchPoint.x - 2 * scale, torchPoint.y - 3 * scale, 4 * scale, 15 * scale);
            context.fillStyle = now % 240 < 120 ? "#ffd45b" : "#ff9c39";
            context.fillRect(torchPoint.x - 4 * scale, torchPoint.y - 10 * scale, 8 * scale, 8 * scale);
          }
          if (targetRef.current?.x === x && targetRef.current?.y === y) {
            context.beginPath();
            context.moveTo(...pts[0]);
            pts.slice(1).forEach((point) => context.lineTo(...point));
            context.closePath();
            context.strokeStyle = targetRef.current.inRange ? "#f6df70" : "#e45f55";
            context.lineWidth = 3 * scale;
            context.stroke();
          }
          hitRef.current.push({ x, y, points: pts });

          const mob = mobsRef.current.find((m) => Math.round(m.x) === x && Math.round(m.y) === y);
          if (mob) {
            const mp = project(mob.x, mob.y, z + 0.45);
            const color = mob.kind === "slime" ? "#74d96d" : "#b96958";
            context.fillStyle = shade(color, tileLight);
            context.fillRect(mp.x - 10 * scale, mp.y - 14 * scale, 20 * scale, 16 * scale);
            context.fillStyle = "#17201f";
            context.fillRect(mp.x - 6 * scale, mp.y - 9 * scale, 3 * scale, 3 * scale);
            context.fillRect(mp.x + 3 * scale, mp.y - 9 * scale, 3 * scale, 3 * scale);
          }
        }
      }

      const playerTile = worldRef.current[Math.round(p.x)]?.[Math.round(p.y)];
      const pp = project(p.x, p.y, (playerTile?.height || 2) + 0.72);
      const playerLight = lightAt(p.x, p.y);
      context.fillStyle = "rgba(17,24,23,.28)";
      context.beginPath();
      context.ellipse(pp.x, pp.y + 18 * scale, 13 * scale, 6 * scale, 0, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = shade("#273c3b", playerLight);
      context.fillRect(pp.x - 7 * scale, pp.y - 9 * scale + p.bob, 14 * scale, 20 * scale);
      context.fillStyle = shade("#d79b6b", playerLight);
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
        setPositionLabel({ x: px, y: py, z: tile?.height || 0 });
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
  }, [gameplayBlocked, started, syncStats]);

  useEffect(() => {
    if (!started || gameplayBlocked) return;
    const timer = window.setInterval(() => {
      survivalTickRef.current += 1;
      if (hungerRef.current <= 0) {
        syncHealth(healthRef.current - 1);
      } else if (survivalTickRef.current % 7 === 0) {
        syncHunger(hungerRef.current - 1);
      }
    }, 6000);
    return () => clearInterval(timer);
  }, [gameplayBlocked, started, syncHealth, syncHunger]);

  useEffect(() => {
    if (!started) return;
    const saveTimer = window.setInterval(() => persistGame(false), 20000);
    const saveBeforeLeaving = () => persistGame(false);
    const saveWhenHidden = () => { if (document.visibilityState === "hidden") persistGame(false); };
    window.addEventListener("pagehide", saveBeforeLeaving);
    window.addEventListener("beforeunload", saveBeforeLeaving);
    document.addEventListener("visibilitychange", saveWhenHidden);
    return () => {
      clearInterval(saveTimer);
      window.removeEventListener("pagehide", saveBeforeLeaving);
      window.removeEventListener("beforeunload", saveBeforeLeaving);
      document.removeEventListener("visibilitychange", saveWhenHidden);
    };
  }, [persistGame, started]);

  const startTouchMove = (key: string, event: React.PointerEvent<HTMLButtonElement>) => {
    if (gameplayBlocked) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    keysRef.current.add(key);
  };

  const stopTouchMove = (key: string) => keysRef.current.delete(key);

  const respawn = () => {
    const penalty = applyDeathPenalty(inventoryRef.current);
    const spawn = findSafeSpawn(worldRef.current, spawnRef.current);
    spawnRef.current = spawn;
    playerRef.current = { ...spawn, bob: 0 };
    syncInventory(penalty.inventory);
    syncHealth(10);
    syncHunger(8);
    setDead(false);
    persistGame(false);
    showToast(penalty.lost > 0 ? `已重生 · 遗失普通材料 ${penalty.lost} 件` : "已在出生点重生");
  };

  return (
    <main className="game-shell">
      <canvas
        ref={canvasRef}
        className="world-canvas"
        data-testid="world-canvas"
        aria-label="方界纪元像素世界游戏画布"
        onPointerMove={(event) => updateTargetAt(event.clientX, event.clientY)}
        onPointerLeave={() => { targetRef.current = null; }}
        onPointerDown={(event) => {
          if (event.pointerType === "touch") {
            event.preventDefault();
            performActionAt(event.clientX, event.clientY, touchMode === "place");
          } else {
            performActionAt(event.clientX, event.clientY, event.button === 2);
          }
        }}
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
          <span className="desktop-only">XYZ {positionLabel.x} / {positionLabel.y} / {positionLabel.z}</span>
        </div>
        <div className="top-actions">
          <button onClick={() => { keysRef.current.clear(); setGuide(true); }} aria-label="打开操作指南">?</button>
          <button onClick={saveGame} aria-label="保存世界">▣</button>
          <button onClick={() => { keysRef.current.clear(); setPaused((value) => { const next = !value; if (next) persistGame(false); return next; }); }} aria-label="暂停游戏">Ⅱ</button>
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
        <button className="craft-button pixel-panel" onClick={() => { keysRef.current.clear(); setCrafting(true); }}><span>⚒</span><b>工作台</b><small>C</small></button>
        <div className="hotbar pixel-panel" aria-label="快捷物品栏">
          {HOTBAR_ITEMS.map((item) => (
            <button key={item.id} className={selected === item.id ? "selected" : ""} onClick={() => selectItem(item.id)} aria-label={`选择${item.name}`}>
              <span className="slot-key">{item.key}</span><i style={{ "--block-color": item.color, "--block-side": item.side } as React.CSSProperties}>{item.glyph}</i><b>{inventory[item.id]}</b>
            </button>
          ))}
        </div>
        <div className="selected-label"><b>{selectedItem.name}</b><span>{selected === "stone_pickaxe" ? `耐久 ${tool.stonePickaxeDurability}/${TOOL_MAX_DURABILITY}` : "左键采集 · 右键放置"}</span></div>
      </section>

      <div className="touch-controls" aria-label="触屏控制">
        <div className="dpad">
          <button onPointerDown={(event) => startTouchMove("w", event)} onPointerUp={() => stopTouchMove("w")} onPointerCancel={() => stopTouchMove("w")} onLostPointerCapture={() => stopTouchMove("w")}>▲</button>
          <button onPointerDown={(event) => startTouchMove("a", event)} onPointerUp={() => stopTouchMove("a")} onPointerCancel={() => stopTouchMove("a")} onLostPointerCapture={() => stopTouchMove("a")}>◀</button>
          <button onPointerDown={(event) => startTouchMove("s", event)} onPointerUp={() => stopTouchMove("s")} onPointerCancel={() => stopTouchMove("s")} onLostPointerCapture={() => stopTouchMove("s")}>▼</button>
          <button onPointerDown={(event) => startTouchMove("d", event)} onPointerUp={() => stopTouchMove("d")} onPointerCancel={() => stopTouchMove("d")} onLostPointerCapture={() => stopTouchMove("d")}>▶</button>
        </div>
        <div className="touch-actions">
          <div className="touch-mode" aria-label="触屏操作模式">
            <button className={touchMode === "mine" ? "active" : ""} onClick={() => setTouchMode("mine")} aria-pressed={touchMode === "mine"}>采集</button>
            <button className={touchMode === "place" ? "active" : ""} onClick={() => setTouchMode("place")} aria-pressed={touchMode === "place"}>放置</button>
          </div>
          <button className="round-action" onClick={() => { keysRef.current.clear(); setCrafting(true); }} aria-label="打开工作台">⚒</button>
          <button className="round-action" onClick={eatApple} aria-label="吃苹果">●</button>
        </div>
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
            <div className="guide-grid"><div><kbd>W A S D</kbd><b>移动</b><small>Shift 可加速奔跑</small></div><div><kbd>左键</kbd><b>采集</b><small>石头与煤矿需要石镐</small></div><div><kbd>右键</kbd><b>放置</b><small>火把会在夜间提供照明</small></div><div><kbd>C / E</kbd><b>合成 / 进食</b><small>数字键 1—0 切换物品</small></div></div>
            <button className="primary-button" onClick={() => setGuide(false)}>我准备好了</button>
          </div>
        </div>
      )}

      {started && paused && (
        <div className="overlay soft-overlay">
          <div className="pause-card pixel-panel"><p className="eyebrow">世界已暂停</p><h2>篝火旁休息片刻</h2><button className="primary-button" onClick={() => setPaused(false)}>返回世界</button><button className="secondary-button" onClick={saveGame}>保存世界</button><button className="secondary-button" onClick={() => setGuide(true)}>查看操作</button></div>
        </div>
      )}

      {started && dead && (
        <div className="overlay death-overlay">
          <div className="death-card pixel-panel"><p className="eyebrow">旅途尚未结束</p><h2>你倒下了</h2><p>你会回到安全出生点，并遗失四分之一的普通建造材料。石镐、火把和苹果将被保留。</p><button className="primary-button" onClick={respawn}>在出生点重生</button></div>
        </div>
      )}

      {started && crafting && (
        <div className="overlay soft-overlay" onMouseDown={() => setCrafting(false)}>
          <div className="craft-card pixel-panel" onMouseDown={(e) => e.stopPropagation()}>
            <button className="close" onClick={() => setCrafting(false)}>×</button><p className="eyebrow">随身工作台</p><h2>制作配方</h2>
            <div className="recipes">
              <button onClick={() => craft("plank")}><i className="recipe-icon wood">◎</i><span><b>橡木木板 ×4</b><small>原木 ×1</small></span><em>{inventory.wood >= 1 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("torch")}><i className="recipe-icon torch">†</i><span><b>火把 ×4</b><small>煤矿 ×1 · 原木 ×1 · 夜间照明</small></span><em>{inventory.coal >= 1 && inventory.wood >= 1 ? "可制作" : "材料不足"}</em></button>
              <button onClick={() => craft("pick")}><i className="recipe-icon stone">⚒</i><span><b>石镐</b><small>圆石 ×3 · 原木 ×2 · 耐久 {TOOL_MAX_DURABILITY}</small></span><em>{inventory.stone_pickaxe > 0 ? `耐久 ${tool.stonePickaxeDurability}` : inventory.stone >= 3 && inventory.wood >= 2 ? "可制作" : "材料不足"}</em></button>
            </div>
            <p className="craft-tip">提示：高地会生成煤矿；树木可提供原木。</p>
          </div>
        </div>
      )}
    </main>
  );
}
