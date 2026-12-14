import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Tool } from 'openloops/tools'
import { createBookingAgent, createBookingTools } from '../src/index.js'
import { TUESDAY, setup } from './helpers.js'

/** Runs a tool the way the Openloops harness does: run params plus the model's arguments. */
const call = (tool: Tool | undefined, userId: string | undefined, args: object = {}) => {
    assert.ok(tool, 'tool exists')
    return tool.run({ actor: userId ? { userId } : undefined, sessionId: 's', answerId: 'a', ...args })
}

describe('createBookingTools', () => {
    const tools = () => {
        const { scheduler } = setup()
        const list = createBookingTools(scheduler)
        return Object.fromEntries(list.map(t => [t.name, t]))
    }

    it('creates six tools, and asks for confirmation on every change', () => {
        const t = tools()
        assert.deepEqual(Object.keys(t), [
            'get_business_info', 'check_availability', 'create_booking', 'list_my_bookings', 'cancel_booking', 'reschedule_booking',
        ])
        assert.deepEqual(Object.values(t).filter(x => x.destructive).map(x => x.name),
            ['create_booking', 'cancel_booking', 'reschedule_booking'])
    })

    it('has parameter schemas Openloops accepts', () => {
        const t = tools()
        assert.deepEqual(t.create_booking?.validate({ serviceCode: 'cut', date: TUESDAY }).length, 2)
        assert.deepEqual(t.create_booking?.validate({ serviceCode: 'cut', date: TUESDAY, time: '09:00', customerName: 'Ana' }), [])
    })

    it('books for the authenticated user, whatever the model passes', async () => {
        const t = tools()
        const { data } = await call(t.create_booking, 'ana', {
            serviceCode: 'cut', date: TUESDAY, time: '09:00', customerName: 'Ana', customerId: 'budi',
        })
        assert.equal(data.booked.service, 'Haircut')

        assert.equal((await call(t.list_my_bookings, 'ana')).data.bookings.length, 1)
        assert.equal((await call(t.list_my_bookings, 'budi')).data.bookings.length, 0)
        await assert.rejects(call(t.cancel_booking, 'budi', { bookingId: data.booked.bookingId }), /not found/)

        const moved = await call(t.reschedule_booking, 'ana', { bookingId: data.booked.bookingId, date: TUESDAY, time: '10:00' })
        assert.equal(moved.data.rescheduled.start, '10:00')
        const cancelled = await call(t.cancel_booking, 'ana', { bookingId: data.booked.bookingId })
        assert.equal(cancelled.data.cancelled.status, 'cancelled')
    })

    it('refuses to read or change bookings without a signed-in customer', async () => {
        const t = tools()
        await assert.rejects(call(t.list_my_bookings, undefined), /no authenticated customer/)
        // Reading public information needs no customer.
        assert.equal((await call(t.get_business_info, undefined)).data.name, 'Studio Test')
        assert.equal((await call(t.check_availability, undefined, { date: TUESDAY, serviceCode: 'cut' })).data.closed, false)
    })

    it('supports a custom customer id and a name prefix', async () => {
        const { scheduler } = setup()
        const [info, , create] = createBookingTools(scheduler, {
            prefix: 'studio_',
            customerId: params => (params.actor as { phone?: string }).phone,
        })
        assert.equal(info?.name, 'studio_get_business_info')
        const { data } = await create!.run({
            actor: { phone: '+62812' }, sessionId: 's', answerId: 'a', serviceCode: 'cut', date: TUESDAY, time: '09:00', customerName: 'Ana',
        })
        assert.equal((await scheduler.listForCustomer('+62812'))[0]?.id, data.booked.bookingId)
    })
})

describe('createBookingAgent', () => {
    it('builds an Openloops agent without touching a database', () => {
        const { scheduler } = setup()
        const agent = createBookingAgent({ scheduler, assistantName: 'Rina', instructions: 'Ask for a phone number.' })
        assert.equal(agent.constructor.name, 'Agent')
    })
})
