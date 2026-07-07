import { useEffect, useRef, useState } from 'react';
import { Application, Assets, Container, Graphics } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { PROJECTILE } from '@wn/shared';
import { FxSystem } from '../engine/fx/Particles';
import { SpoilsFx } from '../engine/fx/Spoils';

/**
 * The FX Lab (`?fx` on the dev URL) — the isolated firing range for the Terraria-style particle
 * system (docs/DESIGN/particle-fx.md §4). It REPLACES the whole app in main.tsx, so nothing from
 * the town/battle loop is even constructed: effects are proven here, then imported by BattleStage.
 *
 * A launcher (left) fires lab-local projectiles at the target block (right). STONE / SPEAR /
 * ARROW fly at their REAL sim speeds + lob arcs (@wn/shared PROJECTILE — 440/640/900 px/s, the
 * speed ladder); BULLET and ROCKET are lab-only kinds awaiting a weapon spec; the FLAMETHROWER
 * is a held-trigger emission stream, no projectile entity at all. Trails emit on a 20 Hz
 * accumulator to mirror the battle sim's tick rate, so the particle budget measured here is the
 * budget the raid will actually spend.
 */

type LabKind = 'stone' | 'spear' | 'arrow' | 'bullet' | 'rocket';

interface LabShot {
  kind: LabKind;
  t: number;        // 0..1 flight progress
  dur: number;      // seconds for the full flight
  fromX: number; fromY: number;
  toX: number; toY: number;
  arc: number;      // lob height as a fraction of distance (stone)
  gfx: Graphics;
}

const TRAIL_HZ = 20; // battle-sim tick rate — trails here must cost what they'll cost in a raid

function drawShot(kind: LabKind): Graphics {
  const g = new Graphics();
  if (kind === 'stone') {
    g.circle(0, 0, 6).fill({ color: 0x5b544a }).stroke({ width: 1, color: 0x2c2822 });
    g.circle(-1.8, -1.8, 2.4).fill({ color: 0x938a7c });
  } else if (kind === 'arrow') { // same silhouette the battle renderer draws
    g.moveTo(-11, 0).lineTo(8, 0).stroke({ width: 2, color: 0x3f3120 });
    g.poly([12, 0, 7, -3, 7, 3]).fill({ color: 0xd7dade }).stroke({ width: 0.75, color: 0x5a5f66 });
    g.moveTo(-11, 0).lineTo(-14, -3).moveTo(-11, 0).lineTo(-14, 3).stroke({ width: 1.25, color: 0xd8d2c4 });
  } else if (kind === 'spear') {
    g.moveTo(-15, 0).lineTo(11, 0).stroke({ width: 2.5, color: 0x50412f });
    g.poly([17, 0, 10, -3.5, 10, 3.5]).fill({ color: 0xccd0d4 }).stroke({ width: 0.75, color: 0x5a5f66 });
  } else if (kind === 'bullet') {
    g.roundRect(-5, -1.5, 10, 3, 1.5).fill({ color: 0xffe9a0 });
  } else { // rocket — grey body, nose cone, fin
    g.roundRect(-10, -3, 17, 6, 2).fill({ color: 0x8f9296 }).stroke({ width: 1, color: 0x43464a });
    g.poly([7, -3, 13, 0, 7, 3]).fill({ color: 0xb8452e });
    g.poly([-10, -3, -14, -6, -9, 0]).fill({ color: 0x6a6e73 });
    g.poly([-10, 3, -14, 6, -9, 0]).fill({ color: 0x6a6e73 });
  }
  return g;
}

