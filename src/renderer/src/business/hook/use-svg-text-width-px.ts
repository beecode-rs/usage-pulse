import { type RefObject, useLayoutEffect, useState } from 'react'

// The width of the text of one SVG text element, in the units of the viewBox it sits in, as the browser laid it
// out: undefined while the element is not mounted and until it has been laid out (the first render, a render
// without a DOM). The element is measured again whenever its text changes, in a layout effect, so a size derived
// from the width is corrected in the same frame, before the browser paints.
export const useSvgTextWidthPx = (params: {
  ref: RefObject<SVGTextElement | null>
  text: string
}): number | undefined => {
  const { ref, text } = params
  const [widthPx, setWidthPx] = useState<number | undefined>(undefined)

  useLayoutEffect(() => {
    setWidthPx(ref.current?.getComputedTextLength())
  }, [ref, text])

  return widthPx
}
