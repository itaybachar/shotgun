import GoogleMapsCredit from './GoogleMapsCredit'

/**
 * The quiet links every page carries. The legal pages repeat it in plain HTML.
 * Pages showing Google's places and times off its map (`credit`) carry its
 * credit here, once, rather than beside every piece of it.
 */
export default function SiteFooter({ credit = false }: { credit?: boolean }) {
  return (
    <footer className="site-foot">
      {credit && (
        <>
          <span>
            Powered by <GoogleMapsCredit />
          </span>
          <span aria-hidden="true">·</span>
        </>
      )}
      <a href="/privacy">Privacy</a>
      <span aria-hidden="true">·</span>
      <a href="/terms">Terms</a>
    </footer>
  )
}
