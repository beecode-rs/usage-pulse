import { useEffect, useState } from 'react'

export const useTickingNowMs = (params: { tickIntervalMs: number }): number => {
  const { tickIntervalMs } = params
  const [nowMs, setNowMs] = useState((): number => {
    return Date.now()
  })

  useEffect(() => {
    const intervalId = setInterval(() => {
      setNowMs(Date.now())
    }, tickIntervalMs)

    return () => {
      clearInterval(intervalId)
    }
  }, [tickIntervalMs])

  return nowMs
}
