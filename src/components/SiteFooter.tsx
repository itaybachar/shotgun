/** The quiet links every page carries. The legal pages repeat it in plain HTML. */
export default function SiteFooter() {
  return (
    <footer className="site-foot">
      <a href="/privacy">Privacy</a>
      <span aria-hidden="true">·</span>
      <a href="/terms">Terms</a>
    </footer>
  )
}
