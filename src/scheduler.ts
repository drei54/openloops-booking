import { randomUUID } from 'node:crypto'
import type { Booking, BookingStore, BusinessConfig, Clock, Service } from './types.js'
import {
    WEEKDAYS, addDays, daysBetween, isDate, isTime, localParts, toHHMM, toMinutes, weekdayIndex, weekdayOf,
} from './time.js'

/**
 * A booking rule was broken, e.g. the slot is taken or the date has passed.
 * The message is written for the customer: tools pass it to the model as is.
 */
export class BookingError extends Error {
    override name = 'BookingError'
}

/** A booking as the model and your UI should see it: no internal fields. */
export interface PublicBooking {
    bookingId: string
    customerName: string
    phone?: string
    service: string
    price: number
    currency: string
    date: string
    weekday: string
    start: string
    end: string
    status: Booking['status']
    notes?: string
}

export interface Availability {
    date: string
    weekday: string
    closed: boolean
    service: string
    durationMin: number
    slots: string[]
}

export interface NewBooking {
    customerId: string
    customerName: string
    serviceCode: string
    date: string
    time: string
    phone?: string
    notes?: string
}

/** Longest range `listBetween` returns at once. */
export const MAX_RANGE_DAYS = 92

type Required2<T> = { [K in keyof T]-?: Exclude<T[K], undefined> }

/**
 * The booking rules: opening hours, service length, capacity, notice and how far ahead.
 * Independent of Openloops, so it can also back your own API or admin pages.
 */
export class BookingScheduler {
    readonly business: Required2<Omit<BusinessConfig, 'address'>> & Pick<BusinessConfig, 'address'>
    private readonly store: BookingStore
    private readonly clock: Clock
    /** Serializes writes per date, so two customers cannot take the last place at once (in this process). */
    private readonly locks = new Map<string, Promise<unknown>>()

    constructor (options: { business: BusinessConfig; store: BookingStore; clock?: Clock }) {
        this.business = normalize(options.business)
        this.store = options.store
        this.clock = options.clock ?? (() => new Date())
    }

    /** Current local date, time and weekday of the business. */
    now () {
        return localParts(this.clock(), this.business.timezone)
    }

    /** Everything the model needs to resolve "tomorrow" or "next Saturday" and to pick a service. */
    info () {
        const b = this.business
        return {
            name: b.name,
            address: b.address,
            timezone: b.timezone,
            currency: b.currency,
            now: this.now(),
            maxDaysAhead: b.maxDaysAhead,
            openingHours: WEEKDAYS.map((weekday, i) => {
                const h = b.hours[i as 0]
                return { weekday, hours: h ? `${h.open}-${h.close}` : 'closed' }
            }),
            services: b.services.map(s => ({ ...s })),
        }
    }

    service (code: string): Service {
        const service = this.business.services.find(s => s.code === code)
        if (!service) {
            const codes = this.business.services.map(s => s.code).join(', ')
            throw new BookingError(`There is no service "${code}". Available codes: ${codes}.`)
        }
        return service
    }

    /** Free start times for one service on one date. */
    async availability (date: string, serviceCode: string, ignoreBookingId?: string): Promise<Availability> {
        this.assertBookableDate(date)
        const service = this.service(serviceCode)
        const base = { date, weekday: weekdayOf(date), service: service.name, durationMin: service.durationMin }
        const hours = this.business.hours[weekdayIndex(date)]
        if (!hours) return { ...base, closed: true, slots: [] }

        const taken = (await this.store.find({ from: date, to: date, status: 'confirmed' }))
            .filter(b => b.id !== ignoreBookingId)
        const now = this.now()
        const earliest = date === now.date ? toMinutes(now.time) + this.business.minNoticeMinutes : 0

        const slots: string[] = []
        const close = toMinutes(hours.close)
        for (let s = toMinutes(hours.open); s + service.durationMin <= close; s += this.business.slotStepMinutes) {
            if (s < earliest) continue
            const e = s + service.durationMin
            const overlapping = taken.filter(b => toMinutes(b.start) < e && s < toMinutes(b.end)).length
            if (overlapping < this.business.capacity) slots.push(toHHMM(s))
        }
        return { ...base, closed: false, slots }
    }

    async create (input: NewBooking): Promise<Booking> {
        const customerName = input.customerName?.trim()
        if (!customerName) throw new BookingError('The customer name is required.')
        const service = this.service(input.serviceCode)
        return this.withLock(input.date, async () => {
            await this.assertFree(input.date, input.time, service.code)
            const now = this.clock()
            const booking: Booking = {
                id: randomUUID(),
                customerId: input.customerId,
                customerName,
                phone: input.phone?.trim() || undefined,
                notes: input.notes?.trim() || undefined,
                serviceCode: service.code,
                serviceName: service.name,
                price: service.price,
                date: input.date,
                start: input.time,
                end: toHHMM(toMinutes(input.time) + service.durationMin),
                status: 'confirmed',
                createdAt: now,
                updatedAt: now,
            }
            await this.store.insert(booking)
            return booking
        })
    }

    /** Upcoming confirmed bookings of one customer. */
    listForCustomer (customerId: string): Promise<Booking[]> {
        return this.store.find({ customerId, status: 'confirmed', from: this.now().date })
    }

