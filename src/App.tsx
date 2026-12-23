import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Hammer,
  Users,
  Compass,
  Map,
  Volume2,
  VolumeX,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { BUNKERS, getBunkerById, getExpeditionById } from './data/bunkers';
import {
  ActiveCrisis,
  CrisisTarget,
  FloatingText,
  GameState,
  ResourceKey,
  Resources,
} from './types/game';
import {
  DAY_DURATION_SEC,
  addResources,
  canAfford,
  checkBunkerUnlock,
  createInitialState,
  formatNum,
  getBunkerDefense,
  getNextMissionHint,
  getStationCost,
  getStationMaxBuffer,
  getStationYieldPerSec,
  getTimeOfDayLabel,
  getTotalRatesPerSec,
  loadSavedState,
  saveGameState,
  spendResources,
} from './engine/gameLogic';
import { sound } from './audio/sound';
import { BunkerStage } from './components/BunkerStage';
import { ActiveTab, GameDrawer } from './components/Drawers';

const RES_META: Record<ResourceKey, { emoji: string; color: string }> = {
  food: { emoji: '🥫', color: '#fbbf24' },
  water: { emoji: '💧', color: '#38bdf8' },
  power: { emoji: '⚡', color: '#fde047' },
  scrap: { emoji: '🔩', color: '#fb923c' },
};

