import type * as Three from "three";

/** A soft image of the hidden stickers, drawn behind the opaque puzzle. */
export class StickerGlow {
  private readonly source: Three.Scene;
  private readonly screen: Three.Scene;
  private readonly screenCamera: Three.OrthographicCamera;
  private readonly target: Three.WebGLRenderTarget;
  private readonly blur: Three.WebGLRenderTarget;
  private readonly material: Three.ShaderMaterial;
  private readonly colors = new Map<number, Three.MeshBasicMaterial>();
  private readonly copies: { original: Three.Mesh; copy: Three.Mesh }[] = [];
  private readonly clearColor: Three.Color;
  private readonly normalBlending: Three.Blending;
  private readonly noBlending: Three.Blending;

  constructor(three: typeof Three) {
    this.normalBlending = three.NormalBlending;
    this.noBlending = three.NoBlending;
    this.source = new three.Scene();
    this.screen = new three.Scene();
    this.screenCamera = new three.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.target = new three.WebGLRenderTarget(384, 384, { depthBuffer: true });
    this.blur = new three.WebGLRenderTarget(384, 384, { depthBuffer: false });
    this.clearColor = new three.Color();
    // Keep the Gaussian taps in uniforms so the driver can compile a small sampling loop.
    const radius = 16;
    const weights = Array.from({ length: 2 * radius + 1 }, (_, tap) => Math.exp(-((tap - radius) ** 2) / 60));
    this.material = new three.ShaderMaterial({
      uniforms: {
        source: { value: this.target.texture },
        spread: { value: new three.Vector2() },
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
    this.screen.add(new three.Mesh(new three.PlaneGeometry(2, 2), this.material));
  }

  clear() {
    for (const { copy } of this.copies) {
      this.source.remove(copy);
    }
    this.copies.length = 0;
  }

  add(T: typeof Three, original: Three.Mesh, color: number) {
    const copy = this.sticker(T, original.geometry, color);
    copy.matrixAutoUpdate = false;
    this.copies.push({ original, copy });
    this.source.add(copy);
  }

  private sticker(T: typeof Three, geometry: Three.BufferGeometry, color: number) {
    let material = this.colors.get(color);
    if (!material) {
      material = new T.MeshBasicMaterial({ color, side: T.BackSide, toneMapped: false });
      this.colors.set(color, material);
    }
    return new T.Mesh(geometry, material);
  }

  *shaderPasses(T: typeof Three, camera: Three.Camera, geometry: Three.BufferGeometry, color: number) {
    yield { mesh: this.sticker(T, geometry, color), camera, scene: this.source, target: this.target };
    const mesh = this.screen.children[0];
    yield { mesh, camera: this.screenCamera, scene: this.screen, target: this.blur };
    yield { mesh, camera: this.screenCamera, scene: this.screen, target: null };
  }

  draw(renderer: Three.WebGLRenderer, camera: Three.Camera, output: Three.WebGLRenderTarget | null = null) {
    camera.updateMatrixWorld();
    for (const { original, copy } of this.copies) {
      original.updateWorldMatrix(true, false);
      copy.matrix.copy(original.matrixWorld);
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
