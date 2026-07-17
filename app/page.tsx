"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ITEM_DEFINITIONS,
  QUEST_LABELS,
  RECIPES,
  canCraft,
  type Recipe,
} from "./voxel/game-rules";
import { worldRepository } from "./voxel/storage";
import { getStructureSites } from "./voxel/generation";
import {
  getBrowserStorage,
  loadDeviceSettings,
  persistDeviceSettings,
  readStorage,
  REDUCED_EFFECTS_KEY,
  writeStorage,
} from "./device-settings";
import {
  createWorldFormSettings,
  getPauseMenuMode,
  leaveAfterSuccessfulSave,
  WorldSaveQueue,
} from "./world-session";
import {
  DEFAULT_DEVICE_SETTINGS,
  type ControlAction,
  type DeviceSettings,
  type GraphicsQuality,
  type UiSnapshot,
  type WorldManifest,
  type WorldSession,
  type WorldSettings,
} from "./voxel/types";
import type { GamePanel, VoxelGameEngine } from "./voxel/engine";

type Screen = "menu" | "create" | "playing";
type Overlay = "intro" | "guide" | "settings" | GamePanel | null;

const QUALITY_LABELS: Record<GraphicsQuality, string> = {
  auto: "自动", low: "低", medium: "中", high: "高",
};

const STATION_LABELS: Record<Recipe["station"], string> = {
  hand: "随身制作", workbench: "工作台", furnace: "熔炉", campfire: "营火烹饪",
};

const CONTROL_LABELS: Record<ControlAction, string> = {
  forward: "向前", backward: "向后", left: "向左", right: "向右", jump: "跳跃 / 上浮",
  sprint: "奔跑", dodge: "闪避", interact: "交互", craft: "合成", inventory: "背包",
};

const ACHIEVEMENTS = [
  ["first_blood", "第一次狩猎", "击败一只野外生物"],
  ["pathfinder", "远行者", "探索 12 个不同区块"],
  ["blacksmith", "山火锻造师", "制作锻铁护甲"],
  ["armored", "披甲而行", "装备一套锻铁护甲"],
  ["guardian", "守卫终结者", "击败远古岩心守卫"],
  ["worldheart", "点亮世界之心", "放置岩心信标"],
] as const;

function keyLabel(code: string) {
  return code.replace(/^Key/, "").replace(/^Digit/, "").replace("Control", "Ctrl ").replace("Shift", "Shift ").replace("Arrow", "方向 ");
}

function seedFromText(value: string) {
  if (!value.trim()) return Math.floor(Math.random() * 2_000_000_000);
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return Math.trunc(numeric);
  let hash = 2166136261;
  for (const char of value) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash | 0;
}