export function App() {
  const initialLoad = useMemo(() => loadSavedState(), []);
  const [state, setState] = useState<GameState>(initialLoad.state);
  const [offlineBanner, setOfflineBanner] = useState<Resources | null>(
    initialLoad.offlineGain || null
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>('none');
  const [selectedStationId, setSelectedStationId] = useState<string | null>(null);
  const [muted, setMuted] = useState<boolean>(() => sound.isMuted());
  const [crisis, setCrisis] = useState<ActiveCrisis | null>(null);
  const [crisisResult, setCrisisResult] = useState<{
    won: boolean;
    title: string;
    reward?: Resources;
    bunkerName: string;
  } | null>(null);
  const [floatingTexts, setFloatingTexts] = useState<FloatingText[]>([]);
  const [burstTrigger, setBurstTrigger] = useState<{
    x: number;
    y: number;
    color: string;
    nonce: number;
  } | null>(null);
  const [tracerTrigger, setTracerTrigger] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    color: string;
    nonce: number;
  } | null>(null);
  const [screenShakeNonce, setScreenShakeNonce] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const crisisRef = useRef(crisis);
  crisisRef.current = crisis;

  const activeBunker = useMemo(() => getBunkerById(state.activeBunkerId), [state.activeBunkerId]);
  const activeProgress = state.bunkers[activeBunker.id];
  const rates = useMemo(() => getTotalRatesPerSec(state), [state]);
  const tod = useMemo(() => getTimeOfDayLabel(state.dayProgress), [state.dayProgress]);
  const missionHint = useMemo(() => getNextMissionHint(state), [state]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(id);
  }, [toast]);

  const spawnFloat = useCallback((x: number, y: number, text: string, color: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setFloatingTexts((prev) => [...prev.slice(-14), { id, x, y, text, color, createdAt: Date.now() }]);
    window.setTimeout(() => {
      setFloatingTexts((prev) => prev.filter((f) => f.id !== id));
    }, 950);
  }, []);

  const triggerBurst = useCallback((x: number, y: number, color: string) => {
    setBurstTrigger({ x, y, color, nonce: Date.now() + Math.random() });
  }, []);

  // Unlock Web Audio on first user touch
  useEffect(() => {
    const unlock = () => sound.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  // Persist save cleanly every 3 seconds + on unload
  useEffect(() => {
    const timer = window.setInterval(() => {
      saveGameState(stateRef.current);
    }, 3000);
    const onHide = () => saveGameState(stateRef.current);
    window.addEventListener('beforeunload', onHide);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('beforeunload', onHide);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);

  const startCrisisForActiveBunker = useCallback(() => {
    if (crisisRef.current) return;
    const b = getBunkerById(stateRef.current.activeBunkerId);
    sound.alarm();
    setActiveTab('none');
    setSelectedStationId(null);
    setCrisisResult(null);
    setCrisis({
      bunkerId: b.id,
      config: b.crisis,
      startedAt: Date.now(),
      timeLeftSec: b.crisis.durationSec,
      hull: 100,
      cleared: 0,
      targets: [],
      nextSpawnAt: Date.now() + 350,
    });
    setState((prev) => ({ ...prev, threatMeter: 0 }));
  }, []);

  // Main Simulation Tick (250ms)
  useEffect(() => {
    const interval = window.setInterval(() => {
      const now = Date.now();
      let shouldAutoTriggerCrisis = false;

      setState((prev) => {
        const dtSec = Math.min(2, Math.max(0.05, (now - prev.lastTickAt) / 1000));
        const b = getBunkerById(prev.activeBunkerId);
        const bp = prev.bunkers[b.id];
        if (!bp) return { ...prev, lastTickAt: now };

        // Day cycle
        let dayProgress = prev.dayProgress + dtSec / DAY_DURATION_SEC;
        let day = prev.day;
        if (dayProgress >= 1) {
          dayProgress -= 1;
          day += 1;
        }

        // Station production: 25% auto-streamed to HUD, 75% into juicy tappable orbs!
        let nextResources = { ...prev.resources };
        const nextBuffers = { ...bp.buffers };

        for (const st of b.stations) {
          const lv = bp.stationLevels[st.id] || 0;
          if (lv <= 0 || !st.yieldResource) continue;
          const yps = getStationYieldPerSec(prev, b.id, st);
          const produced = yps * dtSec;
          const maxBuf = getStationMaxBuffer(st, lv);
          const autoShare = produced * 0.25;
          const orbShare = produced * 0.75;

          nextResources[st.yieldResource] += autoShare;
          nextBuffers[st.id] = Math.min(maxBuf, (nextBuffers[st.id] || 0) + orbShare);
        }

        // Passive convoy from other unlocked bunkers
        for (const other of BUNKERS) {
          if (other.id !== b.id && prev.bunkers[other.id]?.unlocked) {
            for (const k of ['food', 'water', 'power', 'scrap'] as ResourceKey[]) {
              const rate = (other.passiveConvoy[k] || 0) / 30;
              if (rate > 0) nextResources[k] += rate * dtSec;
            }
          }
        }

        // Update survivor energy (resting regens, working slowly uses energy)
        const nextSurvivors = prev.survivors.map((s) => {
          if (s.onExpeditionId) return s;
          if (s.assignedStationId) {
            return { ...s, energy: Math.max(12, s.energy - 0.24 * dtSec) };
          }
          return { ...s, energy: Math.min(100, s.energy + 2.6 * dtSec) };
        });

        // Expedition progress & radio dilemma trigger
        let nextExp = prev.activeExpedition;
        if (nextExp && !nextExp.completed) {
          const totalMs = Math.max(1000, nextExp.endsAt - nextExp.startedAt);
          const ratio = (now - nextExp.startedAt) / totalMs;
          if (!nextExp.dilemmaTriggered && ratio >= 0.42) {
            nextExp = { ...nextExp, dilemmaTriggered: true };
          }
          if (now >= nextExp.endsAt) {
            const tpl = getExpeditionById(nextExp.templateId);
            const choice =
              nextExp.chosenIndex !== null ? tpl.dilemma.choices[nextExp.chosenIndex] : null;
            const mult = choice ? choice.rewardMult : 1.0;
            const pendingReward: Resources = {
              food: Math.round((tpl.baseReward.food || 0) * mult + (choice?.bonusFood || 0)),
              water: Math.round((tpl.baseReward.water || 0) * mult + (choice?.bonusWater || 0)),
              power: Math.round((tpl.baseReward.power || 0) * mult),
              scrap: Math.round((tpl.baseReward.scrap || 0) * mult + (choice?.bonusScrap || 0)),
            };
            nextExp = {
              ...nextExp,
              completed: true,
              pendingReward,
              outcomeSummary:
                choice?.outcomeText ||
                'Scout made it back through the hatch safely with a full pack.',
            };
          }
        }

        // Threat meter builds smoothly once player has at least 3 stations built
        const builtCount = b.stations.filter((st) => (bp.stationLevels[st.id] || 0) > 0).length;
        let nextThreat = prev.threatMeter;
        if (!crisisRef.current && builtCount >= 3) {
          nextThreat = Math.min(100, prev.threatMeter + 0.85 * dtSec);
          if (nextThreat >= 100) {
            shouldAutoTriggerCrisis = true;
          }
        }

        return {
          ...prev,
          lastTickAt: now,
          day,
          dayProgress,
          resources: nextResources,
          threatMeter: nextThreat,
          survivors: nextSurvivors,
          activeExpedition: nextExp,
          bunkers: {
            ...prev.bunkers,
            [b.id]: {
              ...bp,
              buffers: nextBuffers,
            },
          },
        };
      });

      if (shouldAutoTriggerCrisis) {
        startCrisisForActiveBunker();
      }
    }, 250);

    return () => window.clearInterval(interval);
  }, [startCrisisForActiveBunker]);

  // Active Crisis 100ms Combat Loop
  useEffect(() => {
    if (!crisis) return;

    const timer = window.setInterval(() => {
      const now = Date.now();
      let finished: { won: boolean; bunkerId: string; reward?: Resources; title: string } | null =
        null;

      setCrisis((prev) => {
        if (!prev) return null;
        const dt = 0.1;
        const timeLeftSec = Math.max(0, prev.timeLeftSec - dt);
        let hull = prev.hull;
        let targets: CrisisTarget[] = [];
        let tookHit = false;

        // Tick existing targets
        for (const t of prev.targets) {
          const age = now - t.bornAt;
          if (age >= t.ttlMs) {
            // Target breached!
            hull = Math.max(0, hull - 12);
            tookHit = true;
          } else {
            targets.push({ ...t, hitFlash: Math.max(0, t.hitFlash - 1) });
          }
        }

        if (tookHit) {
          sound.damage();
          setScreenShakeNonce(Date.now());
        }

        // Spawn new target if needed
        let nextSpawnAt = prev.nextSpawnAt;
        const maxOnScreen = 4;
        if (
          now >= nextSpawnAt &&
          targets.length < maxOnScreen &&
          prev.cleared + targets.length < prev.config.targetsToClear + 3
        ) {
          const zones = prev.config.spawnZones;
          const z = zones[Math.floor(Math.random() * zones.length)];
          const tx = z.x + Math.random() * z.w;
          const ty = z.y + Math.random() * z.h;
          const b = getBunkerById(prev.bunkerId);
          const def = getBunkerDefense(stateRef.current, b.id);
          // Defense makes targets die in fewer taps (1 to 3 taps)
          const baseHp = 22 + b.tier * 14;
          const maxHp = Math.max(10, baseHp);
          const ttlMs = Math.max(3000, 4400 - b.tier * 160 + Math.min(800, def * 4));

          targets.push({
            id: `ct_${now}_${Math.random().toString(36).slice(2, 6)}`,
            x: tx,
            y: ty,
            hp: maxHp,
            maxHp,
            bornAt: now,
            ttlMs,
            hitFlash: 0,
          });
          nextSpawnAt = now + Math.max(820, 1380 - b.tier * 90);
        }

        // Check win / loss
        if (hull <= 0) {
          finished = { won: false, bunkerId: prev.bunkerId, title: prev.config.title };
          return null;
        }
        if (prev.cleared >= prev.config.targetsToClear || timeLeftSec <= 0) {
          finished = {
            won: true,
            bunkerId: prev.bunkerId,
            reward: prev.config.reward,
            title: prev.config.title,
          };
          return null;
        }

        return {
          ...prev,
          timeLeftSec,
          hull,
          targets,
          nextSpawnAt,
        };
      });

      if (finished) {
        const res = finished as { won: boolean; bunkerId: string; reward?: Resources; title: string };
        const b = getBunkerById(res.bunkerId);
        if (res.won && res.reward) {
          sound.victory();
          setState((prev) => {
            const bp = prev.bunkers[res.bunkerId];
            return {
              ...prev,
              resources: addResources(prev.resources, res.reward!),
              threatMeter: 0,
              bunkers: {
                ...prev.bunkers,
                [res.bunkerId]: {
                  ...bp,
                  crisisWins: (bp?.crisisWins || 0) + 1,
                },
              },
            };
          });
        } else {
          sound.damage();
          setState((prev) => ({
            ...prev,
            threatMeter: 15,
            resources: spendResources(prev.resources, {
              scrap: Math.min(prev.resources.scrap, 12),
            }),
          }));
        }
        setCrisisResult({
          won: res.won,
          title: res.title,
          reward: res.reward,
          bunkerName: b.name,
        });
      }
    }, 100);

    return () => window.clearInterval(timer);
  }, [crisis !== null]);

  // Actions
  const handleHarvestStation = useCallback(
    (stationId: string, anchor: { x: number; y: number }) => {
      const b = getBunkerById(stateRef.current.activeBunkerId);
      const st = b.stations.find((x) => x.id === stationId);
      if (!st || !st.yieldResource) return;

      const bp = stateRef.current.bunkers[b.id];
      const amt = Math.floor(bp.buffers[stationId] || 0);
      if (amt < 1) return;

      sound.collect();
      const meta = RES_META[st.yieldResource];
      triggerBurst(anchor.x, Math.max(0.08, anchor.y - 0.05), meta.color);
      spawnFloat(anchor.x, Math.max(0.08, anchor.y - 0.06), `+${amt} ${meta.emoji}`, meta.color);

      setState((prev) => {
        const curBp = prev.bunkers[b.id];
        const curAmt = Math.floor(curBp.buffers[stationId] || 0);
        if (curAmt < 1) return prev;
        return {
          ...prev,
          resources: addResources(prev.resources, { [st.yieldResource!]: curAmt }),
          totalCollected: addResources(prev.totalCollected, { [st.yieldResource!]: curAmt }),
          bunkers: {
            ...prev.bunkers,
            [b.id]: {
              ...curBp,
              buffers: {
                ...curBp.buffers,
                [stationId]: (curBp.buffers[stationId] || 0) - curAmt,
              },
            },
          },
        };
      });
    },
    [spawnFloat, triggerBurst]
  );

  const handleBuildOrUpgrade = useCallback(
    (stationId: string) => {
      const b = getBunkerById(stateRef.current.activeBunkerId);
      const st = b.stations.find((x) => x.id === stationId);
      if (!st) return;

      const bp = stateRef.current.bunkers[b.id];
      const curLv = bp.stationLevels[stationId] || 0;
      if (curLv >= st.maxLevel) return;
      const cost = getStationCost(st, curLv);
      if (!canAfford(stateRef.current.resources, cost)) return;

      const isNewBuild = curLv === 0;
      if (isNewBuild) {
        sound.build();
      } else {
        sound.upgrade();
      }

      triggerBurst(st.anchor.x, st.anchor.y, isNewBuild ? b.accent : '#fde047');
      spawnFloat(
        st.anchor.x,
        st.anchor.y - 0.04,
        isNewBuild ? `✨ ${st.name} Online!` : `⬆️ Lv.${curLv + 1}!`,
        isNewBuild ? b.accent : '#fde047'
      );

      setState((prev) => {
        const curBp = prev.bunkers[b.id];
        const lv = curBp.stationLevels[stationId] || 0;
        const c = getStationCost(st, lv);
        if (!canAfford(prev.resources, c)) return prev;

        return {
          ...prev,
          resources: spendResources(prev.resources, c),
          bunkers: {
            ...prev.bunkers,
            [b.id]: {
              ...curBp,
              stationLevels: {
                ...curBp.stationLevels,
                [stationId]: lv + 1,
              },
              buffers: {
                ...curBp.buffers,
                [stationId]: lv === 0 ? 5 : curBp.buffers[stationId] || 0,
              },
              revealedAt: {
                ...curBp.revealedAt,
                [stationId]: lv === 0 ? Date.now() : curBp.revealedAt[stationId] || 0,
              },
            },
          },
        };
      });

      if (isNewBuild) {
        // Close inspector immediately on fresh build so the player watches the room light up!
        setActiveTab('none');
        setSelectedStationId(null);
      }
    },
    [spawnFloat, triggerBurst]
  );

  const handleAssignSurvivor = useCallback(
    (survivorId: string, bunkerId: string | null, stationId: string | null) => {
      sound.click();
      setState((prev) => ({
        ...prev,
        survivors: prev.survivors.map((s) => {
          if (s.id === survivorId) {
            return { ...s, assignedBunkerId: bunkerId, assignedStationId: stationId };
          }
          // Unseat previous occupant of the same station
          if (bunkerId && stationId && s.assignedBunkerId === bunkerId && s.assignedStationId === stationId) {
            return { ...s, assignedBunkerId: null, assignedStationId: null };
          }
          return s;
        }),
      }));
    },
    []
  );

  const handleFeedSurvivor = useCallback((survivorId: string) => {
    const cost = { food: 6, water: 4 };
    if (!canAfford(stateRef.current.resources, cost)) return;
    sound.collect();
    setState((prev) => ({
      ...prev,
      resources: spendResources(prev.resources, cost),
      survivors: prev.survivors.map((s) =>
        s.id === survivorId
          ? {
              ...s,
              energy: Math.min(100, s.energy + 38),
              morale: Math.min(100, s.morale + 14),
            }
          : s
      ),
    }));
    showToast('🍲 Hot meal served — Energy restored!');
  }, [showToast]);

  const handleStartExpedition = useCallback(
    (templateId: string, survivorId: string) => {
      const tpl = getExpeditionById(templateId);
      sound.build();
      const now = Date.now();
      const expId = `exp_${now}`;
      setState((prev) => ({
        ...prev,
        survivors: prev.survivors.map((s) =>
          s.id === survivorId
            ? {
                ...s,
                energy: Math.max(8, s.energy - tpl.energyCost),
                assignedBunkerId: null,
                assignedStationId: null,
                onExpeditionId: expId,
              }
            : s
        ),
        activeExpedition: {
          id: expId,
          templateId,
          survivorId,
          startedAt: now,
          endsAt: now + tpl.durationSec * 1000,
          dilemmaTriggered: false,
          dilemmaResolved: false,
          chosenIndex: null,
          completed: false,
        },
      }));
      showToast(`🧭 Scout sent to ${tpl.name}!`);
    },
    [showToast]
  );

  const handleResolveDilemma = useCallback((choiceIndex: 0 | 1) => {
    sound.click();
    setState((prev) => {
      if (!prev.activeExpedition) return prev;
      const tpl = getExpeditionById(prev.activeExpedition.templateId);
      const ch = tpl.dilemma.choices[choiceIndex];
      return {
        ...prev,
        survivors: prev.survivors.map((s) =>
          s.id === prev.activeExpedition?.survivorId
            ? { ...s, energy: Math.max(5, s.energy - ch.energyLoss) }
            : s
        ),
        activeExpedition: {
          ...prev.activeExpedition,
          dilemmaResolved: true,
          chosenIndex: choiceIndex,
          outcomeSummary: ch.outcomeText,
        },
      };
    });
  }, []);

  const handleClaimExpedition = useCallback(() => {
    const exp = stateRef.current.activeExpedition;
    if (!exp || !exp.completed || !exp.pendingReward) return;
    sound.victory();
    const reward = exp.pendingReward;
    triggerBurst(0.5, 0.28, '#fde047');
    spawnFloat(0.5, 0.25, `+${reward.scrap} 🔩 Haul!`, '#fde047');

    setState((prev) => ({
      ...prev,
      resources: addResources(prev.resources, reward),
      survivors: prev.survivors.map((s) =>
        s.id === exp.survivorId ? { ...s, onExpeditionId: null } : s
      ),
      activeExpedition: null,
    }));
    setActiveTab('none');
    showToast('📦 Expedition supplies unloaded into storage!');
  }, [showToast, spawnFloat, triggerBurst]);

  const handleSwitchBunker = useCallback(
    (bunkerId: string) => {
      sound.click();
      setSelectedStationId(null);
      setState((prev) => ({ ...prev, activeBunkerId: bunkerId }));
      const target = getBunkerById(bunkerId);
      showToast(`Entered Tier ${target.tier}: ${target.name}`);
    },
    [showToast]
  );

  const handleExcavateBunker = useCallback(
    (bunkerId: string) => {
      const target = getBunkerById(bunkerId);
      const chk = checkBunkerUnlock(stateRef.current, target);
      if (!chk.ready || !chk.canPay) return;

      sound.bunkerUnlock();
      setState((prev) => {
        const bp = prev.bunkers[bunkerId];
        return {
          ...prev,
          activeBunkerId: bunkerId,
          threatMeter: 15,
          resources: spendResources(prev.resources, {
            scrap: chk.scrapCost,
            power: chk.powerCost,
          }),
          bunkers: {
            ...prev.bunkers,
            [bunkerId]: {
              ...bp,
              unlocked: true,
            },
          },
        };
      });
      triggerBurst(0.5, 0.45, target.accent);
      showToast(`⛏️ Tier ${target.tier} ${target.name} excavated! New survivor joined!`);
    },
    [showToast, triggerBurst]
  );

  const handleHitCrisisTarget = useCallback(
    (targetId: string, tx: number, ty: number) => {
      const curCrisis = crisisRef.current;
      if (!curCrisis) return;

      const b = getBunkerById(curCrisis.bunkerId);
      const def = getBunkerDefense(stateRef.current, b.id);
      const dmg = Math.max(16, Math.round(14 + def * 0.65));

      sound.hitTarget(curCrisis.config.sfx);

      // Fire tracer beam from bunker armory/center up to the tapped threat target!
      const defenseStation = b.stations.find((s) => s.role === 'defense') || b.stations[0];
      setTracerTrigger({
        x1: defenseStation.anchor.x,
        y1: defenseStation.anchor.y,
        x2: tx,
        y2: ty,
        color: curCrisis.config.targetColor,
        nonce: Date.now() + Math.random(),
      });
      triggerBurst(tx, ty, curCrisis.config.targetColor);

      setCrisis((prev) => {
        if (!prev) return null;
        let clearedDelta = 0;
        const nextTargets = prev.targets
          .map((t) => {
            if (t.id !== targetId) return t;
            const newHp = t.hp - dmg;
            if (newHp <= 0) {
              clearedDelta = 1;
              return null;
            }
            return { ...t, hp: newHp, hitFlash: 2 };
          })
          .filter(Boolean) as CrisisTarget[];

        if (clearedDelta > 0) {
          spawnFloat(tx, ty - 0.03, 'CLEARED!', '#4ade80');
        } else {
          spawnFloat(tx, ty - 0.02, `-${dmg}`, '#fef08a');
        }

        const nextCleared = prev.cleared + clearedDelta;
        return {
          ...prev,
          cleared: nextCleared,
          targets: nextTargets,
        };
      });
    },
    [spawnFloat, triggerBurst]
  );

  const handleResetSave = useCallback(() => {
    const fresh = createInitialState();
    saveGameState(fresh);
    setCrisis(null);
    setCrisisResult(null);
    setSelectedStationId(null);
    setState(fresh);
    showToast('Started a fresh Day 1 shelter run!');
  }, [showToast]);

  // Badge dot indicators on Bottom Dock
  const hasAffordableBuild = useMemo(() => {
    return activeBunker.stations.some((st) => {
      const lv = activeProgress.stationLevels[st.id] || 0;
      return lv < st.maxLevel && canAfford(state.resources, getStationCost(st, lv));
    });
  }, [activeBunker, activeProgress, state.resources]);

  const hasReadyExcavation = useMemo(() => {
    return BUNKERS.some((b) => {
      if (state.bunkers[b.id]?.unlocked) return false;
      const chk = checkBunkerUnlock(state, b);
      return chk.ready && chk.canPay;
    });
  }, [state]);

  const expeditionNeedsAttention = Boolean(
    state.activeExpedition &&
      (state.activeExpedition.completed ||
        (state.activeExpedition.dilemmaTriggered && !state.activeExpedition.dilemmaResolved))
  );

  const selectedStation = useMemo(
    () => activeBunker.stations.find((s) => s.id === selectedStationId) || null,
    [activeBunker, selectedStationId]
  );

  return (
    <div className="app-shell">
      {/* TOP HUD */}
      <header className="top-hud">
        <div className="hud-top-row">
          <button
            type="button"
            className="sector-pill"
            style={{ borderColor: activeBunker.accent }}
            onClick={() => {
              sound.click();
              setActiveTab('bunkers');
            }}
          >
            <span className="sector-dot" style={{ background: activeBunker.accent }} />
            <span>
              T{activeBunker.tier} · {activeBunker.name}
            </span>
          </button>

          <div className="hud-right-group">
            <span className="day-pill">
              {tod.icon} D{state.day}
            </span>
            <button
              type="button"
              className={`threat-pill ${state.threatMeter >= 70 ? 'hot' : ''}`}
              onClick={() => {
                if (!crisis) startCrisisForActiveBunker();
              }}
              title="Tap to trigger Surface Defense"
            >
              <ShieldAlert size={13} />
              <span>{Math.round(state.threatMeter)}%</span>
            </button>
            <button
              type="button"
              className="mute-btn"
              aria-label="Toggle sound"
              onClick={() => setMuted(sound.toggleMute())}
            >
              {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
          </div>
        </div>

        <div className="resource-strip">
          {(['food', 'water', 'power', 'scrap'] as ResourceKey[]).map((k) => (
            <div key={k} className="res-pill">
              <span className="res-emoji">{RES_META[k].emoji}</span>
              <div className="res-nums">
                <span className="res-val">{formatNum(state.resources[k])}</span>
                <span className="res-rate">+{rates[k].toFixed(1)}/s</span>
              </div>
            </div>
          ))}
        </div>

        {/* Mission Guidance Strip OR Live Crisis HUD */}
        {crisis ? (
          <div className="crisis-banner">
            <div className="crisis-banner-top">
              <span className="crisis-title">🚨 {crisis.config.title}</span>
              <span className="crisis-timer">
                {crisis.cleared}/{crisis.config.targetsToClear} · {Math.ceil(crisis.timeLeftSec)}s
              </span>
            </div>
            <div className="crisis-hull-track">
              <div className="crisis-hull-fill" style={{ width: `${crisis.hull}%` }} />
            </div>
            <div className="crisis-verb">{crisis.config.actionVerb}</div>
          </div>
        ) : (
          <div className="mission-strip">
            <span className="mission-text">
              <Sparkles size={13} className="mission-spark" />
              {missionHint.title}
            </span>
            {missionHint.actionLabel && (
              <button
                type="button"
                className="mission-action-btn"
                onClick={() => {
                  sound.click();
                  if (missionHint.actionType === 'crisis') {
                    startCrisisForActiveBunker();
                  } else if (missionHint.actionType === 'build') {
                    setActiveTab('build');
                  } else if (missionHint.actionType === 'bunkers') {
                    setActiveTab('bunkers');
                  } else if (missionHint.actionType === 'expedition') {
                    setActiveTab('raid');
                  }
                }}
              >
                {missionHint.actionLabel}
              </button>
            )}
          </div>
        )}
      </header>

      {/* FULL-BLEED INTERACTIVE 9:16 CUTAWAY STAGE */}
      <main className="stage-viewport">
        <BunkerStage
          bunker={activeBunker}
          progress={activeProgress}
          resources={state.resources}
          dayProgress={state.dayProgress}
          survivors={state.survivors}
          crisis={crisis}
          floatingTexts={floatingTexts}
          selectedStationId={selectedStationId}
          burstTrigger={burstTrigger}
          tracerTrigger={tracerTrigger}
          screenShakeNonce={screenShakeNonce}
          onSelectStation={(stId) => {
            sound.click();
            setSelectedStationId(stId);
            setActiveTab('station');
          }}
          onHarvestStation={handleHarvestStation}
          onHitCrisisTarget={handleHitCrisisTarget}
        />

        {/* Toast feedback pill */}
        {toast && <div className="toast-pill">{toast}</div>}
      </main>

      {/* BOTTOM MOBILE NAVIGATION DOCK */}
      <nav className="bottom-dock" aria-label="Shelter controls">
        <button
          type="button"
          className={`dock-btn ${activeTab === 'build' ? 'active' : ''}`}
          disabled={Boolean(crisis)}
          onClick={() => {
            sound.click();
            setActiveTab(activeTab === 'build' ? 'none' : 'build');
          }}
        >
          <Hammer size={20} />
          <span>Build</span>
          {hasAffordableBuild && <span className="dock-dot" />}
        </button>

        <button
          type="button"
          className={`dock-btn ${activeTab === 'crew' ? 'active' : ''}`}
          disabled={Boolean(crisis)}
          onClick={() => {
            sound.click();
            setActiveTab(activeTab === 'crew' ? 'none' : 'crew');
          }}
        >
          <Users size={20} />
          <span>Crew</span>
        </button>

        <button
          type="button"
          className={`dock-btn ${activeTab === 'raid' ? 'active' : ''}`}
          disabled={Boolean(crisis)}
          onClick={() => {
            sound.click();
            setActiveTab(activeTab === 'raid' ? 'none' : 'raid');
          }}
        >
          <Compass size={20} />
          <span>Raid</span>
          {expeditionNeedsAttention && <span className="dock-dot urgent" />}
        </button>

        <button
          type="button"
          className={`dock-btn ${activeTab === 'bunkers' ? 'active' : ''}`}
          disabled={Boolean(crisis)}
          onClick={() => {
            sound.click();
            setActiveTab(activeTab === 'bunkers' ? 'none' : 'bunkers');
          }}
        >
          <Map size={20} />
          <span>Bunkers</span>
          {hasReadyExcavation && <span className="dock-dot gold" />}
        </button>
      </nav>

      {/* SLIDE-UP DRAWERS */}
      <GameDrawer
        tab={activeTab}
        state={state}
        activeBunker={activeBunker}
        selectedStation={selectedStation}
        onClose={() => {
          setActiveTab('none');
          setSelectedStationId(null);
        }}
        onBuildOrUpgrade={handleBuildOrUpgrade}
        onAssignSurvivor={handleAssignSurvivor}
        onFeedSurvivor={handleFeedSurvivor}
        onStartExpedition={handleStartExpedition}
        onResolveDilemma={handleResolveDilemma}
        onClaimExpedition={handleClaimExpedition}
        onSwitchBunker={handleSwitchBunker}
        onExcavateBunker={handleExcavateBunker}
        onTriggerCrisis={startCrisisForActiveBunker}
        onResetSave={handleResetSave}
      />

      {/* CRISIS VICTORY / BREACH MODAL */}
      {crisisResult && (
        <div className="modal-backdrop" onClick={() => setCrisisResult(null)}>
          <div className="result-modal" onClick={(e) => e.stopPropagation()}>
            <div className={`result-badge ${crisisResult.won ? 'win' : 'loss'}`}>
              {crisisResult.won ? '🛡️ SHELTER HELD!' : '⚠️ HATCH BREACHED'}
            </div>
            <h2>{crisisResult.title}</h2>
            <p className="result-sub">
              {crisisResult.won
                ? `Your crew defended ${crisisResult.bunkerName} and salvaged surface loot!`
                : `Emergency seals stopped the breach (-12 Scrap repairs). Upgrade your Armory for stronger defense!`}
            </p>
            {crisisResult.won && crisisResult.reward && (
              <div className="reward-preview big center">
                {(['scrap', 'food', 'water', 'power'] as ResourceKey[]).map((k) => (
                  <span key={k}>
                    {RES_META[k].emoji} +{crisisResult.reward![k]}
                  </span>
                ))}
              </div>
            )}
            <button
              type="button"
              className="primary-cta ready"
              onClick={() => {
                sound.click();
                setCrisisResult(null);
              }}
            >
              Continue
            </button>
          </div>
        </div>
      )}

      {/* OFFLINE RETURN BONUS MODAL */}
      {offlineBanner && (
        <div className="modal-backdrop" onClick={() => setOfflineBanner(null)}>
          <div className="result-modal" onClick={(e) => e.stopPropagation()}>
            <div className="result-badge win">🌅 WELCOME BACK</div>
            <h2>While You Were Away</h2>
            <p className="result-sub">Your bunker crew kept the generators and hydroponics humming.</p>
            <div className="reward-preview big center">
              {(['food', 'water', 'power', 'scrap'] as ResourceKey[])
                .filter((k) => offlineBanner[k] > 0)
                .map((k) => (
                  <span key={k}>
                    {RES_META[k].emoji} +{offlineBanner[k]}
                  </span>
                ))}
            </div>
            <button
              type="button"
              className="primary-cta ready"
              onClick={() => {
                sound.collect();
                setOfflineBanner(null);
              }}
            >
              Back to Shelter
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
