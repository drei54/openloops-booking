import { Agent, type AgentOptions } from 'openloops/core'
import { AgiLoop } from 'openloops/loops'
import { inputGuards } from 'openloops/guardrails'
import type { BookingScheduler } from './scheduler.js'
import { createBookingTools, type BookingToolsOptions } from './tools.js'

export interface BookingAgentOptions extends BookingToolsOptions {
    scheduler: BookingScheduler
    /** Name the assistant introduces itself with. Default `Booking assistant`. */
    assistantName?: string
    /** Extra instructions about the business, appended to the default description. */
    instructions?: string
    /** Any other Agent option (model fallback, memory, extra tools or guards…). `tools` and `guards` are added to the defaults. */
    agent?: Partial<AgentOptions>
}

/**
 * A ready-made booking agent: `AgiLoop`, the six booking tools and a guard that blocks card numbers.
 * Create one per run, as with any Openloops agent: an instance holds the state of the run it executes.
 */
export function createBookingAgent (options: BookingAgentOptions): Agent {
    const { scheduler, assistantName, instructions, agent = {}, ...toolOptions } = options
    const business = scheduler.business
    const about = [
        `Booking assistant for ${business.name}${business.address ? ` (${business.address})` : ''}.`,
        'It answers questions about services, prices and opening hours, checks free times, ' +
        'and books, reschedules or cancels the customer\'s own appointments.',
        `Prices are in ${business.currency}. Answer in the customer's language.`,
        'Never invent free times: always check them with the tools.',
        instructions,
    ].filter(Boolean).join(' ')

    return new Agent({
        loop: new AgiLoop(),
        maxIterations: 25,
        ...agent,
        tools: [...createBookingTools(scheduler, toolOptions), ...(agent.tools ?? [])],
        guards: [inputGuards.blockCard, ...(agent.guards ?? [])],
        identity: { name: assistantName ?? 'Booking assistant', role: `Booking assistant of ${business.name}`, ...agent.identity },
        productInfo: { name: business.name, company: business.name, about, ...agent.productInfo },
    })
}
