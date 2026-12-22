// Covers: the incremental JSONL tail reader against real temporary files.
// Each test drives one file through appends, partial lines, truncations,
// mtime touches, inode replacements and explicit reset requests, asserting
// the appended lines, the byte offset and the reset flag at every step. The
// state map eviction is driven through a probe subclass that reads (and
// seeds) the protected per-path state map.

import { chmod, mkdtemp, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { JsonlTailReaderService } from '#src/main/lib/jsonl-tail-reader/service'
import { constant } from '#src/main/util/constant'

// chmod 0o000 based unreadable-file assertions cannot fail under root (Docker
// CI), where the mode is not restrictive.
const isRunningAsRoot = process.getuid?.() === 0

class StateProbeJsonlTailReaderService extends JsonlTailReaderService {
  readStateCount(): number {
    return this._stateByPath.size
  }

  seedDummyState(params: { filePath: string }): void {
    this._stateByPath.set(params.filePath, {
      byteOffset: 0,
      ino: 1,
      mtimeMs: 0,
      partialBytes: Buffer.alloc(0),
      size: 0,
    })
  }
}

const withTempTailDir = async (callback: (dirPath: string) => Promise<void>): Promise<void> => {
  const dirPath = await mkdtemp(join(tmpdir(), 'usage-pulse-jsonl-tail-'))

  try {
    await callback(dirPath)
  } finally {
    await rm(dirPath, { force: true, recursive: true })
  }
}

describe('JsonlTailReaderService', () => {
  it('returns every complete line with a reset flag on the first read', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      await writeFile(filePath, 'a\nb\n', 'utf8')
      const reader = new JsonlTailReaderService()

      const result = await reader.readAppendedLines({ filePath })

      expect(result.appendedLines).toEqual(['a', 'b'])
      expect(result.byteOffset).toBe(4)
      expect(result.isReset).toBe(true)
    })
  })

  it('returns only the newly appended whole lines on later reads', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      await writeFile(filePath, 'a\n', 'utf8')
      const reader = new JsonlTailReaderService()
      await reader.readAppendedLines({ filePath })

      await writeFile(filePath, 'a\nb\nc\n', 'utf8')
      const result = await reader.readAppendedLines({ filePath })

      expect(result.appendedLines).toEqual(['b', 'c'])
      expect(result.byteOffset).toBe(6)
      expect(result.isReset).toBe(false)
    })
  })

  it('holds a partial line until its line feed lands and returns it exactly once', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      await writeFile(filePath, 'a\n', 'utf8')
      const reader = new JsonlTailReaderService()
      await reader.readAppendedLines({ filePath })

      await writeFile(filePath, 'a\npartial', 'utf8')
      const partialResult = await reader.readAppendedLines({ filePath })
      expect(partialResult.appendedLines).toEqual([])
      expect(partialResult.byteOffset).toBe(9)

      await writeFile(filePath, 'a\npartial line\n', 'utf8')
      const completedResult = await reader.readAppendedLines({ filePath })
      expect(completedResult.appendedLines).toEqual(['partial line'])
      expect(completedResult.byteOffset).toBe(15)

      const unchangedResult = await reader.readAppendedLines({ filePath })
      expect(unchangedResult.appendedLines).toEqual([])
    })
  })

  it('returns an empty array for an unchanged file', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      await writeFile(filePath, 'a\n', 'utf8')
      const reader = new JsonlTailReaderService()
      await reader.readAppendedLines({ filePath })

      const result = await reader.readAppendedLines({ filePath })

      expect(result.appendedLines).toEqual([])
      expect(result.isReset).toBe(false)
    })
  })

  it('resets and re-reads the whole file after a truncation', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      await writeFile(filePath, 'a\nb\nc\n', 'utf8')
      const reader = new JsonlTailReaderService()
      await reader.readAppendedLines({ filePath })

      await writeFile(filePath, 'x\n', 'utf8')
      const result = await reader.readAppendedLines({ filePath })

      expect(result.appendedLines).toEqual(['x'])
      expect(result.byteOffset).toBe(2)
      expect(result.isReset).toBe(true)
    })
  })

  it('resets when the size is unchanged but the mtime moved', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      const firstTime = new Date('2026-12-13T13:00:01.000Z')
      const secondTime = new Date('2026-12-13T13:00:02.000Z')
      await writeFile(filePath, 'a\n', 'utf8')
      await utimes(filePath, firstTime, firstTime)
      const reader = new JsonlTailReaderService()
      await reader.readAppendedLines({ filePath })

      await writeFile(filePath, 'b\n', 'utf8')
      await utimes(filePath, secondTime, secondTime)
      const result = await reader.readAppendedLines({ filePath })

      expect(result.appendedLines).toEqual(['b'])
      expect(result.isReset).toBe(true)
    })
  })

  it('resets when the file is replaced with a new inode even at a larger size', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      const replacementPath = join(dirPath, 'transcript.next.jsonl')
      await writeFile(filePath, 'a\n', 'utf8')
      const reader = new JsonlTailReaderService()
      await reader.readAppendedLines({ filePath })

      await writeFile(replacementPath, 'b\nc\n', 'utf8')
      await rename(replacementPath, filePath)
      const result = await reader.readAppendedLines({ filePath })

      expect(result.appendedLines).toEqual(['b', 'c'])
      expect(result.byteOffset).toBe(4)
      expect(result.isReset).toBe(true)
    })
  })

  it('decodes a multi-byte utf-8 character split across two appends', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      await writeFile(filePath, 'a\n', 'utf8')
      const reader = new JsonlTailReaderService()
      await reader.readAppendedLines({ filePath })

      await writeFile(filePath, 'a\n', 'utf8')
      await writeFile(filePath, Buffer.concat([Buffer.from('a\n'), Buffer.of(0xc3)]))
      const partialResult = await reader.readAppendedLines({ filePath })
      expect(partialResult.appendedLines).toEqual([])

      await writeFile(filePath, Buffer.concat([Buffer.from('a\n'), Buffer.of(0xc3, 0xa9), Buffer.from('x\n')]))
      const completedResult = await reader.readAppendedLines({ filePath })
      expect(completedResult.appendedLines).toEqual(['éx'])
    })
  })

  it('keeps the carriage return of CRLF lines untrimmed', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      await writeFile(filePath, 'a\r\nb\r\n', 'utf8')
      const reader = new JsonlTailReaderService()

      const result = await reader.readAppendedLines({ filePath })

      expect(result.appendedLines).toEqual(['a\r', 'b\r'])
      expect(result.byteOffset).toBe(6)
    })
  })

  it('returns an empty array with a reset flag for an empty file', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      await writeFile(filePath, '', 'utf8')
      const reader = new JsonlTailReaderService()

      const result = await reader.readAppendedLines({ filePath })

      expect(result.appendedLines).toEqual([])
      expect(result.byteOffset).toBe(0)
      expect(result.isReset).toBe(true)
    })
  })

  it('discards a held partial line when the file is truncated', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      await writeFile(filePath, 'a\nb', 'utf8')
      const reader = new JsonlTailReaderService()
      const partialResult = await reader.readAppendedLines({ filePath })
      expect(partialResult.appendedLines).toEqual(['a'])

      await writeFile(filePath, 'z\n', 'utf8')
      const result = await reader.readAppendedLines({ filePath })

      expect(result.appendedLines).toEqual(['z'])
      expect(result.byteOffset).toBe(2)
      expect(result.isReset).toBe(true)
    })
  })

  it.skipIf(isRunningAsRoot)(
    'rejects when the file cannot be opened after the stat and keeps the state untouched',
    async () => {
      await withTempTailDir(async (dirPath) => {
        const filePath = join(dirPath, 'transcript.jsonl')
        await writeFile(filePath, 'a\npar', 'utf8')
        const reader = new JsonlTailReaderService()
        const partialResult = await reader.readAppendedLines({ filePath })
        expect(partialResult.appendedLines).toEqual(['a'])

        // The file grows past the cursor, so the next read must open it; the
        // mode change makes that open fail while the path stat still works.
        await writeFile(filePath, 'a\npartial\n', 'utf8')

        try {
          await chmod(filePath, 0o000)
          await expect(reader.readAppendedLines({ filePath })).rejects.toThrow()
        } finally {
          await chmod(filePath, 0o644)
        }

        // The failed read left the state untouched (the partial is still
        // held), so the completed line is returned exactly once.
        const completedResult = await reader.readAppendedLines({ filePath })
        expect(completedResult.appendedLines).toEqual(['partial'])

        const settledResult = await reader.readAppendedLines({ filePath })
        expect(settledResult.appendedLines).toEqual([])
      })
    },
  )

  it.skipIf(isRunningAsRoot)('does not open an unchanged file', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      await writeFile(filePath, 'a\n', 'utf8')
      const reader = new JsonlTailReaderService()
      await reader.readAppendedLines({ filePath })

      try {
        await chmod(filePath, 0o000)
        const result = await reader.readAppendedLines({ filePath })

        // A read of the unreadable file would reject, so the empty result
        // proves the read never opened it.
        expect(result.appendedLines).toEqual([])
        expect(result.isReset).toBe(false)
        expect(result.byteOffset).toBe(2)
      } finally {
        await chmod(filePath, 0o644)
      }
    })
  })

  it('rejects for a missing file and resets once the file is created', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      const reader = new JsonlTailReaderService()

      await expect(reader.readAppendedLines({ filePath })).rejects.toThrow()

      await writeFile(filePath, 'a\n', 'utf8')
      const result = await reader.readAppendedLines({ filePath })
      expect(result.appendedLines).toEqual(['a'])
      expect(result.isReset).toBe(true)
    })
  })

  it('re-reads from byte zero when a reset is requested mid-file', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      await writeFile(filePath, 'a\nb\n', 'utf8')
      const reader = new JsonlTailReaderService()
      await reader.readAppendedLines({ filePath })

      await writeFile(filePath, 'a\nb\nc\n', 'utf8')
      const appendedResult = await reader.readAppendedLines({ filePath })
      expect(appendedResult.appendedLines).toEqual(['c'])

      const resetResult = await reader.readAppendedLines({ filePath, isResetRequested: true })
      expect(resetResult.appendedLines).toEqual(['a', 'b', 'c'])
      expect(resetResult.byteOffset).toBe(6)
      expect(resetResult.isReset).toBe(true)
    })
  })

  it('keeps independent cursors across two instances', async () => {
    await withTempTailDir(async (dirPath) => {
      const filePath = join(dirPath, 'transcript.jsonl')
      await writeFile(filePath, 'a\n', 'utf8')
      const firstReader = new JsonlTailReaderService()
      const secondReader = new JsonlTailReaderService()
      await firstReader.readAppendedLines({ filePath })

      await writeFile(filePath, 'a\nb\n', 'utf8')
      const firstResult = await firstReader.readAppendedLines({ filePath })
      const secondResult = await secondReader.readAppendedLines({ filePath })

      expect(firstResult.appendedLines).toEqual(['b'])
      expect(firstResult.isReset).toBe(false)
      expect(secondResult.appendedLines).toEqual(['a', 'b'])
      expect(secondResult.isReset).toBe(true)
    })
  })

  it('clears the state map when it reaches the cache entry limit', async () => {
    await withTempTailDir(async (dirPath) => {
      const reader = new StateProbeJsonlTailReaderService()
      Array.from({ length: constant.jsonlTailReader.cacheEntryLimit - 1 }, (_element, index) => {
        reader.seedDummyState({ filePath: join(dirPath, `dummy-${String(index)}.jsonl`) })
      })

      const realPath = join(dirPath, 'real.jsonl')
      await writeFile(realPath, 'a\n', 'utf8')
      await reader.readAppendedLines({ filePath: realPath })
      expect(reader.readStateCount()).toBe(constant.jsonlTailReader.cacheEntryLimit)

      const secondPath = join(dirPath, 'second.jsonl')
      await writeFile(secondPath, 'b\n', 'utf8')
      await reader.readAppendedLines({ filePath: secondPath })
      expect(reader.readStateCount()).toBe(1)

      await writeFile(realPath, 'a\nb\n', 'utf8')
      const evictedResult = await reader.readAppendedLines({ filePath: realPath })
      expect(evictedResult.appendedLines).toEqual(['a', 'b'])
      expect(evictedResult.isReset).toBe(true)
    })
  })
})
