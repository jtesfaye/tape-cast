import { useEffect, useState } from 'react'

/** Pixel size of a laid-out element. 0 until the effect has measured it. */
export function useContainerSize(testId: string, axis: 'width' | 'height'): number {
  const [size, setSize] = useState(0)
  useEffect(() => {
    const el = document.querySelector(`[data-testid="${testId}"]`)
    if (!el) return
    const read = (): void => setSize(axis === 'width' ? el.clientWidth : el.clientHeight)
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [testId, axis])
  return size
}
