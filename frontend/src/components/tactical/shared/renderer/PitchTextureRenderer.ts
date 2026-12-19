import {
  DEFAULT_PITCH_TEXTURE_PATTERN,
  type PitchTexturePattern,
} from "../core/pitchTexture"

/** CSS keeps the surface below the SVG markings and handles theme and size changes. */
export class PitchTextureRenderer {
  private readonly surface: HTMLElement
  private enabled = false
  private pattern: PitchTexturePattern = DEFAULT_PITCH_TEXTURE_PATTERN

  constructor(surface: HTMLElement) {
    this.surface = surface
  }

  setEnabled(enabled: boolean) {
    if (this.enabled === enabled) return
    this.enabled = enabled
    if (enabled) this.surface.dataset.pitchTexture = this.pattern
    else delete this.surface.dataset.pitchTexture
  }

  setPattern(pattern: PitchTexturePattern) {
    if (this.pattern === pattern) return
    this.pattern = pattern
    if (this.enabled) this.surface.dataset.pitchTexture = pattern
  }

  destroy() {
    this.setEnabled(false)
  }
}
