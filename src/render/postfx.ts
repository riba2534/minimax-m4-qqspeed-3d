import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { clamp } from '../core/math';
import type { Quality } from '../sim/types';
import type { TrackTheme } from '../tracks/types';
import type { Gfx } from './gfx';

/**
 * 后期处理：泛光 → 速度感（径向模糊 + 轻微色散）+ 暗角 → 色调映射输出。
 * 整条链只有一个 EffectComposer，最后一步沿用渲染器自己的色调映射和色彩空间，
 * 所以开 / 关后期的曝光和颜色是一致的。
 */
export interface PostFX {
  render(dt: number): void;
  setSize(w: number, h: number): void;
  setQuality(q: Quality): void;
  /** 换赛道时同步主题里的 bloom / exposure 参数 */
  setTheme(theme: TrackTheme): void;
  /** 0..1，加速时的画面反馈（径向模糊、色散等） */
  setBoost(amount: number): void;
  dispose(): void;
}

/**
 * 主题里的 strength 是「看起来多亮」的经验值，而 UnrealBloom 的合成会把 5 层模糊
 * 加权后再乘 3，直接用会把大面积亮部整块抬爆。乘这个系数把它拉回经验值附近。
 */
const BLOOM_GAIN = 0.55;
const BLOOM_TAPS = 5;
/** 5 层模糊的权重：小范围的几层占大头 */
const BLOOM_FACTORS = [1.0, 0.9, 0.7, 0.35, 0.12];
const kneeOf = (threshold: number): number => Math.max(0.6, threshold * 2.3);

/** 泛光提取：软膝 + 只取超出阈值的部分 + 取最大通道。霓虹这类饱和色按亮度算会漏掉，按最大通道就不会。 */
const BRIGHT_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float luminosityThreshold;
uniform float smoothWidth;
varying vec2 vUv;
void main() {
  vec4 texel = texture2D(tDiffuse, vUv);
  float v = max(texel.r, max(texel.g, texel.b));
  // 场景里万一混进 NaN / 无穷大（别的着色器算崩了），在这里挡掉：
  // 模糊会把一个坏像素扩散成整幅黑屏
  if (!(v >= 0.0 && v < 1.0e4)) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  // 阈值附近平滑过渡：略高于阈值的亮面（白云、被太阳照亮的墙）只贡献一点，
  // 自发光（颜色乘了 2 倍以上）才全额贡献。
  float k = smoothstep(luminosityThreshold, luminosityThreshold + smoothWidth, v);
  // 再乘上「超出阈值的那一部分」：只是略亮的白云、天空、白色墙面几乎不贡献，
  // 泛光不会像一层雾一样罩在暗部上
  k *= max(v - luminosityThreshold, 0.0) / max(v, 1e-4);
  gl_FragColor = vec4(texel.rgb * k, 1.0);
}`;

const SPEED_SHADER = {
  name: 'SpeedFX',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uBoost: { value: 0 },
    uVignette: { value: 0.3 },
    uAspect: { value: 1 },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uTime: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uBoost;
    uniform float uVignette;
    uniform float uAspect;
    uniform vec2 uCenter;
    uniform float uTime;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 c = vUv - uCenter;
      float dist = length(vec2(c.x * uAspect, c.y)) / length(vec2(0.5 * uAspect, 0.5));
      vec3 col;
      if (uBoost > 0.003) {
        // 画面中心保持清晰，越靠边拉得越长；车在画面中间，模糊的是往两侧飞出去的景物
        float amt = uBoost * smoothstep(0.22, 1.0, dist);
        float stretch = 0.075 * amt;
        float ca = 0.0055 * amt;
        float jitter = hash12(gl_FragCoord.xy + fract(uTime) * 61.0);
        vec3 acc = vec3(0.0);
        for (int i = 0; i < ${BLOOM_TAPS}; i++) {
          float s = ((float(i) + jitter) / ${BLOOM_TAPS}.0 - 0.5) * stretch;
          acc.r += texture2D(tDiffuse, uCenter + c * (1.0 + s + ca)).r;
          acc.g += texture2D(tDiffuse, uCenter + c * (1.0 + s)).g;
          acc.b += texture2D(tDiffuse, uCenter + c * (1.0 + s - ca)).b;
        }
        col = acc / ${BLOOM_TAPS}.0;
      } else {
        col = texture2D(tDiffuse, vUv).rgb;
      }
      float v = smoothstep(0.42, 1.0, dist);
      col *= 1.0 - (uVignette + uBoost * 0.12) * v * v;
      // 半浮点缓冲的正常亮度到不了 64，夹一下防止坏值
      gl_FragColor = vec4(min(col, vec3(64.0)), 1.0);
    }`,
};

/** 像素数太大时多重采样太费显存，降到 0（高 DPR 本身边缘就够细） */
function pickSamples(quality: Quality, pixels: number): number {
  if (quality === 'low') return 0;
  if (pixels > 6.5e6) return 0;
  return quality === 'medium' ? 2 : 4;
}