export function FxLab() {
  const hostRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<{ fire: (k: LabKind) => void; boom: () => void; flame: () => void; loot: () => void; clear: () => void; setBarrage: (on: boolean) => void } | null>(null);
  const [stats, setStats] = useState({ particles: 0, fps: 0 });
  const [barrage, setBarrage] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let dead = false;
    const app = new Application();
    const fx = new FxSystem();
    const spoils = new SpoilsFx(fx); // the shared loot presentation, on its flat fallback layer
    const shots: LabShot[] = [];
    const shotLayer = new Container();
    let trailAcc = 0;   // 20 Hz trail-emission accumulator
    let barrageOn = false;
    let barrageAcc = 0;
    let statAcc = 0;
    let flamerT = 0;    // seconds of flamethrower trigger remaining
    let labTime = 0;    // running clock for the jet's waver

    const boot = async () => {
      await app.init({ background: '#191713', resizeTo: host, antialias: true });
      if (dead) { app.destroy(true, { children: true }); return; }
      host.appendChild(app.canvas);
      fx.init(app.renderer);

      const W = () => app.renderer.width / app.renderer.resolution;
      const H = () => app.renderer.height / app.renderer.resolution;
      const groundY = () => H() * 0.68;
      const muzzle = () => ({ x: W() * 0.12, y: groundY() - 46 });
      const target = () => ({ x: W() * 0.82, y: groundY() - 34 });

      // the range: ground line, launcher post, target block — redrawn on resize
      const scenery = new Graphics();
      const drawScenery = () => {
        scenery.clear();
        const gy = groundY();
        scenery.moveTo(0, gy).lineTo(W(), gy).stroke({ width: 2, color: 0x3a362e });
        for (let x = 40; x < W(); x += 120) scenery.moveTo(x, gy + 8).lineTo(x + 34, gy + 8).stroke({ width: 1, color: 0x2c2a24 }); // range markers
        const m = muzzle();
        scenery.roundRect(m.x - 10, m.y + 6, 20, gy - m.y - 6, 3).fill({ color: 0x4a443b }); // launcher post
        scenery.circle(m.x, m.y, 9).fill({ color: 0x6b6154 }).stroke({ width: 2, color: 0x2c2822 });
        const t = target();
        scenery.roundRect(t.x - 26, t.y - 30, 52, gy - t.y + 30, 4).fill({ color: 0x5b544a }).stroke({ width: 2, color: 0x2c2822 }); // target block
        scenery.moveTo(t.x - 26, t.y - 8).lineTo(t.x + 26, t.y - 8).stroke({ width: 2, color: 0x45403a });
      };
      drawScenery();
      app.renderer.on('resize', drawScenery);

      app.stage.addChild(scenery);
      app.stage.addChild(shotLayer);
      app.stage.addChild(spoils.lootLayer);    // tossed icons land here (no iso scene in the lab)
      app.stage.addChild(fx.layer);
      app.stage.addChild(spoils.floaterLayer); // rising +N readouts, above everything

      // real game icons for the loot drop (resources + a few named parts)
      const RES_TONE = { biological: 0xbfe6a8, mineral: 0x8ec5ec, mechanical: 0xe6a55c } as const;
      const lootTex: { res: Record<string, Texture>; parts: Texture[] } = { res: {}, parts: [] };
      await Promise.all([
        ...(['biological', 'mineral', 'mechanical'] as const).map(async (r) => { lootTex.res[r] = await Assets.load<Texture>(`/sprites/icons/icon-resource-${r}.png`); }),
        ...['car-battery', 'mug', 'rope', 'knife'].map(async (id) => { lootTex.parts.push(await Assets.load<Texture>(`/sprites/icons/icon-part-${id}.png`)); }),
      ]);

      const fire = (kind: LabKind) => {
        const m = muzzle(), t = target();
        const toY = t.y + (Math.random() * 36 - 18); // spread over the target block
        const dist = Math.hypot(t.x - m.x, toY - m.y);
        // stone/spear/arrow use the sim's REAL speeds + lob arcs; bullet/rocket are lab-only guesses
        const simKind = kind === 'stone' || kind === 'spear' || kind === 'arrow';
        const speed = simKind ? PROJECTILE[kind].speed : kind === 'bullet' ? 1500 : 620;
        const gfx = drawShot(kind);
        gfx.position.set(m.x, m.y);
        shotLayer.addChild(gfx);
        shots.push({ kind, t: 0, dur: dist / speed, fromX: m.x, fromY: m.y, toX: t.x - 20, toY, arc: simKind ? PROJECTILE[kind].arc : 0, gfx });
        if (kind === 'bullet' || kind === 'rocket') fx.bulletMuzzle(m.x + 10, m.y - 2, Math.atan2(toY - m.y, t.x - m.x));
      };
      const boom = () => fx.explosion(W() * 0.5, groundY() - 60, 1.5);

      // the whole spoils sequence, as shipped: PART icons TOSS out of the target block and lie on
      // the range (hover-sweepable), while each RESOURCE POPS up + arcs to a side carrying its
      // tone-coloured +N as a subtitle (SpoilsFx.popGain).
      const loot = () => {
        const t = target(), gy = groundY();
        let k = 0;
        const throwOne = (tex: Texture, scale: number) => {
          const ang = 0.6 + k * 1.9;
          const dist = 70 + (k % 4) * 34;
          spoils.toss(tex, scale, t.x, t.y - 30, t.x + Math.cos(ang) * dist, gy + 6 + (k % 3) * 8, k);
          k++;
        };
        for (let i = 0; i < 2 + ((Math.random() * 3) | 0); i++) throwOne(lootTex.parts[(Math.random() * lootTex.parts.length) | 0]!, 0.85);
        let pk = 0;
        for (const r of ['biological', 'mineral', 'mechanical'] as const) {
          if (Math.random() < 0.75) spoils.popGain(lootTex.res[r]!, RES_TONE[r], 1 + ((Math.random() * 40) | 0), t.x, gy, pk++);
        }
      };

      // hover-to-sweep works on the range too (parity with the town)
      app.canvas.addEventListener('pointermove', (e) => {
        const r = app.canvas.getBoundingClientRect();
        spoils.sweepAt(e.clientX - r.left, e.clientY - r.top);
      });

      app.canvas.addEventListener('pointerdown', (e) => {
        const r = app.canvas.getBoundingClientRect();
        fx.explosion(e.clientX - r.left, e.clientY - r.top, 1);
      });

      app.ticker.add(() => {
        const dtMs = app.ticker.deltaMS;
        const dt = Math.min(dtMs, 100) / 1000;

        // advance flights; emit trails on the 20 Hz accumulator (parity with the battle tick)
        trailAcc += dt;
        const emit = trailAcc >= 1 / TRAIL_HZ;
        if (emit) trailAcc %= 1 / TRAIL_HZ;
        for (let i = shots.length - 1; i >= 0; i--) {
          const s = shots[i]!;
          // rockets accelerate off the rail (easing t²-flavoured); stone/bullet fly linear
          const adv = s.kind === 'rocket' ? (0.35 + 1.3 * s.t) * (dt / s.dur) : dt / s.dur;
          s.t = Math.min(1, s.t + adv);
          const x = s.fromX + (s.toX - s.fromX) * s.t;
          const yLine = s.fromY + (s.toY - s.fromY) * s.t;
          const dist = Math.hypot(s.toX - s.fromX, s.toY - s.fromY);
          const y = yLine - dist * s.arc * Math.sin(Math.PI * s.t);
          const ang = Math.atan2(y - s.gfx.y, x - s.gfx.x);
          s.gfx.position.set(x, y);
          if (s.kind !== 'stone') s.gfx.rotation = ang;
          if (emit) {
            if (s.kind === 'stone') fx.stoneTrail(x, y);
            else if (s.kind === 'spear' || s.kind === 'arrow') fx.streakTrail(x, y);
            else if (s.kind === 'bullet') fx.bulletTrail(x, y, ang);
            else fx.rocketTrail(x, y, ang);
          }
          if (s.t >= 1) { // arrival → the impact burst (spear thuds harder than the arrow)
            if (s.kind === 'stone') fx.stoneImpact(x, y);
            else if (s.kind === 'spear') fx.dustPuff(x, y, 0.8);
            else if (s.kind === 'arrow') fx.dustPuff(x, y, 0.5);
            else if (s.kind === 'bullet') fx.bulletImpact(x, y, ang);
            else fx.explosion(x, y, 1.4);
            shotLayer.removeChild(s.gfx);
            s.gfx.destroy();
            shots[i] = shots[shots.length - 1]!;
            shots.pop();
          }
        }

        labTime += dt;
        if (flamerT > 0) { // flamethrower: a held-trigger emission stream — no projectile entity
          flamerT -= dt;
          if (emit) {
            const m = muzzle(), tg = target();
            const aim = Math.atan2(tg.y - 26 - m.y, tg.x - m.x) + Math.sin(labTime * 7) * 0.05; // hose waver
            fx.flameJet(m.x + 10, m.y - 2, aim);
          }
        }

        if (barrageOn) { // stress test: continuous random fire across the whole arsenal
          barrageAcc += dt;
          if (barrageAcc >= 0.28) {
            barrageAcc = 0;
            if (Math.random() < 0.15) flamerT = Math.max(flamerT, 0.9); // a squirt of dragon breath
            else fire((['stone', 'spear', 'arrow', 'bullet', 'rocket'] as const)[(Math.random() * 5) | 0]!);
          }
        }

        fx.update(dtMs);
        spoils.update(dtMs);

        statAcc += dt;
        if (statAcc >= 0.25) {
          statAcc = 0;
          setStats({ particles: fx.count(), fps: Math.round(app.ticker.FPS) });
        }
      });

      (window as unknown as Record<string, unknown>)['__fxlab'] = { spoils, app }; // dev probe
      apiRef.current = {
        fire,
        boom,
        flame: () => { flamerT = 2.2; },
        loot,
        clear: () => {
          fx.clear();
          spoils.clear();
          flamerT = 0;
          for (const s of shots) { shotLayer.removeChild(s.gfx); s.gfx.destroy(); }
          shots.length = 0;
        },
        setBarrage: (on) => { barrageOn = on; },
      };
    };
    void boot();

    return () => {
      dead = true;
      apiRef.current = null;
      if (app.renderer) app.destroy(true, { children: true }); // sole Pixi app on this screen — safe to truly destroy
    };
  }, []);

  const api = apiRef.current;
  return (
    <div className="fxlab">
      <div className="fxlab-canvas" ref={hostRef} />
      <div className="fxlab-bar">
        <span className="fxlab-title">FX LAB</span>
        <button onClick={() => api?.fire('stone')}>Stone</button>
        <button onClick={() => api?.fire('spear')}>Spear</button>
        <button onClick={() => api?.fire('arrow')}>Arrow</button>
        <button onClick={() => api?.fire('bullet')}>Bullet</button>
        <button onClick={() => api?.fire('rocket')}>Rocket</button>
        <button onClick={() => api?.flame()}>Flamethrower</button>
        <button onClick={() => api?.boom()}>Explosion</button>
        <button onClick={() => api?.loot()}>Loot Drop</button>
        <button
          className={barrage ? 'fxlab-on' : ''}
          onClick={() => { const on = !barrage; setBarrage(on); api?.setBarrage(on); }}
        >
          Barrage {barrage ? 'ON' : 'off'}
        </button>
        <button onClick={() => api?.clear()}>Clear</button>
        <span className="fxlab-stats">particles {stats.particles}/1000 · {stats.fps} fps · click canvas = boom</span>
      </div>
    </div>
  );
}
