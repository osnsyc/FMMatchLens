import type {
  RealtimeFrame,
  ArchiveRatingInputs,
  RealtimeMatchMetadata,
  RealtimeMomentumEvent,
  RealtimeMomentumPoint,
  RealtimePlayer,
  RealtimePlayerMetadata,
  RealtimeTeam,
  RealtimeTeamMetadata,
} from "@/api/realtimeMatch"
import type { ParsedLocalArchive } from "@/api/localArchive"
import { playingPeriod } from "@/api/matchPeriod"
import { maxTacticalTweaks, maxTweakInstructions, parseTacticalSnapshot, readTacticalDelta } from "@/components/formation/tactics"
import type { TacticalTweak } from "@/types/match"
import type { PlayerAttributeRanges, PlayerAttributes, PlayerPositionFamiliarities, PlayerProfile, PlayerSeasonDetailedStats, PlayerSeasonStats, PlayerSeasonStatsSlot, PlayerTacticalAssignment, TeamSide, TacticalConfiguration, TacticalPersonalOverride, TacticalPlayerSlot, TacticalPosition, TacticalSnapshot, TacticalTeamData } from "@/types/match"
import { playerPositionLabels } from "@/types/match"
import {
  deriveRatingClassification,
  defaultRatingWeightConfiguration,
  type RatingClassificationState,
} from "@/lib/ratingCalculator"

const magic = "FMLENS2\0"
const archiveStructureMajor = 2
const firstSupportedStructureMinor = 1
const archiveStructureMinor = 18
const legacy21FramePayloadMarker = 1
const legacy21BlockStructure = 1
const metadataRecord = 1
const chunkRecord = 2
const finalIndexRecord = 3
const endRecord = 4
const metadataDeltaRecord = 5
const ratingModelMetadataRecord = 7
const playerScoutingRecord = 8
const blockMagic = 0x324b4c42
const maxRecordBytes = 4 * 1024 * 1024
const maxChunkBytes = 16 * 1024 * 1024
const legacyTeamFields = (1n << 23n) - 1n
const allTeamFields = (1n << 25n) - 1n
const legacyPlayerFields = (1n << 39n) - 1n
const version27PlayerFields = (1n << 42n) - 1n
const version28PlayerFields = (1n << 43n) - 1n
const version212PlayerFields = (1n << 44n) - 1n
const allPlayerFields = (1n << 45n) - 1n
const compactPlayerFields = allPlayerFields & ~(1n << 36n)
const version28CompactPlayerFields = version28PlayerFields & ~(1n << 36n)
const version27CompactPlayerFields = version27PlayerFields & ~(1n << 36n)

type ArchiveHeader = {
  structureMajor: number
  structureMinor: number
  matchId: string
  startedUnixMilliseconds: number
  headerLength: number
}

type BlockReference = {
  recordOffset: number
  startTick: number
  endTick: number
  frameCount: number
  uncompressedLength: number
  compressedLength: number
  payloadCrc: number
  compression: number
  payload: Uint8Array
}

type FinalSummary = {
  frameCount: number
  firstTick: number
  lastTick: number
  homeGoals: number
  awayGoals: number
}

type PlayerScouting = Pick<RealtimePlayerMetadata, "attributeRanges" | "transferValueText" | "weeklyWageText">

export async function parseArchiveFile(buffer: ArrayBuffer, fileName: string): Promise<ParsedLocalArchive> {
  const reader = new ArchiveBufferReader(new Uint8Array(buffer))
  const header = readHeader(reader)
  const blocks: BlockReference[] = []
  const metadataTimeline: RealtimeMatchMetadata[] = []
  let metadata: RealtimeMatchMetadata | undefined
  let metadataRevision = 0
  let finalSummary: FinalSummary | undefined
  let endedUnixMilliseconds: number | undefined
  let ratingModelMetadata: RatingModelMetadata | undefined
  let scouting: Map<number, PlayerScouting> | undefined

  while (!reader.atEnd) {
    const recordStart = reader.offset
    try {
      const recordType = reader.readByte()
      if (recordType === metadataRecord) {
        const decoded = readMetadata(readRecordPayload(reader, maxRecordBytes), header)
        if (decoded.revision <= metadataRevision) throw new ArchiveError("Metadata revision numbers are not strictly increasing")
        metadataRevision = decoded.revision
        metadata = metadata
          ? {
              ...decoded.metadata,
              home: { ...decoded.metadata.home, manager: decoded.metadata.home.manager ?? metadata.home.manager },
              away: { ...decoded.metadata.away, manager: decoded.metadata.away.manager ?? metadata.away.manager },
            }
          : decoded.metadata
        metadataTimeline.push(metadata)
      } else if (recordType === metadataDeltaRecord) {
        if (!metadata) throw new ArchiveError("Metadata delta is missing a complete baseline")
        const decoded = readMetadataDelta(readRecordPayload(reader, maxRecordBytes), header, metadata)
        if (decoded.revision <= metadataRevision) throw new ArchiveError("Metadata revision numbers are not strictly increasing")
        metadataRevision = decoded.revision
        metadata = decoded.metadata
        metadataTimeline.push(decoded.metadata)
      } else if (recordType === chunkRecord) {
        blocks.push(readBlock(reader, recordStart, header.structureMinor))
      } else if (recordType === ratingModelMetadataRecord) {
        if (ratingModelMetadata != null) throw new ArchiveError("Rating model metadata is duplicated")
        ratingModelMetadata = readRatingModelMetadata(new ArchiveBufferReader(readRecordPayload(reader, 32)))
      } else if (recordType === playerScoutingRecord && header.structureMinor >= 16) {
        if (scouting) throw new ArchiveError("Scouting metadata is duplicated")
        scouting = readPlayerScouting(readRecordPayload(reader, maxRecordBytes))
      } else if (recordType === finalIndexRecord) {
        finalSummary = readFinalIndex(readRecordPayload(reader, maxRecordBytes), blocks)
      } else if (recordType === endRecord) {
        const payload = readRecordPayload(reader, 64)
        if (payload.byteLength !== 8) throw new ArchiveError("Invalid end record length")
        endedUnixMilliseconds = new ArchiveBufferReader(payload).readInt64()
        break
      } else {
        readRecordPayload(reader, maxRecordBytes)
      }
    } catch (error) {
      if (error instanceof ArchiveEndOfFileError && recordStart > 0) break
      throw error
    }
  }

  if (scouting && metadata) {
    const scoutingByUid = scouting
    for (let i = 0; i < metadataTimeline.length; i++) {
      const entry = metadataTimeline[i]
      metadataTimeline[i] = {
        ...entry,
        players: entry.players.map((player) => {
          const data = player.uid == null ? undefined : scoutingByUid.get(player.uid)
          return data ? { ...player, ...data } : player
        }),
      }
    }
    metadata = metadataTimeline.at(-1)
  }

  const frames: RealtimeFrame[] = []
  const ratingClassificationBySlot = new Map<number, RatingClassificationState>()
  let blockError: unknown
  for (const block of blocks) {
    try {
      const payload = await decompressBlock(block)
      frames.push(...readFrames(
        payload, header.matchId, block.frameCount, block.startTick, block.endTick,
        header.structureMinor, ratingModelMetadata, ratingClassificationBySlot, frames.at(-1)?.playingPeriod,
      ))
    } catch (error) {
      blockError = error
      break
    }
  }
  if (frames.length === 0) {
    if (blockError instanceof Error) throw new Error(`Archive has no recoverable complete match frames: ${blockError.message}`)
    throw new Error("Archive contains no complete match frames")
  }

  if (header.structureMinor >= 14) {
    const pitch = metadataTimeline.find((entry) =>
      entry.halfPitchWidth != null && entry.halfPitchLength != null) ?? metadata
    for (const frame of frames) {
      frame.halfPitchWidth = pitch?.halfPitchWidth ?? 0
      frame.halfPitchLength = pitch?.halfPitchLength ?? 0
    }
  }

  const last = frames.at(-1)!
  const recovered = blockError != null
  return {
    archive: {
      matchId: header.matchId,
      fileName,
      startedUnixMilliseconds: header.startedUnixMilliseconds,
      endedUnixMilliseconds: recovered ? undefined : endedUnixMilliseconds,
      ended: !recovered && endedUnixMilliseconds != null,
      frameCount: recovered ? frames.length : finalSummary?.frameCount ?? frames.length,
      firstTick: recovered ? frames[0].tick : finalSummary?.firstTick ?? frames[0].tick,
      lastTick: recovered ? last.tick : finalSummary?.lastTick ?? last.tick,
      matchDate: metadata?.matchDate,
      homeGoals: recovered ? last.home.goals : finalSummary?.homeGoals ?? last.home.goals,
      awayGoals: recovered ? last.away.goals : finalSummary?.awayGoals ?? last.away.goals,
      fileSizeBytes: buffer.byteLength,
    },
    metadata,
    metadataTimeline,
    frames,
    ratingConfiguration: defaultRatingWeightConfiguration,
  }
}

function readPlayerScouting(payload: Uint8Array): Map<number, PlayerScouting> {
  const reader = new ArchiveBufferReader(payload)
  const players = new Map<number, PlayerScouting>()
  const playerCount = reader.readByte()
  for (let player = 0; player < playerCount; player++) {
    const uid = reader.readUint32()
    const transferValueText = reader.readString() || undefined
    const weeklyWageText = reader.readString() || undefined
    const attributeCount = reader.readByte()
    if (!uid || (!attributeCount && !transferValueText && !weeklyWageText) || players.has(uid)) {
      throw new ArchiveError("Invalid or duplicate scouting player")
    }
    const attributes: PlayerAttributeRanges = Object.create(null)
    for (let attribute = 0; attribute < attributeCount; attribute++) {
      const name = reader.readString()
      const lower = reader.readByte()
      const upper = reader.readByte()
      if (!name || lower > 21 || upper > 21 || (!lower && !upper) || Object.hasOwn(attributes, name))
        throw new ArchiveError("Invalid or duplicate scouting attribute")
      attributes[name] = {
        min: lower >= 2 ? lower - 1 : null,
        max: upper >= 2 ? upper - 1 : null,
        lowerReceived: lower !== 0,
        upperReceived: upper !== 0,
      }
    }
    players.set(uid, { attributeRanges: attributeCount ? attributes : undefined, transferValueText, weeklyWageText })
  }
  if (!reader.atEnd) throw new ArchiveError("Scouting metadata contains trailing bytes")
  return players
}

function readHeader(reader: ArchiveBufferReader): ArchiveHeader {
  if (reader.readAscii(magic.length) !== magic) throw new ArchiveError("Not a valid FMMatchLens archive")
  const major = reader.readUint16()
  const minor = reader.readUint16()
  const headerLength = reader.readUint32()
  if (major !== archiveStructureMajor || minor < firstSupportedStructureMinor || minor > archiveStructureMinor) {
    throw new ArchiveError(`Unsupported archive structure ${major}.${minor}`)
  }
  if (headerLength < 36 || headerLength > 64 * 1024 || headerLength > reader.length) throw new ArchiveError("Invalid file header length")
  const headerBytes = reader.bytes.subarray(0, headerLength)
  const expectedCrc = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength).getUint32(headerLength - 4, true)
  if (crc32(headerBytes.subarray(0, headerLength - 4)) !== expectedCrc) throw new ArchiveError("File header CRC check failed")
  const headerReader = new ArchiveBufferReader(headerBytes)
  headerReader.offset = 16
  headerReader.readUint64()
  const matchId = headerReader.readString()
  const startedUnixMilliseconds = headerReader.readInt64()
  const coordinateEncoding = headerReader.readByte()
  headerReader.readUint16()
  const compression = headerReader.readByte()
  if (headerReader.offset > headerLength - 4) throw new ArchiveError("File header fields extend past the CRC boundary")
  if (coordinateEncoding !== 1) throw new ArchiveError(`Unsupported coordinate encoding ${coordinateEncoding}`)
  if (compression > 1) throw new ArchiveError(`Unsupported compression algorithm ${compression}`)
  reader.offset = headerLength
  return { structureMajor: major, structureMinor: minor, matchId, startedUnixMilliseconds, headerLength }
}

