import React, { useEffect, useRef, useState } from 'react';
import {
  ActiveCrisis,
  BunkerConfig,
  BunkerProgress,
  FloatingText,
  ResourceKey,
  Resources,
  StationConfig,
  Survivor,
} from '../types/game';
import {
  canAfford,
  getStationCost,
  getStationMaxBuffer,
  getTimeOfDayLabel,
} from '../engine/gameLogic';

interface BurstParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

interface TracerBeam {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  life: number;
  maxLife: number;
}

interface AmbientParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  rot: number;
  vrot: number;
  color: string;
}

interface Props {
  bunker: BunkerConfig;
  progress: BunkerProgress;
  resources: Resources;
  dayProgress: number;
  survivors: Survivor[];
  crisis: ActiveCrisis | null;
  floatingTexts: FloatingText[];
  selectedStationId: string | null;
  burstTrigger: { x: number; y: number; color: string; nonce: number } | null;
  tracerTrigger: { x1: number; y1: number; x2: number; y2: number; color: string; nonce: number } | null;
  screenShakeNonce: number;
  onSelectStation: (stationId: string) => void;
  onHarvestStation: (stationId: string, anchor: { x: number; y: number }) => void;
  onHitCrisisTarget: (targetId: string, x: number, y: number) => void;
}

