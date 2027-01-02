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
  'bonk',
  'pout',
  'plead',
  'pet',
  'dangle',
  'happy',
  'hug',
  'kiss',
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

  const stageRef = useRef<HTMLDivElement | null>(null);
  const posXRef = useRef<number>(48); // percentage [12..88]
  const targetXRef = useRef<number>(48);
  const modeRef = useRef<'rest' | 'walk' | 'run' | 'interact' | 'drag'>('rest');
  const stepTickRef = useRef<number>(0);

  const [posX, setPosX] = useState<number>(48);
  const [liftY, setLiftY] = useState<number>(0);
  const [facing, setFacing] = useState<1 | -1>(1); // 1 = right, -1 = left
  const [pose, setPose] = useState<MascotPose>('idle');
  const [line, setLine] = useState<string>('');
  const [pop, setPop] = useState<{ id: number; text: string; kind: 'bonk' | 'pet' } | null>(null);
  const [combo, setCombo] = useState<number>(0);
  const [animTag, setAnimTag] = useState<'none' | 'bonk' | 'pet' | 'drop'>('none');
  const [bumpKey, setBumpKey] = useState<number>(0);

  const interactTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const popTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerDownRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    basePosX: number;
    dragged: boolean;
    petted: boolean;
  } | null>(null);
  const seqRef = useRef<number>(0);
  const partnerStatusRef = useRef(partnerStatus);
  const todayAllClearRef = useRef(todayAllClear);
  const gotHitRef = useRef(gotHit);

  useEffect(() => {
    partnerStatusRef.current = partnerStatus;
    todayAllClearRef.current = todayAllClear;
    gotHitRef.current = gotHit;
  }, [partnerStatus, todayAllClear, gotHit]);

  // Preload core poses right away
  useEffect(() => {
    for (const p of CORE_PRELOAD_POSES) {
      const img = new Image();
      img.src = `./mascots/${spritePrefix}_${p}.webp`;
    }
  }, [spritePrefix]);

  // Autonomous life brain: decide whether to walk, run, rest, or express context mood
  useEffect(() => {
    const decideNext = () => {
      if (modeRef.current === 'interact' || modeRef.current === 'drag') return;
      const roll = Math.random();

      if (roll < 0.52) {
        // Wander to a new spot on the stage
        const cur = posXRef.current;
        let next = 14 + Math.random() * 72;
        if (Math.abs(next - cur) < 16) {
          next = cur < 50 ? cur + 28 : cur - 28;
        }
        targetXRef.current = clamp(next, 12, 88);
        setFacing(targetXRef.current >= cur ? 1 : -1);
        const fast = roll < 0.14;
        modeRef.current = fast ? 'run' : 'walk';
        setPose(fast ? 'run' : 'walk1');
        if (fast) {
          setLine('哒哒哒跑过来找你~');
        } else {
          setLine('');
        }
        return;
      }

      // Pause and show a lively contextual or playful idle pose
      modeRef.current = 'rest';
      const hour = (new Date().getUTCHours() + 8) % 24;
      const statusHint = mapPartnerStatusToPose(partnerStatusRef.current);

      if (statusHint && roll < 0.72) {
        setPose(statusHint.pose);
        setLine(statusHint.line);
      } else if (todayAllClearRef.current && roll < 0.82) {
        setPose('cheer');
        setLine('今天待办全清零啦，真棒！');
      } else if (hour >= 23 || hour < 6) {
        setPose(roll < 0.84 ? 'sleep_deep' : 'sleepy');
        setLine('夜深啦，早点睡觉哦 Zzz');
      } else if (gotHitRef.current > 0 && roll < 0.85) {
        setPose('smug');
        setLine(`刚痛击了你 ${gotHitRef.current} 下，不服来战！`);
      } else {
        const ambient: Array<{ pose: MascotPose; line: string }> = [
          { pose: 'idle', line: '' },
          { pose: 'peek', line: '偷偷看你在干嘛~' },
          { pose: 'drink', line: '记得多喝水哦~' },
          { pose: 'jump', line: '伸个懒腰活动一下！' },
          { pose: 'phone', line: '刷到好玩的事想分享给你' },
          { pose: 'sleepy', line: '哈欠…有点犯困啦' },
          { pose: 'eat', line: '有点饿了，想吃好吃的' },
        ];
        const chosen = ambient[Math.floor(Math.random() * ambient.length)];
        setPose(chosen.pose);
        setLine(chosen.line);
      }
    };

    const brainTimer = setInterval(decideNext, 3400);
    // Start moving gently shortly after mount
    const initTimer = setTimeout(decideNext, 1400);
    return () => {
      clearInterval(brainTimer);
      clearTimeout(initTimer);
    };
  }, []);

  // Smooth locomotion tick (140ms step cadence for bouncy 2-frame walk/run)
  useEffect(() => {
    const moveTimer = setInterval(() => {
      if (modeRef.current !== 'walk' && modeRef.current !== 'run') return;
      const cur = posXRef.current;
      const target = targetXRef.current;
      const speed = modeRef.current === 'run' ? 4.8 : 2.3;
      const diff = target - cur;

      if (Math.abs(diff) <= speed) {
        posXRef.current = target;
        setPosX(target);
        modeRef.current = 'rest';
        setPose('idle');
        setLine('');
        return;
      }

      const next = clamp(cur + Math.sign(diff) * speed, 12, 88);
      posXRef.current = next;
      setPosX(next);

      if (modeRef.current === 'walk') {
        stepTickRef.current += 1;
        setPose(stepTickRef.current % 2 === 0 ? 'walk1' : 'walk2');
      }
    }, 140);
    return () => clearInterval(moveTimer);
  }, []);

  useEffect(() => {
    return () => {
      if (interactTimerRef.current) clearTimeout(interactTimerRef.current);
      if (popTimerRef.current) clearTimeout(popTimerRef.current);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    };
  }, []);

  const scheduleReturnToIdle = (delayMs = 2000) => {
    if (interactTimerRef.current) clearTimeout(interactTimerRef.current);
    interactTimerRef.current = setTimeout(() => {
      modeRef.current = 'rest';
      setPose('idle');
      setLine('');
      setCombo(0);
      setAnimTag('none');
    }, delayMs);
  };

  const showFloatingPop = (text: string, kind: 'bonk' | 'pet') => {
    seqRef.current += 1;
    setPop({ id: seqRef.current, text, kind });
    if (popTimerRef.current) clearTimeout(popTimerRef.current);
    popTimerRef.current = setTimeout(() => setPop(null), 700);
  };

  const triggerBonk = () => {
    modeRef.current = 'interact';
    const nextCombo = combo + 1;
    const pick = BONK_REACTIONS[Math.floor(Math.random() * BONK_REACTIONS.length)];
    const say = pick.lines[Math.floor(Math.random() * pick.lines.length)];
    triggerHaptic(12);
    setPose(pick.pose);
    setLine(say);
    setCombo(nextCombo);
    setAnimTag('bonk');
    setBumpKey((k) => k + 1);
    showFloatingPop(nextCombo >= 3 ? `${pick.pop} ×${nextCombo}` : pick.pop, 'bonk');
    onBonk();
    scheduleReturnToIdle(1900);
  };

  const triggerPet = () => {
    modeRef.current = 'interact';
    const pick = PET_REACTIONS[Math.floor(Math.random() * PET_REACTIONS.length)];
    const say = pick.lines[Math.floor(Math.random() * pick.lines.length)];
    triggerHaptic(8);
    setPose(pick.pose);
    setLine(say);
    setCombo(0);
    setAnimTag('pet');
    setBumpKey((k) => k + 1);
    showFloatingPop(pick.pop, 'pet');
    scheduleReturnToIdle(2400);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerDownRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      basePosX: posXRef.current,
      dragged: false,
      petted: false,
    };

    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      const st = pointerDownRef.current;
      if (st && !st.dragged) {
        st.petted = true;
        triggerPet();
      }
    }, 380);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const st = pointerDownRef.current;
    if (!st || st.id !== e.pointerId) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (!st.dragged && Math.hypot(dx, dy) > 10) {
      st.dragged = true;
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      modeRef.current = 'drag';
      setPose('dangle');
      setLine('诶诶别拎我呀！');
      setAnimTag('none');
      triggerHaptic(8);
    }

    if (st.dragged) {
      const rect = stageRef.current?.getBoundingClientRect();
      if (rect && rect.width > 0) {
        const pct = clamp(st.basePosX + (dx / rect.width) * 100, 10, 90);
        if (Math.abs(dx) > 4) setFacing(dx >= 0 ? 1 : -1);
        posXRef.current = pct;
        setPosX(pct);
      }
      setLiftY(clamp(dy, -28, 6));
    }
  };

  const handlePointerUpOrCancel = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const st = pointerDownRef.current;
    if (!st || st.id !== e.pointerId) return;
    pointerDownRef.current = null;
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    if (st.dragged) {
      setLiftY(0);
      modeRef.current = 'interact';
      setPose('pout');
      setLine('放下来啦！差点吓晕~');
      setAnimTag('drop');
      setBumpKey((k) => k + 1);
      scheduleReturnToIdle(1800);
      return;
    }

    if (!st.petted && e.type === 'pointerup') {
      triggerBonk();
    }
  };

  return (
    <section
      className={`mascot-playground ${viewerRole === 'me' ? 'is-xj' : 'is-xg'}`}
      aria-label={`${otherLabel}的日常小窝`}
    >
      <div className="mascot-bar-head">
        <div className="mascot-title-row">
          <span className="mascot-name">{otherLabel}在逛街</span>
          <span className="mascot-tap-pill">
            {combo >= 3 ? `连击 ×${combo}` : '轻点痛击 · 长按摸头 · 可拎起'}
          </span>
        </div>
        <div className="mascot-stats">
          <span>打 <strong>{myHits}</strong></span>
          <span className="mascot-dot-sep" aria-hidden="true">·</span>
          <span>挨 <strong>{gotHit}</strong></span>
        </div>
      </div>

      <div className="mascot-stage" ref={stageRef}>
        <div className="mascot-ground-line" aria-hidden="true" />

        <div
          className="mascot-actor"
          style={{
            left: `${posX}%`,
            transform: `translate(-50%, ${liftY}px)`,
          }}
        >
          {line && (
            <div className="mascot-speech-bubble" role="status">
              {line}
            </div>
          )}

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
            <span
              className="mascot-shadow"
              style={{ transform: `scale(${liftY < -4 ? 0.68 : 1})` }}
              aria-hidden="true"
            />
            <img
              key={`${spritePrefix}-${bumpKey}`}
              src={`./mascots/${spritePrefix}_${pose}.webp`}
              alt={otherLabel}
              className={`mascot-img is-pose-${pose} is-anim-${animTag} ${facing === -1 ? 'is-flip' : ''}`}
              width={86}
              height={86}
              draggable={false}
            />
          </button>
        </div>
      </div>
    </section>
  );
}
