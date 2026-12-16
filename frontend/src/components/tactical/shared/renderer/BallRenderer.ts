import {
  Mesh,
  MeshGeometry,
  Shader,
  Sprite,
  Texture,
  type Container,
} from "pixi.js"
import {
  DEFAULT_BALL_RENDER_CONFIG,
  IDENTITY,
  ballAppearance,
  ballLight,
  sameBallRenderConfig,
  type BallRenderConfig,
  type Quaternion,
} from "../core/ballMotion"

const vertex = `
  in vec2 aPosition;
  uniform mat3 uProjectionMatrix;
  uniform mat3 uWorldTransformMatrix;
  uniform mat3 uTransformMatrix;
  out vec2 vPosition;
  void main() {
    vec3 p = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix * vec3(aPosition, 1.0);
    gl_Position = vec4(p.xy, 0.0, 1.0);
    vPosition = vec2(aPosition.x, -aPosition.y);
  }
`

// Ray-project the classic truncated icosahedron onto a sphere. By symmetry
// only three pentagon and four hexagon face normals compete in each octant.
const fragment = `
  in vec2 vPosition;
  uniform vec4 uRotation;
  uniform vec3 uLight;
  uniform vec3 uDarkPanel;
  uniform vec3 uLightPanel;
  uniform float uAmbient;
  uniform float uDiffuse;
  uniform float uGlossExponent;
  uniform float uGlossStrength;
  uniform float uEdgeMin;
  uniform float uEdgeWidth;
  out vec4 finalColor;

  void main() {
    float r2 = dot(vPosition, vPosition);
    float alpha = 1.0 - smoothstep(0.91, 1.09, r2);
    vec3 n = vec3(vPosition, sqrt(max(0.0, 1.0 - r2)));
    // Inverse quaternion takes the visible surface back into ball space.
    vec3 q = -uRotation.xyz;
    vec3 p = abs(n + 2.0 * cross(q, cross(q, n) + uRotation.w * n));

    const float phi = 1.618034;
    vec3 pent = (p + phi * p.yzx) / (1.902113 * 0.815738);
    float black = max(max(pent.x, pent.y), pent.z);
    vec3 hex = phi * p + (phi - 1.0) * p.yzx;
    float diagonal = p.x + p.y + p.z;
    float best = max(max(hex.x, hex.y), max(hex.z, diagonal));
    float white = best / (1.732051 * 0.794654);
    float runnerUp = max(min(max(hex.x, hex.y), max(hex.z, diagonal)),
                         max(min(hex.x, hex.y), min(hex.z, diagonal)));
    float seam = smoothstep(0.0, 0.055, best - runnerUp);
    float panel = smoothstep(-0.024, 0.024, white - black);
    vec3 leather = mix(uDarkPanel, uLightPanel * (0.79 + 0.21 * seam), panel);

    float diffuse = uAmbient + uDiffuse * max(0.0, dot(n, uLight));
    vec3 halfVector = normalize(vec3(uLight.xy, uLight.z + 1.0));
    float gloss = pow(max(0.0, dot(n, halfVector)), uGlossExponent);
    vec3 color = leather * diffuse + uGlossStrength * gloss;
    color *= uEdgeMin + (1.0 - uEdgeMin) * smoothstep(0.0, uEdgeWidth, n.z);
    finalColor = vec4(color * alpha, alpha);
  }
`

// The default shadow peaks at about 48 framebuffer pixels at 2x resolution.
const SHADOW_TEXTURE_SIZE = 64
const SHADOW_STOPS: readonly (readonly [number, number])[] = [
  [0, 0.97],
  [0.26, 0.88],
  [0.52, 0.62],
  [0.72, 0.35],
  [0.88, 0.12],
  [1, 0],
]

function shadowTexture(softness: number) {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = SHADOW_TEXTURE_SIZE
  const ctx = canvas.getContext("2d")!
  const center = SHADOW_TEXTURE_SIZE / 2
  const gradient = ctx.createRadialGradient(
    center,
    center,
    0,
    center,
    center,
    center - 1
  )
  // Softness 1 reproduces the original profile; higher spreads the falloff
  // towards the centre, lower tightens it towards a hard edge.
  for (const [stop, alpha] of SHADOW_STOPS) {
    const position = 1 - Math.pow(1 - stop, 1 / softness)
    gradient.addColorStop(position, `rgba(255,255,255,${alpha})`)
  }
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  return Texture.from(canvas)
}

function softShadow(softness: number) {
  const sprite = new Sprite(shadowTexture(softness))
  sprite.anchor.set(0.5)
  return sprite
}

function rgbFromHex(hex: string, target: Float32Array) {
  const value = Number.parseInt(hex.slice(1), 16)
  target[0] = ((value >> 16) & 0xff) / 255
  target[1] = ((value >> 8) & 0xff) / 255
  target[2] = (value & 0xff) / 255
}