const RESOURCE_META: Record<ResourceKey, { emoji: string; color: string; bg: string }> = {
  food: { emoji: '🥫', color: '#fbbf24', bg: 'rgba(245, 158, 11, 0.25)' },
  water: { emoji: '💧', color: '#38bdf8', bg: 'rgba(14, 165, 233, 0.28)' },
  power: { emoji: '⚡', color: '#fde047', bg: 'rgba(234, 179, 8, 0.26)' },
  scrap: { emoji: '🔩', color: '#fb923c', bg: 'rgba(249, 115, 22, 0.28)' },
};

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export const BunkerStage: React.FC<Props> = ({
  bunker,
  progress,
  resources,
  dayProgress,
  survivors,
  crisis,
  floatingTexts,
  selectedStationId,
  burstTrigger,
  tracerTrigger,
  screenShakeNonce,
  onSelectStation,
  onHarvestStation,
  onHitCrisisTarget,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [imgLoadedPath, setImgLoadedPath] = useState<string>('');
  const [shaking, setShaking] = useState(false);
  const pointerDownRef = useRef(false);

  const burstsRef = useRef<BurstParticle[]>([]);
  const tracersRef = useRef<TracerBeam[]>([]);
  const weatherRef = useRef<AmbientParticle[]>([]);
  const stationParticlesRef = useRef<Record<string, AmbientParticle[]>>({});

  // Keep latest reactive values in refs for smooth 60fps animation without restarting loop
  const propsRef = useRef({ bunker, progress, dayProgress, crisis });
  propsRef.current = { bunker, progress, dayProgress, crisis };

  // Preload bunker artwork smoothly
  useEffect(() => {
    let active = true;
    const img = new Image();
    img.decoding = 'async';
    img.src = bunker.artPath;
    img.onload = () => {
      if (!active) return;
      imgRef.current = img;
      setImgLoadedPath(bunker.artPath);
    };
    return () => {
      active = false;
    };
  }, [bunker.artPath]);

  // Spawn burst particles on build / harvest / hit
  useEffect(() => {
    if (!burstTrigger) return;
    const count = 18;
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = 0.06 + Math.random() * 0.16;
      burstsRef.current.push({
        x: burstTrigger.x,
        y: burstTrigger.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 0.05,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.35,
        size: 2.2 + Math.random() * 3.4,
        color: burstTrigger.color,
      });
    }
  }, [burstTrigger]);

  // Spawn tracer beams on crisis hits
  useEffect(() => {
    if (!tracerTrigger) return;
    tracersRef.current.push({
      x1: tracerTrigger.x1,
      y1: tracerTrigger.y1,
      x2: tracerTrigger.x2,
      y2: tracerTrigger.y2,
      color: tracerTrigger.color,
      life: 0,
      maxLife: 0.22,
    });
  }, [tracerTrigger]);

  // Micro screen shake on impact
  useEffect(() => {
    if (!screenShakeNonce) return;
    setShaking(true);
    const id = window.setTimeout(() => setShaking(false), 160);
    return () => window.clearTimeout(id);
  }, [screenShakeNonce]);

  // Initialize weather particles when bunker changes
  useEffect(() => {
    const list: AmbientParticle[] = [];
    const kind = bunker.weather;
    const count =
      kind === 'flood_rain' ? 58 : kind === 'autumn_leaves' ? 24 : kind === 'plasma_storm' ? 30 : 22;

    for (let i = 0; i < count; i++) {
      if (kind === 'flood_rain') {
        list.push({
          x: Math.random(),
          y: Math.random() * bunker.surfaceY,
          vx: -0.14 - Math.random() * 0.06,
          vy: 0.75 + Math.random() * 0.4,
          size: 10 + Math.random() * 12,
          alpha: 0.24 + Math.random() * 0.35,
          phase: Math.random() * 6.28,
          rot: 0,
          vrot: 0,
          color: '#cbd5e1',
        });
      } else if (kind === 'autumn_leaves') {
        const colors = ['#f97316', '#f59e0b', '#dc2626', '#fbbf24'];
        list.push({
          x: Math.random(),
          y: Math.random() * (bunker.surfaceY + 0.05),
          vx: 0.03 + Math.random() * 0.04,
          vy: 0.03 + Math.random() * 0.045,
          size: 3.5 + Math.random() * 3.5,
          alpha: 0.72 + Math.random() * 0.28,
          phase: Math.random() * 6.28,
          rot: Math.random() * 6.28,
          vrot: (Math.random() - 0.5) * 3.5,
          color: colors[i % colors.length],
        });
      } else if (kind === 'plasma_storm') {
        list.push({
          x: Math.random(),
          y: Math.random() * (bunker.surfaceY + 0.16),
          vx: (Math.random() - 0.5) * 0.05,
          vy: -0.02 - Math.random() * 0.04,
          size: 1.8 + Math.random() * 2.4,
          alpha: 0.4 + Math.random() * 0.45,
          phase: Math.random() * 6.28,
          rot: 0,
          vrot: 0,
          color: i % 2 === 0 ? '#c084fc' : '#60a5fa',
        });
      } else {
        list.push({
          x: Math.random(),
          y: Math.random() * bunker.surfaceY,
          vx: 0.015 + Math.random() * 0.025,
          vy: (Math.random() - 0.5) * 0.015,
          size: 1.5 + Math.random() * 2.2,
          alpha: 0.22 + Math.random() * 0.38,
          phase: Math.random() * 6.28,
          rot: 0,
          vrot: 0,
          color: kind === 'solar_breeze' ? '#fef08a' : '#e2e8f0',
        });
      }
    }
    weatherRef.current = list;
    stationParticlesRef.current = {};
  }, [bunker.id, bunker.weather, bunker.surfaceY]);

  // Main 60fps Canvas Render Loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const drawPlasmaBolt = (
      ctx: CanvasRenderingContext2D,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      intensity: number
    ) => {
      const steps = 11;
      const pts: Array<{ x: number; y: number }> = [{ x: x1, y: y1 }];
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const jitter = (1 - Math.abs(t - 0.5) * 1.4) * 26 * intensity;
        pts.push({
          x: x1 + (x2 - x1) * t + (Math.random() - 0.5) * jitter,
          y: y1 + (y2 - y1) * t + (Math.random() - 0.5) * jitter * 0.45,
        });
      }
      pts.push({ x: x2, y: y2 });

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // Outer purple halo
      ctx.strokeStyle = `rgba(192, 132, 252, ${0.42 * intensity})`;
      ctx.lineWidth = 8;
      ctx.beginPath();
      pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();

      // Inner electric blue-white core
      ctx.strokeStyle = `rgba(232, 244, 255, ${0.88 * intensity})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      ctx.restore();
    };

    const render = (now: number) => {
      try {
        const dt = Math.min(0.05, (now - lastTime) / 1000);
        lastTime = now;

        const canvas = canvasRef.current;
        const stage = stageRef.current;
        const img = imgRef.current;
        if (!canvas || !stage) {
          return;
        }

        const rect = stage.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(1, Math.round(rect.width * dpr));
        const h = Math.max(1, Math.round(rect.height * dpr));

        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          return;
        }

        const { bunker: b, progress: prog, dayProgress: dp, crisis: activeCrisis } = propsRef.current;
        const tSec = now / 1000;

        ctx.clearRect(0, 0, w, h);

        if (img && img.complete && img.naturalWidth > 0) {
          // 1) Draw base artwork + Safari-safe atmospheric shadowed blueprint veil underground
          ctx.drawImage(img, 0, 0, w, h);

          ctx.save();
          ctx.fillStyle = 'rgba(6, 11, 20, 0.78)';
          ctx.fillRect(0, h * b.surfaceY, w, h * (1 - b.surfaceY));
          ctx.fillStyle = b.shadowTint;
          ctx.globalAlpha = 0.35;
          ctx.fillRect(0, h * b.surfaceY, w, h * (1 - b.surfaceY));
          ctx.globalAlpha = 1;
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.085)';
          ctx.lineWidth = 1 * dpr;
          const grid = 22 * dpr;
          ctx.beginPath();
          for (let gx = 0; gx < w; gx += grid) {
            ctx.moveTo(gx, h * b.surfaceY);
            ctx.lineTo(gx, h);
          }
          for (let gy = Math.floor((h * b.surfaceY) / grid) * grid; gy < h; gy += grid) {
            ctx.moveTo(0, gy);
            ctx.lineTo(w, gy);
          }
          ctx.stroke();
          ctx.restore();

          // 2) Draw full vibrant artwork through surface + all built station reveal masks
          ctx.save();
          ctx.beginPath();
          // Always illuminate the surface diorama strip
          ctx.rect(0, 0, w, h * b.surfaceY);

          for (const st of b.stations) {
            const lv = prog.stationLevels[st.id] || 0;
            if (lv <= 0) continue;
            const revTime = prog.revealedAt[st.id] ?? 0;
            const age = revTime > 0 ? Math.min(1, (Date.now() - revTime) / 650) : 1;
            const ease = 1 - Math.pow(1 - age, 3);

            for (const rz of st.revealZones) {
              const cx = (rz.x + rz.w / 2) * w;
              const cy = (rz.y + rz.h / 2) * h;
              const rw = rz.w * w * (0.25 + 0.75 * ease);
              const rh = rz.h * h * (0.25 + 0.75 * ease);
              roundRectPath(ctx, cx - rw / 2, cy - rh / 2, rw, rh, 14 * dpr);
            }
          }
          ctx.clip();
          ctx.drawImage(img, 0, 0, w, h);
          ctx.restore();

        // Subtle warm/cyan interior light rims & blueprint outlines for unbuilt rooms
        for (const st of b.stations) {
          const lv = prog.stationLevels[st.id] || 0;
          if (lv <= 0) {
            // Draw crisp pulsing dashed blueprint outline on unbuilt station zones
            ctx.save();
            ctx.setLineDash([6 * dpr, 5 * dpr]);
            ctx.lineDashOffset = -tSec * 14 * dpr;
            ctx.strokeStyle = 'rgba(125, 211, 252, 0.36)';
            ctx.lineWidth = 1.6 * dpr;
            for (const rz of st.revealZones) {
              ctx.beginPath();
              roundRectPath(
                ctx,
                rz.x * w + 2 * dpr,
                rz.y * h + 2 * dpr,
                rz.w * w - 4 * dpr,
                rz.h * h - 4 * dpr,
                10 * dpr
              );
              ctx.stroke();
            }
            ctx.restore();
          } else {
            // Soft ambient inner glow scaled by level
            const fxPos = st.fxAnchor || st.anchor;
            const gx = fxPos.x * w;
            const gy = fxPos.y * h;
            const pulse = 0.88 + 0.12 * Math.sin(tSec * 2.4 + fxPos.x * 9);
            const rad = (44 + lv * 10) * dpr * pulse;

            ctx.save();
            ctx.globalCompositeOperation = 'screen';
            const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, rad);
            if (st.fx === 'bubbles' || st.fx === 'hydroponic' || st.fx === 'radar') {
              grad.addColorStop(0, `rgba(56, 224, 255, ${0.22 + lv * 0.03})`);
              grad.addColorStop(1, 'rgba(56, 224, 255, 0)');
            } else if (st.fx === 'plasma') {
              grad.addColorStop(0, `rgba(192, 132, 252, ${0.34 + lv * 0.04})`);
              grad.addColorStop(1, 'rgba(192, 132, 252, 0)');
            } else if (st.fx === 'armory' && b.id === 'vault') {
              const strobe = 0.24 + 0.2 * Math.abs(Math.sin(tSec * 3.8));
              grad.addColorStop(0, `rgba(239, 68, 68, ${strobe})`);
              grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
            } else if (st.fx === 'medbay') {
              grad.addColorStop(0, 'rgba(125, 211, 252, 0.2)');
              grad.addColorStop(1, 'rgba(125, 211, 252, 0)');
            } else {
              grad.addColorStop(0, `rgba(253, 210, 120, ${0.2 + lv * 0.025})`);
              grad.addColorStop(1, 'rgba(253, 210, 120, 0)');
            }
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(gx, gy, rad, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }
      } else {
        // Loading placeholder gradient
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#16202e');
        g.addColorStop(1, '#090d14');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }

      // 3) Day/Night atmospheric tint over the surface strip
      const tod = getTimeOfDayLabel(dp);
      if (tod.nightAlpha > 0.01) {
        ctx.save();
        const nightGrad = ctx.createLinearGradient(0, 0, 0, h * (b.surfaceY + 0.05));
        nightGrad.addColorStop(0, `rgba(8, 16, 36, ${tod.nightAlpha})`);
        nightGrad.addColorStop(0.85, `rgba(8, 16, 36, ${tod.nightAlpha * 0.65})`);
        nightGrad.addColorStop(1, 'rgba(8, 16, 36, 0)');
        ctx.fillStyle = nightGrad;
        ctx.fillRect(0, 0, w, h * (b.surfaceY + 0.05));
        ctx.restore();
      }

      // 4) Live Surface Weather Particles
      const weatherList = weatherRef.current;
      const crisisBoost = activeCrisis ? 1.8 : 1;
      for (const p of weatherList) {
        p.x += p.vx * dt * crisisBoost;
        p.y += p.vy * dt * crisisBoost;
        p.rot += p.vrot * dt;

        if (b.weather === 'flood_rain') {
          if (p.y > b.surfaceY) {
            p.y = -0.02;
            p.x = Math.random() * 1.15;
          }
          if (p.x < -0.05) p.x = 1.05;
          ctx.save();
          ctx.strokeStyle = `rgba(203, 225, 245, ${p.alpha})`;
          ctx.lineWidth = 1.15 * dpr;
          ctx.beginPath();
          ctx.moveTo(p.x * w, p.y * h);
          ctx.lineTo((p.x - 0.012) * w, p.y * h + p.size * dpr);
          ctx.stroke();
          ctx.restore();
        } else if (b.weather === 'autumn_leaves') {
          p.x += Math.sin(tSec * 2 + p.phase) * 0.018 * dt;
          if (p.y > b.surfaceY + 0.04) {
            p.y = -0.02;
            p.x = Math.random();
          }
          if (p.x > 1.05) p.x = -0.04;
          ctx.save();
          ctx.translate(p.x * w, p.y * h);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.globalAlpha = p.alpha;
          ctx.beginPath();
          ctx.ellipse(0, 0, p.size * dpr, p.size * 0.5 * dpr, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else if (b.weather === 'plasma_storm') {
          if (p.y < 0) {
            p.y = b.surfaceY + 0.14;
            p.x = Math.random();
          }
          ctx.save();
          ctx.fillStyle = p.color;
          ctx.globalAlpha = p.alpha * (0.5 + 0.5 * Math.sin(tSec * 6 + p.phase));
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.size * dpr, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else {
          p.y += Math.sin(tSec * 1.4 + p.phase) * 0.006 * dt;
          if (p.x > 1.04) p.x = -0.03;
          if (p.y < 0) p.y = b.surfaceY * 0.9;
          if (p.y > b.surfaceY) p.y = 0.02;
          ctx.save();
          ctx.fillStyle = p.color;
          ctx.globalAlpha = p.alpha * (0.5 + 0.5 * Math.sin(tSec * 2 + p.phase));
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.size * dpr, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Floodwater subtle ripple rings in Bunker 2
      if (b.weather === 'flood_rain') {
        ctx.save();
        for (let r = 0; r < 4; r++) {
          const cycle = (tSec * 0.65 + r * 0.25) % 1;
          const rx = (0.18 + r * 0.21) * w;
          const ry = (0.275 + (r % 2) * 0.028) * h;
          ctx.strokeStyle = `rgba(186, 230, 253, ${(1 - cycle) * 0.35})`;
          ctx.lineWidth = 1.2 * dpr;
          ctx.beginPath();
          ctx.ellipse(rx, ry, (4 + cycle * 22) * dpr, (1.5 + cycle * 5) * dpr, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 5) Living Station Animations (steam, cyan bubbles, hydroponic shimmer, radar, fan, plasma)
      for (const st of b.stations) {
        const lv = prog.stationLevels[st.id] || 0;
        if (lv <= 0) continue;
        const fxPos = st.fxAnchor || st.anchor;
        const sx = fxPos.x * w;
        const sy = fxPos.y * h;

        if (!stationParticlesRef.current[st.id]) {
          const arr: AmbientParticle[] = [];
          for (let i = 0; i < 8; i++) {
            arr.push({
              x: (Math.random() - 0.5) * 0.06,
              y: Math.random() * 0.05,
              vx: (Math.random() - 0.5) * 0.01,
              vy: -0.025 - Math.random() * 0.03,
              size: 2 + Math.random() * 3.5,
              alpha: 0.4 + Math.random() * 0.4,
              phase: Math.random() * 6.28,
              rot: 0,
              vrot: 0,
              color: '#ffffff',
            });
          }
          stationParticlesRef.current[st.id] = arr;
        }

        const plist = stationParticlesRef.current[st.id];

        if (st.fx === 'steam') {
          for (const p of plist) {
            p.y += p.vy * dt * (0.9 + lv * 0.15);
            p.x += Math.sin(tSec * 2.2 + p.phase) * 0.008 * dt;
            if (p.y < -0.075) {
              p.y = 0.01;
              p.x = (Math.random() - 0.5) * 0.04;
            }
            const fade = Math.min(1, Math.max(0, 1 + p.y / 0.075));
            const steamRad = Math.max(0.8, (p.size + (1 - fade) * 7) * dpr);
            ctx.save();
            ctx.fillStyle = `rgba(255, 250, 240, ${fade * 0.24})`;
            ctx.beginPath();
            ctx.arc(sx + p.x * w, sy + p.y * h, steamRad, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        } else if (st.fx === 'bubbles') {
          for (const p of plist) {
            p.y += p.vy * dt * (1.1 + lv * 0.18);
            if (p.y < -0.065) {
              p.y = 0.035;
              p.x = (Math.random() - 0.5) * 0.055;
            }
            ctx.save();
            ctx.strokeStyle = 'rgba(165, 243, 252, 0.72)';
            ctx.fillStyle = 'rgba(103, 232, 249, 0.26)';
            ctx.lineWidth = 1.1 * dpr;
            ctx.beginPath();
            ctx.arc(sx + p.x * w, sy + p.y * h, p.size * 0.75 * dpr, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }
        } else if (st.fx === 'hydroponic') {
          for (const p of plist) {
            p.y += p.vy * dt * 0.55;
            if (p.y < -0.05) {
              p.y = 0.03;
              p.x = (Math.random() - 0.5) * 0.1;
            }
            const tw = 0.4 + 0.6 * Math.sin(tSec * 4.5 + p.phase);
            ctx.save();
            ctx.fillStyle = `rgba(110, 255, 210, ${tw * 0.65})`;
            ctx.beginPath();
            ctx.arc(sx + p.x * w, sy + p.y * h, 1.8 * dpr, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        } else if (st.fx === 'radar') {
          // Animated sweeping cyan radar beam on Command Silo screen
          const rRad = 22 * dpr;
          const ang = tSec * 2.1;
          ctx.save();
          ctx.globalCompositeOperation = 'screen';
          ctx.strokeStyle = 'rgba(56, 224, 255, 0.5)';
          ctx.lineWidth = 1.4 * dpr;
          ctx.beginPath();
          ctx.arc(sx, sy, rRad, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = 'rgba(45, 212, 191, 0.28)';
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.arc(sx, sy, rRad, ang - 0.65, ang);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        } else if (st.fx === 'solar') {
          // Spinning intake turbine fan on Circular Silo hillside
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(tSec * (2.6 + lv * 0.6));
          ctx.strokeStyle = 'rgba(203, 213, 225, 0.5)';
          ctx.lineWidth = 2.4 * dpr;
          for (let bIdx = 0; bIdx < 4; bIdx++) {
            const a = (bIdx * Math.PI) / 2;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(a) * 16 * dpr, Math.sin(a) * 16 * dpr);
            ctx.stroke();
          }
          ctx.restore();
        } else if (st.fx === 'plasma') {
          // Live crackling violet-blue lightning bolt into the neon purple moat!
          if (Math.sin(tSec * 24) > -0.35) {
            drawPlasmaBolt(
              ctx,
              w * 0.74,
              h * 0.21,
              w * 0.62,
              h * 0.445,
              activeCrisis ? 1.45 : 0.95
            );
          }
          // Glowing pool splash rings
          const ringT = (tSec * 1.4) % 1;
          ctx.save();
          ctx.strokeStyle = `rgba(233, 213, 255, ${(1 - ringT) * 0.7})`;
          ctx.lineWidth = 2 * dpr;
          ctx.beginPath();
          ctx.ellipse(
            w * 0.62,
            h * 0.45,
            (8 + ringT * 42) * dpr,
            (3 + ringT * 10) * dpr,
            0,
            0,
            Math.PI * 2
          );
          ctx.stroke();
          ctx.restore();
        }
      }

      // 6) Active Crisis Red Tactical Vignette
      if (activeCrisis) {
        const pulse = 0.14 + 0.12 * Math.abs(Math.sin(tSec * 5.2));
        ctx.save();
        const vg = ctx.createRadialGradient(w / 2, h / 2, w * 0.28, w / 2, h / 2, h * 0.65);
        vg.addColorStop(0, 'rgba(239, 68, 68, 0)');
        vg.addColorStop(1, `rgba(239, 68, 68, ${pulse})`);
        ctx.fillStyle = vg;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }

      // 7) Tracer Beams (defense shots / welds / zaps)
      for (let i = tracersRef.current.length - 1; i >= 0; i--) {
        const tr = tracersRef.current[i];
        tr.life += dt;
        if (tr.life >= tr.maxLife) {
          tracersRef.current.splice(i, 1);
          continue;
        }
        const alpha = 1 - tr.life / tr.maxLife;
        ctx.save();
        ctx.strokeStyle = tr.color;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 3.5 * dpr;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tr.x1 * w, tr.y1 * h);
        ctx.lineTo(tr.x2 * w, tr.y2 * h);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4 * dpr;
        ctx.beginPath();
        ctx.moveTo(tr.x1 * w, tr.y1 * h);
        ctx.lineTo(tr.x2 * w, tr.y2 * h);
        ctx.stroke();
        ctx.restore();
      }

      // 8) Burst Particles (sparks on build / collect / hit)
      for (let i = burstsRef.current.length - 1; i >= 0; i--) {
        const bp = burstsRef.current[i];
        bp.life += dt;
        if (bp.life >= bp.maxLife) {
          burstsRef.current.splice(i, 1);
          continue;
        }
        bp.x += bp.vx * dt;
        bp.y += bp.vy * dt;
        bp.vy += 0.25 * dt; // subtle gravity
        const alpha = Math.max(0, 1 - bp.life / bp.maxLife);
        const burstRad = Math.max(0.5, bp.size * dpr * alpha);
        ctx.save();
        ctx.fillStyle = bp.color;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(bp.x * w, bp.y * h, burstRad, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      } finally {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const findAssigned = (stationId: string) =>
    survivors.find(
      (s) =>
        s.assignedBunkerId === bunker.id &&
        s.assignedStationId === stationId &&
        !s.onExpeditionId
    );

  // Allow swiping finger across orbs to vacuum-collect them!
  const handleOrbPointerEnter = (st: StationConfig) => {
    if (!pointerDownRef.current || crisis) return;
    const buf = Math.floor(progress.buffers[st.id] || 0);
    if (buf >= 1) {
      onHarvestStation(st.id, st.anchor);
    }
  };

  return (
    <div
      ref={stageRef}
      className={`bunker-stage ${shaking ? 'stage-shake' : ''}`}
      onPointerDown={() => {
        pointerDownRef.current = true;
      }}
      onPointerUp={() => {
        pointerDownRef.current = false;
      }}
      onPointerCancel={() => {
        pointerDownRef.current = false;
      }}
      onPointerLeave={() => {
        pointerDownRef.current = false;
      }}
    >
      <canvas ref={canvasRef} className="stage-canvas" />

      {imgLoadedPath !== bunker.artPath && (
        <div className="stage-loading">
          <div className="spinner" />
          <span>Opening {bunker.name}…</span>
        </div>
      )}

      {/* Interactive Station Pins & Harvest Orbs (hidden during active crisis to keep screen clean) */}
      {!crisis &&
        bunker.stations.map((st) => {
          const lv = progress.stationLevels[st.id] || 0;
          const cost = getStationCost(st, lv);
          const affordable = lv < st.maxLevel && canAfford(resources, cost);
          const buf = Math.floor(progress.buffers[st.id] || 0);
          const maxBuf = getStationMaxBuffer(st, lv);
          const readyToHarvest = lv > 0 && st.yieldResource && buf >= 2;
          const worker = findAssigned(st.id);
          const isSelected = selectedStationId === st.id;

          if (lv === 0) {
            return (
              <button
                key={st.id}
                type="button"
                className={`blueprint-pin ${affordable ? 'can-build' : ''} ${isSelected ? 'selected' : ''}`}
                style={{
                  left: `${st.anchor.x * 100}%`,
                  top: `${st.anchor.y * 100}%`,
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectStation(st.id);
                }}
              >
                <span className="pin-icon">{st.icon}</span>
                <span className="pin-meta">
                  <span className="pin-label">{st.name.split(' ').slice(0, 2).join(' ')}</span>
                  <span className="pin-cost">
                    {cost.scrap > 0 && `🔩${cost.scrap}`}
                    {cost.water > 0 && ` 💧${cost.water}`}
                    {cost.power > 0 && ` ⚡${cost.power}`}
                    {cost.food > 0 && ` 🥫${cost.food}`}
                  </span>
                </span>
              </button>
            );
          }

          return (
            <React.Fragment key={st.id}>
              {/* Compact Built Station Badge */}
              <button
                type="button"
                className={`station-chip ${affordable ? 'can-upgrade' : ''} ${isSelected ? 'selected' : ''}`}
                style={{
                  left: `${st.anchor.x * 100}%`,
                  top: `${st.anchor.y * 100}%`,
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectStation(st.id);
                }}
              >
                <span className="chip-lv">Lv.{lv}</span>
                {worker && <span className="chip-worker">{worker.avatarEmoji}</span>}
                {affordable && <span className="chip-up-dot" />}
              </button>

              {/* Floating Harvest Orb (Tap or Swipe!) */}
              {readyToHarvest && st.yieldResource && (
                <button
                  type="button"
                  className={`harvest-orb ${buf >= maxBuf * 0.85 ? 'orb-full' : ''}`}
                  style={{
                    left: `${st.anchor.x * 100}%`,
                    top: `${Math.max(0.08, st.anchor.y - 0.058) * 100}%`,
                    borderColor: RESOURCE_META[st.yieldResource].color,
                    background: RESOURCE_META[st.yieldResource].bg,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    pointerDownRef.current = true;
                    onHarvestStation(st.id, st.anchor);
                  }}
                  onPointerEnter={() => handleOrbPointerEnter(st)}
                >
                  <span className="orb-emoji">{RESOURCE_META[st.yieldResource].emoji}</span>
                  <span className="orb-amt">+{buf}</span>
                </button>
              )}
            </React.Fragment>
          );
        })}

      {/* ACTIVE SURFACE CRISIS TARGETS */}
      {crisis &&
        crisis.targets.map((tgt) => {
          const hpPct = Math.max(0, (tgt.hp / tgt.maxHp) * 100);
          return (
            <button
              key={tgt.id}
              type="button"
              className={`crisis-target ${tgt.hitFlash > 0 ? 'hit' : ''}`}
              style={{
                left: `${tgt.x * 100}%`,
                top: `${tgt.y * 100}%`,
                borderColor: crisis.config.targetColor,
                boxShadow: `0 0 20px ${crisis.config.targetColor}`,
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                onHitCrisisTarget(tgt.id, tgt.x, tgt.y);
              }}
            >
              <span className="crisis-target-icon">{crisis.config.targetIcon}</span>
              <span className="crisis-hp-track">
                <span
                  className="crisis-hp-fill"
                  style={{
                    width: `${hpPct}%`,
                    background: crisis.config.targetColor,
                  }}
                />
              </span>
            </button>
          );
        })}

      {/* Floating Popups (+12 Scrap, CRIT!, BUILT!) */}
      <div className="floating-layer" aria-hidden="true">
        {floatingTexts.map((ft) => (
          <div
            key={ft.id}
            className="floating-text"
            style={{
              left: `${ft.x * 100}%`,
              top: `${ft.y * 100}%`,
              color: ft.color,
            }}
          >
            {ft.text}
          </div>
        ))}
      </div>
    </div>
  );
};
