import { type FileHandle, open, stat } from 'node:fs/promises'

import { constant } from '#src/main/util/constant'

type JsonlTailFileStat = { ino: number; mtimeMs: number; size: number }

type JsonlTailReadResult = {
  appendedLines: string[]
  byteOffset: number
  isReset: boolean
}

type JsonlTailReaderState = {
  byteOffset: number
  ino: number
  mtimeMs: number
  partialBytes: Buffer
  size: number
}

export class JsonlTailReaderService {
  protected readonly _stateByPath = new Map<string, JsonlTailReaderState>()

  async readAppendedLines(params: { filePath: string; isResetRequested?: boolean }): Promise<JsonlTailReadResult> {
    const { filePath, isResetRequested } = params
    const pathStat = await stat(filePath)

    if (isResetRequested) {
      this._stateByPath.delete(filePath)
    }

    const state = this._stateByPath.get(filePath)

    if (state !== undefined && this._isStateUnchanged({ fileStat: pathStat, state })) {
      return { appendedLines: [], byteOffset: state.byteOffset, isReset: false }
    }

    const handle = await open(filePath, 'r')

    try {
      const fileStat = await handle.stat()

      return await this._readAppendedChunk({
        filePath,
        fileStat,
        handle,
        ...this._resolveChunkStart({ fileStat, state }),
      })
    } finally {
      await handle.close()
    }
  }

  protected _isStateUnchanged(params: { fileStat: JsonlTailFileStat; state: JsonlTailReaderState }): boolean {
    const { fileStat, state } = params

    return !this._isStateReset({ fileStat, state }) && fileStat.size === state.byteOffset
  }

  protected _resolveChunkStart(params: { fileStat: JsonlTailFileStat; state: JsonlTailReaderState | undefined }): {
    isReset: boolean
    priorPartialBytes: Buffer
    startOffset: number
  } {
    const { fileStat, state } = params

    if (state === undefined || this._isStateReset({ fileStat, state })) {
      return { isReset: true, priorPartialBytes: Buffer.alloc(0), startOffset: 0 }
    }

    return { isReset: false, priorPartialBytes: state.partialBytes, startOffset: state.byteOffset }
  }

  protected _concatBytes(params: { headBytes: Buffer; tailBytes: Buffer }): Buffer {
    const { headBytes, tailBytes } = params

    if (headBytes.length === 0) {
      return tailBytes
    }

    return Buffer.concat([headBytes, tailBytes])
  }

  protected _isStateReset(params: { fileStat: JsonlTailFileStat; state: JsonlTailReaderState }): boolean {
    const { fileStat, state } = params

    if (state.ino !== fileStat.ino || fileStat.size < state.byteOffset) {
      return true
    }

    return fileStat.size === state.byteOffset && state.mtimeMs !== fileStat.mtimeMs
  }

  protected async _readAppendedChunk(params: {
    fileStat: JsonlTailFileStat
    filePath: string
    handle: FileHandle
    isReset: boolean
    priorPartialBytes: Buffer
    startOffset: number
  }): Promise<JsonlTailReadResult> {
    const { fileStat, filePath, handle, isReset, priorPartialBytes, startOffset } = params
    const newBytes = await this._readFileBytes({ endOffset: fileStat.size, handle, startOffset })
    const combinedBytes = this._concatBytes({ headBytes: priorPartialBytes, tailBytes: newBytes })
    const { appendedLines, partialBytes } = this._splitCompleteLines({ bytes: combinedBytes })
    const byteOffset = startOffset + newBytes.length

    this._storeState({ byteOffset, filePath, fileStat, partialBytes })

    return { appendedLines, byteOffset, isReset }
  }

  protected async _readFileBytes(params: {
    endOffset: number
    handle: FileHandle
    startOffset: number
  }): Promise<Buffer> {
    const { endOffset, handle, startOffset } = params
    const readLength = endOffset - startOffset
    const readBuffer = Buffer.alloc(readLength)
    const readResult = await handle.read(readBuffer, 0, readLength, startOffset)

    return readBuffer.subarray(0, readResult.bytesRead)
  }

  protected _splitCompleteLines(params: { bytes: Buffer }): {
    appendedLines: string[]
    partialBytes: Buffer
  } {
    const { bytes } = params
    const lastLineFeedIndex = bytes.lastIndexOf(0x0a)

    if (lastLineFeedIndex < 0) {
      return { appendedLines: [], partialBytes: Buffer.from(bytes) }
    }

    return {
      appendedLines: bytes.subarray(0, lastLineFeedIndex).toString('utf8').split('\n'),
      partialBytes: Buffer.from(bytes.subarray(lastLineFeedIndex + 1)),
    }
  }

  protected _storeState(params: {
    byteOffset: number
    fileStat: JsonlTailFileStat
    filePath: string
    partialBytes: Buffer
  }): void {
    const { byteOffset, fileStat, filePath, partialBytes } = params

    if (this._stateByPath.size >= constant.jsonlTailReader.cacheEntryLimit) {
      this._stateByPath.clear()
    }

    this._stateByPath.set(filePath, {
      byteOffset,
      ino: fileStat.ino,
      mtimeMs: fileStat.mtimeMs,
      partialBytes,
      size: fileStat.size,
    })
  }
}
