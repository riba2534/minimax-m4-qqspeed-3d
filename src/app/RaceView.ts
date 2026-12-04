import * as THREE from 'three';
import type { GameAudio } from '../audio';
import { buildCarModel } from '../cars';
import { clamp } from '../core/math';
import { Rng, hashString } from '../core/rng';
import { CarVisual } from '../render/carVisual';
import { ChaseCamera } from '../render/chaseCamera';
import { createEffects, type Effects } from '../render/effects';
import type { Gfx } from '../render/gfx';
import { applyTheme, type Environment } from '../render/sky';
import { buildTrackVisual, type TrackVisual } from '../render/trackMesh';
import { PHYS } from '../sim/physics';
import { Race, type RaceConfig } from '../sim/race';
import type { Track } from '../sim/track';
import { emptyInput, type InputState, type RaceEvent } from '../sim/types';
import type { SceneryHandle, TrackDef } from '../tracks/types';
import type { HudView } from '../ui/types';

/** 事件是不是本机玩家触发的（倒计时、出发这类全局事件也算） */
function isMine(ev: RaceEvent, id: number): boolean {
  return 'racer' in ev ? ev.racer === id : true;
}

export interface RaceViewHooks {
  onEvent(ev: RaceEvent): void;
  onPlayerFinish(): void;
}

/**
 * 一场比赛的 3D 呈现：搭场景、推进物理、摆车、驱动相机 / 特效 / 引擎声。
 * 规则全在 Race 里，这里只负责「看起来和听起来」。
 */
export class RaceView {
  readonly race: Race;
  readonly track: Track;
  input: InputState = emptyInput();

  private visuals: CarVisual[] = [];
  private cam: ChaseCamera;
  private effects: Effects;
  private env: Environment;
  private trackVisual: TrackVisual;
  private scenery: SceneryHandle | void;
  private acc = 0;
  private gridTimer = 1.2;
  private focus = new THREE.Vector3();
  private v3 = new THREE.Vector3();

  constructor(
    private gfx: Gfx,
    def: TrackDef,
    track: Track,
    cfg: Omit<RaceConfig, 'track'>,
    private audio: GameAudio,
    private hooks: RaceViewHooks,
  ) {
    this.track = track;
    this.race = new Race({ ...cfg, track });
    const { scene, camera, quality } = gfx;

    gfx.setTheme(def.theme);
    this.env = applyTheme(scene, gfx.renderer, def.theme, quality);
    this.trackVisual = buildTrackVisual(track, def.theme, quality);
    scene.add(this.trackVisual.group);
    this.scenery = def.buildScenery({
      scene,
      track,
      quality,
      rng: new Rng(hashString(def.id)),
      trackGroup: this.trackVisual.group,
    });
    this.effects = createEffects({ scene, track, theme: def.theme, quality });

    for (const r of this.race.racers) {
      const model = buildCarModel(r.spec, r.paint);
      scene.add(model.root);
      const vis = new CarVisual(model);
      vis.sync(r.state);
      this.visuals.push(vis);
      this.effects.attachVehicle(r.id, model, { isPlayer: r.kind === 'player' });
    }
    this.cam = new ChaseCamera(camera);
    const p = this.race.player;
    if (p) this.cam.snap(p.state);
    this.effects.syncItems(this.race.items);
  }

  /** paused 时物理和动画都停住，但画面照常渲染 */
  update(dt: number, paused: boolean): void {
    const race = this.race;
    const p = race.player;
    const adt = paused ? 0 : dt;

    if (!paused) {
      if (race.phase === 'grid') {
        this.gridTimer -= dt;
        if (this.gridTimer <= 0) race.startCountdown();
      }
      this.acc += Math.min(dt, 0.1);
      let steps = 0;
      while (this.acc >= PHYS.DT && steps < 12) {
        for (const v of this.visuals) v.save();
        if (p) p.input = this.input;
        race.step(PHYS.DT);
        for (let i = 0; i < this.visuals.length; i++) this.visuals[i]!.sync(race.racers[i]!.state);
        this.acc -= PHYS.DT;
        steps++;
        for (const ev of race.drainEvents()) this.handleEvent(ev);
      }
      if (steps >= 12) this.acc = 0;
    }

    const alpha = this.acc / PHYS.DT;
    for (let i = 0; i < this.visuals.length; i++) {
      this.visuals[i]!.update(race.racers[i]!.state, alpha, adt, this.track);
    }
    this.effects.update(adt, race.racers);
    this.effects.syncItems(race.items);
    this.trackVisual.update(adt);
    this.scenery?.update?.(adt, this.gfx.camera);

    let boost = 0;
    if (p) {
      const st = p.state;
      boost = st.nitroTime > 0 ? 1 : st.boostTime > 0 ? 0.6 : clamp((st.speed - p.spec.topSpeed) / 15, 0, 0.5);
      const camMode = race.phase === 'grid' || race.phase === 'countdown' ? 'intro' : st.finished ? 'finish' : 'race';
      this.cam.update(st, this.track, dt, boost, camMode);
      this.focus.set(st.x, st.y, st.z);
      this.audio.setEngine({
        speed01: st.speed / p.spec.topSpeed,
        throttle: st.throttle,
        boosting: st.nitroTime > 0 || st.boostTime > 0,
        airborne: !st.grounded,
        active: race.phase === 'racing' && !st.finished,
      });
      this.audio.setDrift(st.drifting && st.grounded ? clamp(Math.abs(st.slip) / 0.6, 0.25, 1) : 0);
      this.audio.setNitro(st.nitroTime > 0);
    }
    this.env.update(this.gfx.camera, this.focus);
    this.gfx.post?.setBoost(boost);
    this.gfx.render(dt);
  }

