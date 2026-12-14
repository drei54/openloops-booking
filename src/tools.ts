import { Tool, type BaseParams } from 'openloops/tools'
import type { BookingScheduler } from './scheduler.js'

export interface BookingToolsOptions {
    /**
     * Who the current customer is. Default: `params.actor.userId`, the authenticated user of the run.
     * The id never comes from the model's arguments, so a customer can only touch their own bookings.
     */
    customerId?: (params: BaseParams) => string | undefined
    /** Prefix for the tool names, e.g. `salon_` when an agent books for several businesses. Default none. */
    prefix?: string
}

const DATE = { type: 'string', description: 'Date in YYYY-MM-DD, in the business time zone' }
const TIME = { type: 'string', description: 'Start time in HH:mm (24h), one of the slots from check_availability' }

const defaultCustomerId = (params: BaseParams) => (params.actor as { userId?: string } | undefined)?.userId

/**
 * The six booking tools. `create_booking`, `cancel_booking` and `reschedule_booking` are
 * destructive, so Openloops asks the customer to confirm before they run.
 */
export function createBookingTools (scheduler: BookingScheduler, options: BookingToolsOptions = {}): Tool[] {
    const p = options.prefix ?? ''
    const resolveCustomer = options.customerId ?? defaultCustomerId
    const customerOf = (params: BaseParams) => {
        const id = resolveCustomer(params)
        if (!id) throw new Error('This run has no authenticated customer, so bookings cannot be read or changed.')
        return id
    }

    return [
        new Tool({
            name: `${p}get_business_info`,
            description:
                'Returns the business name, address, opening hours, the current local date and time, ' +
                'and the services with their code, duration and price. ' +
                'Call it first to resolve relative dates such as "tomorrow" or "next Saturday" and to get service codes.',
            parameters: { type: 'object', properties: {}, required: [] },
            handler: async () => ({ data: scheduler.info() }),
        }),

        new Tool({
            name: `${p}check_availability`,
            description: 'Lists the free start times for one service on one date. Always check before offering or booking a time.',
            parameters: {
                type: 'object',
                properties: {
                    date: DATE,
                    serviceCode: { type: 'string', description: 'Service code from get_business_info' },
                },
                required: ['date', 'serviceCode'],
            },
            handler: async (params: BaseParams & { date: string; serviceCode: string }) => ({
                data: await scheduler.availability(params.date, params.serviceCode),
            }),
        }),

        new Tool({
            name: `${p}create_booking`,
            description:
                'Books a service for the current customer at a free time. ' +
                'You need the service, date, time and the customer\'s name first; ask for anything missing. ' +
                'The customer confirms before it runs.',
            destructive: true,
            parameters: {
                type: 'object',
                properties: {
                    serviceCode: { type: 'string', description: 'Service code from get_business_info' },
                    date: DATE,
                    time: TIME,
                    customerName: { type: 'string', description: 'Name of the customer, as they gave it' },
                    phone: { type: 'string', description: 'Optional phone number of the customer' },
                    notes: { type: 'string', description: 'Optional request from the customer' },
                },
                required: ['serviceCode', 'date', 'time', 'customerName'],
            },
            handler: async (params: BaseParams & {
                serviceCode: string; date: string; time: string; customerName: string; phone?: string; notes?: string
            }) => {
                const booking = await scheduler.create({
                    customerId: customerOf(params),
                    serviceCode: params.serviceCode,
                    date: params.date,
                    time: params.time,
                    customerName: params.customerName,
                    phone: params.phone,
                    notes: params.notes,
                })
                return { data: { booked: scheduler.toPublic(booking) } }
            },
        }),

        new Tool({
            name: `${p}list_my_bookings`,
            description: 'Lists the upcoming bookings of the current customer, with their bookingId.',
            parameters: { type: 'object', properties: {}, required: [] },
            handler: async (params: BaseParams) => ({
                data: { bookings: (await scheduler.listForCustomer(customerOf(params))).map(b => scheduler.toPublic(b)) },
            }),
        }),

        new Tool({
            name: `${p}cancel_booking`,
            description: 'Cancels one booking of the current customer. Get the bookingId from list_my_bookings first.',
            destructive: true,
            parameters: {
                type: 'object',
                properties: { bookingId: { type: 'string', description: 'bookingId from list_my_bookings' } },
                required: ['bookingId'],
            },
            handler: async (params: BaseParams & { bookingId: string }) => ({
                data: { cancelled: scheduler.toPublic(await scheduler.cancel(customerOf(params), params.bookingId)) },
            }),
        }),

        new Tool({
            name: `${p}reschedule_booking`,
            description:
                'Moves one booking of the current customer to another free time. ' +
                'Get the bookingId from list_my_bookings and check the new time with check_availability first.',
            destructive: true,
            parameters: {
                type: 'object',
                properties: {
                    bookingId: { type: 'string', description: 'bookingId from list_my_bookings' },
                    date: DATE,
                    time: TIME,
                },
                required: ['bookingId', 'date', 'time'],
            },
            handler: async (params: BaseParams & { bookingId: string; date: string; time: string }) => ({
                data: {
                    rescheduled: scheduler.toPublic(
                        await scheduler.reschedule(customerOf(params), params.bookingId, params.date, params.time)),
                },
            }),
        }),
    ]
}
