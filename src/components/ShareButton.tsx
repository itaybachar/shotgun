import { useRef, useState } from 'react'
import Icon, { type IconName } from './Icons'

interface Props {
  label: string
  buildText: () => string
  title?: string
  icon?: IconName
  /** The text is a URL: hand it to the share sheet as one, so chats can preview it. */
  asLink?: boolean
  /** The main action where it sits, drawn in amber. */
  primary?: boolean
}

const IS_MOBILE = /Android|iPhone|iPad/i.test(navigator.userAgent)

export default function ShareButton({
  label,
  buildText,
  title,
  icon = 'share',
  asLink = false,
  primary = false,
}: Props) {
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
        await navigator.share(asLink ? { url: text, title } : { text, title })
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

  const done = state === 'copied' || state === 'shared'

  return (
    <button
      type="button"
      className={primary ? 'share-btn share-btn-primary' : 'share-btn'}
      onClick={() => void go()}
    >
      <Icon name={done ? 'check' : icon} size={15} />
      {state === 'copied'
        ? 'copied'
        : state === 'shared'
          ? 'sent'
          : state === 'fail'
            ? 'copy failed'
            : label}
    </button>
  )
}