    async cancel (customerId: string, bookingId: string): Promise<Booking> {
        const booking = await this.ownBooking(customerId, bookingId)
        const patch = { status: 'cancelled' as const, updatedAt: this.clock() }
        await this.store.update(booking.id, patch)
        return { ...booking, ...patch }
    }

    async reschedule (customerId: string, bookingId: string, date: string, time: string): Promise<Booking> {
        const booking = await this.ownBooking(customerId, bookingId)
        const service = this.service(booking.serviceCode)
        return this.withLock(date, async () => {
            await this.assertFree(date, time, service.code, booking.id)
            const patch = {
                date, start: time, end: toHHMM(toMinutes(time) + service.durationMin), updatedAt: this.clock(),
            }
            await this.store.update(booking.id, patch)
            return { ...booking, ...patch }
        })
    }

    /** All bookings between two dates (inclusive), cancelled ones too: for an owner's schedule. */
    async listBetween (from: string, to: string): Promise<Booking[]> {
        for (const d of [from, to]) if (!isDate(d)) throw new BookingError(`Invalid date "${d}", use YYYY-MM-DD.`)
        if (to < from) throw new BookingError('The end date cannot be before the start date.')
        if (daysBetween(from, to) >= MAX_RANGE_DAYS) {
            throw new BookingError(`The range can be at most ${MAX_RANGE_DAYS} days.`)
        }
        return this.store.find({ from, to })
    }

    toPublic (b: Booking): PublicBooking {
        return {
            bookingId: b.id,
            customerName: b.customerName,
            phone: b.phone,
            service: b.serviceName,
            price: b.price,
            currency: this.business.currency,
            date: b.date,
            weekday: weekdayOf(b.date),
            start: b.start,
            end: b.end,
            status: b.status,
            notes: b.notes,
        }
    }

    private assertBookableDate (date: string) {
        if (!isDate(date)) throw new BookingError(`Invalid date "${date}", use YYYY-MM-DD.`)
        const diff = daysBetween(this.now().date, date)
        if (diff < 0) throw new BookingError(`The date ${date} has already passed.`)
        if (diff > this.business.maxDaysAhead) {
            throw new BookingError(
                `Bookings can be made at most ${this.business.maxDaysAhead} days ahead ` +
                `(until ${addDays(this.now().date, this.business.maxDaysAhead)}).`,
            )
        }
    }

    private async assertFree (date: string, time: string, serviceCode: string, ignoreBookingId?: string) {
        if (!isTime(time)) throw new BookingError(`Invalid time "${time}", use HH:mm (24h).`)
        const { closed, slots } = await this.availability(date, serviceCode, ignoreBookingId)
        if (closed) throw new BookingError(`Closed on ${weekdayOf(date)}, ${date}.`)
        if (!slots.includes(time)) {
            throw new BookingError(`${time} on ${date} is not available. Free times: ${slots.join(', ') || 'none'}.`)
        }
    }

    private async ownBooking (customerId: string, bookingId: string) {
        const booking = await this.store.get(bookingId)
        // Someone else's booking looks exactly like a missing one.
        if (!booking || booking.customerId !== customerId) throw new BookingError(`Booking "${bookingId}" not found.`)
        if (booking.status !== 'confirmed') throw new BookingError('This booking is already cancelled.')
        return booking
    }

    private async withLock<T> (key: string, fn: () => Promise<T>): Promise<T> {
        const previous = this.locks.get(key) ?? Promise.resolve()
        const run = previous.then(fn, fn)
        const settled = run.catch(() => undefined)
        this.locks.set(key, settled)
        try {
            return await run
        } finally {
            if (this.locks.get(key) === settled) this.locks.delete(key)
        }
    }
}

function normalize (b: BusinessConfig) {
    if (!b?.name) throw new TypeError('business.name is required')
    try {
        new Intl.DateTimeFormat('en', { timeZone: b.timezone })
    } catch {
        throw new TypeError(`business.timezone "${b.timezone}" is not a valid IANA time zone`)
    }
    for (const [day, h] of Object.entries(b.hours ?? {})) {
        if (!h) continue
        if (!isTime(h.open) || !isTime(h.close) || toMinutes(h.open) >= toMinutes(h.close)) {
            throw new TypeError(`business.hours[${day}] must be { open: 'HH:mm', close: 'HH:mm' } with open before close`)
        }
    }
    if (!b.services?.length) throw new TypeError('business.services needs at least one service')
    const codes = new Set<string>()
    for (const s of b.services) {
        if (!s.code || codes.has(s.code)) throw new TypeError(`service code "${s.code}" is missing or used twice`)
        if (!(s.durationMin > 0)) throw new TypeError(`service "${s.code}" needs a positive durationMin`)
        codes.add(s.code)
    }
    const positive = (v: number | undefined, fallback: number, field: string) => {
        if (v === undefined) return fallback
        if (!Number.isInteger(v) || v < 0) throw new TypeError(`business.${field} must be a whole number of at least 0`)
        return v
    }
    return {
        ...b,
        hours: b.hours ?? {},
        currency: b.currency ?? 'USD',
        slotStepMinutes: Math.max(1, positive(b.slotStepMinutes, 30, 'slotStepMinutes')),
        capacity: Math.max(1, positive(b.capacity, 1, 'capacity')),
        maxDaysAhead: positive(b.maxDaysAhead, 30, 'maxDaysAhead'),
        minNoticeMinutes: positive(b.minNoticeMinutes, 15, 'minNoticeMinutes'),
    }
}
