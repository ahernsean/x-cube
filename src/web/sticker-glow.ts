import type * as Three from "three";

type GlowSticker = Three.Mesh<Three.BufferGeometry, Three.Material & { color?: Three.Color }>;

/** A soft image of the hidden stickers, drawn behind the opaque puzzle. */
export class StickerGlow {
  private readonly source: Three.Scene;
  private readonly screen: Three.Scene;
  private readonly screenCamera: Three.OrthographicCamera;
  private readonly target: Three.WebGLRenderTarget;
  private readonly blur: Three.WebGLRenderTarget;
  private readonly material: Three.ShaderMaterial;
  private readonly colors = new Map<number, Three.MeshBasicMaterial>();
  private readonly copies: { original: GlowSticker; copy: Three.Mesh }[] = [];
  private readonly overlays: typeof this.copies = [];
  private readonly clearColor: Three.Color;
  private readonly normalBlending: Three.Blending;
  private readonly noBlending: Three.Blending;

  private readonly three: typeof Three;

  constructor(three: typeof Three) {
    this.three = three;
    const T = three;
    this.normalBlending = T.NormalBlending;
    this.noBlending = T.NoBlending;
    this.source = new T.Scene();
    this.screen = new T.Scene();
    this.screenCamera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.target = new T.WebGLRenderTarget(384, 384, { depthBuffer: true });
    this.blur = new T.WebGLRenderTarget(384, 384, { depthBuffer: false });
    this.clearColor = new T.Color();
    // Keep the Gaussian taps in uniforms so the driver can compile a small sampling loop.
    const radius = 16;
    const weights = Array.from({ length: 2 * radius + 1 }, (_, tap) => Math.exp(-((tap - radius) ** 2) / 60));
    this.material = new T.ShaderMaterial({
      uniforms: {
        source: { value: this.target.texture },
        spread: { value: new T.Vector2() },
        gain: { value: 1 },
        composite: { value: false },
        weights: { value: weights },
        tapCount: { value: weights.length },
        weight: { value: weights.reduce((sum, w) => sum + w, 0) },
      },
      transparent: true, depthTest: false, depthWrite: false,
      vertexShader: `
        varying vec2 p;
        void main() {
          p = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }`,
      fragmentShader: `
        uniform sampler2D source;
        uniform vec2 spread;
        uniform float gain;
        uniform bool composite;
        uniform float weights[${weights.length}];
        uniform int tapCount;
        uniform float weight;
        varying vec2 p;
        void main() {
          vec4 sum = vec4(0.0);
          for (int i = 0; i < tapCount; i++) {
            vec2 offset = spread * float(i - ${radius});
            // Render targets store color already multiplied by opacity.
            sum += texture2D(source, p + offset) * weights[i];
          }
          float alpha = sum.a / weight;
          gl_FragColor = composite
            ? vec4(sum.rgb / max(sum.a, 0.0001), min(0.94, alpha * gain))
            : sum / weight;
        }`,
    });
    this.screen.add(new T.Mesh(new T.PlaneGeometry(2, 2), this.material));
  }

  clear() {
    this.clearCopies(this.copies);
    this.clearCopies(this.overlays);
  }

  private clearCopies(list: typeof this.copies) {
    for (const { copy } of list) this.source.remove(copy);
    list.length = 0;
  }

  add(original: GlowSticker) {
    this.addCopy(original, this.copies);
  }

  setOverlays(stickers: GlowSticker[]) {
    this.clearCopies(this.overlays);
    for (const sticker of stickers) this.addCopy(sticker, this.overlays);
  }

  private addCopy(original: GlowSticker, list: typeof this.copies) {
    const copy = this.sticker(original.geometry, original.material.color?.getHex() ?? 0);
    copy.matrixAutoUpdate = false;
    list.push({ original, copy });
    this.source.add(copy);
  }

  private color(hex: number) {
    let material = this.colors.get(hex);
    if (!material) {
      const T = this.three;
      material = new T.MeshBasicMaterial({ color: hex, side: T.BackSide, toneMapped: false });
      this.colors.set(hex, material);
    }
    return material;
  }

  private sticker(geometry: Three.BufferGeometry, color: number) {
    return new this.three.Mesh(geometry, this.color(color));
  }

  /** The same visibility and color used to draw the image mask. */
  colorOf(sticker: GlowSticker): number | undefined {
    if (!sticker.material.visible || sticker.material.userData.skipGlow) return undefined;
    for (let node: Three.Object3D | null = sticker; node; node = node.parent) {
      if (!node.visible) return undefined;
    }
    return sticker.material.color?.getHex();
  }

  *shaderPasses(camera: Three.Camera, geometry: Three.BufferGeometry, color: number) {
    yield { mesh: this.sticker(geometry, color), camera, scene: this.source, target: this.target };
    const mesh = this.screen.children[0];
    yield { mesh, camera: this.screenCamera, scene: this.screen, target: this.blur };
    yield { mesh, camera: this.screenCamera, scene: this.screen, target: null };
  }

  draw(renderer: Three.WebGLRenderer, camera: Three.Camera, output: Three.WebGLRenderTarget | null = null, filter?: (mesh: GlowSticker) => boolean) {
    camera.updateMatrixWorld();
    for (const list of [this.copies, this.overlays]) {
      for (const { original, copy } of list) {
        const hex = this.colorOf(original);
        copy.visible = hex !== undefined && (!filter || filter(original));
        if (!copy.visible) continue;
        copy.material = this.color(hex!);
        original.updateWorldMatrix(true, false);
        copy.matrix.copy(original.matrixWorld);
      }
    }
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clearColor);
    const size = renderer.getSize(this.material.uniforms.spread.value);
    const aspect = size.x / size.y;
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.source, camera);
    this.material.uniforms.source.value = this.target.texture;
    this.material.uniforms.spread.value.set(1 / 384, 0);
    this.material.uniforms.gain.value = 1;
    this.material.uniforms.composite.value = false;
    this.material.blending = this.noBlending;
    renderer.setRenderTarget(this.blur);
    renderer.clear();
    renderer.render(this.screen, this.screenCamera);
    this.material.uniforms.source.value = this.blur.texture;
    this.material.uniforms.spread.value.set(0, aspect / 384);
    this.material.uniforms.gain.value = 4.2;
    this.material.uniforms.composite.value = true;
    this.material.blending = this.normalBlending;
    renderer.setRenderTarget(output);
    renderer.setClearColor(this.clearColor, alpha);
    renderer.clear();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.screen, this.screenCamera);
    renderer.autoClear = autoClear;
  }
}
