import { BookingScheduler, MemoryBookingStore, type BookingStore, type BusinessConfig } from '../src/index.js'

export const BUSINESS: BusinessConfig = {
    name: 'Studio Test',
    address: 'Main Street 1',
    timezone: 'Asia/Jakarta', // UTC+7, no daylight saving
    currency: 'IDR',
    hours: {
        1: { open: '09:00', close: '12:00' },
        2: { open: '09:00', close: '12:00' },
        6: { open: '10:00', close: '11:00' },
    },
    services: [
        { code: 'cut', name: 'Haircut', durationMin: 30, price: 50_000 },
        { code: 'color', name: 'Coloring', durationMin: 90, price: 200_000 },
    ],
    capacity: 2,
    maxDaysAhead: 14,
}

/** Monday 2026-12-14, 10:00 in Jakarta. */
export const NOW = new Date('2026-12-14T03:00:00Z')
export const TODAY = '2026-12-14'
export const TUESDAY = '2026-12-15'
export const SUNDAY = '2026-12-20'

export function setup (options: { store?: BookingStore; now?: Date; business?: Partial<BusinessConfig> } = {}) {
    const store = options.store ?? new MemoryBookingStore()
    let now = options.now ?? NOW
    const scheduler = new BookingScheduler({
        business: { ...BUSINESS, ...options.business },
        store,
        clock: () => now,
    })
    return { scheduler, store, setNow: (d: Date) => { now = d } }
}

export const booking = (customerId: string, time: string, date = TUESDAY, serviceCode = 'cut') =>
    ({ customerId, customerName: customerId, serviceCode, date, time })
