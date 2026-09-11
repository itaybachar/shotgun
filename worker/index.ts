import { handle } from './api'

export { PlanBudget } from './PlanBudget'

export default {
  fetch: handle,
} satisfies ExportedHandler<Env>
