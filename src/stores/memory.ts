import type { Booking, BookingQuery, BookingStore } from '../types.js'

/** Keeps bookings in memory. For tests, demos and single-process prototypes. */
export class MemoryBookingStore implements BookingStore {
    private readonly bookings = new Map<string, Booking>()

    async insert (booking: Booking) {
        if (this.bookings.has(booking.id)) throw new Error(`Booking ${booking.id} already exists`)
        this.bookings.set(booking.id, structuredClone(booking))
    }

    async get (id: string) {
        const b = this.bookings.get(id)
        return b ? structuredClone(b) : null
    }

    async update (id: string, patch: Partial<Omit<Booking, 'id'>>) {
        const b = this.bookings.get(id)
        if (!b) throw new Error(`Booking ${id} not found`)
        this.bookings.set(id, { ...b, ...structuredClone(patch) })
    }

    async find (q: BookingQuery) {
        return [...this.bookings.values()]
            .filter(b =>
                (q.customerId === undefined || b.customerId === q.customerId) &&
                (q.status === undefined || b.status === q.status) &&
                (q.from === undefined || b.date >= q.from) &&
                (q.to === undefined || b.date <= q.to))
            .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
            .map(b => structuredClone(b))
    }
}