  private handleEvent(ev: RaceEvent): void {
    const p = this.race.player;
    const mine = p !== null && isMine(ev, p.id);
    this.effects.onEvent(ev, this.race.racers);

    if (mine) {
      switch (ev.type) {
        case 'countdown':
          this.audio.sfx('countdown');
          break;
        case 'go':
          this.audio.sfx('go');
          break;
        case 'boost':
          if (ev.kind === 'nitro') {
            this.audio.sfx('nitro');
            this.cam.shake(0.5);
          } else if (ev.kind === 'pad') {
            this.audio.sfx('pad');
            this.cam.shake(0.35);
          } else if (ev.kind === 'duanwei' || ev.kind === 'land' || ev.kind === 'start') {
            this.audio.sfx('bigBoost');
            this.cam.shake(0.3);
          } else {
            this.audio.sfx('miniBoost');
          }
          break;
        case 'wallHit':
          this.audio.sfx('wall', { volume: clamp(ev.intensity / 20, 0.3, 1) });
          this.cam.shake(clamp(ev.intensity / 22, 0.2, 1));
          break;
        case 'land':
          this.audio.sfx('land');
          this.cam.shake(0.35);
          break;
        case 'takeoff':
          this.audio.sfx('takeoff');
          break;
        case 'lap':
          this.audio.sfx(ev.best ? 'bestLap' : 'lap');
          break;
        case 'finish':
          this.audio.sfx('finish');
          this.hooks.onPlayerFinish();
          break;
        case 'itemPickup':
          this.audio.sfx('itemPickup');
          break;
        case 'itemUse':
          this.audio.sfx('itemUse');
          break;
        case 'itemHit':
          this.audio.sfx('itemHit');
          this.cam.shake(0.9);
          break;
        case 'shieldBlock':
          this.audio.sfx('shieldBlock');
          break;
        case 'overtake':
          this.audio.sfx('overtake');
          break;
        case 'reset':
          this.audio.sfx('reset');
          break;
      }
    } else if (ev.type === 'itemHit' && p && ev.racer !== p.id) {
      this.audio.sfx('itemHit', { volume: 0.4 });
    }
    this.hooks.onEvent(ev);
  }

  /** HUD 需要的小地图、车位和名牌 */
  hudView(fps: number, touch: boolean): HudView {
    const cam = this.gfx.camera;
    const w = this.gfx.width;
    const h = this.gfx.height;
    const tags: HudView['tags'] = [];
    for (const r of this.race.racers) {
      if (r.kind === 'player') continue;
      const st = r.state;
      const v = this.v3.set(st.x, st.y + 1.9, st.z).project(cam);
      const dist = Math.hypot(st.x - cam.position.x, st.z - cam.position.z);
      const visible = v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05 && dist < 80;
      tags.push({
        id: r.id,
        name: r.name,
        rank: st.rank,
        x: (v.x * 0.5 + 0.5) * w,
        y: (-v.y * 0.5 + 0.5) * h,
        visible,
      });
    }
    return {
      mode: this.race.mode,
      minimap: this.track.minimap,
      bounds: this.track.bounds,
      cars: this.race.racers.map((r) => ({
        id: r.id,
        x: r.state.x,
        z: r.state.z,
        isPlayer: r.kind === 'player',
        paint: r.paint,
      })),
      tags,
      fps,
      touch,
    };
  }

  dispose(): void {
    this.audio.setEngine({ speed01: 0, throttle: false, boosting: false, airborne: false, active: false });
    this.audio.setDrift(0);
    this.audio.setNitro(false);
    for (const v of this.visuals) v.dispose();
    this.visuals = [];
    this.effects.dispose();
    this.scenery?.dispose();
    this.trackVisual.dispose();
    this.env.dispose();
  }
}
