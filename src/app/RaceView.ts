import * as THREE from 'three';
import type { GameAudio } from '../audio';
import { buildCarModel } from '../cars';
import { angleDiff, clamp } from '../core/math';
import { Rng, hashString } from '../core/rng';
import type { NetClient, NetEvent, NetPose } from '../net/types';
import { CarVisual } from '../render/carVisual';
import { ChaseCamera } from '../render/chaseCamera';
import { createEffects, type Effects } from '../render/effects';
import type { Gfx } from '../render/gfx';
import { applyTheme, type Environment } from '../render/sky';
import { buildTrackVisual, type TrackVisual } from '../render/trackMesh';
import { PHYS } from '../sim/physics';
import { Race, type RaceConfig } from '../sim/race';
import type { Track } from '../sim/track';
import { emptyInput, type BoostKind, type InputState, type RaceEvent, type VehicleState } from '../sim/types';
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
  /** 发车前等多少秒再开始倒计时。联机时按服务器的开赛时刻对齐 */
  gridDelay = 1.2;

  private acc = 0;
  private focus = new THREE.Vector3();
  private v3 = new THREE.Vector3();
  private net: NetClient | null = null;
  /** 赛车 id → 联机玩家 id */
  private netIds = new Map<number, string>();
  private poseTimer = 0;
  private proj = { idx: -1, s: 0, d: 0 };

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

  /** 这场比赛是不是联机 */
  get online(): boolean {
    return this.net !== null;
  }

  /** 联机：把客户端和「赛车 → 玩家」的对应关系交给比赛视图 */
  setNet(net: NetClient | null, ids: Map<number, string>): void {
    this.net = net;
    this.netIds = ids;
  }

  /** 目前比赛里的联机玩家 id */
  netPlayerIds(): string[] {
    return [...this.netIds.values()];
  }

  /** 收到别的玩家的位姿，写进对应远端车的状态 */
  applyNetPose(playerId: string, pose: NetPose): void {
    const racer = this.net ? this.race.racers.find((r) => this.netIds.get(r.id) === playerId) : undefined;
    if (!racer || racer.kind !== 'remote') return;
    const st = racer.state;
    st.x = pose.x;
    st.y = pose.y;
    st.z = pose.z;
    st.heading = pose.h;
    st.velAng = pose.va;
    st.speed = pose.sp;
    st.vx = Math.sin(pose.va) * pose.sp;
    st.vz = Math.cos(pose.va) * pose.sp;
    st.vy = 0;
    st.fwdSpeed = pose.sp;
    st.slip = angleDiff(pose.h, pose.va);
    st.steer = clamp(pose.dd, -1, 1);
    st.drifting = pose.dr === 1;
    st.driftDir = pose.dd;
    st.nitroTime = pose.nt;
    st.boostTime = pose.bs;
    st.boostPower = pose.bs ? 8 : 0;
    st.boostKind = pose.bs ? 'mini' : null;
    st.stun = pose.st;
    st.shield = pose.sh;
    st.fog = pose.fog;
    st.s = pose.s;
    st.d = pose.d;
    this.track.project(st.x, st.z, st.idx, this.proj);
    st.idx = this.proj.idx;
    st.grounded = st.y - this.track.heightAt(st.s) < 0.4;
  }

  /** 收到别的玩家的事件，转成本地事件走同一套特效 / 界面 */
  applyNetEvent(playerId: string, ev: NetEvent): void {
    const racer = this.net ? this.race.racers.find((r) => this.netIds.get(r.id) === playerId) : undefined;
    if (!racer) return;
    switch (ev.type) {
      case 'boost':
        this.handleEvent({ type: 'boost', racer: racer.id, kind: ev.kind as BoostKind | 'nitro' });
        break;
      case 'shieldBlock':
        this.handleEvent({ type: 'shieldBlock', racer: racer.id });
        break;
      case 'finish':
        // 对方的完赛时间以他那边为准
        if (racer.state.finished) racer.state.finishTime = ev.time;
        break;
      default:
        // 联机只有竞速，道具和聊天事件这里不处理
        break;
    }
  }

  /** 联机玩家退出了房间：把他的车移出比赛 */
  removeNetPlayer(playerId: string): void {
    const idx = this.race.racers.findIndex((r) => this.netIds.get(r.id) === playerId);
    if (idx < 0) return;
    const racer = this.race.racers[idx]!;
    this.netIds.delete(racer.id);
    if (!this.race.removeRacer(racer.id)) return;
    this.visuals[idx]?.dispose();
    this.visuals.splice(idx, 1);
  }

  private buildPose(st: VehicleState): NetPose {
    return {
      x: st.x,
      y: st.y,
      z: st.z,
      h: st.heading,
      va: st.velAng,
      sp: st.speed,
      dr: st.drifting ? 1 : 0,
      dd: st.driftDir,
      nt: st.nitroTime > 0 ? 1 : 0,
      bs: st.boostTime > 0 ? 1 : 0,
      st: st.stun,
      sh: st.shield > 0 ? 1 : 0,
      fog: st.fog,
      s: st.s,
      d: st.d,
      lap: st.lap,
      fin: st.finished ? 1 : 0,
    };
  }

  /** paused 时物理和动画都停住，但画面照常渲染 */
  update(dt: number, paused: boolean): void {
    const race = this.race;
    const p = race.player;
    const adt = paused ? 0 : dt;

    if (!paused) {
      if (race.phase === 'grid') {
        this.gridDelay -= dt;
        if (this.gridDelay <= 0) race.startCountdown();
      }
      this.acc += Math.min(dt, 0.1);
      let steps = 0;
      while (this.acc >= PHYS.DT && steps < 12) {
        // 远端车的位姿由网络写入，不走物理步的插值
        for (let i = 0; i < this.visuals.length; i++) {
          if (race.racers[i]!.kind !== 'remote') this.visuals[i]!.save();
        }
        if (p) p.input = this.input;
        race.step(PHYS.DT);
        for (let i = 0; i < this.visuals.length; i++) {
          if (race.racers[i]!.kind !== 'remote') this.visuals[i]!.sync(race.racers[i]!.state);
        }
        this.acc -= PHYS.DT;
        steps++;
        for (const ev of race.drainEvents()) this.handleEvent(ev);
      }
      if (steps >= 12) this.acc = 0;

      // 联机：20 Hz 广播自己的位姿
      if (this.net && p && (race.phase === 'racing' || race.phase === 'finished')) {
        this.poseTimer += dt;
        if (this.poseTimer >= 0.05) {
          this.poseTimer = 0;
          this.net.sendPose(this.buildPose(p.state));
        }
      }
    }

    const alpha = this.acc / PHYS.DT;
    for (let i = 0; i < this.visuals.length; i++) {
      const r = race.racers[i]!;
      if (r.kind === 'remote') this.visuals[i]!.updateRemote(r.state, dt, this.track);
      else this.visuals[i]!.update(r.state, alpha, adt, this.track);
    }
    this.effects.update(adt, race.racers);
    this.effects.syncItems(race.items);
    this.trackVisual.update(adt);
    this.scenery?.update?.(adt, this.gfx.camera);

    // 相机跟本机玩家；联机观战（迟到者）时跟排第一的车
    let boost = 0;
    const target = p ?? race.racers[0];
    if (target) {
      const st = target.state;
      boost = st.nitroTime > 0 ? 1 : st.boostTime > 0 ? 0.6 : clamp((st.speed - target.spec.topSpeed) / 15, 0, 0.5);
      const camMode = !p || race.phase === 'grid' || race.phase === 'countdown' ? (p ? 'intro' : 'race') : st.finished ? 'finish' : 'race';
      this.cam.update(st, this.track, dt, boost, camMode);
      this.focus.set(st.x, st.y, st.z);
    }
    if (p) {
      const st = p.state;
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
          this.net?.sendEvent({ type: 'boost', kind: ev.kind });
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
          this.net?.sendEvent({ type: 'finish', time: ev.time, rank: ev.rank });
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
