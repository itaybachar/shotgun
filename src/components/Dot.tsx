/**
 * The dot between facts on a line. The body font sets a space beside "·" so
 * narrow that "Seattle · can drive" read as "Seattle ·can drive", so the dot
 * brings its own even spacing instead of spaces.
 */
export default function Dot() {
  return (
    <span className="dot" aria-hidden="true">
      ·
    </span>
  )
}
