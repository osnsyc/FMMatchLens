export const pitchTexturePatterns = ["stripes", "checkerboard", "solid"] as const
export type PitchTexturePattern = (typeof pitchTexturePatterns)[number]
export const DEFAULT_PITCH_TEXTURE_PATTERN: PitchTexturePattern = "stripes"