function readBlock(reader: ArchiveBufferReader, recordStart: number, structureMinor: number): BlockReference {
  const legacy21 = structureMinor === 1
  const headerTailLength = legacy21 ? 29 : 28
  const headerTail = reader.readBytes(headerTailLength)
  const expectedHeaderCrc = reader.readUint32()
  const completeHeader = reader.bytes.subarray(recordStart, recordStart + headerTailLength + 1)
  if (crc32(completeHeader) !== expectedHeaderCrc) throw new ArchiveError("Block header CRC check failed")
  const header = new ArchiveBufferReader(headerTail)
  if (header.readUint32() !== blockMagic) throw new ArchiveError("Invalid block identifier")
  if (legacy21 && header.readByte() !== legacy21BlockStructure) throw new ArchiveError("Invalid 2.1 block structure marker")
  const compression = header.readUint16()
  const startTick = header.readInt32()
  const endTick = header.readInt32()
  const frameCount = header.readUint16()
  const uncompressedLength = header.readUint32()
  const compressedLength = header.readUint32()
  const payloadCrc = header.readUint32()
  if (compression > 1) throw new ArchiveError(`Unsupported block compression algorithm ${compression}`)
  if (frameCount === 0 || endTick < startTick) throw new ArchiveError("Invalid block tick range")
  if (uncompressedLength === 0 || uncompressedLength > maxChunkBytes || compressedLength === 0 || compressedLength > maxChunkBytes) {
    throw new ArchiveError("Invalid block length")
  }
  const payload = reader.readBytes(compressedLength)
  return { recordOffset: recordStart, startTick, endTick, frameCount, uncompressedLength, compressedLength, payloadCrc, compression, payload }
}

