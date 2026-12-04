/**
 * 音频总管：引擎、漂移胎噪、氮气、一次性音效、背景音乐。
 * 全部 WebAudio 实时合成，不加载任何音频文件。
 * 拿不到 AudioContext（无头浏览器、隐私模式）时，所有方法安静地什么也不做。
 */
import { createBus, type Bus, type Volumes } from './bus';
import { DriftVoice, EngineVoice, NitroVoice } from './engine';
import { getSong, MusicPlayer } from './music';
import { playSfx } from './sfx';
import type { EngineParams, GameAudio, MusicId, SfxName } from './types';

export type * from './types';

/** 同一个音效 30 ms 内只响一次：同一帧里撞出好几个事件也不会叠成爆音 */
const SFX_GAP = 0.03;

export function createAudio(): GameAudio {
  let ctx: AudioContext | null = null;
  let bus: Bus | null = null;
  let engine: EngineVoice | null = null;
  let drift: DriftVoice | null = null;
  let nitro: NitroVoice | null = null;
  let music: MusicPlayer | null = null;
  let disposed = false;

  // 解锁之前就可能收到调用，先记下来，等上下文建好再应用
  let volumes: Volumes = { master: 0.8, music: 0.6, sfx: 0.9 };
  let paused = false;
  let musicId: MusicId | null = null;
  let engineP: EngineParams = { speed01: 0, throttle: false, boosting: false, airborne: false, active: false };
  let driftI = 0;
  let nitroOn = false;
  const lastSfx = new Map<SfxName, number>();

  /** 第一次 unlock 时把上下文和所有声部搭起来 */
  function boot(): boolean {
    if (disposed) return false;
    if (ctx) return true;
    const w = typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : null;
    const AC = w ? ((w.AudioContext ?? w.webkitAudioContext) as typeof AudioContext | undefined) : undefined;
    if (!AC) return false;
    let made: AudioContext | null = null;
    try {
      made = new AC({ latencyHint: 'interactive' });
      const b = createBus(made, made.destination, volumes);
      engine = new EngineVoice(made, b.contIn);
      drift = new DriftVoice(made, b.contIn);
      nitro = new NitroVoice(made, b.contIn);
      b.setVolumes(volumes);
      b.setPaused(paused);
      ctx = made;
      bus = b;
      return true;
    } catch {
      // 建到一半失败：收拾干净，当作没有音频
      try {
        made?.close();
      } catch {
        // 关不掉也没关系
      }
      engine = drift = nitro = null;
      ctx = bus = null;
      return false;
    }
  }

  /**
   * 上下文没在跑（还没等到用户手势、被系统打断）时时间是冻住的：
   * 这时每帧照常写参数，只会在同一个时刻越堆越多，等恢复播放时一起结算。状态先记着，恢复后的下一帧自然会写进去。
   */
  function running(): boolean {
    return ctx !== null && ctx.state === 'running';
  }

  function startMusic(id: MusicId): void {
    if (!ctx || !bus) return;
    music?.stop();
    music = new MusicPlayer(ctx, bus.musicIn, getSong(id));
    music.start(ctx.currentTime + 0.05);
  }

  return {
    unlock(): void {
      try {
        if (!boot() || !ctx) return;
        if (ctx.state !== 'running') void ctx.resume().catch(() => undefined);
        if (musicId && !music) startMusic(musicId);
      } catch {
        // 音频不可用就算了
      }
    },

    setVolumes(v): void {
      volumes = { master: v.master, music: v.music, sfx: v.sfx };
      try {
        bus?.setVolumes(volumes);
      } catch {
        // 同上
      }
    },

    playMusic(id): void {
      try {
        if (id === musicId) return;
        musicId = id;
        if (!ctx || !bus) return;
        music?.stop();
        music = null;
        if (id) startMusic(id);
      } catch {
        // 同上
      }
    },

    setEngine(p): void {
      engineP = p;
      try {
        if (ctx && engine && running()) engine.update(engineP, ctx.currentTime);
      } catch {
        // 同上
      }
    },

    setDrift(intensity): void {
      driftI = intensity;
      try {
        if (ctx && drift && running()) drift.set(driftI, ctx.currentTime);
      } catch {
        // 同上
      }
    },

    setNitro(on): void {
      nitroOn = on;
      try {
        if (ctx && nitro && running()) nitro.set(nitroOn, ctx.currentTime);
      } catch {
        // 同上
      }
    },

    sfx(name, opts): void {
      try {
        if (!ctx || !bus || !running()) return;
        const now = ctx.currentTime;
        const last = lastSfx.get(name);
        if (last !== undefined && now - last < SFX_GAP) return;
        lastSfx.set(name, now);
        playSfx(ctx, bus.sfxIn, name, now, opts);
      } catch {
        // 同上
      }
    },

    setPaused(p): void {
      paused = p;
      try {
        bus?.setPaused(p);
      } catch {
        // 同上
      }
    },

    dispose(): void {
      disposed = true;
      try {
        music?.dispose();
        engine?.dispose();
        drift?.dispose();
        nitro?.dispose();
        bus?.dispose();
        void ctx?.close().catch(() => undefined);
      } catch {
        // 同上
      }
      music = engine = drift = nitro = null;
      bus = ctx = null;
    },
  };
}
