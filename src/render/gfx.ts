import * as THREE from 'three';
import type { Quality } from '../sim/types';
import type { TrackTheme } from '../tracks/types';
import { createPostFX, type PostFX } from './postfx';

const DPR: Record<Quality, number> = { low: 1, medium: 1.5, high: 2 };

/** 渲染器 + 场景 + 相机 + 后期。画布尺寸由 CSS 决定，这里跟着 resize。 */
export class Gfx {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(64, 1, 0.3, 6000);
  quality: Quality;
  post: PostFX | null = null;
  width = 1;
  height = 1;

  constructor(
    readonly canvas: HTMLCanvasElement,
    quality: Quality,
  ) {
    this.quality = quality;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = quality !== 'low';
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.post = createPostFX(this, quality);
    this.resize();
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.renderer.shadowMap.enabled = q !== 'low';
    this.post?.setQuality(q);
    this.resize();
  }

  resize(): void {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    this.width = w;
    this.height = h;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR[this.quality]));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.post?.setSize(w, h);
  }

  /** 换赛道时把后期参数调成新主题的风格 */
  setTheme(theme: TrackTheme): void {
    this.post?.setTheme(theme);
  }

  render(dt: number): void {
    if (this.post) this.post.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.post?.dispose();
    this.post = null;
    this.renderer.dispose();
  }
}