export function createPostFX(gfx: Gfx, quality: Quality): PostFX | null {
  const renderer = gfx.renderer;
  // 泛光链要写半浮点颜色缓冲；设备不支持就退回直接渲染，不做后期
  const floatOk = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  if (!floatOk) return null;

  const { scene, camera } = gfx;
  const size = new THREE.Vector2();
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.6, 0.8);
  bloomPass.materialHighPassFilter.fragmentShader = BRIGHT_FRAG;
  bloomPass.materialHighPassFilter.needsUpdate = true;
  const speedPass = new ShaderPass(SPEED_SHADER);
  const outputPass = new OutputPass();

  let composer: EffectComposer | null = null;
  let samples = -1;
  let curQuality: Quality = quality;
  let w = 1;
  let h = 1;
  let target = 0;
  let boost = 0;
  let time = 0;
  let theme: TrackTheme | null = null;

  // 一帧里有好几次 render 调用，关掉自动清零，自己在帧首清，才能数出整帧的 draw call
  renderer.info.autoReset = false;

  const applyTheme = (): void => {
    if (!theme) return;
    bloomPass.strength = theme.bloom.strength * BLOOM_GAIN;
    bloomPass.radius = clamp(theme.bloom.radius, 0, 1);
    bloomPass.threshold = theme.bloom.threshold;
    // 能量集中在小范围模糊的那几层：最宽的两层权重压低，光晕贴着光源，不往整幅画面漫
    (bloomPass.compositeMaterial.uniforms as Record<string, THREE.IUniform>)['bloomFactors']!.value = BLOOM_FACTORS;
    // 膝宽随阈值走：阈值附近只贡献一点点，到 2 倍以上（自发光、太阳）才全额贡献。
    // 晴天被太阳照亮的白色表面线性亮度在 1.3–1.5，落在过渡区里，不会整块发白
    (bloomPass.highPassUniforms as Record<string, THREE.IUniform>)['smoothWidth']!.value = kneeOf(theme.bloom.threshold);
  };

  const build = (): void => {
    composer?.dispose();
    renderer.getDrawingBufferSize(size);
    w = Math.max(1, size.x);
    h = Math.max(1, size.y);
    samples = pickSamples(curQuality, w * h);
    // 场景只在第一个通道（RenderPass）画进 composer 的 readBuffer，也就是克隆出来的 renderTarget2；
    // 多重采样只需要开在这一个上。renderTarget1 是后期通道之间倒数据用的，开着只是白占显存和解析开销。
    // 交换缓冲的只有速度通道和输出通道（各一次）：中 / 高画质下每帧交换两次，场景每帧都画进 renderTarget2；
    // 低画质关掉了速度通道，两个缓冲会轮流用，但那时本来就不开多重采样。
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
    composer = new EffectComposer(renderer, rt);
    composer.renderTarget2.samples = samples;
    // 自己按设备像素管尺寸，不让 composer 再乘一次像素比
    composer.setPixelRatio(1);
    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(speedPass);
    composer.addPass(outputPass);
    speedPass.enabled = curQuality !== 'low';
    // 低画质：泛光在半分辨率上做
    const k = curQuality === 'low' ? 0.5 : 1;
    bloomPass.setSize(Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k)));
    speedPass.uniforms['uAspect']!.value = w / h;
  };

  // setTheme 之前先用一组保守的默认值
  bloomPass.strength = 0.55 * BLOOM_GAIN;
  bloomPass.threshold = 0.82;
  (bloomPass.highPassUniforms as Record<string, THREE.IUniform>)['smoothWidth']!.value = kneeOf(0.82);
  (bloomPass.compositeMaterial.uniforms as Record<string, THREE.IUniform>)['bloomFactors']!.value = BLOOM_FACTORS;
  build();
  if (gfx.width > 1) {
    renderer.getDrawingBufferSize(size);
    if (size.x !== w || size.y !== h) build();
  }

  return {
    render(dt: number): void {
      if (!composer) return;
      renderer.info.reset();
      time += dt;
      boost += (target - boost) * (1 - Math.exp(-9 * dt));
      if (Math.abs(target - boost) < 0.002) boost = target;
      speedPass.uniforms['uBoost']!.value = boost;
      speedPass.uniforms['uTime']!.value = time;
      composer.render(dt);
    },
    setSize(cssW: number, cssH: number): void {
      const pr = renderer.getPixelRatio();
      const nw = Math.max(1, Math.floor(cssW * pr));
      const nh = Math.max(1, Math.floor(cssH * pr));
      if (nw === w && nh === h) return;
      w = nw;
      h = nh;
      if (pickSamples(curQuality, w * h) !== samples) {
        build();
        return;
      }
      composer?.setSize(w, h);
      const k = curQuality === 'low' ? 0.5 : 1;
      bloomPass.setSize(Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k)));
      speedPass.uniforms['uAspect']!.value = w / h;
    },
    setQuality(q: Quality): void {
      if (q === curQuality) return;
      curQuality = q;
      build();
    },
    setTheme(t: TrackTheme): void {
      theme = t;
      applyTheme();
    },
    setBoost(amount: number): void {
      target = clamp(amount, 0, 1);
    },
    dispose(): void {
      composer?.dispose();
      composer = null;
      bloomPass.dispose();
      speedPass.dispose();
      outputPass.dispose();
      renderer.info.autoReset = true;
    },
  };
}
