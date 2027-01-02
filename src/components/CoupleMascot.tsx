import { useEffect, useRef, useState } from 'react';
import { getOtherRoleLabel } from '../lib/notes';
import type { BonkStats, PersonRole } from '../types';

export type MascotPose = 'idle' | 'bonk' | 'pout' | 'happy' | 'plead' | 'shy' | 'smug' | 'sleepy';

const ALL_POSES: MascotPose[] = ['idle', 'bonk', 'pout', 'happy', 'plead', 'shy', 'smug', 'sleepy'];
const BONK_POSES: Array<{ pose: MascotPose; lines: string[]; pop: string }> = [
  { pose: 'bonk', lines: ['哎哟！敲晕啦', '咚！好痛哦', '星星都转出来啦'], pop: '咚！' },
  { pose: 'pout', lines: ['哼！记小本本上了', '别打啦要生气了', '再敲我就咬你'], pop: '哼！' },
  { pose: 'plead', lines: ['呜呜求放过~', '错啦错啦别敲了', '赔你一杯奶茶'], pop: '呜！' },
  { pose: 'shy', lines: ['干嘛老戳人家…', '害羞啦别点了', '脸红红的'], pop: '嘿~' },
  { pose: 'smug', lines: ['反弹！打不着~', '略略略没用力', '看我反击！'], pop: '反弹！' },
  { pose: 'happy', lines: ['摸摸头就不气啦', '抱抱就不痛了', '好耶贴贴！'], pop: '♥' },
];

function triggerGentleBonkHaptic() {
  try {
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function' &&
      (!('userActivation' in navigator) || navigator.userActivation.hasBeenActive)
    ) {
      navigator.vibrate(12);
    }
  } catch {
    // Ignore unsupported vibration.
  }
}

interface CoupleMascotProps {
  viewerRole: PersonRole;
  bonks: BonkStats;
  onBonk: () => void;
}

export function CoupleMascot({ viewerRole, bonks, onBonk }: CoupleMascotProps) {
  // On 'me' (小高)'s phone, show 小姜 ('xj'). On 'partner' (小姜)'s phone, show 小高 ('xg').
  const spritePrefix = viewerRole === 'me' ? 'xj' : 'xg';
  const otherLabel = getOtherRoleLabel(viewerRole);
  const myHits = viewerRole === 'me' ? bonks.to_partner : bonks.to_me;
  const gotHit = viewerRole === 'me' ? bonks.to_me : bonks.to_partner;

  const [pose, setPose] = useState<MascotPose>('idle');
  const [line, setLine] = useState<string>('');
  const [pop, setPop] = useState<{ id: number; text: string } | null>(null);
  const [combo, setCombo] = useState<number>(0);
  const [bumpKey, setBumpKey] = useState<number>(0);

  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const popTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seqRef = useRef<number>(0);

  // Preload all 8 poses smoothly after mount so taps switch instantaneously
  useEffect(() => {
    for (const p of ALL_POSES) {
      const img = new Image();
      img.src = `./mascots/${spritePrefix}_${p}.webp`;
    }
  }, [spritePrefix]);

  // Occasional lively idle variation (sleepy / smug / idle)
  useEffect(() => {
    const id = setInterval(() => {
      setPose((curr) => {
        if (curr === 'idle') {
          const r = Math.random();
          if (r < 0.22) return 'sleepy';
          if (r < 0.4) return 'smug';
          return 'idle';
        }
        if (curr === 'sleepy' || curr === 'smug') {
          return 'idle';
        }
        return curr;
      });
    }, 6500);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
      if (popTimerRef.current) clearTimeout(popTimerRef.current);
    };
  }, []);

  const handleTap = () => {
    seqRef.current += 1;
    const nextCombo = combo + 1;
    const pick = BONK_POSES[Math.floor(Math.random() * BONK_POSES.length)];
    const say = pick.lines[Math.floor(Math.random() * pick.lines.length)];

    triggerGentleBonkHaptic();
    setPose(pick.pose);
    setLine(say);
    setCombo(nextCombo);
    setBumpKey((k) => k + 1);
    setPop({ id: seqRef.current, text: nextCombo >= 3 ? `${pick.pop} ×${nextCombo}` : pick.pop });
    onBonk();

    if (popTimerRef.current) clearTimeout(popTimerRef.current);
    popTimerRef.current = setTimeout(() => setPop(null), 650);

    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    resetTimerRef.current = setTimeout(() => {
      setPose('idle');
      setLine('');
      setCombo(0);
    }, 1800);
  };

  return (
    <section className={`mascot-banner ${viewerRole === 'me' ? 'is-xj' : 'is-xg'}`} aria-label={`痛击${otherLabel}`}>
      <button
        type="button"
        className="mascot-hit-area"
        onClick={handleTap}
        aria-label={`点一下痛击${otherLabel}`}
      >
        <div className="mascot-avatar-wrap">
          {pop && (
            <span key={pop.id} className="mascot-pop" aria-hidden="true">
              {pop.text}
            </span>
          )}
          <img
            key={`${spritePrefix}-${pose}-${bumpKey}`}
            src={`./mascots/${spritePrefix}_${pose}.webp`}
            alt={otherLabel}
            className={`mascot-img is-pose-${pose} ${bumpKey > 0 && combo > 0 ? 'is-bonking' : ''}`}
            width={76}
            height={76}
            draggable={false}
          />
        </div>

        <div className="mascot-info">
          <div className="mascot-title-row">
            <span className="mascot-name">痛击{otherLabel}</span>
            <span className="mascot-tap-pill">{combo >= 3 ? `连击 ×${combo}` : '点一下'}</span>
          </div>
          <span className="mascot-speech">
            {line || (gotHit > 0 ? `今日被${otherLabel}痛击 ${gotHit} 下，快反击！` : `今日已痛击 ${myHits} 下 · 点ta换表情`)}
          </span>
          <div className="mascot-stats">
            <span>我打了 <strong>{myHits}</strong></span>
            <span className="mascot-dot-sep" aria-hidden="true">·</span>
            <span>被打 <strong>{gotHit}</strong></span>
          </div>
        </div>
      </button>
    </section>
  );
}