async function decompressBlock(block: BlockReference) {
  let payload: Uint8Array
  if (block.compression === 0) {
    payload = block.payload
  } else {
    if (typeof DecompressionStream === "undefined") throw new ArchiveError("This browser does not support Deflate decompression")
    try {
      const input = new Blob([block.payload.slice().buffer]).stream()
      const output = input.pipeThrough(new DecompressionStream("deflate"))
      const streamReader = output.getReader()
      payload = new Uint8Array(block.uncompressedLength)
      let offset = 0
      while (true) {
        const chunk = await streamReader.read()
        if (chunk.done) break
        if (offset + chunk.value.byteLength > payload.byteLength) throw new ArchiveError("Decompressed block exceeds the declared length")
        payload.set(chunk.value, offset)
        offset += chunk.value.byteLength
      }
      if (offset !== payload.byteLength) throw new ArchiveError("Decompressed block length mismatch")
    } catch (error) {
      throw new ArchiveError(`Block decompression failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  if (payload.byteLength !== block.uncompressedLength) throw new ArchiveError("Decompressed block length mismatch")
  if (crc32(payload) !== block.payloadCrc) throw new ArchiveError("Block payload CRC check failed")
  return payload
}

function readFrames(
  payload: Uint8Array,
  matchId: string,
  frameCount: number,
  startTick: number,
  endTick: number,
  structureMinor: number,
  ratingModelMetadata: RatingModelMetadata | undefined,
  ratingClassificationBySlot: Map<number, RatingClassificationState>,
  previousPlayingPeriod?: number,
) {
  const reader = new ArchiveBufferReader(payload)
  const supportedTeamFields = structureMinor >= 6 ? allTeamFields : legacyTeamFields
  const supportedPlayerFields = structureMinor >= 15
    ? compactPlayerFields
    : structureMinor >= 12
      ? version212PlayerFields & ~(1n << 36n)
    : structureMinor >= 8
      ? version28CompactPlayerFields
      : structureMinor >= 7
        ? version27CompactPlayerFields
        : structureMinor >= 6
          ? version27PlayerFields
          : legacyPlayerFields
  if (structureMinor === 1 && reader.readByte() !== legacy21FramePayloadMarker) {
    throw new ArchiveError("Invalid 2.1 frame payload marker")
  }
  const frames: RealtimeFrame[] = []
  let previous: RealtimeFrame | undefined
  const tacticsReader = new TacticalArchiveReader((bytes) => new ArchiveBufferReader(bytes), structureMinor)
  const previousRatingPlayers = new Map<number, RatingWirePlayerState>()
  let previousRatingMatch: RatingWireMatchState | undefined
  for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
    const flags = reader.readByte()
    if ((flags & ~(structureMinor >= 14 ? 29 : structureMinor >= 7 ? 31 : 3)) !== 0) throw new ArchiveError("Invalid frame change flags")
    const rosterReset = (flags & 1) !== 0
    const pitchChanged = (flags & 2) !== 0
    if (!previous && (!rosterReset || (structureMinor < 14 && !pitchChanged))) throw new ArchiveError("Block is missing a self-contained keyframe")
    const sequence = addSafe(previous?.sequence ?? 0, reader.readVarInt())
    const tick = addSafe(previous?.tick ?? 0, reader.readVarInt())
    const displayTick = addSafe(previous?.displayTick ?? 0, reader.readVarInt())
    const capturedUnixMilliseconds = addSafe(previous?.capturedUnixMilliseconds ?? 0, reader.readVarInt())
    const hasMatchPeriod = structureMinor >= 18
    const period = hasMatchPeriod ? undefined : addSafe(previous?.period ?? 0, reader.readVarInt())
    let matchPeriod: number | null | undefined
    let executedStage: number | null | undefined
    if (hasMatchPeriod) {
      const rawPeriod = addSafe(previous?.matchPeriod ?? -1, reader.readVarInt())
      const stage = addSafe(previous?.executedStage ?? 0, reader.readVarInt())
      if (rawPeriod < -1 || rawPeriod > 255 || stage < 0 || stage > 5)
        throw new ArchiveError("Invalid match period or executed stage")
      matchPeriod = rawPeriod === -1 ? null : rawPeriod
      executedStage = stage === 0 ? null : stage
    }
    const possessionRaw = reader.readByte()
    const possessionTeam: TeamSide | undefined = possessionRaw === 1 ? "home" : possessionRaw === 2 ? "away" : undefined
    if (possessionRaw > 2) throw new ArchiveError("Invalid frame possession team")
    const holderSlotValue = reader.readVarUint()
    const ballXCentimeters = structureMinor >= 7
      ? readBallDelta(reader, previous?.ballXCentimeters ?? 0, (flags & 4) !== 0) : 0
    const ballYCentimeters = structureMinor >= 7
      ? readBallDelta(reader, previous?.ballYCentimeters ?? 0, (flags & 8) !== 0) : 0
    const ballZCentimeters = structureMinor >= 7
      ? readBallDelta(reader, previous?.ballZCentimeters ?? 0, (flags & 16) !== 0) : 0
    let halfPitchWidth = previous?.halfPitchWidth ?? 0
    let halfPitchLength = previous?.halfPitchLength ?? 0
    if (pitchChanged) {
      halfPitchWidth = reader.readFloat32()
      halfPitchLength = reader.readFloat32()
      validatePitch(halfPitchWidth, halfPitchLength)
    }
    const home = readTeamDelta(reader, previous?.home, supportedTeamFields, structureMinor)
    const away = readTeamDelta(reader, previous?.away, supportedTeamFields, structureMinor)
    let players: RealtimePlayer[]
    if (rosterReset) {
      const count = reader.readVarUint()
      if (count > 255) throw new ArchiveError("Player count exceeds the limit")
      players = Array.from(
        { length: count },
        () => readFullPlayer(reader, halfPitchWidth, halfPitchLength, supportedPlayerFields, structureMinor >= 7),
      )
      if (new Set(players.map((player) => player.slot)).size !== players.length) throw new ArchiveError("Keyframe contains duplicate slots")
    } else {
      players = previous!.players.map((prior) => {
        const qx = (structureMinor >= 7 ? Math.round(prior.x * 100) : quantize(prior.x, halfPitchWidth)) + reader.readVarInt()
        const qy = (structureMinor >= 7 ? Math.round(prior.y * 100) : quantize(prior.y, halfPitchLength)) + reader.readVarInt()
        if (structureMinor >= 7
          ? qx < -32768 || qx > 32767 || qy < -32768 || qy > 32767
          : qx < 0 || qx > 65535 || qy < 0 || qy > 65535) throw new ArchiveError("Coordinate delta is out of range")
        const playerFlags = structureMinor >= 7 ? reader.readByte() : 1
        if ((playerFlags & ~15) !== 0) throw new ArchiveError("Invalid player change flags")
        const speedCentimetersPerSecond = structureMinor >= 7
          ? (prior.speedCentimetersPerSecond ?? 0) + ((playerFlags & 4) !== 0 ? reader.readVarInt() : 0)
          : undefined
        let angleDegrees = prior.angleDegrees
        if (structureMinor >= 7 && (playerFlags & 8) !== 0) {
          const delta = reader.readVarInt()
          if (delta < -181 || delta > 180) throw new ArchiveError("Direction delta is out of range")
          const encodedAngle = ((prior.angleDegrees ?? 361) + delta + 362) % 362
          angleDegrees = encodedAngle === 361 ? undefined : encodedAngle
        }
        if (structureMinor >= 7 && (
          speedCentimetersPerSecond! < 0 ||
          speedCentimetersPerSecond! > 65535
        )) {
          throw new ArchiveError("Player movement data is outside its quantized range")
        }
        const mask = (playerFlags & 1) !== 0 ? reader.readVarUintBig() : 0n
        if ((mask & ~supportedPlayerFields) !== 0n) throw new ArchiveError("Player state contains unknown fields")
        const player = readPlayerFields(reader, {
          ...prior,
          x: structureMinor >= 7 ? qx / 100 : dequantize(qx, halfPitchWidth),
          y: structureMinor >= 7 ? qy / 100 : dequantize(qy, halfPitchLength),
          speedCentimetersPerSecond,
          angleDegrees,
        }, mask)
        if (structureMinor >= 7 && (playerFlags & 2) !== 0) {
          player.distanceM = readDistanceDelta(reader, prior.distanceM ?? 0)
        }
        return player
      })
    }
    const holderSlot = holderSlotValue - 1
    const holder = holderSlotValue > 0 ? players.find((player) => player.slot === holderSlot) : undefined
    if (holderSlotValue > 0 && !holder) throw new ArchiveError("Invalid ball holder slot")
    const ballHolderPlayerId = holder?.playerId
    players = players.map((player) => ({ ...player, isBallHolder: player.slot === holderSlot }))
    const momentumEvents = readTail(reader, previous?.momentumEvents, (value) => readEvent(value, structureMinor))
    const momentum = readTail(reader, previous?.momentum, readMomentum)
    const rollingMomentum = readTail(reader, previous?.rollingMomentum, readMomentum)
    if (structureMinor >= 8) previousRatingMatch = readRatingResearch(
      reader, players, ratingModelMetadata,
      previousRatingPlayers, previous?.players, previousRatingMatch, ratingClassificationBySlot, matchPeriod,
    )
    const frame: RealtimeFrame = {
      tactics: structureMinor >= 10 ? tacticsReader.read(reader, previous?.tactics, !previous) : undefined,
      sequence, matchId, tick, displayTick, period, matchPeriod, executedStage, capturedUnixMilliseconds, possessionTeam, ballHolderPlayerId,
      ballXCentimeters, ballYCentimeters, ballZCentimeters,
      ...(structureMinor < 2 ? { missingMomentumSequences: true } : {}),
      halfPitchWidth, halfPitchLength, momentumEvents, momentum, rollingMomentum, home, away, players,
      ratingModel: previousRatingMatch && ratingModelMetadata ? {
        ...previousRatingMatch,
        ...ratingModelMetadata,
      } : undefined,
    }
    if (matchPeriod !== undefined) {
      frame.playingPeriod = playingPeriod(frame, previousPlayingPeriod)
      previousPlayingPeriod = frame.playingPeriod
    }
    frames.push(frame)
    previous = frame
  }
  if (!reader.atEnd) throw new ArchiveError("Block contains trailing bytes")
  if (frames[0].tick !== startTick || frames.at(-1)!.tick !== endTick) throw new ArchiveError("Block tick range mismatch")
  return frames
}

type RatingModelMetadata = {
  activeBaseline: number
  homeBackgroundInput: number
  awayBackgroundInput: number
}

type RatingWireMatchState = {
  ratingBaseCondition: number
  matchPhase: number
  eventRewardBranch: number
}

type RatingWirePlayerState = {
  packedStats: Uint8Array
  internalW25: number
  internalW24: number
  specialW2C: number
  specialW2D: number
  specialW2E: number
  specialW2F: number
  specialW30: number
  specialW31: number
  internalScore: number
  inPossessionRoleDuty: bigint
  outOfPossessionRoleDuty: bigint
  specialConditionA: number
  specialConditionB: number
  teamAEventCounterCandidate: number
  teamBEventCounterCandidate: number
  teamAEventAdjustmentCandidate: number
  teamBEventAdjustmentCandidate: number
  totalEligibleDuration: number
  ratingEvents: Uint8Array[]
}

function readRatingResearch(
  reader: ArchiveBufferReader,
  players: RealtimePlayer[],
  modelMetadata: RatingModelMetadata | undefined,
  previousPlayers: Map<number, RatingWirePlayerState>,
  previousFramePlayers: RealtimePlayer[] | undefined,
  previousMatch: RatingWireMatchState | undefined,
  classificationBySlot: Map<number, RatingClassificationState>,
  matchPeriod?: number | null,
) {
  if (!reader.readBoolean()) {
    previousPlayers.clear()
    return undefined
  }
  if (!modelMetadata) throw new ArchiveError("Rating research data has no archive-level rating model metadata")
  const matchMask = reader.readVarUintBig()
  const supportedMask = matchPeriod === undefined ? 0x7n : 0x5n
  if ((matchMask & ~supportedMask) !== 0n) throw new ArchiveError("Rating match mask contains unknown fields")
  if (!previousMatch && matchMask !== supportedMask) throw new ArchiveError("Rating match chunk keyframe is incomplete")
  const match: RatingWireMatchState = {
    ratingBaseCondition: readXorUint(0, previousMatch?.ratingBaseCondition ?? 0),
    matchPhase: matchPeriod === undefined ? readByte(1, previousMatch?.matchPhase ?? 0) : matchPeriod ?? 255,
    eventRewardBranch: readByte(2, previousMatch?.eventRewardBranch ?? 0),
  }
  for (let index = 0; index < players.length; index += 1) {
    const prior = previousFramePlayers?.[index]?.slot === players[index].slot
      ? previousPlayers.get(players[index].slot)
      : undefined
    const mask = reader.readVarUintBig()
    const supportedMask = ((1n << 23n) - 1n) & ~((1n << 10n) | (1n << 12n) | (1n << 17n))
    if ((mask & ~supportedMask) !== 0n) throw new ArchiveError("Rating player mask contains unknown fields")
    if (!prior && mask !== supportedMask) throw new ArchiveError("Rating player chunk keyframe is incomplete")
    const changed = (bit: number) => (mask & (1n << BigInt(bit))) !== 0n
    const readPlayerInt = (bit: number, oldValue: number) => changed(bit) ? addSafe(oldValue, reader.readVarInt()) : oldValue
    const readPlayerByte = (bit: number, oldValue: number) => changed(bit) ? reader.readByte() : oldValue
    const readPlayerSByte = (bit: number, oldValue: number) => changed(bit) ? reader.readSByte() : oldValue
    const readPlayerXorBig = (bit: number, oldValue: bigint) => changed(bit) ? oldValue ^ reader.readVarUintBig() : oldValue
    const packedStats = changed(0) ? readRatingStatsDelta(reader, prior?.packedStats) : prior!.packedStats
    const state: RatingWirePlayerState = {
      packedStats,
      internalW25: readPlayerInt(1, prior?.internalW25 ?? 0),
      internalW24: readPlayerInt(2, prior?.internalW24 ?? 0),
      specialW2C: readPlayerSByte(3, prior?.specialW2C ?? 0),
      specialW2D: readPlayerSByte(4, prior?.specialW2D ?? 0),
      specialW2E: readPlayerSByte(5, prior?.specialW2E ?? 0),
      specialW2F: readPlayerByte(6, prior?.specialW2F ?? 0),
      specialW30: readPlayerByte(7, prior?.specialW30 ?? 0),
      specialW31: readPlayerByte(8, prior?.specialW31 ?? 0),
      internalScore: readPlayerInt(9, prior?.internalScore ?? 0),
      inPossessionRoleDuty: readPlayerXorBig(11, prior?.inPossessionRoleDuty ?? 0n),
      outOfPossessionRoleDuty: readPlayerXorBig(13, prior?.outOfPossessionRoleDuty ?? 0n),
      specialConditionA: readPlayerSByte(14, prior?.specialConditionA ?? 0),
      specialConditionB: readPlayerSByte(15, prior?.specialConditionB ?? 0),
      totalEligibleDuration: readPlayerInt(16, prior?.totalEligibleDuration ?? 0),
      ratingEvents: [],
      teamAEventCounterCandidate: 0,
      teamBEventCounterCandidate: 0,
      teamAEventAdjustmentCandidate: 0,
      teamBEventAdjustmentCandidate: 0,
    }
    state.ratingEvents = changed(18) ? readRawRecordTail(reader, prior?.ratingEvents, 16) : prior!.ratingEvents
    state.teamAEventCounterCandidate = readPlayerByte(19, prior?.teamAEventCounterCandidate ?? 0)
    state.teamBEventCounterCandidate = readPlayerByte(20, prior?.teamBEventCounterCandidate ?? 0)
    state.teamAEventAdjustmentCandidate = readPlayerByte(21, prior?.teamAEventAdjustmentCandidate ?? 0)
    state.teamBEventAdjustmentCandidate = readPlayerByte(22, prior?.teamBEventAdjustmentCandidate ?? 0)
    previousPlayers.set(players[index].slot, state)
    const classification = deriveRatingClassification(
      classificationBySlot.get(players[index].slot),
      state.totalEligibleDuration,
      state.inPossessionRoleDuty,
      state.outOfPossessionRoleDuty,
    )
    classificationBySlot.set(players[index].slot, classification)
    const archiveRatingInputs: ArchiveRatingInputs = {
      statsPacked: state.packedStats,
      internalW25: state.internalW25, internalW24: state.internalW24,
      specialW2C: state.specialW2C, specialW2D: state.specialW2D, specialW2E: state.specialW2E,
      specialW2F: state.specialW2F, specialW30: state.specialW30, specialW31: state.specialW31,
      internalScore: state.internalScore,
      specialConditionA: state.specialConditionA, specialConditionB: state.specialConditionB,
      teamAEventCounterCandidate: state.teamAEventCounterCandidate,
      teamBEventCounterCandidate: state.teamBEventCounterCandidate,
      teamAEventAdjustmentCandidate: state.teamAEventAdjustmentCandidate,
      teamBEventAdjustmentCandidate: state.teamBEventAdjustmentCandidate,
      inPossessionRoleDuty: state.inPossessionRoleDuty,
      outOfPossessionRoleDuty: state.outOfPossessionRoleDuty,
      totalEligibleDuration: state.totalEligibleDuration,
      classificationDurations: classification.classificationDurations,
      qualityFlags: classification.qualityFlags,
      ratingEvents: state.ratingEvents,
    }
    players[index].archiveRatingInputs = archiveRatingInputs
  }
  return match

  function readByte(bit: number, oldValue: number) { return (matchMask & (1n << BigInt(bit))) === 0n ? oldValue : reader.readByte() }
  function readXorUint(bit: number, oldValue: number) { return (matchMask & (1n << BigInt(bit))) === 0n ? oldValue : (oldValue ^ reader.readVarUint()) >>> 0 }
}

function readRatingModelMetadata(reader: ArchiveBufferReader): RatingModelMetadata {
  const activeBaseline = reader.readVarInt()
  const homeBackgroundInput = reader.readFloat32()
  const awayBackgroundInput = reader.readFloat32()
  if (activeBaseline < 0 || activeBaseline > 10_000) throw new ArchiveError("Rating active baseline is invalid")
  if (!Number.isFinite(homeBackgroundInput) || !Number.isFinite(awayBackgroundInput)) {
    throw new ArchiveError("Rating background input is invalid")
  }
  if (!reader.atEnd) throw new ArchiveError("Rating model metadata contains trailing bytes")
  return { activeBaseline, homeBackgroundInput, awayBackgroundInput }
}

function readRatingStatsDelta(reader: ArchiveBufferReader, previous?: Uint8Array) {
  const result = previous?.slice() ?? new Uint8Array(36)
  const changed = reader.readVarUintBig()
  if ((changed >> 36n) !== 0n) throw new ArchiveError("Rating stats delta contains unknown bits")
  for (let index = 0; index < result.length; index += 1) {
    if ((changed & (1n << BigInt(index))) !== 0n) result[index] ^= reader.readByte()
  }
  return result
}

function readRawRecordTail(reader: ArchiveBufferReader, previous: Uint8Array[] | undefined, recordSize: number) {
  const prior = previous ?? []
  const common = reader.readVarUint()
  const tail = reader.readVarUint()
  if (common > prior.length || common + tail > 4_096) throw new ArchiveError("Rating research record count exceeds the wire limit")
  return [...prior.slice(0, common), ...Array.from({ length: tail }, () => reader.readBytes(recordSize))]
}



// Field order is the 2.15 archive contract; each mask is independent of the legacy mask.
function readTeamStatistics(reader: ArchiveBufferReader, prior: RealtimeTeam | undefined, current: RealtimeTeam) {
  const mask = reader.readVarUintBig()
  if ((mask >> 53n) !== 0n) throw new ArchiveError("2.15 team statistics contain unknown fields")
  current.openPlayXa = (mask & (1n << 0n)) === 0n ? (prior?.openPlayXa ?? 0) : reader.readFloatXor(prior?.openPlayXa ?? 0)
  current.clearances = (mask & (1n << 1n)) === 0n ? (prior?.clearances ?? 0) : addSafe(prior?.clearances ?? 0, reader.readVarInt())
  current.aerialsLost = (mask & (1n << 2n)) === 0n ? (prior?.aerialsLost ?? 0) : addSafe(prior?.aerialsLost ?? 0, reader.readVarInt())
  current.interceptions = (mask & (1n << 3n)) === 0n ? (prior?.interceptions ?? 0) : addSafe(prior?.interceptions ?? 0, reader.readVarInt())
  current.shortPassesAttempted = (mask & (1n << 4n)) === 0n ? (prior?.shortPassesAttempted ?? 0) : addSafe(prior?.shortPassesAttempted ?? 0, reader.readVarInt())
  current.shortPassesCompleted = (mask & (1n << 5n)) === 0n ? (prior?.shortPassesCompleted ?? 0) : addSafe(prior?.shortPassesCompleted ?? 0, reader.readVarInt())
  current.mediumPassesAttempted = (mask & (1n << 6n)) === 0n ? (prior?.mediumPassesAttempted ?? 0) : addSafe(prior?.mediumPassesAttempted ?? 0, reader.readVarInt())
  current.mediumPassesCompleted = (mask & (1n << 7n)) === 0n ? (prior?.mediumPassesCompleted ?? 0) : addSafe(prior?.mediumPassesCompleted ?? 0, reader.readVarInt())
  current.longPassesAttempted = (mask & (1n << 8n)) === 0n ? (prior?.longPassesAttempted ?? 0) : addSafe(prior?.longPassesAttempted ?? 0, reader.readVarInt())
  current.longPassesCompleted = (mask & (1n << 9n)) === 0n ? (prior?.longPassesCompleted ?? 0) : addSafe(prior?.longPassesCompleted ?? 0, reader.readVarInt())
  current.switchesAttempted = (mask & (1n << 10n)) === 0n ? (prior?.switchesAttempted ?? 0) : addSafe(prior?.switchesAttempted ?? 0, reader.readVarInt())
  current.switchesCompleted = (mask & (1n << 11n)) === 0n ? (prior?.switchesCompleted ?? 0) : addSafe(prior?.switchesCompleted ?? 0, reader.readVarInt())
  current.pressesAttempted = (mask & (1n << 12n)) === 0n ? (prior?.pressesAttempted ?? 0) : addSafe(prior?.pressesAttempted ?? 0, reader.readVarInt())
  current.pressesWon = (mask & (1n << 13n)) === 0n ? (prior?.pressesWon ?? 0) : addSafe(prior?.pressesWon ?? 0, reader.readVarInt())
  current.flaggedClearances = (mask & (1n << 14n)) === 0n ? (prior?.flaggedClearances ?? 0) : addSafe(prior?.flaggedClearances ?? 0, reader.readVarInt())
  current.passesDefensiveThird = (mask & (1n << 15n)) === 0n ? (prior?.passesDefensiveThird ?? 0) : addSafe(prior?.passesDefensiveThird ?? 0, reader.readVarInt())
  current.passesMiddleThird = (mask & (1n << 16n)) === 0n ? (prior?.passesMiddleThird ?? 0) : addSafe(prior?.passesMiddleThird ?? 0, reader.readVarInt())
  current.passesCompletedDefensiveThird = (mask & (1n << 17n)) === 0n ? (prior?.passesCompletedDefensiveThird ?? 0) : addSafe(prior?.passesCompletedDefensiveThird ?? 0, reader.readVarInt())
  current.passesCompletedMiddleThird = (mask & (1n << 18n)) === 0n ? (prior?.passesCompletedMiddleThird ?? 0) : addSafe(prior?.passesCompletedMiddleThird ?? 0, reader.readVarInt())
  current.passesCompletedAttackingThird = (mask & (1n << 19n)) === 0n ? (prior?.passesCompletedAttackingThird ?? 0) : addSafe(prior?.passesCompletedAttackingThird ?? 0, reader.readVarInt())
  current.longShots = (mask & (1n << 20n)) === 0n ? (prior?.longShots ?? 0) : addSafe(prior?.longShots ?? 0, reader.readVarInt())
  current.blocksAllTypes = (mask & (1n << 21n)) === 0n ? (prior?.blocksAllTypes ?? 0) : addSafe(prior?.blocksAllTypes ?? 0, reader.readVarInt())
  current.penaltyAttempts = (mask & (1n << 22n)) === 0n ? (prior?.penaltyAttempts ?? 0) : addSafe(prior?.penaltyAttempts ?? 0, reader.readVarInt())
  current.penalties = (mask & (1n << 23n)) === 0n ? (prior?.penalties ?? 0) : addSafe(prior?.penalties ?? 0, reader.readVarInt())
  current.halfChances = (mask & (1n << 24n)) === 0n ? (prior?.halfChances ?? 0) : addSafe(prior?.halfChances ?? 0, reader.readVarInt())
  current.hitWoodwork = (mask & (1n << 25n)) === 0n ? (prior?.hitWoodwork ?? 0) : addSafe(prior?.hitWoodwork ?? 0, reader.readVarInt())
  current.ownGoals = (mask & (1n << 26n)) === 0n ? (prior?.ownGoals ?? 0) : addSafe(prior?.ownGoals ?? 0, reader.readVarInt())
  current.savesHeld = (mask & (1n << 27n)) === 0n ? (prior?.savesHeld ?? 0) : addSafe(prior?.savesHeld ?? 0, reader.readVarInt())
  current.savesParried = (mask & (1n << 28n)) === 0n ? (prior?.savesParried ?? 0) : addSafe(prior?.savesParried ?? 0, reader.readVarInt())
  current.savesTipped = (mask & (1n << 29n)) === 0n ? (prior?.savesTipped ?? 0) : addSafe(prior?.savesTipped ?? 0, reader.readVarInt())
  current.penaltiesFaced = (mask & (1n << 30n)) === 0n ? (prior?.penaltiesFaced ?? 0) : addSafe(prior?.penaltiesFaced ?? 0, reader.readVarInt())
  current.penaltiesSavedByOpponent = (mask & (1n << 31n)) === 0n ? (prior?.penaltiesSavedByOpponent ?? 0) : addSafe(prior?.penaltiesSavedByOpponent ?? 0, reader.readVarInt())
  current.defensiveBlocks = (mask & (1n << 32n)) === 0n ? (prior?.defensiveBlocks ?? 0) : addSafe(prior?.defensiveBlocks ?? 0, reader.readVarInt())
  current.freeKicks = (mask & (1n << 33n)) === 0n ? (prior?.freeKicks ?? 0) : addSafe(prior?.freeKicks ?? 0, reader.readVarInt())
  current.throwIns = (mask & (1n << 34n)) === 0n ? (prior?.throwIns ?? 0) : addSafe(prior?.throwIns ?? 0, reader.readVarInt())
  current.defensiveActionsZone0 = (mask & (1n << 35n)) === 0n ? (prior?.defensiveActionsZone0 ?? 0) : addSafe(prior?.defensiveActionsZone0 ?? 0, reader.readVarInt())
  current.defensiveActionsZone1 = (mask & (1n << 36n)) === 0n ? (prior?.defensiveActionsZone1 ?? 0) : addSafe(prior?.defensiveActionsZone1 ?? 0, reader.readVarInt())
  current.defensiveActionsZone2 = (mask & (1n << 37n)) === 0n ? (prior?.defensiveActionsZone2 ?? 0) : addSafe(prior?.defensiveActionsZone2 ?? 0, reader.readVarInt())
  current.defensiveActionsZone3 = (mask & (1n << 38n)) === 0n ? (prior?.defensiveActionsZone3 ?? 0) : addSafe(prior?.defensiveActionsZone3 ?? 0, reader.readVarInt())
  current.defensiveActionsZone4 = (mask & (1n << 39n)) === 0n ? (prior?.defensiveActionsZone4 ?? 0) : addSafe(prior?.defensiveActionsZone4 ?? 0, reader.readVarInt())
  current.defensiveActionsZone5 = (mask & (1n << 40n)) === 0n ? (prior?.defensiveActionsZone5 ?? 0) : addSafe(prior?.defensiveActionsZone5 ?? 0, reader.readVarInt())
  current.possessionWonZone0 = (mask & (1n << 41n)) === 0n ? (prior?.possessionWonZone0 ?? 0) : addSafe(prior?.possessionWonZone0 ?? 0, reader.readVarInt())
  current.possessionWonZone1 = (mask & (1n << 42n)) === 0n ? (prior?.possessionWonZone1 ?? 0) : addSafe(prior?.possessionWonZone1 ?? 0, reader.readVarInt())
  current.possessionWonZone2 = (mask & (1n << 43n)) === 0n ? (prior?.possessionWonZone2 ?? 0) : addSafe(prior?.possessionWonZone2 ?? 0, reader.readVarInt())
  current.possessionWonZone3 = (mask & (1n << 44n)) === 0n ? (prior?.possessionWonZone3 ?? 0) : addSafe(prior?.possessionWonZone3 ?? 0, reader.readVarInt())
  current.possessionWonZone4 = (mask & (1n << 45n)) === 0n ? (prior?.possessionWonZone4 ?? 0) : addSafe(prior?.possessionWonZone4 ?? 0, reader.readVarInt())
  current.possessionWonZone5 = (mask & (1n << 46n)) === 0n ? (prior?.possessionWonZone5 ?? 0) : addSafe(prior?.possessionWonZone5 ?? 0, reader.readVarInt())
  current.possessionLostZone0 = (mask & (1n << 47n)) === 0n ? (prior?.possessionLostZone0 ?? 0) : addSafe(prior?.possessionLostZone0 ?? 0, reader.readVarInt())
  current.possessionLostZone1 = (mask & (1n << 48n)) === 0n ? (prior?.possessionLostZone1 ?? 0) : addSafe(prior?.possessionLostZone1 ?? 0, reader.readVarInt())
  current.possessionLostZone2 = (mask & (1n << 49n)) === 0n ? (prior?.possessionLostZone2 ?? 0) : addSafe(prior?.possessionLostZone2 ?? 0, reader.readVarInt())
  current.possessionLostZone3 = (mask & (1n << 50n)) === 0n ? (prior?.possessionLostZone3 ?? 0) : addSafe(prior?.possessionLostZone3 ?? 0, reader.readVarInt())
  current.possessionLostZone4 = (mask & (1n << 51n)) === 0n ? (prior?.possessionLostZone4 ?? 0) : addSafe(prior?.possessionLostZone4 ?? 0, reader.readVarInt())
  current.possessionLostZone5 = (mask & (1n << 52n)) === 0n ? (prior?.possessionLostZone5 ?? 0) : addSafe(prior?.possessionLostZone5 ?? 0, reader.readVarInt())
}

// Field order is the 2.15 archive contract; each mask is independent of the legacy mask.
function readPlayerStatistics(reader: ArchiveBufferReader, prior: RealtimePlayer | undefined, current: RealtimePlayer) {
  const mask = reader.readVarUintBig()
  if ((mask >> 24n) !== 0n) throw new ArchiveError("2.15 player statistics contain unknown fields")
  current.npxg = (mask & (1n << 0n)) === 0n ? (prior?.npxg ?? 0) : reader.readFloatXor(prior?.npxg ?? 0)
  current.xgFaced = (mask & (1n << 1n)) === 0n ? (prior?.xgFaced ?? 0) : reader.readFloatXor(prior?.xgFaced ?? 0)
  current.xgOnTargetFaced = (mask & (1n << 2n)) === 0n ? (prior?.xgOnTargetFaced ?? 0) : reader.readFloatXor(prior?.xgOnTargetFaced ?? 0)
  current.subbedOnTick = (mask & (1n << 3n)) === 0n ? (prior?.subbedOnTick ?? 0) : addSafe(prior?.subbedOnTick ?? 0, reader.readVarInt())
  current.leftPitchTick = (mask & (1n << 4n)) === 0n ? (prior?.leftPitchTick ?? 0) : addSafe(prior?.leftPitchTick ?? 0, reader.readVarInt())
  current.longShots = (mask & (1n << 5n)) === 0n ? (prior?.longShots ?? 0) : addSafe(prior?.longShots ?? 0, reader.readVarInt())
  current.halfChances = (mask & (1n << 6n)) === 0n ? (prior?.halfChances ?? 0) : addSafe(prior?.halfChances ?? 0, reader.readVarInt())
  current.injuredOffMinute = (mask & (1n << 7n)) === 0n ? (prior?.injuredOffMinute ?? 0) : addSafe(prior?.injuredOffMinute ?? 0, reader.readVarInt())
  current.yellowCardMinute = (mask & (1n << 8n)) === 0n ? (prior?.yellowCardMinute ?? 0) : addSafe(prior?.yellowCardMinute ?? 0, reader.readVarInt())
  current.sentOffMinute = (mask & (1n << 9n)) === 0n ? (prior?.sentOffMinute ?? 0) : addSafe(prior?.sentOffMinute ?? 0, reader.readVarInt())
  current.shortPassesAttempted = (mask & (1n << 10n)) === 0n ? (prior?.shortPassesAttempted ?? 0) : addSafe(prior?.shortPassesAttempted ?? 0, reader.readVarInt())
  current.shortPassesCompleted = (mask & (1n << 11n)) === 0n ? (prior?.shortPassesCompleted ?? 0) : addSafe(prior?.shortPassesCompleted ?? 0, reader.readVarInt())
  current.mediumPassesAttempted = (mask & (1n << 12n)) === 0n ? (prior?.mediumPassesAttempted ?? 0) : addSafe(prior?.mediumPassesAttempted ?? 0, reader.readVarInt())
  current.mediumPassesCompleted = (mask & (1n << 13n)) === 0n ? (prior?.mediumPassesCompleted ?? 0) : addSafe(prior?.mediumPassesCompleted ?? 0, reader.readVarInt())
  current.longPassesAttempted = (mask & (1n << 14n)) === 0n ? (prior?.longPassesAttempted ?? 0) : addSafe(prior?.longPassesAttempted ?? 0, reader.readVarInt())
  current.longPassesCompleted = (mask & (1n << 15n)) === 0n ? (prior?.longPassesCompleted ?? 0) : addSafe(prior?.longPassesCompleted ?? 0, reader.readVarInt())
  current.switchesAttempted = (mask & (1n << 16n)) === 0n ? (prior?.switchesAttempted ?? 0) : addSafe(prior?.switchesAttempted ?? 0, reader.readVarInt())
  current.switchesCompleted = (mask & (1n << 17n)) === 0n ? (prior?.switchesCompleted ?? 0) : addSafe(prior?.switchesCompleted ?? 0, reader.readVarInt())
  current.keyHeaders = (mask & (1n << 18n)) === 0n ? (prior?.keyHeaders ?? 0) : addSafe(prior?.keyHeaders ?? 0, reader.readVarInt())
  current.blocksAllTypes = (mask & (1n << 19n)) === 0n ? (prior?.blocksAllTypes ?? 0) : addSafe(prior?.blocksAllTypes ?? 0, reader.readVarInt())
  current.directFreeKickGoals = (mask & (1n << 20n)) === 0n ? (prior?.directFreeKickGoals ?? 0) : addSafe(prior?.directFreeKickGoals ?? 0, reader.readVarInt())
  current.flaggedClearances = (mask & (1n << 21n)) === 0n ? (prior?.flaggedClearances ?? 0) : addSafe(prior?.flaggedClearances ?? 0, reader.readVarInt())
  current.goalsOutsideBox = (mask & (1n << 22n)) === 0n ? (prior?.goalsOutsideBox ?? 0) : addSafe(prior?.goalsOutsideBox ?? 0, reader.readVarInt())
  current.freeKickShots = (mask & (1n << 23n)) === 0n ? (prior?.freeKickShots ?? 0) : addSafe(prior?.freeKickShots ?? 0, reader.readVarInt())
}

function readTeamDelta(reader: ArchiveBufferReader, previous: RealtimeTeam | undefined, supportedTeamFields: bigint, structureMinor: number): RealtimeTeam {
  const mask = reader.readVarUintBig()
  if ((mask & ~supportedTeamFields) !== 0n) throw new ArchiveError("Team state contains unknown fields")
  const prior: RealtimeTeam = previous ?? {
    goals: 0, xg: 0, possessionTime: 0, shots: 0, shotsOnTarget: 0, firstHalfShots: 0, secondHalfShots: 0,
    shotsOffTarget: 0, blockedShots: 0,
    clearCutChances: 0, passes: 0, passesCompleted: 0, crosses: 0, crossesCompleted: 0, aerials: 0,
    aerialsWon: 0, progressivePasses: 0, finalThirdPasses: 0, tacklesAttempted: 0, tacklesWon: 0,
    fouls: 0, corners: 0, offsides: 0, yellowCards: 0, redCards: 0,
  }
  const integer = (bit: number, value: number) => (mask & (1n << BigInt(bit))) === 0n ? value : addSafe(previous ? value : 0, reader.readVarInt())
  const float = (bit: number, value: number) => (mask & (1n << BigInt(bit))) === 0n ? value : reader.readFloatXor(value)
  const current = {
    goals: integer(0, prior.goals), xg: float(1, prior.xg), possessionTime: integer(2, prior.possessionTime),
    shots: integer(3, prior.shots), shotsOnTarget: integer(4, prior.shotsOnTarget), shotsOffTarget: integer(5, prior.shotsOffTarget),
    blockedShots: integer(6, prior.blockedShots), clearCutChances: integer(7, prior.clearCutChances), passes: integer(8, prior.passes),
    passesCompleted: integer(9, prior.passesCompleted), crosses: integer(10, prior.crosses), crossesCompleted: integer(11, prior.crossesCompleted),
    aerials: integer(12, prior.aerials), aerialsWon: integer(13, prior.aerialsWon), progressivePasses: integer(14, prior.progressivePasses),
    finalThirdPasses: integer(15, prior.finalThirdPasses), tacklesAttempted: integer(16, prior.tacklesAttempted), tacklesWon: integer(17, prior.tacklesWon),
    fouls: integer(18, prior.fouls), corners: integer(19, prior.corners), offsides: integer(20, prior.offsides),
    yellowCards: integer(21, prior.yellowCards), redCards: integer(22, prior.redCards),
    firstHalfShots: integer(23, prior.firstHalfShots), secondHalfShots: integer(24, prior.secondHalfShots),
  }
  if (structureMinor >= 15) readTeamStatistics(reader, previous, current)
  return current
}

function readFullPlayer(
  reader: ArchiveBufferReader,
  halfWidth: number,
  halfLength: number,
  playerFields: bigint,
  compactEncoding: boolean,
): RealtimePlayer {
  const slot = reader.readVarUint()
  const playerId = reader.readVarInt()
  const teamRaw = reader.readByte()
  if (teamRaw > 1) throw new ArchiveError("Invalid player team")
  const x = compactEncoding ? reader.readInt16() / 100 : dequantize(reader.readUint16(), halfWidth)
  const y = compactEncoding ? reader.readInt16() / 100 : dequantize(reader.readUint16(), halfLength)
  const speedCentimetersPerSecond = compactEncoding ? reader.readVarUint() : undefined
  const encodedAngle = compactEncoding ? reader.readVarUint() : 361
  if ((speedCentimetersPerSecond ?? 0) > 65535 || encodedAngle > 361) throw new ArchiveError("Player movement is outside its quantized range")
  const angleDegrees = encodedAngle === 361 ? undefined : encodedAngle
  const seed = {
    slot, playerId, team: teamRaw === 1 ? "away" : "home", isBallHolder: false,
    x, y, speedCentimetersPerSecond, angleDegrees, rating: 0,
    isSubstitute: false, isOnPitch: false, subbedOnMinute: 0, subbedOffMinute: 0, penalties: 0, ownGoals: 0,
    goals: 0, assists: 0, shotsFaced: 0, savesHeld: 0, savesParried: 0, savesTipped: 0,
  } satisfies RealtimePlayer
  const player = readPlayerFields(reader, seed, playerFields)
  if (compactEncoding) player.distanceM = readDistanceDelta(reader, 0)
  return player
}

function readPlayerFields(reader: ArchiveBufferReader, prior: RealtimePlayer, mask: bigint): RealtimePlayer {
  const result = { ...prior }
  const has = (bit: number) => (mask & (1n << BigInt(bit))) !== 0n
  if (has(0)) result.rating = reader.readFloatXor(result.rating)
  if (has(1)) result.isSubstitute = reader.readBoolean()
  if (has(2)) result.isOnPitch = reader.readBoolean()
  const integerFields: Array<[number, keyof RealtimePlayer]> = [
    [3, "subbedOnMinute"], [4, "subbedOffMinute"], [5, "penalties"], [6, "ownGoals"], [7, "goals"], [8, "assists"],
  ]
  for (const [bit, field] of integerFields) if (has(bit)) Object.assign(result, { [field]: reader.readVarInt() })
  if (has(9)) result.xg = reader.readFloatXor(result.xg ?? 0)
  if (has(10)) result.xa = reader.readFloatXor(result.xa ?? 0)
  const statFields: Array<[number, keyof RealtimePlayer]> = [
    [11, "shots"], [12, "shotsOnTarget"], [13, "blockedShots"], [14, "clearCutChances"], [15, "hitWoodwork"],
    [16, "dribbles"], [17, "fouls"], [18, "fouled"], [19, "crosses"], [20, "crossesCompleted"], [21, "passes"],
    [22, "passesCompleted"], [23, "keyPasses"], [24, "tacklesAttempted"], [25, "tacklesWon"], [26, "keyTackles"],
    [27, "aerials"], [28, "aerialsWon"], [29, "interceptions"], [30, "throwIns"], [31, "corners"],
    [32, "defensiveFreeKicks"], [33, "attackingFreeKicks"], [34, "clearances"], [35, "shotsFaced"],
    [37, "overallPhysicalCondition"], [38, "matchSharpness"],
    [39, "savesHeld"], [40, "savesParried"], [41, "savesTipped"],
    [42, "progressivePasses"],
  ]
  for (const [bit, field] of statFields) {
    // Legacy bit 36 precedes condition/sharpness and keeper fields on the wire.
    if (bit === 37 && has(36)) result.distanceM = reader.readFloatXor(result.distanceM ?? 0)
    if (has(bit)) Object.assign(result, { [field]: reader.readVarInt() })
  }
  if (has(43)) {
    const morale = reader.readVarInt()
    if (morale !== -1 && (morale < 1 || morale > 20)) throw new ArchiveError("Match morale must be 1..20 or unavailable (-1)")
    result.morale = morale === -1 ? undefined : morale
  }
  if (has(44)) readPlayerStatistics(reader, prior, result)
  return result
}

function readDistanceDelta(reader: ArchiveBufferReader, prior: number) {
  const distance = addSafe(prior, reader.readVarInt())
  if (distance < 0 || distance > 16_777_216) throw new ArchiveError("Player cumulative distance is out of range")
  return distance
}

function readBallDelta(reader: ArchiveBufferReader, prior: number, changed: boolean) {
  const value = changed ? addSafe(prior, reader.readVarInt()) : prior
  if (value < -2147483648 || value > 2147483647) throw new ArchiveError("Ball coordinate is out of range")
  return value
}

function readTail<T>(reader: ArchiveBufferReader, previous: readonly T[] | undefined, read: (reader: ArchiveBufferReader) => T): T[] {
  const prior = previous ?? []
  const common = reader.readVarUint()
  const tail = reader.readVarUint()
  if (common > prior.length || common + tail > 65_536) throw new ArchiveError("Invalid delta stream count")
  const result = prior.slice(0, common) as T[]
  for (let index = 0; index < tail; index += 1) result.push(read(reader))
  return result
}

function readEvent(reader: ArchiveBufferReader, structureMinor: number): RealtimeMomentumEvent {
  const eventIndex = reader.readVarInt()
  const tick = reader.readVarInt()
  const lateralPosition = reader.readFloat32()
  const longitudinalPosition = reader.readFloat32()
  const teamRaw = reader.readByte()
  if (teamRaw > 1) throw new ArchiveError("Invalid event team")
  const result: RealtimeMomentumEvent = {
    eventIndex, tick, lateralPosition, longitudinalPosition, team: teamRaw === 1 ? "away" : "home",
    playerSlot: reader.readVarInt(), playerId: reader.readVarInt(), receiverPlayerSlot: reader.readVarInt(),
    receiverPlayerId: reader.readVarInt(), eventType: reader.readVarInt(), flags: reader.readVarInt(),
    sequenceIndex: 0, completionTick: 0,
  }
  if (structureMinor >= 2) {
    result.sequenceIndex = reader.readVarInt()
    result.completionTick = reader.readVarInt()
    const pointCount = reader.readVarUint()
    if (pointCount > 4) throw new ArchiveError("Invalid event trajectory point count")
    result.trajectoryPoints = Array.from({ length: pointCount }, () => ({
      lateralPosition: reader.readFloat32(),
      longitudinalPosition: reader.readFloat32(),
    }))
    if (pointCount > 0) {
      const start = result.trajectoryPoints[0]
      const end = result.trajectoryPoints[pointCount - 1]
      result.trajectoryStartLateralPosition = start.lateralPosition
      result.trajectoryStartLongitudinalPosition = start.longitudinalPosition
      result.trajectoryEndLateralPosition = end.lateralPosition
      result.trajectoryEndLongitudinalPosition = end.longitudinalPosition
    }
  }
  return result
}

function readMomentum(reader: ArchiveBufferReader): RealtimeMomentumPoint {
  return { value: reader.readFloat32(), timeTicks: reader.readVarInt(), homeWeight: reader.readVarInt(), awayWeight: reader.readVarInt() }
}

function readMetadata(payload: Uint8Array, header: ArchiveHeader) {
  const reader = new ArchiveBufferReader(payload)
  const revision = reader.readVarUint()
  const capturedTick = reader.readVarInt()
  const stringCount = reader.readVarUint()
  if (stringCount > 16_384) throw new ArchiveError("Metadata string table exceeds the limit")
  const strings: Array<string | undefined> = [undefined]
  for (let index = 0; index < stringCount; index += 1) strings.push(reader.readString())
  let home = readTeamMetadata(reader, strings, header.structureMinor)
  let away = readTeamMetadata(reader, strings, header.structureMinor)
  const playerCount = reader.readVarUint()
  if (playerCount > 255) throw new ArchiveError("Metadata player count exceeds the limit")
  const players = Array.from({ length: playerCount }, () => readPlayerMetadata(reader, strings, header.structureMinor))
  if (new Set(players.map((player) => player.slot)).size !== players.length) throw new ArchiveError("Metadata contains duplicate slots")
  const playerUids = players.flatMap((player) => player.uid == null ? [] : [player.uid])
  if (new Set(playerUids).size !== playerUids.length) throw new ArchiveError("Metadata contains duplicate player UIDs")
  let matchDate: string | undefined
  let stageName: string | undefined
  let roundName: string | undefined
  let legName: string | undefined
  let halfPitchWidth: number | undefined
  let halfPitchLength: number | undefined
  let competition: RealtimeMatchMetadata["competition"]
  let pomUid = 0
  if (!reader.atEnd) {
    const extensionFlags = reader.readByte()
    const allowedExtensionFlags = header.structureMinor >= 13 ? 0x3f : header.structureMinor >= 11 ? 0x1f : header.structureMinor >= 6 ? 0x0f : header.structureMinor >= 5 ? 0x07 : 0x03
    if (extensionFlags === 0 || (extensionFlags & ~allowedExtensionFlags) !== 0) throw new ArchiveError("Metadata contains unknown extension fields")
    if ((extensionFlags & 0x01) !== 0) matchDate = reader.readString()
    if ((extensionFlags & 0x02) !== 0) {
      home = { ...home, manager: readManagerMetadata(reader, strings) }
      away = { ...away, manager: readManagerMetadata(reader, strings) }
    }
    if ((extensionFlags & 0x04) !== 0) {
      halfPitchWidth = readPitchHalf(reader)
      halfPitchLength = readPitchHalf(reader)
    }
    if ((extensionFlags & 0x08) !== 0) competition = readCompetitionMetadata(reader, strings)
    if ((extensionFlags & 0x10) !== 0) pomUid = reader.readUint32()
    if ((extensionFlags & 0x20) !== 0) {
      stageName = reader.readString() || undefined
      roundName = reader.readString() || undefined
      legName = reader.readString() || undefined
    }
  }
  if (!reader.atEnd) throw new ArchiveError("Metadata contains trailing bytes")
  const metadata: RealtimeMatchMetadata = {
    matchId: header.matchId,
    startedUnixMilliseconds: header.startedUnixMilliseconds,
    capturedTick,
    matchDate,
    stageName,
    roundName,
    legName,
    halfPitchWidth,
    halfPitchLength,
    competition,
    pomUid,
    home,
    away,
    players,
  }
  return { revision, metadata }
}

function readMetadataDelta(payload: Uint8Array, header: ArchiveHeader, previous: RealtimeMatchMetadata) {
  const reader = new ArchiveBufferReader(payload)
  const revision = reader.readVarUint()
  const capturedTick = reader.readVarInt()
  const stringCount = reader.readVarUint()
  if (stringCount > 16_384) throw new ArchiveError("Metadata string table exceeds the limit")
  const strings: Array<string | undefined> = [undefined]
  for (let index = 0; index < stringCount; index += 1) strings.push(reader.readString())

  const teamFlags = reader.readByte()
  if ((teamFlags & ~0x03) !== 0) throw new ArchiveError("Metadata delta contains unknown team fields")
  const home = (teamFlags & 0x01) !== 0
    ? { ...readTeamMetadata(reader, strings, header.structureMinor), manager: previous.home.manager }
    : previous.home
  const away = (teamFlags & 0x02) !== 0
    ? { ...readTeamMetadata(reader, strings, header.structureMinor), manager: previous.away.manager }
    : previous.away
  const players = [...previous.players]
  const deltaCount = reader.readVarUint()
  if (deltaCount > 255) throw new ArchiveError("Metadata delta player count exceeds the limit")
  for (let index = 0; index < deltaCount; index += 1) {
    const flags = reader.readByte()
    if (flags === 0 || (flags & ~0x07) !== 0 || ((flags & 0x01) !== 0 && flags !== 0x01)) {
      throw new ArchiveError("Metadata delta contains invalid player fields")
    }
    if ((flags & 0x01) !== 0) {
      const player = readPlayerMetadata(reader, strings, header.structureMinor)
      if (players.some((existing) => existing.slot === player.slot)) throw new ArchiveError("Metadata delta adds a duplicate player slot")
      if (player.uid != null && players.some((existing) => existing.uid === player.uid)) throw new ArchiveError("Metadata delta adds a duplicate player UID")
      players.push(player)
      continue
    }

    const playerId = reader.readVarInt()
    const playerIndexes = players.flatMap((player, playerIndex) => player.playerId === playerId ? [playerIndex] : [])
    if (playerIndexes.length === 0) throw new ArchiveError("Metadata delta references an unknown player")
    if (playerIndexes.length > 1) throw new ArchiveError("Metadata delta references an ambiguous legacy player ID")
    const playerIndex = playerIndexes[0]
    const existing = players[playerIndex]
    players[playerIndex] = {
      ...existing,
      inPossession: (flags & 0x02) !== 0 ? readAssignment(reader, strings) : existing.inPossession,
      outOfPossession: (flags & 0x04) !== 0 ? readAssignment(reader, strings) : existing.outOfPossession,
    }
  }
  players.sort((left, right) => left.slot - right.slot)
  if (new Set(players.map((player) => player.slot)).size !== players.length) throw new ArchiveError("Metadata delta results in duplicate slots")
  let halfPitchWidth = previous.halfPitchWidth
  let halfPitchLength = previous.halfPitchLength
  let competition = previous.competition
  let pomUid = previous.pomUid ?? 0
  let matchDate = previous.matchDate
  let stageName = previous.stageName
  let roundName = previous.roundName
  let legName = previous.legName
  if (header.structureMinor >= 5) {
    const extensionFlags = reader.readByte()
    const allowedExtensionFlags = header.structureMinor >= 13 ? 0x0f : header.structureMinor >= 11 ? 0x07 : header.structureMinor >= 6 ? 0x03 : 0x01
    if ((extensionFlags & ~allowedExtensionFlags) !== 0) throw new ArchiveError("Metadata delta contains unknown extension fields")
    if ((extensionFlags & 0x01) !== 0) {
      halfPitchWidth = readPitchHalf(reader)
      halfPitchLength = readPitchHalf(reader)
    }
    if ((extensionFlags & 0x02) !== 0) competition = readCompetitionMetadata(reader, strings)
    if ((extensionFlags & 0x04) !== 0) pomUid = reader.readUint32()
    if ((extensionFlags & 0x08) !== 0) {
      matchDate = reader.readString() || undefined
      stageName = reader.readString() || undefined
      roundName = reader.readString() || undefined
      legName = reader.readString() || undefined
    }
  }
  if (!reader.atEnd) throw new ArchiveError("Metadata delta contains trailing bytes")
  const metadata: RealtimeMatchMetadata = {
    matchId: header.matchId,
    startedUnixMilliseconds: header.startedUnixMilliseconds,
    capturedTick,
    matchDate,
    stageName,
    roundName,
    legName,
    halfPitchWidth,
    halfPitchLength,
    competition,
    pomUid,
    home,
    away,
    players,
  }
  return { revision, metadata }
}

function readPitchHalf(reader: ArchiveBufferReader) {
  const value = reader.readFloat32()
  if (!Number.isFinite(value) || value <= 0) throw new ArchiveError("Metadata contains invalid pitch dimensions")
  return value
}

function readTeamMetadata(reader: ArchiveBufferReader, strings: Array<string | undefined>, structureMinor: number): RealtimeTeamMetadata {
  const team: RealtimeTeamMetadata = {
    uid: readNullableUint(reader), clubUid: readNullableUint(reader), name: readStringId(reader, strings) ?? "",
    backgroundColour: readNullableUint(reader), foregroundColour: readNullableUint(reader), outlineColour: readNullableUint(reader),
    logoPath: readStringId(reader, strings),
  }
  if (structureMinor >= 9) {
    team.shirtBackgroundColor = readNullableUint(reader)
    team.shirtForegroundColor = readNullableUint(reader)
    team.shirtOutlineColor = readNullableUint(reader)
    team.goalkeeperShirtBackgroundColor = readNullableUint(reader)
    team.goalkeeperShirtForegroundColor = readNullableUint(reader)
    team.goalkeeperShirtOutlineColor = readNullableUint(reader)
    team.shirtStyle = readNullableKitByte(reader)
    team.shirtBackType = readNullableKitByte(reader)
    team.goalkeeperShirtStyle = readNullableKitByte(reader)
    team.goalkeeperShirtBackType = readNullableKitByte(reader)
    team.shirtNumberColor = readNullableUint(reader)
    team.shirtNumberOutlineColor = readNullableUint(reader)
    team.goalkeeperShirtNumberColor = readNullableUint(reader)
    team.goalkeeperShirtNumberOutlineColor = readNullableUint(reader)
  } else if (structureMinor >= 7) {
    team.iconForegroundColor = readNullableUint(reader)
    team.iconBackgroundColor = readNullableUint(reader)
    team.goalkeeperShirtBackgroundColor = readNullableUint(reader)
  }
  return team
}

function readNullableKitByte(reader: ArchiveBufferReader) {
  const value = readNullableUint(reader)
  if (value !== undefined && value > 255) throw new ArchiveError("Kit style exceeds one byte")
  return value
}

function readCompetitionMetadata(reader: ArchiveBufferReader, strings: Array<string | undefined>) {
  return {
    uid: readNullableUint(reader),
    name: readStringId(reader, strings),
    logoPath: readStringId(reader, strings),
    primaryColour: readNullableUint(reader),
    secondaryColour: readNullableUint(reader),
    tertiaryColour: readNullableUint(reader),
  }
}

function readManagerMetadata(reader: ArchiveBufferReader, strings: Array<string | undefined>) {
  if (!reader.readBoolean()) return undefined
  return {
    uid: readNullableUint(reader),
    firstName: readStringId(reader, strings),
    secondName: readStringId(reader, strings),
    isHumanControlled: reader.readBoolean(),
  }
}

function readPlayerMetadata(
  reader: ArchiveBufferReader,
  strings: Array<string | undefined>,
  structureMinor: number,
): RealtimePlayerMetadata {
  const slot = reader.readVarUint()
  const playerId = reader.readVarInt()
  const uid = readNullableUint(reader)
  const teamRaw = reader.readByte()
  if (teamRaw > 1) throw new ArchiveError("Invalid metadata team value")
  const legacyOrShirtNumber = readNullableInt(reader)
  const shirtNumber = legacyOrShirtNumber
  const squadNumber = structureMinor >= 7
    ? readNullableInt(reader)
    : legacyOrShirtNumber
  const position = readStringId(reader, strings)
  const positionFamiliarities = readPositionFamiliarities(reader)
  const inPossession = readAssignment(reader, strings)
  const outOfPossession = readAssignment(reader, strings)
  const firstName = readStringId(reader, strings)
  const secondName = readStringId(reader, strings)
  const commonName = readStringId(reader, strings)
  const displayName = readStringId(reader, strings) ?? `Player ${playerId}`
  const shirtName = structureMinor >= 7
    ? readStringId(reader, strings)
    : commonName ?? displayName
  const portraitPath = readStringId(reader, strings)
  const profile = readProfile(reader, structureMinor)
  const attributes = readAttributes(reader, strings, structureMinor)
  return { slot, playerId, uid, team: teamRaw === 1 ? "away" : "home", shirtNumber, squadNumber, shirtName, position, positionFamiliarities, inPossession, outOfPossession,
    firstName, secondName, commonName, displayName, portraitPath, profile, attributes }
}

function readPositionFamiliarities(reader: ArchiveBufferReader): PlayerPositionFamiliarities | undefined {
  if (!reader.readBoolean()) return undefined
  return Object.fromEntries(playerPositionLabels.map((label) => [label, reader.readByte()]))
}

function readAssignment(reader: ArchiveBufferReader, strings: Array<string | undefined>): PlayerTacticalAssignment | undefined {
  if (!reader.readBoolean()) return undefined
  return {
    positionMask: reader.readVarUint(), position: readStringId(reader, strings) ?? "", roleDuty: reader.readVarUintBig().toString(),
    role: readStringId(reader, strings) ?? "", roleAbbreviation: readStringId(reader, strings) ?? "", duty: readStringId(reader, strings),
  }
}

function readProfile(reader: ArchiveBufferReader, structureMinor: number): PlayerProfile | undefined {
  if (!reader.readBoolean()) return undefined
  const profile: PlayerProfile = { weeklyWage: readNullableInt(reader), heightCm: readNullableInt(reader), condition: readNullableInt(reader),
    morale: readNullableInt(reader), currentAbility: readNullableInt(reader), potentialAbility: readNullableInt(reader), currentReputation: readNullableInt(reader) }
  if (structureMinor >= 4) {
    profile.dateOfBirth = reader.readString() || undefined
    profile.nationUid = readNullableUint(reader)
    profile.bodyType = readNullableInt(reader)
    profile.guideValueGbp = readNullableUint(reader)
    profile.internationalApps = readNullableInt(reader)
    profile.internationalGoals = readNullableInt(reader)
    profile.youthApps = readNullableInt(reader)
    profile.youthGoals = readNullableInt(reader)
  }
  if (structureMinor >= 7) {
    profile.matchSharpness = readNullableInt(reader)
    profile.seasonStats = readSeasonStats(reader, structureMinor)
  }
  return profile
}

function readSeasonStats(reader: ArchiveBufferReader, structureMinor: number): PlayerSeasonStats | undefined {
  if (!reader.readBoolean()) return undefined
  return {
    friendly: readSeasonStatsSlot(reader, structureMinor),
    league: readSeasonStatsSlot(reader, structureMinor),
    cup: readSeasonStatsSlot(reader, structureMinor),
    otherCompetition: readSeasonStatsSlot(reader, structureMinor),
    international: readSeasonStatsSlot(reader, structureMinor),
    clubTotal: readSeasonStatsSlot(reader, structureMinor),
    unknown: readSeasonStatsSlot(reader, structureMinor),
    internationalTotal: readSeasonStatsSlot(reader, structureMinor),
  }
}

function readSeasonStatsSlot(reader: ArchiveBufferReader, structureMinor: number): PlayerSeasonStatsSlot | undefined {
  if (!reader.readBoolean()) return undefined
  return {
    ratingSumTimes10: readNullableInt(reader),
    minutes: readNullableInt(reader),
    starts: readNullableInt(reader),
    substituteAppearances: readNullableInt(reader),
    appearances: readNullableInt(reader),
    goals: readNullableInt(reader),
    assists: readNullableInt(reader),
    goalsConceded: readNullableInt(reader),
    penaltyAttempts: readNullableInt(reader),
    penaltiesScored: readNullableInt(reader),
    playerOfMatchAwards: readNullableInt(reader),
    redCards: readNullableInt(reader),
    yellowCards: readNullableInt(reader),
    cleanSheets: readNullableInt(reader),
    detailed: readSeasonDetailedStats(reader, structureMinor),
  }
}

function readSeasonDetailedStats(reader: ArchiveBufferReader, structureMinor: number): PlayerSeasonDetailedStats | undefined {
  if (!reader.readBoolean()) return undefined
  return {
    teamGoals: readNullableInt(reader),
    teamGoalsConceded: readNullableInt(reader),
    wins: readNullableInt(reader),
    losses: readNullableInt(reader),
    passesAttempted: readNullableInt(reader),
    passesCompleted: readNullableInt(reader),
    tacklesAttempted: readNullableInt(reader),
    tacklesWon: readNullableInt(reader),
    headersAttempted: readNullableInt(reader),
    headersWon: readNullableInt(reader),
    dribbles: readNullableInt(reader),
    fouls: readNullableInt(reader),
    fouled: readNullableInt(reader),
    shots: readNullableInt(reader),
    shotsOnTarget: readNullableInt(reader),
    errorsLeadingToGoal: readNullableInt(reader),
    distanceKmTimes10: readNullableInt(reader),
    offsides: readNullableInt(reader),
    openPlayCrossesCompleted: readNullableInt(reader),
    keyPasses: readNullableInt(reader),
    keyTackles: readNullableInt(reader),
    interceptions: readNullableInt(reader),
    chancesCreated: readNullableInt(reader),
    blocks: readNullableInt(reader),
    possessionLost: readNullableInt(reader),
    possessionWon: readNullableInt(reader),
    expectedGoalsTimes100: readNullableInt(reader),
    expectedAssistsTimes100: readNullableInt(reader),
    clearances: readNullableInt(reader),
    goalsOutsideBox: readNullableInt(reader),
    openPlayCrossesAttempted: readNullableInt(reader),
    shotsOutsideBox: readNullableInt(reader),
    goalsPreventedTimes100: readNullableInt(reader),
    sprints: readNullableInt(reader),
    progressivePasses: readNullableInt(reader),
    pressesAttempted: readNullableInt(reader),
    pressesWon: readNullableInt(reader),
    openPlayKeyPasses: readNullableInt(reader),
    nonPenaltyExpectedGoalsTimes100: readNullableInt(reader),
    crossesAttempted: readNullableInt(reader),
    crossesCompleted: readNullableInt(reader),
    headersLost: readNullableInt(reader),
    ...(structureMinor >= 15 ? {
      expectedGoalsFacedTimes100: readNullableInt(reader),
      savesTipped: readNullableInt(reader),
      expectedGoalsOnTargetFacedTimes100: readNullableInt(reader),
      keyHeaders: readNullableInt(reader),
      directFreeKickGoals: readNullableInt(reader),
      secondYellowCards: readNullableInt(reader),
      freeKickShots: readNullableInt(reader),
      goalsMinusExpectedGoalsTimes100: readNullableInt(reader),
      defensiveBlocks: readNullableInt(reader),
      shortPassesAttempted: readNullableInt(reader),
      shortPassesCompleted: readNullableInt(reader),
      mediumPassesAttempted: readNullableInt(reader),
      mediumPassesCompleted: readNullableInt(reader),
      longPassesAttempted: readNullableInt(reader),
      longPassesCompleted: readNullableInt(reader),
      switchesAttempted: readNullableInt(reader),
      switchesCompleted: readNullableInt(reader),
    } : {}),
  }
}

function readAttributes(
  reader: ArchiveBufferReader,
  strings: Array<string | undefined>,
  structureMinor: number,
): PlayerAttributes | undefined {
  if (!reader.readBoolean()) return undefined
  const technical = readAttributeGroup(reader, strings)
  const mental = readAttributeGroup(reader, strings)
  const physical = readAttributeGroup(reader, strings)
  const goalkeeping = readAttributeGroup(reader, strings)
  const traits = structureMinor >= 6 ? reader.readUint64Hex() : undefined
  return { technical, mental, physical, goalkeeping, traits }
}

function readAttributeGroup(reader: ArchiveBufferReader, strings: Array<string | undefined>) {
  const count = reader.readVarUint()
  if (count > 1_024) throw new ArchiveError("Attribute group exceeds the limit")
  const result: Record<string, number> = {}
  for (let index = 0; index < count; index += 1) {
    const name = readStringId(reader, strings)
    if (!name) throw new ArchiveError("Invalid attribute name reference")
    result[name] = reader.readVarInt()
  }
  return result
}

function readStringId(reader: ArchiveBufferReader, strings: Array<string | undefined>) {
  const id = reader.readVarUint()
  if (id === 0) return undefined
  if (id >= strings.length) throw new ArchiveError("Invalid string reference")
  return strings[id]
}

function readNullableUint(reader: ArchiveBufferReader) { return reader.readBoolean() ? reader.readVarUint() : undefined }
function readNullableInt(reader: ArchiveBufferReader) { return reader.readBoolean() ? reader.readVarInt() : undefined }

function readFinalIndex(payload: Uint8Array, blocks: readonly BlockReference[]): FinalSummary {
  const reader = new ArchiveBufferReader(payload)
  const summary = { frameCount: reader.readVarUint(), firstTick: reader.readVarInt(), lastTick: reader.readVarInt(),
    homeGoals: reader.readVarInt(), awayGoals: reader.readVarInt() }
  const count = reader.readVarUint()
  if (count !== blocks.length) throw new ArchiveError("Final index block count mismatch")
  for (let index = 0; index < count; index += 1) {
    const startTick = reader.readVarInt()
    const endTick = reader.readVarInt()
    const recordOffset = reader.readVarUint()
    const compressedLength = reader.readVarUint()
    const frameCount = reader.readVarUint()
    const block = blocks[index]
    if (startTick !== block.startTick || endTick !== block.endTick || recordOffset !== block.recordOffset || compressedLength !== block.compressedLength || frameCount !== block.frameCount) {
      throw new ArchiveError("Final index does not match block headers")
    }
  }
  if (!reader.atEnd) throw new ArchiveError("Final index contains trailing bytes")
  return summary
}

function readRecordPayload(reader: ArchiveBufferReader, maxLength: number) {
  const length = reader.readUint32()
  const expectedCrc = reader.readUint32()
  if (length > maxLength) throw new ArchiveError("Record length exceeds the limit")
  const payload = reader.readBytes(length)
  if (crc32(payload) !== expectedCrc) throw new ArchiveError("Record CRC check failed")
  return payload
}

function validatePitch(width: number, length: number) {
  if (!Number.isFinite(width) || !Number.isFinite(length) || width <= 0 || length <= 0 || width > 1_000 || length > 1_000) {
    throw new ArchiveError("Invalid pitch dimensions")
  }
}

function quantize(value: number, halfExtent: number) {
  if (!Number.isFinite(value)) throw new ArchiveError("Coordinate is not finite")
  return Math.round(Math.min(1, Math.max(0, (value + halfExtent) / (halfExtent * 2))) * 65535)
}

function dequantize(value: number, halfExtent: number) { return value / 65535 * halfExtent * 2 - halfExtent }

function addSafe(left: number, right: number) {
  const value = left + right
  if (!Number.isSafeInteger(value)) throw new ArchiveError("Delta result exceeds the browser safe integer range")
  return value
}

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc = (crc ^ byte) >>> 0
    for (let bit = 0; bit < 8; bit += 1) crc = ((crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1) >>> 0
  }
  return (~crc) >>> 0
}

class ArchiveError extends Error {}
class ArchiveEndOfFileError extends ArchiveError {}

class ArchiveBufferReader {
  readonly bytes: Uint8Array
  private readonly view: DataView
  private readonly decoder = new TextDecoder("utf-8", { fatal: true })
  private readonly floatScratch = new DataView(new ArrayBuffer(4))
  offset = 0

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }

  get atEnd() { return this.offset >= this.bytes.byteLength }
  get length() { return this.bytes.byteLength }

  readByte() { this.ensure(1); return this.view.getUint8(this.offset++) }
  readSByte() { this.ensure(1); return this.view.getInt8(this.offset++) }
  readBoolean() { return this.readByte() !== 0 }
  readInt16() { this.ensure(2); const value = this.view.getInt16(this.offset, true); this.offset += 2; return value }
  readUint16() { this.ensure(2); const value = this.view.getUint16(this.offset, true); this.offset += 2; return value }
  readInt32() { this.ensure(4); const value = this.view.getInt32(this.offset, true); this.offset += 4; return value }
  readUint32() { this.ensure(4); const value = this.view.getUint32(this.offset, true); this.offset += 4; return value }
  readFloat32() { this.ensure(4); const value = this.view.getFloat32(this.offset, true); this.offset += 4; return value }
  readFloatXor(previous: number) {
    this.floatScratch.setFloat32(0, previous, true)
    this.floatScratch.setUint32(0, (this.floatScratch.getUint32(0, true) ^ this.readVarUint()) >>> 0, true)
    return this.floatScratch.getFloat32(0, true)
  }
  readInt64() { this.ensure(8); const value = Number(this.view.getBigInt64(this.offset, true)); this.offset += 8; if (!Number.isSafeInteger(value)) throw new ArchiveError("64-bit integer exceeds the browser safe integer range"); return value }
  readUint64() { this.ensure(8); const value = Number(this.view.getBigUint64(this.offset, true)); this.offset += 8; if (!Number.isSafeInteger(value)) throw new ArchiveError("64-bit integer exceeds the browser safe integer range"); return value }
  readUint64Hex() { this.ensure(8); const value = this.view.getBigUint64(this.offset, true); this.offset += 8; return value.toString(16).toUpperCase().padStart(16, "0") }
  readBytes(length: number) { this.ensure(length); const value = this.bytes.subarray(this.offset, this.offset + length); this.offset += length; return value }
  readAscii(length: number) { return String.fromCharCode(...this.readBytes(length)) }
  readString() {
    const length = this.readVarUint()
    if (length > 1_048_576) throw new ArchiveError("Invalid string length")
    try { return this.decoder.decode(this.readBytes(length)) } catch { throw new ArchiveError("String is not valid UTF-8") }
  }
  readVarUintBig() {
    let result = 0n
    for (let index = 0; index < 10; index += 1) {
      const byte = this.readByte()
      if (index === 9 && byte > 1) throw new ArchiveError("VarInt exceeds the UInt64 range")
      result |= BigInt(byte & 0x7f) << BigInt(index * 7)
      if ((byte & 0x80) === 0) return result
    }
    throw new ArchiveError("Invalid VarInt length")
  }
  readVarUint() { const value = Number(this.readVarUintBig()); if (!Number.isSafeInteger(value)) throw new ArchiveError("VarInt exceeds the browser safe integer range"); return value }
  readVarInt() {
    const raw = this.readVarUintBig()
    const value = Number((raw >> 1n) ^ -(raw & 1n))
    if (!Number.isSafeInteger(value)) throw new ArchiveError("Signed VarInt exceeds the browser safe integer range")
    return value
  }
  private ensure(length: number) { if (!Number.isSafeInteger(length) || length < 0 || this.offset + length > this.bytes.byteLength) throw new ArchiveEndOfFileError("Archive ends with an incomplete record") }
}

export interface TacticalBinaryReader {
  readonly atEnd: boolean
  readByte(): number
  readVarUint(): number
  readVarInt(): number
  readUint64Hex(): string
  readBytes(length: number): Uint8Array
  readString(): string
}

const invalid = (): never => { throw new Error("Invalid tactical binary state") }
const safe = (value: number) => Number.isSafeInteger(value) ? value : invalid()
const uint = (r: TacticalBinaryReader) => count(r, 0xffffffff)
function count(r: TacticalBinaryReader, max: number) {
  const n = r.readVarUint()
  return n >= 0 && n <= max ? n : invalid()
}
function required<T>(value: T | null): T { return value === null ? invalid() : value }
function array<T>(r: TacticalBinaryReader, max: number, read: () => T): T[] | null {
  const n = count(r, max + 1)
  return n === 0 ? null : Array.from({ length: n - 1 }, read)
}
function bytes(r: TacticalBinaryReader, max: number): string | null {
  const n = count(r, max + 1)
  return n === 0 ? null : btoa(String.fromCharCode(...r.readBytes(n - 1)))
}
function slot(r: TacticalBinaryReader): number | null {
  const n = count(r, 256)
  return n === 0 ? null : n - 129
}
function key(r: TacticalBinaryReader): number | null {
  const n = count(r, 0x100000000)
  return n === 0 ? null : n - 1
}

/** A fresh instance for each chunk; marker 2 remains readable for original 2.10 files. */
export class TacticalArchiveReader {
  private readonly positions: TacticalPosition[] = []
  private readonly configurations: TacticalConfiguration[] = []
  private readonly createReader: (bytes: Uint8Array) => TacticalBinaryReader
  private readonly teamMask: number
  constructor(createReader: (bytes: Uint8Array) => TacticalBinaryReader, structureMinor: number) {
    this.createReader = createReader
    this.teamMask = structureMinor >= 17 ? 0x7f : 0x3f
  }

  read(source: TacticalBinaryReader, previous: TacticalSnapshot | null | undefined, keyframe: boolean): TacticalSnapshot | null {
    const marker = source.readByte()
    if (marker !== 3) return readTacticalDelta(marker, previous, keyframe, () => source.readString())
    const length = count(source, 1_048_576)
    const reader = this.createReader(source.readBytes(length))
    const prior = keyframe ? null : previous
    const observedTick = safe((prior?.observedTick ?? 0) + reader.readVarInt())
    const capturedUnixMilliseconds = safe((prior?.capturedUnixMilliseconds ?? 0) + reader.readVarInt())
    const revision = reader.readVarUint()
    const value: TacticalSnapshot = { observedTick, capturedUnixMilliseconds, revision,
      home: this.team(reader, prior?.home), away: this.team(reader, prior?.away) }
    if (!reader.atEnd) invalid()
    return parseTacticalSnapshot(value)
  }

  private definition<T>(r: TacticalBinaryReader, values: T[], read: () => T): T | null {
    const token = r.readVarUint()
    if (token === 0) return null
    if (token === 1) return read()
    const id = Math.floor((token - 2) / 2)
    if (token % 2 === 0) return id < values.length ? values[id] : invalid()
    if (id !== values.length || values.length >= 4096) invalid()
    const value = read()
    values.push(value)
    return value
  }

  private config(r: TacticalBinaryReader): TacticalConfiguration | null {
    return this.definition(r, this.configurations, () => ({
      teamInstructions: required(bytes(r, 16)), styleKey: uint(r), nameUtf8: bytes(r, 1024),
      additionalState: r.readByte(), mentality: r.readByte(), phaseSlotMapping: required(bytes(r, 11)),
      inPossession: required(array(r, 11, () => this.position(r))), outOfPossession: required(array(r, 11, () => this.position(r))),
      inPossessionOverrides: this.overrides(r), outOfPossessionOverrides: this.overrides(r),
    }))
  }

  private position(r: TacticalBinaryReader): TacticalPosition {
    return required(this.definition(r, this.positions, () => ({
      positionMask: uint(r), auxiliary: r.readByte(), flags: r.readByte(), roleDuty: r.readUint64Hex(),
      instructions: array(r, 64, () => ({ roleKey: r.readUint64Hex(), bits: r.readUint64Hex(), markPosition: uint(r), markPlayer: r.readVarInt() })),
      applicability: array(r, 64, () => ({ instructionId: r.readVarInt(), roleMask: r.readUint64Hex() })),
    })))
  }

  private overrides(r: TacticalBinaryReader): TacticalPersonalOverride[] | null {
    return array(r, 26, () => ({ personKey: uint(r), positions: required(array(r, 11, () => this.position(r))) }))
  }

  private team(r: TacticalBinaryReader, prior: TacticalTeamData | null | undefined): TacticalTeamData {
    const mask = r.readByte()
    if ((mask & ~this.teamMask) !== 0 || !prior && mask !== this.teamMask) invalid()
    const status = (mask & 1) === 0 ? prior!.status : ["complete", "partial", "unavailable"][countByte(r, 2)] as TacticalTeamData["status"]
    return {
      status,
      processing: (mask & 2) !== 0 ? this.config(r) : prior!.processing,
      command: (mask & 4) !== 0 ? this.config(r) : prior!.command,
      personalOpposition: (mask & 8) !== 0 ? bytes(r, 78) : prior!.personalOpposition,
      positionOpposition: (mask & 16) !== 0 ? array(r, 25, () => ({ positionKey: uint(r), packedInstructions: uint(r) })) : prior!.positionOpposition,
      players: (mask & 32) !== 0 ? this.players(r, prior?.players) : prior!.players,
      activeTweaks: (mask & 0x40) !== 0
        ? array(r, maxTacticalTweaks, () => this.tweak(r))
        : prior?.activeTweaks ?? null,
    }
  }

  private tweak(r: TacticalBinaryReader): TacticalTweak {
    const id = r.readByte()
    const targetSelectionIndex = r.readByte()
    const axis = r.readByte()
    const additionalState = r.readByte()
    const playerSlot = count(r, 64)
    const readInstructions = () => Array.from({ length: count(r, maxTweakInstructions) }, () => ({
      instruction: r.readByte(),
      value: r.readByte(),
    }))
    return {
      id, targetSelectionIndex, axis, additionalState,
      playerSlot: playerSlot === 0 ? null : playerSlot - 1,
      absoluteOverrides: readInstructions(),
      shiftOverrides: readInstructions(),
    }
  }

  private players(r: TacticalBinaryReader, prior: TacticalPlayerSlot[] | undefined): TacticalPlayerSlot[] {
    const reset = countByte(r, 1) === 1
    if (!reset && !prior) invalid()
    const length = reset ? count(r, 64) : prior!.length
    return Array.from({ length }, (_, i) => {
      const old = reset ? undefined : prior![i]
      const playerSlot = reset ? count(r, 63) : old!.slot
      const playerId = reset ? r.readVarInt() : old!.playerId
      const mask = r.readByte()
      if (mask > 7 || reset && mask !== 7) invalid()
      return { slot: playerSlot, playerId,
        rosterSlot: (mask & 1) !== 0 ? slot(r) : old!.rosterSlot,
        tacticSlot: (mask & 2) !== 0 ? slot(r) : old!.tacticSlot,
        oppositionPositionKey: (mask & 4) !== 0 ? key(r) : old!.oppositionPositionKey }
    })
  }
}

function countByte(r: TacticalBinaryReader, max: number): number {
  const value = r.readByte()
  return value <= max ? value : invalid()
}