function timeLabel(elapsed: number, dayLengthMinutes: number) {
  const phase = (elapsed % (dayLengthMinutes * 60)) / (dayLengthMinutes * 60);
  const totalMinutes = Math.floor((phase * 24 * 60 + 360) % (24 * 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const period = hours < 6 ? "深夜" : hours < 10 ? "清晨" : hours < 17 ? "白昼" : hours < 20 ? "黄昏" : "夜晚";
  return `${period} ${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function weatherLabel(weather: UiSnapshot["weather"]) {
  return weather === "storm" ? "雷暴" : weather === "rain" ? "细雨" : weather === "snow" ? "飘雪" : "晴朗";
}

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<VoxelGameEngine | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const subtitleTimerRef = useRef<number | null>(null);
  const saveQueueRef = useRef<WorldSaveQueue | null>(null);
  if (saveQueueRef.current == null) saveQueueRef.current = new WorldSaveQueue();
  const importInputRef = useRef<HTMLInputElement>(null);
  const [screen, setScreen] = useState<Screen>("menu");
  const [worlds, setWorlds] = useState<WorldManifest[]>([]);
  const [session, setSession] = useState<WorldSession | null>(null);
  const [snapshot, setSnapshot] = useState<UiSnapshot | null>(null);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [station, setStation] = useState<Recipe["station"]>("hand");
  const [toast, setToast] = useState("");
  const [loading, setLoading] = useState(true);
  const [engineReady, setEngineReady] = useState(false);
  const [engineError, setEngineError] = useState("");
  const [storageError, setStorageError] = useState("");
  const [webglAvailable, setWebglAvailable] = useState(true);
  const [quality, setQuality] = useState<GraphicsQuality>("auto");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [deviceSettings, setDeviceSettings] = useState<DeviceSettings>(() => ({ ...DEFAULT_DEVICE_SETTINGS, bindings: { ...DEFAULT_DEVICE_SETTINGS.bindings } }));
  const [deviceSettingsInitialized, setDeviceSettingsInitialized] = useState(false);
  const [menuModal, setMenuModal] = useState<"about" | "settings" | null>(null);
  const [rebinding, setRebinding] = useState<ControlAction | null>(null);
  const [combatFeedback, setCombatFeedback] = useState<{ kind: "hit" | "hurt"; value: number } | null>(null);
  const [subtitle, setSubtitle] = useState("");
  const [settings, setSettings] = useState<WorldSettings>(() => createWorldFormSettings(0));
  const [seedInput, setSeedInput] = useState(String(settings.seed));
  const [swapSource, setSwapSource] = useState<number | null>(null);
  const [qaEnabled, setQaEnabled] = useState(false);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(""), 2500);
  }, []);

  const loadWorldList = useCallback(async () => {
    try {
      setLoading(true);
      const list = await worldRepository.listWorlds();
      setWorlds(list);
      setStorageError("");
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : "无法读取本地世界");
    } finally {
      setLoading(false);
    }
  }, []);

  const saveCurrentWorld = useCallback((): Promise<boolean> => {
    const engine = engineRef.current;
    return saveQueueRef.current!.enqueue(
      engine,
      (manifest, player, patches) => worldRepository.saveWorld(manifest, player, patches),
    ).then((result) => {
      if (result.ok) {
        if (!result.skipped) showToast("世界已保存");
        return true;
      }
      showToast(result.error instanceof Error ? result.error.message : "世界保存失败");
      return false;
    });
  }, [showToast]);

  useEffect(() => {
    const initialization = window.setTimeout(() => {
      const canvas = document.createElement("canvas");
      setWebglAvailable(Boolean(canvas.getContext("webgl2")));
      const storage = getBrowserStorage();
      const savedQuality = readStorage(storage, "cubefall-graphics-quality") as GraphicsQuality | null;
      if (savedQuality && ["auto", "low", "medium", "high"].includes(savedQuality)) setQuality(savedQuality);
      let prefersReducedMotion = false;
      try {
        prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      } catch {
        // Some embedded browsers expose matchMedia but do not permit querying it.
      }
      setDeviceSettings(loadDeviceSettings(storage, prefersReducedMotion));
      setDeviceSettingsInitialized(true);
      setSoundEnabled(readStorage(storage, "cubefall-sound") !== "off");
      setQaEnabled(import.meta.env.DEV && new URLSearchParams(window.location.search).get("qa") === "boss");
      if ("serviceWorker" in navigator && import.meta.env.PROD) {
        void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
      }
      void loadWorldList();
    }, 0);
    return () => window.clearTimeout(initialization);
  }, [loadWorldList]);

  useEffect(() => {
    if (!session || !canvasRef.current) return;
    let cancelled = false;
    let engine: VoxelGameEngine | null = null;
    setEngineReady(false);
    setEngineError("");
    void import("./voxel/engine").then(({ VoxelGameEngine }) => {
      if (cancelled || !canvasRef.current) return;
      engine = new VoxelGameEngine({
        canvas: canvasRef.current,
        manifest: session.manifest,
        player: session.player,
        patches: session.patches,
        quality,
        reducedEffects: deviceSettings.reducedEffects,
        deviceSettings,
        onSnapshot: setSnapshot,
        onToast: showToast,
        onPanel: (panel, nextStation) => {
          if (nextStation) setStation(nextStation);
          setOverlay(panel);
        },
        onSaveRequested: () => void saveCurrentWorld(),
        onCombatFeedback: (kind, value) => {
          setCombatFeedback({ kind, value });
          if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
          feedbackTimerRef.current = window.setTimeout(() => setCombatFeedback(null), kind === "hurt" ? 420 : 230);
        },
        onSubtitle: (message) => {
          setSubtitle(message);
          if (subtitleTimerRef.current) window.clearTimeout(subtitleTimerRef.current);
          subtitleTimerRef.current = window.setTimeout(() => setSubtitle(""), 1700);
        },
      });
      engine.setSound(soundEnabled);
      engineRef.current = engine;
      setEngineReady(true);
    }).catch((error) => {
      if (cancelled) return;
      const message = error instanceof Error ? `3D 世界启动失败：${error.message}` : "3D 世界启动失败";
      setEngineError(message);
      showToast(message);
      setOverlay("pause");
    });
    return () => {
      cancelled = true;
      if (engine) engine.destroy();
      if (engineRef.current === engine) engineRef.current = null;
      setEngineReady(false);
    };
    // Engine lifetime is tied to the selected world; device settings are applied through methods.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.manifest.id, saveCurrentWorld]);

  useEffect(() => {
    if (!session) return;
    const interval = window.setInterval(() => void saveCurrentWorld(), 10_000);
    const hidden = () => { if (document.visibilityState === "hidden") void saveCurrentWorld(); };
    const leaving = () => { void saveCurrentWorld(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", leaving);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", leaving);
    };
  }, [saveCurrentWorld, session]);

  useEffect(() => {
    persistDeviceSettings(getBrowserStorage(), deviceSettings, deviceSettingsInitialized);
    engineRef.current?.setDeviceSettings(deviceSettings);
  }, [deviceSettings, deviceSettingsInitialized]);

  useEffect(() => {
    if (!rebinding) return;
    const capture = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.code === "Escape") {
        setRebinding(null);
        return;
      }
      setDeviceSettings((current) => ({ ...current, bindings: { ...current.bindings, [rebinding]: event.code } }));
      setRebinding(null);
      showToast(`${CONTROL_LABELS[rebinding]} 已改为 ${keyLabel(event.code)}`);
    };
    window.addEventListener("keydown", capture, true);
    return () => window.removeEventListener("keydown", capture, true);
  }, [rebinding, showToast]);

  useEffect(() => () => {
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    if (subtitleTimerRef.current) window.clearTimeout(subtitleTimerRef.current);
  }, []);

  const openSession = useCallback((next: WorldSession) => {
    setSession(next);
    setSnapshot(null);
    setScreen("playing");
    setOverlay("intro");
    setSwapSource(null);
  }, []);

  const startCreatingWorld = () => {
    const nextSettings = createWorldFormSettings(worlds.length);
    setSettings(nextSettings);
    setSeedInput(String(nextSettings.seed));
    setScreen("create");
  };

  const createWorld = async () => {
    if (!webglAvailable) return;
    try {
      setLoading(true);
      const nextSettings = { ...settings, seed: seedFromText(seedInput) };
      const nextSession = await worldRepository.createWorld(nextSettings);
      setSettings(nextSettings);
      openSession(nextSession);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : "世界创建失败");
    } finally {
      setLoading(false);
    }
  };

  const continueWorld = async (id: string) => {
    try {
      setLoading(true);
      const nextSession = await worldRepository.loadWorld(id);
      if (!nextSession) throw new Error("这个世界的存档已损坏或不完整");
      openSession(nextSession);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : "世界载入失败");
    } finally {
      setLoading(false);
    }
  };

  const deleteWorld = async (world: WorldManifest) => {
    if (!window.confirm(`确定删除“${world.name}”吗？这个操作无法撤销。`)) return;
    await worldRepository.deleteWorld(world.id);
    await loadWorldList();
  };

  const leaveWorld = async () => {
    await leaveAfterSuccessfulSave(saveCurrentWorld, async () => {
      setSession(null);
      setSnapshot(null);
      setOverlay(null);
      setScreen("menu");
      await loadWorldList();
    });
  };

  const chooseQuality = (next: GraphicsQuality) => {
    setQuality(next);
    writeStorage(getBrowserStorage(), "cubefall-graphics-quality", next);
    engineRef.current?.setGraphicsPreference(next);
  };

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    writeStorage(getBrowserStorage(), "cubefall-sound", next ? "on" : "off");
    engineRef.current?.setSound(next);
  };

  const toggleReducedEffects = () => {
    const next = !deviceSettings.reducedEffects;
    setDeviceSettings((current) => ({ ...current, reducedEffects: next }));
    writeStorage(getBrowserStorage(), REDUCED_EFFECTS_KEY, next ? "on" : "off");
    showToast(next ? "已减少屏幕震动与动态效果" : "已恢复完整动态效果");
  };

  const updateDeviceSetting = <K extends keyof Omit<DeviceSettings, "bindings">>(key: K, value: DeviceSettings[K]) => {
    setDeviceSettings((current) => ({ ...current, [key]: value }));
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      showToast("当前浏览器未允许全屏显示");
    }
  };

  const exportWorld = async (world: WorldManifest) => {
    try {
      const backup = await worldRepository.exportWorld(world.id);
      const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${world.name.replace(/[\\/:*?"<>|]/g, "-")}-方界备份.cubefall.json`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("世界备份已导出");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "世界导出失败");
    }
  };

  const importWorld = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > 24 * 1024 * 1024) throw new Error("备份文件超过 24 MB，已拒绝导入");
      await worldRepository.importWorld(JSON.parse(await file.text()) as unknown);
      await loadWorldList();
      showToast("世界备份已导入为独立存档");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "世界导入失败");
    } finally {
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };

  const closeOverlayAndResume = () => {
    setOverlay(null);
    setSwapSource(null);
    engineRef.current?.resume();
  };

  const selectInventorySlot = (index: number) => {
    if (!snapshot) return;
    if (snapshot.activeContainerKey) {
      engineRef.current?.transferInventoryToChest(index);
      return;
    }
    if (index < 9 && swapSource === null) {
      engineRef.current?.selectHotbar(index);
      return;
    }
    if (swapSource === null) setSwapSource(index);
    else {
      engineRef.current?.swapSlots(swapSource, index);
      setSwapSource(null);
    }
  };

  const visibleRecipes = useMemo(() => {
    if (!snapshot) return [];
    return RECIPES.filter((recipe) => recipe.station === "hand" || recipe.station === station).map((recipe) => ({
      ...recipe,
      available: canCraft(recipe, snapshot.inventory, station, snapshot.level),
    }));
  }, [snapshot, station]);

  const selectedSlot = snapshot?.inventory[snapshot.selectedSlot];
  const bossVisible = snapshot?.boss.active || snapshot?.boss.defeated;
  const pauseMenuMode = getPauseMenuMode(engineReady, engineError);
  const hasQaBeacon = snapshot?.inventory.some((slot) => slot.id === "core_beacon") ?? false;
  const objectiveMarker = useMemo(() => {
    if (!session || !snapshot || !session.manifest.settings.structures) return null;
    const sites = getStructureSites(session.manifest.settings);
    if (snapshot.quest.step === "find_ruins") return sites.find((site) => site.kind === "ruin" && !snapshot.quest.ruinsFound.includes(site.id)) ?? null;
    if (snapshot.quest.step === "find_temple" || snapshot.quest.step === "defeat_guardian") return sites.find((site) => site.kind === "temple") ?? null;
    return null;
  }, [session, snapshot]);

  return (
    <main className={`voxel-app ${screen === "playing" ? "is-playing" : "is-menu"} ${deviceSettings.highContrast ? "high-contrast" : ""} ${combatFeedback?.kind === "hurt" ? "is-hurt" : ""}`}>
      <canvas ref={canvasRef} className="voxel-canvas" data-testid="voxel-world-canvas" aria-label="方界纪元 3D 世界" />

      {screen !== "playing" && (
        <section className="main-menu" aria-label="游戏主菜单">
          <div className="menu-backdrop" aria-hidden="true"><i/><i/><i/><i/><i/></div>
          <header className="menu-header">
            <a className="voxel-brand" href="#top" aria-label="方界纪元首页">
              <span className="brand-gem">◆</span>
              <span><strong>方界纪元</strong><small>CUBEFALL · FIRST PERSON SURVIVAL</small></span>
            </a>
            <div className="menu-header-actions">
              <button onClick={toggleSound} aria-label={soundEnabled ? "关闭音乐与音效" : "开启音乐与音效"}>{soundEnabled ? "♫" : "♩"}</button>
              <button onClick={() => setMenuModal("settings")} aria-label="设备与无障碍设置">⚙</button>
              <a href="/legacy">经典等距版 ↗</a>
            </div>
          </header>

          {screen === "menu" ? (
            <div className="menu-layout" id="top">
              <div className="menu-hero">
                <p className="menu-kicker">原创体素生存世界 · 世界种子永不重复</p>
                <h1>向下挖掘，<br/><em>向远方生存。</em></h1>
                <p className="menu-lead">在近似无限的方块世界中采集、建造、冶炼与战斗。穿过三座遗迹，唤醒远古岩心守卫，点亮属于你的信标。</p>
                <div className="menu-feature-row">
                  <span>▦ 区块世界</span><span>☀ 动态昼夜</span><span>⚔ 动作战斗</span><span>⌂ 本地多存档</span>
                </div>
                {!webglAvailable && (
                  <div className="webgl-warning" role="alert">当前浏览器无法启动 WebGL2。你仍可进入<a href="/legacy">经典等距版</a>继续游玩。</div>
                )}
                {storageError && <div className="storage-warning" role="alert">{storageError}</div>}
              </div>

              <div className="world-panel glass-panel">
                <div className="world-panel-title"><span>我的世界</span><small>{worlds.length} 个本地存档</small></div>
                {loading ? <div className="world-loading">正在唤醒世界…</div> : worlds.length ? (
                  <div className="world-list">
                    {worlds.map((world, index) => (
                      <article className="world-card" key={world.id}>
                        <div className={`world-thumb terrain-${world.settings.terrainPreset}`}><span>{index + 1}</span></div>
                        <div className="world-copy">
                          <strong>{world.name}</strong>
                          <small>种子 {world.seed} · {world.settings.difficulty === "hard" ? "困难" : world.settings.difficulty === "peaceful" ? "和平" : "普通"}</small>
                          <time>{new Date(world.lastPlayedAt).toLocaleDateString("zh-CN")}</time>
                        </div>
                        <button className="world-play" onClick={() => void continueWorld(world.id)}>继续</button>
                        <button className="world-backup" onClick={() => void exportWorld(world)} aria-label={`导出 ${world.name} 备份`}>⇩</button>
                        <button className="world-delete" onClick={() => void deleteWorld(world)} aria-label={`删除 ${world.name}`}>×</button>
                      </article>
                    ))}
                  </div>
                ) : <div className="empty-world"><span>◇</span><strong>还没有 3D 世界</strong><small>创建你的第一片大陆</small></div>}
                <button className="gold-button" disabled={!webglAvailable || loading} onClick={startCreatingWorld}>＋ 创建新世界</button>
                <button className="import-world-button" onClick={() => importInputRef.current?.click()}>⇧ 导入世界备份</button>
                <input ref={importInputRef} type="file" hidden accept=".json,.cubefall" onChange={(event) => void importWorld(event.target.files?.[0])}/>
                <a className="legacy-button" href="/legacy">游玩经典等距版 <span>保留 V2–V5 存档</span></a>
              </div>
            </div>
          ) : (
            <WorldCreateForm
              settings={settings}
              setSettings={setSettings}
              seedInput={seedInput}
              setSeedInput={setSeedInput}
              quality={quality}
              chooseQuality={chooseQuality}
              loading={loading}
              onCancel={() => setScreen("menu")}
              onCreate={() => void createWorld()}
            />
          )}

          <footer className="menu-footer"><button onClick={() => setMenuModal("about")}>隐私、许可与版本</button><span>单人本地存档 · 无需账号</span><span>键鼠 / 手柄 · 可重绑定</span></footer>
        </section>
      )}

      {screen !== "playing" && menuModal && (
        <div className="game-overlay soft-game-overlay menu-modal-shell">
          <div className="release-modal glass-panel">
            <button className="overlay-close" onClick={() => setMenuModal(null)} aria-label="关闭">×</button>
            {menuModal === "settings" ? (
              <SettingsPanel settings={deviceSettings} quality={quality} rebinding={rebinding} onQuality={chooseQuality} onChange={updateDeviceSetting} onRebind={setRebinding} onFullscreen={() => void toggleFullscreen()} />
            ) : (
              <><p className="menu-kicker">EARLY ACCESS · V1.1</p><h2>关于《方界纪元》</h2><p>这是原创的本地单人方块生存游戏。世界、角色与设置保存在当前设备；不会上传账号、位置或游戏行为。删除浏览器站点数据会移除存档，请定期导出备份。</p><div className="release-notes"><span>第三方组件</span><b>Three.js 0.185.1 · React 19 · MIT 许可</b><span>兼容范围</span><b>桌面 Chromium / WebGL2</b><span>经典存档</span><b>V2–V5 原键名保持不变</b></div><a href="/PRIVACY.md" target="_blank" rel="noreferrer">查看隐私说明</a></>
            )}
          </div>
        </div>
      )}

      {screen === "playing" && session && (
        <>
          <div className="game-hud" aria-live="polite">
            <div className="hud-top-left glass-panel">
              <div className="hud-world-name"><span>◆</span><strong>{session.manifest.name}</strong><small>#{session.manifest.seed}</small></div>
              <VitalBar label="生命" icon="♥" value={snapshot?.health ?? 20} max={20} color="#db6557" />
              <VitalBar label="饥饿" icon="◆" value={snapshot?.hunger ?? 20} max={20} color="#d9a743" />
              <VitalBar label="耐力" icon="››" value={snapshot?.stamina ?? 100} max={100} color="#5db5a9" />
              {(snapshot?.armorDurability ?? 0) > 0 && <VitalBar label="护甲" icon="♜" value={snapshot?.armorDurability ?? 0} max={180} color="#9cb7bd" />}
              <div className="level-line"><span>等级 {snapshot?.level ?? 1}</span><b>{snapshot?.xp ?? 0} XP</b></div>
            </div>

            <div className="hud-status glass-panel">
              <span>{snapshot ? timeLabel(snapshot.elapsed, session.manifest.settings.dayLengthMinutes) : "清晨"}</span>
              <span>{snapshot?.biome ?? "生成中"}</span>
              <span>{snapshot ? weatherLabel(snapshot.weather) : "晴朗"}</span>
              <span>{snapshot?.quality ? `${QUALITY_LABELS[snapshot.quality]}画质 · ${snapshot.fps} FPS` : "载入区块"}</span>
            </div>

            <aside className="quest-hud glass-panel">
              <div><span>远行目标</span><small>{snapshot?.quest.step === "complete" ? "旅程完成" : `${snapshot?.quest.ruinsFound.length ?? 0}/3 遗迹`}</small></div>
              <strong>{snapshot ? QUEST_LABELS[snapshot.quest.step] : "世界正在生成"}</strong>
              <p>{objectiveMarker ? `目标坐标 X ${objectiveMarker.x} · Z ${objectiveMarker.z}` : snapshot?.quest.step === "find_ruins" ? "远古石柱会在地平线上留下金色火光。" : snapshot?.quest.step === "find_temple" ? "岩心钥匙正在指向远方的地下神殿。" : "跟随目标逐步解锁这片世界。"}</p>
              <div className="coordinate-line">X {snapshot?.coordinates.x ?? 0} · Y {snapshot?.coordinates.y ?? 0} · Z {snapshot?.coordinates.z ?? 0}</div>
            </aside>

            {bossVisible && snapshot && (
              <div className="boss-bar" data-testid="boss-bar">
                <span>远古岩心守卫</span>
                <div><i style={{ width: `${snapshot.boss.maxHealth ? snapshot.boss.health / snapshot.boss.maxHealth * 100 : 0}%` }}/></div>
                <small>{snapshot.boss.defeated ? "已击败" : `阶段 ${snapshot.boss.phase}`}</small>
              </div>
            )}

            <div className={`crosshair-3d ${combatFeedback?.kind === "hit" ? "hit" : ""}`} aria-hidden="true"><i/><i/></div>
            {combatFeedback?.kind === "hit" && <div className="damage-number" aria-hidden="true">−{combatFeedback.value}</div>}
            {combatFeedback?.kind === "hurt" && <div className="hurt-vignette" aria-hidden="true"/>}
            {snapshot && snapshot.miningProgress > 0 && <div className="mining-ring" style={{ "--progress": `${snapshot.miningProgress * 360}deg` } as React.CSSProperties}/>} 

            <div className="hotbar-3d glass-panel" aria-label="快捷栏">
              {(snapshot?.inventory.slice(0, 9) ?? Array.from({ length: 9 }, () => null)).map((slot, index) => (
                <button
                  key={index}
                  className={snapshot?.selectedSlot === index ? "selected" : ""}
                  onClick={() => engineRef.current?.selectHotbar(index)}
                  aria-label={`选择快捷栏 ${index + 1}${slot?.id ? `：${ITEM_DEFINITIONS[slot.id].name}` : ""}`}
                >
                  <kbd>{index + 1}</kbd>
                  <ItemGlyph id={slot?.id ?? null}/>
                  {slot?.count ? <b>{slot.count}</b> : null}
                  {slot?.durability !== undefined && slot.id && <i style={{ width: `${slot.durability / (ITEM_DEFINITIONS[slot.id].maxDurability ?? 1) * 100}%` }}/>} 
                </button>
              ))}
            </div>
            <div className="selected-item-label">{snapshot?.selectedName ?? "空手"}{snapshot?.selectedCount ? ` ×${snapshot.selectedCount}` : ""}</div>
            {snapshot && snapshot.loadingChunks > 0 && <div className="chunk-loader">生成区块 {snapshot.loadingChunks}</div>}
            {subtitle && deviceSettings.subtitles && <div className="game-subtitle">〔 {subtitle} 〕</div>}
          </div>

          <div className="mobile-desktop-notice">新版 3D 世界建议使用电脑键鼠游玩<br/><a href="/legacy">前往支持触控的经典版</a></div>

          {overlay === "intro" && (
            <div className="game-overlay intro-overlay">
              <div className="intro-card glass-panel">
                <p className="menu-kicker">WORLD READY · #{session.manifest.seed}</p>
                <div className="intro-emblem">◆<i>✦</i></div>
                <h2>{session.manifest.name}</h2>
                <p>点击进入世界后，鼠标将控制视角。按 Esc 可随时暂停并释放鼠标。</p>
                <div className="control-grid">
                  <span><kbd>WASD</kbd><b>移动</b></span><span><kbd>SPACE</kbd><b>跳跃</b></span>
                  <span><kbd>SHIFT</kbd><b>奔跑</b></span><span><kbd>CTRL</kbd><b>闪避</b></span>
                  <span><kbd>左键</kbd><b>采集 / 攻击</b></span><span><kbd>右键</kbd><b>放置 / 使用</b></span>
                  <span><kbd>E</kbd><b>交互</b></span><span><kbd>C / I</kbd><b>合成 / 背包</b></span>
                </div>
                <button className="gold-button" disabled={!engineReady} onClick={() => { setOverlay(null); engineRef.current?.enterPointerLock(); }}>{engineReady ? "进入世界" : "正在生成出生地区…"}</button>
                {qaEnabled && engineReady && <button className="qa-fixture-button" onClick={() => { engineRef.current?.prepareQaBossFixture(); engineRef.current?.enterQaKeyboardMode(); setOverlay(null); }}>测试环境：准备首领战并启用键盘模式</button>}
              </div>
            </div>
          )}

          {qaEnabled && snapshot?.boss.defeated && (
            <div className="qa-fixture-panel glass-panel">
              <strong>测试档：首领已击败</strong>
              <button onClick={() => hasQaBeacon ? engineRef.current?.placeQaBeaconFixture() : engineRef.current?.craftQaBeaconFixture()}>{hasQaBeacon ? "放置岩心信标" : "制作岩心信标"}</button>
            </div>
          )}

          {(overlay === "inventory" || overlay === "craft") && snapshot && (
            <div className="game-overlay soft-game-overlay">
              <div className="inventory-card glass-panel">
                <button className="overlay-close" onClick={closeOverlayAndResume} aria-label="关闭面板">×</button>
                <div className="inventory-tabs">
                  <button className={overlay === "inventory" ? "active" : ""} onClick={() => setOverlay("inventory")}>背包</button>
                  <button className={overlay === "craft" ? "active" : ""} onClick={() => { setStation("hand"); setOverlay("craft"); }}>合成</button>
                </div>
                {overlay === "inventory" ? (
                  <>
                    <div className="inventory-heading"><div><span>行囊</span><small>先点一个物品格，再点目标格交换</small></div><b>{snapshot.inventory.filter((slot) => slot.id).length}/36</b></div>
                    <div className="inventory-grid">
                      {snapshot.inventory.map((slot, index) => (
                        <button key={index} className={`${index < 9 ? "hot-slot" : ""} ${swapSource === index ? "swap-source" : ""}`} onClick={() => selectInventorySlot(index)} aria-label={slot.id ? ITEM_DEFINITIONS[slot.id].name : `空物品格 ${index + 1}`}>
                          {index < 9 && <kbd>{index + 1}</kbd>}
                          <ItemGlyph id={slot.id}/>
                          {slot.count > 0 && <b>{slot.count}</b>}
                          {slot.durability !== undefined && slot.id && <i style={{ width: `${slot.durability / (ITEM_DEFINITIONS[slot.id].maxDurability ?? 1) * 100}%` }}/>} 
                        </button>
                      ))}
                    </div>
                    {snapshot.activeContainer && (
                      <>
                        <div className="inventory-heading chest-heading"><div><span>储物箱</span><small>点击物品可移回背包</small></div><b>{snapshot.activeContainer.filter((slot) => slot.id).length}/18</b></div>
                        <div className="inventory-grid chest-grid">
                          {snapshot.activeContainer.map((slot, index) => (
                            <button key={index} onClick={() => engineRef.current?.transferChestToInventory(index)} aria-label={slot.id ? `取出 ${ITEM_DEFINITIONS[slot.id].name}` : `空箱格 ${index + 1}`}>
                              <ItemGlyph id={slot.id}/>{slot.count > 0 && <b>{slot.count}</b>}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                    <div className="inventory-details"><strong>{selectedSlot?.id ? ITEM_DEFINITIONS[selectedSlot.id].name : "空手"}</strong><span>采集 {snapshot.mined} · 放置 {snapshot.placed} · 击败 {snapshot.kills}</span></div>
                  </>
                ) : (
                  <CraftPanel recipes={visibleRecipes} station={station} onCraft={(id) => engineRef.current?.craftRecipe(id, station)} />
                )}
              </div>
            </div>
          )}

          {overlay === "pause" && (
            <div className="game-overlay soft-game-overlay">
              <div className="pause-card-3d glass-panel">
                {pauseMenuMode === "startup_failed" ? (
                  <>
                    <p className="menu-kicker">STARTUP INTERRUPTED</p><h2>3D 世界未能启动</h2>
                    <p>{engineError || "渲染引擎尚未准备完成，请返回主菜单后重试。"}</p>
                    <button className="gold-button" onClick={() => void leaveWorld()}>返回主菜单</button>
                  </>
                ) : (
                  <>
                    <p className="menu-kicker">WORLD PAUSED</p><h2>篝火旁休息片刻</h2>
                    <button className="gold-button" onClick={closeOverlayAndResume}>返回世界</button>
                    <button onClick={() => void saveCurrentWorld()}>保存世界</button>
                    <div className="pause-settings">
                      <span>画质</span>
                      <div>{(["auto", "low", "medium", "high"] as GraphicsQuality[]).map((item) => <button key={item} className={quality === item ? "active" : ""} onClick={() => chooseQuality(item)}>{QUALITY_LABELS[item]}</button>)}</div>
                    </div>
                    <button onClick={toggleSound}>{soundEnabled ? "关闭音乐与音效" : "开启音乐与音效"}</button>
                    <button onClick={toggleReducedEffects}>{deviceSettings.reducedEffects ? "恢复完整动态效果" : "减少屏幕震动"}</button>
                    <button onClick={() => setOverlay("guide")}>生存指南、图鉴与成就</button>
                    <button onClick={() => setOverlay("settings")}>完整设备与无障碍设置</button>
                    <button onClick={() => void toggleFullscreen()}>切换全屏</button>
                    <small className="runtime-diagnostics">已载入 {snapshot?.loadedChunks ?? 0} 区块 · 活跃生物 {snapshot?.activeMobs ?? 0} · {snapshot?.fps ?? 0} FPS</small>
                    <button className="danger-line" onClick={() => void leaveWorld()}>保存并返回主菜单</button>
                  </>
                )}
              </div>
            </div>
          )}

          {overlay === "guide" && snapshot && (
            <div className="game-overlay soft-game-overlay">
              <div className="guide-card glass-panel">
                <button className="overlay-close" onClick={() => setOverlay("pause")} aria-label="返回暂停菜单">×</button>
                <p className="menu-kicker">FIELD MANUAL</p><h2>方界生存手册</h2>
                <div className="guide-grid">
                  <section><h3>开局路线</h3><ol><li>采集原木，制作并放置工作台。</li><li>制作石镐，下探洞穴寻找铁矿。</li><li>熔炼铁锭，准备护甲、铁剑和远行口粮。</li><li>探索三种遗迹，拼合岩心钥匙。</li></ol></section>
                  <section><h3>生物图鉴</h3><p><b>林地野猪</b>：受惊或夜间冲撞，掉落生肉。</p><p><b>沼泽软团</b>：缓慢近身，掉落煤晶。</p><p><b>岩甲虫</b>：高地重甲生物，抗击退、伤害高。</p><p><b>霜牙兽</b>：雪峰高速猎手，昼夜都具威胁。</p></section>
                  <section><h3>战斗提示</h3><p>轻击消耗 10 耐力；定向闪避消耗 30 耐力并提供 0.22 秒无敌。锻铁护甲降低 35% 伤害，但会逐次损耗。</p><p>手柄：左摇杆移动，右摇杆视角，A 跳跃、B 闪避、X 交互、LT 使用、RT 攻击。</p></section>
                  <section><h3>成就 {snapshot.achievements.length}/{ACHIEVEMENTS.length}</h3><div className="achievement-list">{ACHIEVEMENTS.map(([id, name, detail]) => <div key={id} className={snapshot.achievements.includes(id) ? "unlocked" : "locked"}><i>{snapshot.achievements.includes(id) ? "◆" : "◇"}</i><span><b>{name}</b><small>{detail}</small></span></div>)}</div></section>
                </div>
              </div>
            </div>
          )}

          {overlay === "settings" && (
            <div className="game-overlay soft-game-overlay">
              <div className="settings-card glass-panel">
                <button className="overlay-close" onClick={() => setOverlay("pause")} aria-label="返回暂停菜单">×</button>
                <SettingsPanel settings={deviceSettings} quality={quality} rebinding={rebinding} onQuality={chooseQuality} onChange={updateDeviceSetting} onRebind={setRebinding} onFullscreen={() => void toggleFullscreen()} />
              </div>
            </div>
          )}

          {overlay === "death" && (
            <div className="game-overlay death-overlay-3d">
              <div className="death-card-3d glass-panel"><span>◇</span><h2>你倒在了方界之中</h2><p>工具、装备和任务物品会保留，25% 的普通材料遗落在旅途中。</p><button className="gold-button" onClick={() => { setOverlay(null); engineRef.current?.respawn(); }}>在重生点醒来</button><button onClick={() => void leaveWorld()}>保存并返回主菜单</button></div>
            </div>
          )}
        </>
      )}

      <div className={`game-toast ${toast ? "show" : ""}`} role="status">{toast}</div>
    </main>
  );
}

function VitalBar({ label, icon, value, max, color }: { label: string; icon: string; value: number; max: number; color: string }) {
  return <div className="vital-bar"><span>{icon}</span><div><small>{label}</small><i><b style={{ width: `${Math.max(0, Math.min(100, value / max * 100))}%`, background: color }}/></i></div><em>{Math.round(value)}</em></div>;
}

function ItemGlyph({ id }: { id: keyof typeof ITEM_DEFINITIONS | null }) {
  return <span className={`item-glyph ${id ? `item-${id}` : "item-empty"}`} aria-hidden="true">{id ? ITEM_DEFINITIONS[id].icon : ""}</span>;
}

function CraftPanel({ recipes, station, onCraft }: { recipes: Array<Recipe & { available: boolean }>; station: Recipe["station"]; onCraft: (id: string) => void }) {
  return (
    <div className="craft-panel-3d">
      <div className="inventory-heading"><div><span>{STATION_LABELS[station]}</span><small>靠近对应设施并按 E 可解锁专用配方</small></div><b>{recipes.filter((recipe) => recipe.available).length} 可制作</b></div>
      <div className="recipe-list-3d">
        {recipes.map((recipe) => (
          <button key={recipe.id} disabled={!recipe.available} onClick={() => onCraft(recipe.id)}>
            <i><ItemGlyph id={recipe.output.id}/></i><span><strong>{recipe.name}</strong><small>{Object.entries(recipe.inputs).map(([id, count]) => `${ITEM_DEFINITIONS[id as keyof typeof ITEM_DEFINITIONS].name} ×${count}`).join(" · ")}</small></span><em>{recipe.available ? "制作" : recipe.level ? `需要等级 ${recipe.level}` : "材料不足"}</em>
          </button>
        ))}
      </div>
    </div>
  );
}

function SettingsPanel({ settings, quality, rebinding, onQuality, onChange, onRebind, onFullscreen }: {
  settings: DeviceSettings;
  quality: GraphicsQuality;
  rebinding: ControlAction | null;
  onQuality: (quality: GraphicsQuality) => void;
  onChange: <K extends keyof Omit<DeviceSettings, "bindings">>(key: K, value: DeviceSettings[K]) => void;
  onRebind: (action: ControlAction | null) => void;
  onFullscreen: () => void;
}) {
  return (
    <div className="settings-panel-full">
      <p className="menu-kicker">DEVICE & ACCESSIBILITY</p><h2>设备与无障碍</h2>
      <div className="settings-columns">
        <section><h3>画面与视角</h3>
          <div className="quality-options compact">{(["auto", "low", "medium", "high"] as GraphicsQuality[]).map((item) => <button type="button" key={item} className={quality === item ? "active" : ""} onClick={() => onQuality(item)}>{QUALITY_LABELS[item]}</button>)}</div>
          <RangeSetting label="视野范围" value={settings.fov} min={60} max={100} step={1} suffix="°" onChange={(value) => onChange("fov", value)} />
          <RangeSetting label="鼠标灵敏度" value={settings.mouseSensitivity} min={0.3} max={1.8} step={0.1} suffix="×" onChange={(value) => onChange("mouseSensitivity", value)} />
          <label className="toggle-line"><span><b>高对比度界面</b><small>加强文字、准星与状态条边界</small></span><input type="checkbox" checked={settings.highContrast} onChange={(event) => onChange("highContrast", event.target.checked)}/></label>
          <label className="toggle-line"><span><b>减少动态效果</b><small>降低震动、粒子与突发闪烁</small></span><input type="checkbox" checked={settings.reducedEffects} onChange={(event) => onChange("reducedEffects", event.target.checked)}/></label>
          <button className="fullscreen-setting" onClick={onFullscreen}>切换全屏显示</button>
        </section>
        <section><h3>声音与字幕</h3>
          <RangeSetting label="总音量" value={settings.masterVolume} min={0} max={1} step={0.05} suffix="×" onChange={(value) => onChange("masterVolume", value)} />
          <RangeSetting label="音乐" value={settings.musicVolume} min={0} max={1} step={0.05} suffix="×" onChange={(value) => onChange("musicVolume", value)} />
          <RangeSetting label="效果音" value={settings.effectsVolume} min={0} max={1} step={0.05} suffix="×" onChange={(value) => onChange("effectsVolume", value)} />
          <label className="toggle-line"><span><b>环境与战斗字幕</b><small>显示雷鸣、采集、命中与受伤提示</small></span><input type="checkbox" checked={settings.subtitles} onChange={(event) => onChange("subtitles", event.target.checked)}/></label>
        </section>
      </div>
      <section className="binding-section"><h3>按键绑定</h3><div className="binding-grid">{(Object.keys(CONTROL_LABELS) as ControlAction[]).map((action) => <button key={action} className={rebinding === action ? "listening" : ""} onClick={() => onRebind(rebinding === action ? null : action)}><span>{CONTROL_LABELS[action]}</span><kbd>{rebinding === action ? "请按新按键…" : keyLabel(settings.bindings[action])}</kbd></button>)}</div><small>选择一项后按下新按键；按 Esc 取消。数字键 1–9 固定用于快捷栏。</small></section>
    </div>
  );
}

function WorldCreateForm({ settings, setSettings, seedInput, setSeedInput, quality, chooseQuality, loading, onCancel, onCreate }: {
  settings: WorldSettings;
  setSettings: React.Dispatch<React.SetStateAction<WorldSettings>>;
  seedInput: string;
  setSeedInput: (value: string) => void;
  quality: GraphicsQuality;
  chooseQuality: (quality: GraphicsQuality) => void;
  loading: boolean;
  onCancel: () => void;
  onCreate: () => void;
}) {
  const update = <K extends keyof WorldSettings>(key: K, value: WorldSettings[K]) => setSettings((current) => ({ ...current, [key]: value }));
  return (
    <div className="create-world-shell">
      <button className="back-button" onClick={onCancel}>← 返回世界列表</button>
      <div className="create-heading"><p className="menu-kicker">WORLD GENERATOR</p><h1>塑造一片新大陆</h1><p>种子和地形参数创建后将锁定，世界中的每次采集与建造都会单独保存。</p></div>
      <div className="create-grid">
        <section className="create-section glass-panel">
          <h2>世界身份</h2>
          <label><span>世界名称</span><input value={settings.name} maxLength={24} onChange={(event) => update("name", event.target.value)} /></label>
          <label><span>世界种子</span><input value={seedInput} placeholder="留空随机生成" onChange={(event) => setSeedInput(event.target.value)} /><small>可输入数字或文字，相同参数会生成相同大陆。</small></label>
          <fieldset><legend>难度</legend><div className="segmented">{(["peaceful", "normal", "hard"] as const).map((item) => <button type="button" key={item} className={settings.difficulty === item ? "active" : ""} onClick={() => update("difficulty", item)}>{item === "peaceful" ? "和平" : item === "hard" ? "困难" : "普通"}</button>)}</div></fieldset>
          <fieldset><legend>地形预设</legend><div className="terrain-options">{(["balanced", "islands", "highlands"] as const).map((item) => <button type="button" key={item} className={settings.terrainPreset === item ? "active" : ""} onClick={() => update("terrainPreset", item)}><i className={`terrain-icon terrain-${item}`}/><strong>{item === "balanced" ? "平衡大陆" : item === "islands" ? "群岛海岸" : "险峻高地"}</strong></button>)}</div></fieldset>
        </section>
        <section className="create-section glass-panel advanced-section">
          <h2>完整沙盒参数</h2>
          <RangeSetting label="生物群系尺度" value={settings.biomeScale} min={0.5} max={2} step={0.1} suffix="×" onChange={(value) => update("biomeScale", value)} />
          <RangeSetting label="海平面" value={settings.seaLevel} min={12} max={24} step={1} onChange={(value) => update("seaLevel", value)} />
          <RangeSetting label="山地强度" value={settings.mountainStrength} min={0.5} max={1.5} step={0.1} suffix="×" onChange={(value) => update("mountainStrength", value)} />
          <RangeSetting label="洞穴密度" value={settings.caveDensity} min={0} max={2} step={0.1} suffix="×" onChange={(value) => update("caveDensity", value)} />
          <RangeSetting label="资源丰度" value={settings.resourceAbundance} min={0.5} max={2} step={0.1} suffix="×" onChange={(value) => update("resourceAbundance", value)} />
          <RangeSetting label="生物密度" value={settings.mobDensity} min={0} max={2} step={0.1} suffix="×" onChange={(value) => update("mobDensity", value)} />
          <RangeSetting label="天气频率" value={settings.weatherFrequency} min={0} max={2} step={0.1} suffix="×" onChange={(value) => update("weatherFrequency", value)} />
          <RangeSetting label="昼夜长度" value={settings.dayLengthMinutes} min={10} max={60} step={5} suffix=" 分钟" onChange={(value) => update("dayLengthMinutes", value)} />
          <label className="toggle-line"><span><b>远古遗迹与首领</b><small>关闭后世界作为纯自由沙盒运行</small></span><input type="checkbox" checked={settings.structures} onChange={(event) => update("structures", event.target.checked)} /></label>
        </section>
        <section className="create-section glass-panel launch-section">
          <h2>设备画质</h2>
          <div className="quality-options">{(["auto", "low", "medium", "high"] as GraphicsQuality[]).map((item) => <button type="button" key={item} className={quality === item ? "active" : ""} onClick={() => chooseQuality(item)}><strong>{QUALITY_LABELS[item]}</strong><small>{item === "auto" ? "按帧率自动降档" : item === "low" ? "3 区块视距" : item === "medium" ? "5 区块视距" : "7 区块视距"}</small></button>)}</div>
          <div className="world-summary"><span>种子</span><b>{seedInput || "随机"}</b><span>模式</span><b>{settings.structures ? "生存终局" : "自由沙盒"}</b><span>昼夜</span><b>{settings.dayLengthMinutes} 分钟</b></div>
          <button className="gold-button" disabled={loading || !settings.name.trim()} onClick={onCreate}>{loading ? "正在塑造大陆…" : "生成并进入世界"}</button>
        </section>
      </div>
    </div>
  );
}

function RangeSetting({ label, value, min, max, step, suffix = "", onChange }: { label: string; value: number; min: number; max: number; step: number; suffix?: string; onChange: (value: number) => void }) {
  return <label className="range-setting"><span><b>{label}</b><em>{Number.isInteger(value) ? value : value.toFixed(1)}{suffix}</em></span><input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))}/></label>;
}
