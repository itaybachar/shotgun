import { handle } from './api'

export default {
  fetch: handle,
} satisfies ExportedHandler<Env>
