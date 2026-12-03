import type * as Three from "three";

/** A soft image of the hidden stickers, drawn behind the opaque puzzle. */
export class AxisGlowRender {
  private readonly source: Three.Scene;
  private readonly screen: Three.Scene;
  private readonly screenCamera: Three.OrthographicCamera;
  private readonly target: Three.WebGLRenderTarget;
  private readonly blur: Three.WebGLRenderTarget;
  private readonly material: Three.ShaderMaterial;
  private readonly copies: { original: Three.Mesh; copy: Three.Mesh }[] = [];
  private readonly clearColor: Three.Color;
  private readonly normalBlending: Three.Blending;
  private readonly noBlending: Three.Blending;

  constructor(privateThree: typeof Three) {
    const T = privateThree;
    this.normalBlending = T.NormalBlending;
    this.noBlending = T.NoBlending;
    this.source = new T.Scene();
    this.screen = new T.Scene();
    this.screenCamera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.target = new T.WebGLRenderTarget(384, 384, { depthBuffer: true });
    this.blur = new T.WebGLRenderTarget(384, 384, { depthBuffer: false });
    this.clearColor = new T.Color();
    this.material = new T.ShaderMaterial({
      uniforms: { source: { value: this.target.texture }, spread: { value: new T.Vector2() }, gain: { value: 1 }, composite: { value: false } },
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
        varying vec2 p;
        void main() {
          vec4 sum = vec4(0.0);
          float weight = 0.0;
          for (int i = -16; i <= 16; i++) {
            float distance = float(i);
            float w = exp(-distance * distance / 60.0);
            vec4 s = texture2D(source, p + distance * spread);
            // Render targets store color already multiplied by opacity.
            sum += s * w;
            weight += w;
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
    for (const { copy } of this.copies) {
      this.source.remove(copy);
      (copy.material as Three.Material).dispose();
    }
    this.copies.length = 0;
  }

  add(T: typeof Three, original: Three.Mesh, color: number) {
    const material = new T.MeshBasicMaterial({ color, side: T.BackSide, toneMapped: false });
    const copy = new T.Mesh(original.geometry, material);
    copy.matrixAutoUpdate = false;
    this.copies.push({ original, copy });
    this.source.add(copy);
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
