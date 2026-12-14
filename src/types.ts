/** A service a customer can book, such as "Haircut, 30 minutes". */
export interface Service {
    /** Stable id the model passes to the tools, e.g. `haircut`. */
    code: string
    name: string
    durationMin: number
    /** Price in the business currency, in whole units. */
    price: number
}

/** Opening hours of one day, in 24h `HH:mm`. */
export interface DayHours {
    open: string
    close: string
}

/** The business the agent books for. */
export interface BusinessConfig {
    name: string
    address?: string
    /** IANA time zone, e.g. `Asia/Jakarta` or `Europe/Madrid`. All dates and times are local to it. */
    timezone: string
    /** ISO 4217 code shown next to prices. Default `USD`. */
    currency?: string
    /**
     * Opening hours per weekday, 0 = Sunday … 6 = Saturday.
     * A missing or `null` day is closed.
     */
    hours: Partial<Record<0 | 1 | 2 | 3 | 4 | 5 | 6, DayHours | null>>
    services: Service[]
    /** Distance between offered start times. Default 30. */
    slotStepMinutes?: number
    /** Customers that can be served at the same time (chairs, rooms, staff). Default 1. */
    capacity?: number
    /** How far ahead bookings may be made. Default 30. */
    maxDaysAhead?: number
    /** Shortest notice for a booking made today. Default 15. */
    minNoticeMinutes?: number
}

export type BookingStatus = 'confirmed' | 'cancelled'

export interface Booking {
    id: string
    /** Who owns the booking: the authenticated user, never a value the model chose. */
    customerId: string
    customerName: string
    phone?: string
    notes?: string
    serviceCode: string
    serviceName: string
    price: number
    /** Business-local `YYYY-MM-DD`, `HH:mm`, `HH:mm`. */
    date: string
    start: string
    end: string
    status: BookingStatus
    createdAt: Date
    updatedAt: Date
}

export interface BookingQuery {
    customerId?: string
    status?: BookingStatus
    /** Inclusive `YYYY-MM-DD` bounds. */
    from?: string
    to?: string
}

/**
 * Where bookings are kept. Implement it to use your own database;
 * `MemoryBookingStore` and `MongoBookingStore` (from `openloops-booking/mongo`) are included.
 */
export interface BookingStore {
    insert (booking: Booking): Promise<void>
    get (id: string): Promise<Booking | null>
    update (id: string, patch: Partial<Omit<Booking, 'id'>>): Promise<void>
    /** Matching bookings, sorted by date then start time. */
    find (query: BookingQuery): Promise<Booking[]>
}

/** Returns the current time. Inject a fixed clock in tests. */
export type Clock = () => Date
