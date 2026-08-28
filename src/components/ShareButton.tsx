import { useRef, useState } from 'react'

interface Props {
  label: string
  buildText: () => string
  title?: string
}

const IS_MOBILE = /Android|iPhone|iPad/i.test(navigator.userAgent)

export default function ShareButton({ label, buildText, title }: Props) {
  const [state, setState] = useState<'idle' | 'shared' | 'copied' | 'fail'>('idle')
  const timer = useRef<number | undefined>(undefined)

  async function go() {
    const text = buildText()
    if (!text) return
    let result: 'shared' | 'copied' | 'fail' = 'fail'
    // Phone share sheet on mobile; clipboard everywhere else (the Windows
    // share dialog is more annoying than a paste).
    if (IS_MOBILE && typeof navigator.share === 'function') {
      try {
        await navigator.share({ text, title })
        result = 'shared'
      } catch (e) {
        if ((e as Error).name === 'AbortError') return // user closed the sheet
      }
    }
    if (result === 'fail') {
      try {
        await navigator.clipboard.writeText(text)
        result = 'copied'
      } catch {
        result = 'fail'
      }
    }
    setState(result)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState('idle'), 2000)
  }

  return (
    <button type="button" className="share-btn" onClick={() => void go()}>
      {state === 'copied' ? 'copied ✓' : state === 'shared' ? 'sent ✓' : state === 'fail' ? 'copy failed' : label}
    </button>
  )
}
