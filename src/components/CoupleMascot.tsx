import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { getOtherRoleLabel } from '../lib/notes';
import type { BonkStats, MoodStatus, PersonRole } from '../types';

export type MascotPose =
  | 'idle'
  | 'bonk'
  | 'pout'
  | 'happy'
  | 'plead'
  | 'shy'
  | 'smug'
  | 'sleepy'
  | 'walk1'
  | 'walk2'
  | 'run'
  | 'jump'
  | 'pet'
  | 'dangle'
  | 'hug'
  | 'kiss'
  | 'eat'
  | 'drink'
  | 'work'
  | 'phone'
  | 'cheer'
  | 'shock'
  | 'sleep_deep'
  | 'peek';

const CORE_PRELOAD_POSES: MascotPose[] = [
  'idle',
  'walk1',
  'walk2',
  'run',
  'jump',
  'bonk',
  'pout',
  'plead',
  'pet',
  'dangle',
  'happy',
  'hug',
  'kiss',
  'peek',
];

const BONK_REACTIONS: Array<{ pose: MascotPose; lines: string[]; pop: string }> = [
  { pose: 'bonk', lines: ['哎哟！敲晕啦', '咚！好痛哦', '星星都转出来啦'], pop: '咚！' },
  { pose: 'pout', lines: ['哼！记小本本上了', '别打啦要生气了', '再敲我就咬你'], pop: '哼！' },
  { pose: 'plead', lines: ['呜呜求放过~', '错啦错啦别敲了', '赔你一杯奶茶'], pop: '呜！' },
  { pose: 'shock', lines: ['吓我一跳！', '哇啊突然袭击！', '干嘛偷袭人家'], pop: '哇！' },
  { pose: 'shy', lines: ['干嘛老戳人家…', '害羞啦别点了', '脸红红的'], pop: '嘿~' },
  { pose: 'smug', lines: ['反弹！打不着~', '略略略没用力', '看我反击！'], pop: '反弹！' },
  { pose: 'happy', lines: ['被你逗笑啦', '贴贴就不痛了', '好耶！'], pop: '♥' },
];

const PET_REACTIONS: Array<{ pose: MascotPose; lines: string[]; pop: string }> = [
  { pose: 'pet', lines: ['摸摸头好舒服~', '呼噜呼噜开心', '最喜欢被你顺毛'], pop: '♥ 顺毛' },
  { pose: 'hug', lines: ['张开手要抱抱！', '来一个大拥抱~', '贴贴充电中'], pop: '抱抱 ♥' },
  { pose: 'kiss', lines: ['啾咪！送你亲亲', 'mua~ 开心一整天', '偷偷亲一下'], pop: 'mua ♥' },
  { pose: 'shy', lines: ['嘿嘿有点害羞…', '揉乱头发啦~'], pop: '♥' },
];

function mapPartnerStatusToPose(status?: MoodStatus): { pose: MascotPose; line: string } | null {
  if (!status) return null;
  switch (status.code) {
    case 'eat':
      return { pose: 'eat', line: status.note ? `正在吃：${status.note}` : '干饭时间到，香喷喷~' };
    case 'milktea':
      return { pose: 'drink', line: status.note ? `喝奶茶中：${status.note}` : '吨吨吨喝奶茶，分你一口' };
    case 'work':
    case 'meeting':
    case 'busy':
      return { pose: 'work', line: status.note ? `认真搬砖：${status.note}` : '认真忙一会儿，忙完找你' };
    case 'sleepy':
    case 'nap':
      return { pose: 'sleep_deep', line: '好困呀…先眯一会儿 Zzz' };
    case 'game':
    case 'video':
      return { pose: 'phone', line: status.note ? `摸鱼中：${status.note}` : '刷手机摸鱼中~' };
    case 'hug':
    case 'miss':
      return { pose: 'hug', line: '想你啦，伸手要抱抱！' };
    case 'happy':
      return { pose: 'cheer', line: '今天心情超级好！' };
    case 'walk':
    case 'workout':
    case 'sun':
      return { pose: 'jump', line: '出来透透气，活力满满！' };
    default:
      return null;
  }
}

function triggerHaptic(ms: number) {
  try {
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function' &&
      (!('userActivation' in navigator) || navigator.userActivation.hasBeenActive)
    ) {
      navigator.vibrate(ms);
    }
  } catch {
    // Ignore unsupported vibration.
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getBounds() {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
  return {
    minX: 46,
    maxX: Math.max(120, vw - 46),
    minY: 136,
    maxY: Math.max(260, vh - 116),
  };
}

type PetMode = 'rest' | 'walk' | 'run' | 'hop' | 'interact' | 'drag';

interface PhysicsState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number;
  ty: number;
  facing: 1 | -1;
  mode: PetMode;
  phase: number;
  gaitStep: number;
  hopZ: number;
  hopVz: number;
  squashT: number;
  squashKind: 'none' | 'bonk' | 'drop' | 'pet';
  dragTilt: number;
  nextDecisionAt: number;
}