export class BallRenderer {
  private readonly rotation = new Float32Array(IDENTITY)
  private readonly light = new Float32Array(
    ballLight(DEFAULT_BALL_RENDER_CONFIG)
  )
  private readonly darkPanel = new Float32Array(3)
  private readonly lightPanel = new Float32Array(3)
  private readonly shader = Shader.from({
    gl: { vertex, fragment },
    resources: {
      ballUniforms: {
        uRotation: { value: this.rotation, type: "vec4<f32>" },
        uLight: { value: this.light, type: "vec3<f32>" },
        uDarkPanel: { value: this.darkPanel, type: "vec3<f32>" },
        uLightPanel: { value: this.lightPanel, type: "vec3<f32>" },
        uAmbient: {
          value: DEFAULT_BALL_RENDER_CONFIG.diffuseAmbient,
          type: "f32",
        },
        uDiffuse: {
          value: DEFAULT_BALL_RENDER_CONFIG.diffuseStrength,
          type: "f32",
        },
        uGlossExponent: {
          value: DEFAULT_BALL_RENDER_CONFIG.glossExponent,
          type: "f32",
        },
        uGlossStrength: {
          value: DEFAULT_BALL_RENDER_CONFIG.glossStrength,
          type: "f32",
        },
        uEdgeMin: {
          value: DEFAULT_BALL_RENDER_CONFIG.edgeShadeMin,
          type: "f32",
        },
        uEdgeWidth: {
          value: DEFAULT_BALL_RENDER_CONFIG.edgeShadeWidth,
          type: "f32",
        },
      },
    },
  })
  private readonly geometry = new MeshGeometry({
    positions: new Float32Array([
      -1.05, -1.05, 1.05, -1.05, 1.05, 1.05, -1.05, 1.05,
    ]),
  })
  private readonly sphere = new Mesh({
    geometry: this.geometry,
    shader: this.shader,
  })
  private config = DEFAULT_BALL_RENDER_CONFIG
  private readonly shadow = softShadow(
    DEFAULT_BALL_RENDER_CONFIG.shadowSoftness
  )

  constructor(
    layer: Container,
    flatBall: Sprite,
    shadowColor?: number,
    config: BallRenderConfig = DEFAULT_BALL_RENDER_CONFIG
  ) {
    this.setShadowColor(shadowColor)
    layer.addChildAt(this.shadow, 0)
    layer.addChildAt(this.sphere, layer.getChildIndex(flatBall))
    rgbFromHex(this.config.darkPanelColor, this.darkPanel)
    rgbFromHex(this.config.lightPanelColor, this.lightPanel)
    this.setConfig(config)
  }

  setShadowColor(color = 0x010708) {
    // Tint a cached white alpha mask so paused frames also follow theme changes.
    this.shadow.tint = color
  }

  setConfig(config: BallRenderConfig) {
    this.shadow.alpha = config.shadowOpacity
    if (sameBallRenderConfig(config, this.config)) return
    const previous = this.config
    this.config = config
    this.light.set(ballLight(config))
    rgbFromHex(config.darkPanelColor, this.darkPanel)
    rgbFromHex(config.lightPanelColor, this.lightPanel)
    const uniforms = this.shader.resources.ballUniforms.uniforms
    uniforms.uAmbient = config.diffuseAmbient
    uniforms.uDiffuse = config.diffuseStrength
    uniforms.uGlossExponent = config.glossExponent
    uniforms.uGlossStrength = config.glossStrength
    uniforms.uEdgeMin = config.edgeShadeMin
    uniforms.uEdgeWidth = config.edgeShadeWidth
    if (previous.shadowSoftness !== config.shadowSoftness) {
      const previousTexture = this.shadow.texture
      this.shadow.texture = shadowTexture(config.shadowSoftness)
      previousTexture.destroy(true)
    }
  }

  draw(
    x: number,
    y: number,
    zCentimeters: number,
    pixelsPerMeter: number,
    baseDiameter: number,
    rotation: Quaternion = IDENTITY
  ) {
    const { diameter, shadowX, shadowY } = ballAppearance(
      zCentimeters,
      pixelsPerMeter,
      baseDiameter,
      this.config
    )
    this.rotation.set(rotation)
    this.sphere.visible = true
    this.sphere.position.set(x, y)
    this.sphere.scale.set(diameter / 2)
    this.shadow.visible = true
    this.shadow.position.set(x + shadowX, y + shadowY)
    const shadowDiameter = diameter * this.config.shadowSize
    this.shadow.setSize(shadowDiameter, shadowDiameter)
  }

  hide() {
    this.sphere.visible = this.shadow.visible = false
  }

  destroy() {
    this.sphere.destroy()
    this.shader.destroy()
    this.geometry.destroy(true)
    this.shadow.destroy({ texture: true, textureSource: true })
  }
}
