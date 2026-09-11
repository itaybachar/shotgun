import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  /** Rendered in place of a subtree that threw while rendering. */
  fallback: (error: Error) => ReactNode
  children: ReactNode
}

interface State {
  error: Error | null
}

/**
 * Without one of these, a single render error unmounts the whole tree and
 * leaves an empty page: no message and no way forward. Give it a new `key` to
 * try the subtree again.
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[shotgun] render failed:', error, info.componentStack)
  }

  render() {
    return this.state.error ? this.props.fallback(this.state.error) : this.props.children
  }
}