interface CoupleMascotProps {
  viewerRole: PersonRole;
  bonks: BonkStats;
  partnerStatus?: MoodStatus;
  todayAllClear?: boolean;
  onBonk: () => void;
}

export function CoupleMascot({
  viewerRole,
  bonks,
  partnerStatus,
  todayAllClear = false,
  onBonk,
}: CoupleMascotProps) {
  const spritePrefix = viewerRole === 'me' ? 'xj' : 'xg';
  const otherLabel = getOtherRoleLabel(viewerRole);
  const myHits = viewerRole === 'me' ? bonks.to_partner : bonks.to_me;
  const gotHit = viewerRole === 'me' ? bonks.to_me : bonks.to_partner;

  const actorRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const shadowRef = useRef<HTMLSpanElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);

  const initBounds = getBounds();
  const physRef = useRef<PhysicsState>({
    x: initBounds.maxX - 32,
    y: initBounds.maxY - 26,
    vx: 0,
    vy: 0,
    tx: initBounds.maxX - 32,
    ty: initBounds.maxY - 26,
    facing: -1,
    mode: 'rest',
    phase: 0,
    gaitStep: 0,
    hopZ: 0,
    hopVz: 0,
    squashT: 0,
    squashKind: 'none',
    dragTilt: 0,
    nextDecisionAt: performance.now() + 1200,
  });

  const poseRef = useRef<MascotPose>('idle');
  const [pose, setPoseState] = useState<MascotPose>('idle');
  const [line, setLine] = useState<string>('');
  const [pop, setPop] = useState<{ id: number; text: string; kind: 'bonk' | 'pet' } | null>(null);
  const [combo, setCombo] = useState<number>(0);

  const setPose = (next: MascotPose) => {
    if (poseRef.current !== next) {
      poseRef.current = next;
      setPoseState(next);
    }
  };

  const partnerStatusRef = useRef(partnerStatus);
  const todayAllClearRef = useRef(todayAllClear);
  const gotHitRef = useRef(gotHit);
  const myHitsRef = useRef(myHits);

  useEffect(() => {
    partnerStatusRef.current = partnerStatus;
    todayAllClearRef.current = todayAllClear;
    gotHitRef.current = gotHit;
    myHitsRef.current = myHits;
  }, [partnerStatus, todayAllClear, gotHit, myHits]);

  const interactTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const popTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seqRef = useRef<number>(0);

  const pointerRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    offsetX: number;
    offsetY: number;
    dragged: boolean;
    petted: boolean;
  } | null>(null);

  // Preload core poses so walk/interact transitions are instantaneous
  useEffect(() => {
    for (const p of CORE_PRELOAD_POSES) {
      const img = new Image();
      img.src = `./mascots/${spritePrefix}_${p}.webp`;
    }
  }, [spritePrefix]);

  const showBubble = (text: string, durationMs = 2600) => {
    setLine(text);
    if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    if (text) {
      bubbleTimerRef.current = setTimeout(() => setLine(''), durationMs);
    }
  };

  const showFloatingPop = (text: string, kind: 'bonk' | 'pet') => {
    seqRef.current += 1;
    setPop({ id: seqRef.current, text, kind });
    if (popTimerRef.current) clearTimeout(popTimerRef.current);
    popTimerRef.current = setTimeout(() => setPop(null), 700);
  };

  // 60fps requestAnimationFrame physics & autonomous roaming loop
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const pickNextAction = (now: number) => {
      const p = physRef.current;
      const b = getBounds();
      const roll = Math.random();

      // 58% chance: stroll or sprint freely across the 2D viewport
      if (roll < 0.58) {
        let tx = b.minX + Math.random() * (b.maxX - b.minX);
        let ty = b.minY + Math.random() * (b.maxY - b.minY);
        // Ensure a meaningful stride distance
        if (Math.hypot(tx - p.x, ty - p.y) < 75) {
          tx = p.x < (b.minX + b.maxX) / 2 ? b.maxX - 24 : b.minX + 24;
          ty = clamp(p.y + (Math.random() - 0.5) * 220, b.minY, b.maxY);
        }
        p.tx = tx;
        p.ty = ty;
        p.facing = tx >= p.x ? 1 : -1;
        const fast = roll < 0.16;
        p.mode = fast ? 'run' : 'walk';
        p.phase = 0;
        p.gaitStep = 0;
        setPose(fast ? 'run' : 'walk1');
        if (fast) showBubble('哒哒哒跑过来找你~', 1800);
        p.nextDecisionAt = now + 5000;
        return;
      }

      // 10% chance: cheerful spontaneous mini-hop in place
      if (roll < 0.68) {
        p.mode = 'hop';
        p.hopZ = 0;
        p.hopVz = 240;
        setPose('jump');
        showBubble('蹦一下，活力满满！', 1600);
        p.nextDecisionAt = now + 1800;
        return;
      }

      // 32% chance: pause & express context-aware living state
      p.mode = 'rest';
      p.vx = 0;
      p.vy = 0;
      const hour = (new Date().getUTCHours() + 8) % 24;
      const statusHint = mapPartnerStatusToPose(partnerStatusRef.current);

      if (statusHint && roll < 0.80) {
        setPose(statusHint.pose);
        showBubble(statusHint.line, 3000);
      } else if (todayAllClearRef.current && roll < 0.86) {
        setPose('cheer');
        showBubble('今天待办全清零啦，真棒！', 3000);
      } else if (hour >= 23 || hour < 6) {
        setPose(roll < 0.88 ? 'sleep_deep' : 'sleepy');
        showBubble('夜深啦，早点睡觉哦 Zzz', 3000);
      } else if (gotHitRef.current > 0 && roll < 0.88) {
        setPose('smug');
        showBubble(`刚痛击了你 ${gotHitRef.current} 下，不服来战！`, 2800);
      } else {
        const nearEdge = p.x < b.minX + 36 || p.x > b.maxX - 36;
        if (nearEdge) {
          setPose('peek');
          showBubble('在边边偷偷看你~', 2400);
        } else {
          const ambient: Array<{ pose: MascotPose; line: string }> = [
            { pose: 'idle', line: '' },
            { pose: 'drink', line: '记得多喝水哦~' },
            { pose: 'phone', line: '刷到好玩的事想分享给你' },
            { pose: 'eat', line: '有点饿了，想吃好吃的' },
            { pose: 'sleepy', line: '哈欠…有点犯困啦' },
          ];
          const chosen = ambient[Math.floor(Math.random() * ambient.length)];
          setPose(chosen.pose);
          if (chosen.line) showBubble(chosen.line, 2400);
        }
      }
      p.nextDecisionAt = now + 2600 + Math.random() * 2400;
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const p = physRef.current;
      const b = getBounds();

      // Clamp if viewport resized
      if (p.mode !== 'drag') {
        p.x = clamp(p.x, b.minX, b.maxX);
        p.y = clamp(p.y, b.minY, b.maxY);
      }

      if ((p.mode === 'rest' || p.mode === 'walk' || p.mode === 'run') && now >= p.nextDecisionAt) {
        pickNextAction(now);
      }

      let bodyBounceY = 0;
      let bodyTiltDeg = 0;
      let scaleX = 1;
      let scaleY = 1;

      if (p.mode === 'walk' || p.mode === 'run') {
        const dx = p.tx - p.x;
        const dy = p.ty - p.y;
        const dist = Math.hypot(dx, dy);
        const maxSpeed = p.mode === 'run' ? 148 : 74;

        if (dist < 10) {
          p.x = p.tx;
          p.y = p.ty;
          p.vx = 0;
          p.vy = 0;
          p.mode = 'rest';
          setPose('idle');
          p.nextDecisionAt = now + 1500 + Math.random() * 2000;
        } else {
          // Smooth steering with gentle ease-in / ease-out near arrival
          const desiredSpeed = Math.min(maxSpeed, Math.max(36, dist * 2.2));
          const dvx = (dx / dist) * desiredSpeed;
          const dvy = (dy / dist) * desiredSpeed;
          const blend = Math.min(1, dt * 7);
          p.vx += (dvx - p.vx) * blend;
          p.vy += (dvy - p.vy) * blend;
          p.x = clamp(p.x + p.vx * dt, b.minX, b.maxX);
          p.y = clamp(p.y + p.vy * dt, b.minY, b.maxY);

          if (Math.abs(p.vx) > 6) {
            p.facing = p.vx >= 0 ? 1 : -1;
          }

          // Smooth organic stride bounce + gait cycle
          const freq = p.mode === 'run' ? 15.5 : 10.5;
          p.phase += dt * freq;
          const sinP = Math.sin(p.phase);
          bodyBounceY = -Math.abs(sinP) * (p.mode === 'run' ? 9.5 : 6.5);
          bodyTiltDeg = sinP * (p.mode === 'run' ? 7 : 4.5);
          // Subtle squash on foot contact
          const contact = 1 - Math.abs(sinP);
          scaleX = 1 + contact * 0.04;
          scaleY = 1 - contact * 0.04;

          if (p.mode === 'walk') {
            const stepIdx = Math.floor(p.phase / Math.PI) % 2;
            setPose(stepIdx === 0 ? 'walk1' : 'walk2');
          }
        }
      } else if (p.mode === 'hop') {
        p.hopZ += p.hopVz * dt;
        p.hopVz -= 820 * dt;
        if (p.hopZ <= 0) {
          p.hopZ = 0;
          p.hopVz = 0;
          p.mode = 'rest';
          p.squashT = 0.001;
          p.squashKind = 'drop';
          setPose('happy');
          p.nextDecisionAt = now + 1800;
        }
        bodyBounceY = -p.hopZ;
      } else if (p.mode === 'drag') {
        p.phase += dt * 7;
        p.dragTilt += (0 - p.dragTilt) * Math.min(1, dt * 8);
        bodyTiltDeg = clamp(p.dragTilt + Math.sin(p.phase) * 5, -20, 20);
        bodyBounceY = -12;
      } else {
        // Gentle breathing idle
        p.phase += dt * 2.6;
        const breath = Math.sin(p.phase);
        bodyBounceY = -Math.max(0, breath) * 2.2;
        scaleY = 1 + breath * 0.022;
        scaleX = 1 - breath * 0.015;
      }

      // Spring squash-and-stretch overlay for bonk / drop / pet
      if (p.squashKind !== 'none') {
        p.squashT += dt;
        if (p.squashKind === 'bonk') {
          const t = p.squashT / 0.42;
          if (t >= 1) {
            p.squashKind = 'none';
          } else {
            const damp = Math.exp(-5 * t) * Math.sin(t * Math.PI * 2.2);
            scaleX = 1 + damp * 0.28;
            scaleY = 1 - damp * 0.28;
            bodyTiltDeg += damp * -10;
          }
        } else if (p.squashKind === 'drop') {
          const t = p.squashT / 0.36;
          if (t >= 1) {
            p.squashKind = 'none';
          } else {
            const damp = Math.exp(-5 * t) * Math.sin(t * Math.PI * 1.8);
            scaleX = 1 + damp * 0.2;
            scaleY = 1 - damp * 0.2;
          }
        } else if (p.squashKind === 'pet') {
          bodyTiltDeg += Math.sin(p.squashT * 8) * 3.5;
          if (p.squashT > 2.2) p.squashKind = 'none';
        }
      }

      // Apply GPU-accelerated transforms directly to DOM (60fps, zero React re-renders!)
      if (actorRef.current) {
        actorRef.current.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      }
      if (imgRef.current) {
        const flip = p.facing === -1 ? -1 : 1;
        imgRef.current.style.transform = `translate3d(0, ${bodyBounceY.toFixed(1)}px, 0) rotate(${bodyTiltDeg.toFixed(1)}deg) scale(${(flip * scaleX).toFixed(3)}, ${scaleY.toFixed(3)})`;
      }
      if (shadowRef.current) {
        const heightFactor = clamp(1 - Math.abs(bodyBounceY) / 42, 0.52, 1.05);
        shadowRef.current.style.transform = `translateX(-50%) scale(${heightFactor.toFixed(2)})`;
        shadowRef.current.style.opacity = String(clamp(0.14 * heightFactor, 0.05, 0.16));
      }
      if (bubbleRef.current) {
        const bw = bubbleRef.current.getBoundingClientRect().width || 160;
        const vw = window.innerWidth || 390;
        const half = bw / 2;
        const bx = clamp(p.x, 12 + half, Math.max(12 + half, vw - 12 - half));
        const by = Math.max(60, p.y - 110);
        bubbleRef.current.style.transform = `translate3d(${bx.toFixed(1)}px, ${by.toFixed(1)}px, 0) translateX(-50%)`;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  useEffect(() => {
    return () => {
      if (interactTimerRef.current) clearTimeout(interactTimerRef.current);
      if (popTimerRef.current) clearTimeout(popTimerRef.current);
      if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    };
  }, []);

  const scheduleResumeRoaming = (delayMs = 1800) => {
    if (interactTimerRef.current) clearTimeout(interactTimerRef.current);
    interactTimerRef.current = setTimeout(() => {
      const p = physRef.current;
      p.mode = 'rest';
      p.squashKind = 'none';
      p.nextDecisionAt = performance.now() + 900;
      setPose('idle');
      setCombo(0);
    }, delayMs);
  };

  const triggerBonk = () => {
    const p = physRef.current;
    p.mode = 'interact';
    p.vx = 0;
    p.vy = 0;
    p.squashT = 0.001;
    p.squashKind = 'bonk';

    const nextCombo = combo + 1;
    const pick = BONK_REACTIONS[Math.floor(Math.random() * BONK_REACTIONS.length)];
    const say = pick.lines[Math.floor(Math.random() * pick.lines.length)];
    const nextMyHits = myHitsRef.current + 1;

    triggerHaptic(12);
    setPose(pick.pose);
    setCombo(nextCombo);
    showBubble(`${say}（打 ${nextMyHits} · 挨 ${gotHitRef.current}）`, 2200);
    showFloatingPop(nextCombo >= 3 ? `${pick.pop} ×${nextCombo}` : pick.pop, 'bonk');
    onBonk();
    scheduleResumeRoaming(1850);
  };

  const triggerPet = () => {
    const p = physRef.current;
    p.mode = 'interact';
    p.vx = 0;
    p.vy = 0;
    p.squashT = 0.001;
    p.squashKind = 'pet';

    const pick = PET_REACTIONS[Math.floor(Math.random() * PET_REACTIONS.length)];
    const say = pick.lines[Math.floor(Math.random() * pick.lines.length)];

    triggerHaptic(8);
    setPose(pick.pose);
    setCombo(0);
    showBubble(say, 2400);
    showFloatingPop(pick.pop, 'pet');
    scheduleResumeRoaming(2300);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = physRef.current;
    pointerRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      offsetX: p.x - e.clientX,
      offsetY: p.y - e.clientY,
      dragged: false,
      petted: false,
    };

    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      const st = pointerRef.current;
      if (st && !st.dragged) {
        st.petted = true;
        triggerPet();
      }
    }, 360);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const st = pointerRef.current;
    if (!st || st.id !== e.pointerId) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    const p = physRef.current;

    if (!st.dragged && Math.hypot(dx, dy) > 10) {
      st.dragged = true;
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      p.mode = 'drag';
      p.vx = 0;
      p.vy = 0;
      p.squashKind = 'none';
      setPose('dangle');
      showBubble('诶诶别拎我呀！', 4000);
      triggerHaptic(8);
    }

    if (st.dragged) {
      const b = getBounds();
      const stepDx = e.clientX - st.lastX;
      st.lastX = e.clientX;
      p.x = clamp(e.clientX + st.offsetX, b.minX, b.maxX);
      p.y = clamp(e.clientY + st.offsetY, b.minY, b.maxY);
      p.dragTilt = clamp(p.dragTilt + stepDx * 0.9, -22, 22);
      if (Math.abs(stepDx) > 2) p.facing = stepDx >= 0 ? 1 : -1;
    }
  };

  const handlePointerUpOrCancel = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const st = pointerRef.current;
    if (!st || st.id !== e.pointerId) return;
    pointerRef.current = null;
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    if (st.dragged) {
      const p = physRef.current;
      p.mode = 'interact';
      p.squashT = 0.001;
      p.squashKind = 'drop';
      setPose('pout');
      showBubble('放下来啦！差点吓晕~', 1900);
      scheduleResumeRoaming(1700);
      return;
    }

    if (!st.petted && e.type === 'pointerup') {
      triggerBonk();
    }
  };

  return (
    <div className="mascot-overlay" aria-label={`${otherLabel}桌宠互动层`}>
      {line && (
        <div className="mascot-speech-bubble" ref={bubbleRef} role="status">
          {line}
        </div>
      )}

      <div className="mascot-roamer" ref={actorRef}>
        {pop && (
          <span
            key={pop.id}
            className={`mascot-pop ${pop.kind === 'pet' ? 'is-pet' : ''}`}
            aria-hidden="true"
          >
            {pop.text}
          </span>
        )}

        <button
          type="button"
          className="mascot-actor-btn"
          data-bonks={`${myHits}:${gotHit}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUpOrCancel}
          onPointerCancel={handlePointerUpOrCancel}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              triggerBonk();
            }
          }}
          aria-label={`与${otherLabel}互动：轻点痛击，长按摸头，拖动拎起`}
        >
          <span className="mascot-shadow" ref={shadowRef} aria-hidden="true" />
          <img
            ref={imgRef}
            src={`./mascots/${spritePrefix}_${pose}.webp`}
            alt={otherLabel}
            className="mascot-img"
            width={78}
            height={78}
            draggable={false}
          />
        </button>
      </div>
    </div>
  );
}
