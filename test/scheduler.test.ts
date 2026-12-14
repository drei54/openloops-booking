import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { BookingError, BookingScheduler, MemoryBookingStore } from '../src/index.js'
import { BUSINESS, NOW, SUNDAY, TODAY, TUESDAY, booking, setup } from './helpers.js'

describe('BookingScheduler', () => {
    it('reports the local date and time of the business', () => {
        const { scheduler } = setup()
        assert.deepEqual(scheduler.now(), { date: TODAY, time: '10:00', weekday: 'Monday' })
        const info = scheduler.info()
        assert.equal(info.openingHours[0]?.hours, 'closed')
        assert.equal(info.openingHours[1]?.hours, '09:00-12:00')
        assert.equal(info.currency, 'IDR')
    })

    it('offers every slot that fits inside the opening hours', async () => {
        const { scheduler } = setup()
        const cut = await scheduler.availability(TUESDAY, 'cut')
        assert.deepEqual(cut.slots, ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30'])
        const color = await scheduler.availability(TUESDAY, 'color')
        assert.deepEqual(color.slots, ['09:00', '09:30', '10:00', '10:30'], 'a 90 minute service must end by 12:00')
    })

    it('skips times that are too soon today', async () => {
        const { scheduler } = setup()
        // 10:00 now + 15 minutes notice → 10:30 is the first slot.
        assert.deepEqual((await scheduler.availability(TODAY, 'cut')).slots, ['10:30', '11:00', '11:30'])
    })

    it('reports closed days', async () => {
        const { scheduler } = setup()
        const sunday = await scheduler.availability(SUNDAY, 'cut')
        assert.equal(sunday.closed, true)
        assert.deepEqual(sunday.slots, [])
        await assert.rejects(scheduler.create(booking('ana', '10:00', SUNDAY)), /Closed on Sunday/)
    })

    it('enforces capacity and overlapping bookings', async () => {
        const { scheduler } = setup()
        await scheduler.create(booking('ana', '09:00', TUESDAY, 'color')) // 09:00-10:30
        await scheduler.create(booking('budi', '10:00'))                  // 10:00-10:30
        const slots = (await scheduler.availability(TUESDAY, 'cut')).slots
        assert.ok(!slots.includes('10:00'), 'both places are taken at 10:00')
        assert.ok(slots.includes('09:00') && slots.includes('10:30'))
        await assert.rejects(scheduler.create(booking('citra', '10:00')), (e: Error) =>
            e instanceof BookingError && /10:00 on 2026-12-15 is not available. Free times: 09:00, 09:30, 10:30/.test(e.message))
    })

    it('does not double-book the last place when requests arrive together', async () => {
        const { scheduler } = setup({ business: { capacity: 1 } })
        const results = await Promise.allSettled([
            scheduler.create(booking('ana', '09:00')),
            scheduler.create(booking('budi', '09:00')),
            scheduler.create(booking('citra', '09:00')),
        ])
        assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
        assert.equal(results.filter(r => r.status === 'rejected').length, 2)
    })

    it('rejects invalid input with messages meant for the customer', async () => {
        const { scheduler } = setup()
        await assert.rejects(scheduler.availability('2026-12-13', 'cut'), /already passed/)
        await assert.rejects(scheduler.availability('2026-12-29', 'cut'), /at most 14 days ahead \(until 2026-12-28\)/)
        await assert.rejects(scheduler.availability('2026-02-30', 'cut'), /Invalid date/)
        await assert.rejects(scheduler.availability(TUESDAY, 'massage'), /no service "massage". Available codes: cut, color/)
        await assert.rejects(scheduler.create(booking('ana', '9:00')), /Invalid time/)
        await assert.rejects(scheduler.create(booking('ana', '09:15')), /not available/)
        await assert.rejects(scheduler.create({ ...booking('ana', '09:00'), customerName: '  ' }), /name is required/)
    })

    it('stores the price and end time of the service', async () => {
        const { scheduler } = setup()
        const b = await scheduler.create({ ...booking('ana', '09:30', TUESDAY, 'color'), phone: ' 0812 ', notes: '' })
        assert.equal(b.end, '11:00')
        assert.equal(b.price, 200_000)
        assert.equal(b.phone, '0812')
        assert.equal(b.notes, undefined)
        assert.deepEqual(scheduler.toPublic(b), {
            bookingId: b.id, customerName: 'ana', phone: '0812', service: 'Coloring', price: 200_000, currency: 'IDR',
            date: TUESDAY, weekday: 'Tuesday', start: '09:30', end: '11:00', status: 'confirmed', notes: undefined,
        })
    })

    it('lets a customer see, move and cancel only their own bookings', async () => {
        const { scheduler } = setup()
        const ana = await scheduler.create(booking('ana', '09:00'))
        await scheduler.create(booking('budi', '09:00'))

        assert.deepEqual((await scheduler.listForCustomer('ana')).map(b => b.id), [ana.id])
        await assert.rejects(scheduler.cancel('budi', ana.id), /not found/)
        await assert.rejects(scheduler.reschedule('budi', ana.id, TUESDAY, '11:00'), /not found/)

        const moved = await scheduler.reschedule('ana', ana.id, TUESDAY, '11:00')
        assert.deepEqual([moved.start, moved.end], ['11:00', '11:30'])

        await scheduler.cancel('ana', ana.id)
        assert.deepEqual(await scheduler.listForCustomer('ana'), [])
        await assert.rejects(scheduler.cancel('ana', ana.id), /already cancelled/)
    })

    it('can move a booking into its own slot range', async () => {
        const { scheduler } = setup({ business: { capacity: 1 } })
        const b = await scheduler.create(booking('ana', '09:00', TUESDAY, 'color')) // 09:00-10:30
        const moved = await scheduler.reschedule('ana', b.id, TUESDAY, '09:30')
        assert.equal(moved.end, '11:00')
    })

    it('frees the place of a cancelled booking', async () => {
        const { scheduler } = setup({ business: { capacity: 1 } })
        const b = await scheduler.create(booking('ana', '09:00'))
        assert.ok(!(await scheduler.availability(TUESDAY, 'cut')).slots.includes('09:00'))
        await scheduler.cancel('ana', b.id)
        assert.ok((await scheduler.availability(TUESDAY, 'cut')).slots.includes('09:00'))
    })

    it('hides past bookings from the customer list', async () => {
        const { scheduler, setNow } = setup()
        await scheduler.create(booking('ana', '09:00'))
        setNow(new Date('2026-12-16T03:00:00Z'))
        assert.deepEqual(await scheduler.listForCustomer('ana'), [])
    })

    it('lists a date range for the owner, cancelled bookings included', async () => {
        const { scheduler } = setup()
        const a = await scheduler.create(booking('ana', '11:00', TODAY))
        await scheduler.create(booking('budi', '09:00'))
        await scheduler.cancel('ana', a.id)
        const all = await scheduler.listBetween(TODAY, TUESDAY)
        assert.deepEqual(all.map(b => `${b.date} ${b.start} ${b.status}`), [
            '2026-12-14 11:00 cancelled', '2026-12-15 09:00 confirmed',
        ])
        await assert.rejects(scheduler.listBetween(TUESDAY, TODAY), /end date cannot be before/)
        await assert.rejects(scheduler.listBetween('2026-01-01', '2026-12-31'), /at most 92 days/)
    })

    it('validates the business configuration', () => {
        const store = new MemoryBookingStore()
        const make = (patch: object) => () => new BookingScheduler({ business: { ...BUSINESS, ...patch }, store })
        assert.throws(make({ timezone: 'Mars/Base' }), /not a valid IANA time zone/)
        assert.throws(make({ hours: { 1: { open: '12:00', close: '09:00' } } }), /open before close/)
        assert.throws(make({ services: [] }), /at least one service/)
        assert.throws(make({ services: [BUSINESS.services[0], BUSINESS.services[0]] }), /used twice/)
        assert.throws(make({ capacity: 1.5 }), /whole number/)
    })

    it('uses the time zone of the business, not of the server', async () => {
        // 23:30 UTC on Sunday is already Monday 06:30 in Jakarta.
        const { scheduler } = setup({ now: new Date('2026-12-13T23:30:00Z') })
        assert.deepEqual(scheduler.now(), { date: TODAY, time: '06:30', weekday: 'Monday' })
        assert.equal((await scheduler.availability(TODAY, 'cut')).slots[0], '09:00')
        assert.ok(NOW > new Date('2026-12-13T23:30:00Z'))
    })
})
