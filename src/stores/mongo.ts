import type { Collection, Db, Filter } from 'mongodb'
import type { Booking, BookingQuery, BookingStore } from '../types.js'

type BookingDoc = Omit<Booking, 'id'> & { _id: string }

/**
 * Keeps bookings in a MongoDB collection (default `bookings`).
 * Import it from `openloops-booking/mongo`; `mongodb` is an optional peer dependency.
 */
export class MongoBookingStore implements BookingStore {
    private readonly collection: Collection<BookingDoc>

    constructor (db: Db, options: { collection?: string } = {}) {
        this.collection = db.collection<BookingDoc>(options.collection ?? 'bookings')
    }

    /** Creates the indexes the queries use. Call once at startup. */
    async ensureIndexes () {
        await this.collection.createIndex({ date: 1, status: 1 })
        await this.collection.createIndex({ customerId: 1, date: 1 })
    }

    async insert (booking: Booking) {
        const { id, ...rest } = booking
        await this.collection.insertOne({ _id: id, ...rest })
    }

    async get (id: string) {
        const doc = await this.collection.findOne({ _id: id })
        return doc ? fromDoc(doc) : null
    }

    async update (id: string, patch: Partial<Omit<Booking, 'id'>>) {
        const result = await this.collection.updateOne({ _id: id }, { $set: patch })
        if (!result.matchedCount) throw new Error(`Booking ${id} not found`)
    }

    async find (q: BookingQuery) {
        const filter: Filter<BookingDoc> = {}
        if (q.customerId !== undefined) filter.customerId = q.customerId
        if (q.status !== undefined) filter.status = q.status
        if (q.from !== undefined || q.to !== undefined) {
            filter.date = { ...(q.from !== undefined && { $gte: q.from }), ...(q.to !== undefined && { $lte: q.to }) }
        }
        const docs = await this.collection.find(filter).sort({ date: 1, start: 1 }).toArray()
        return docs.map(fromDoc)
    }
}

function fromDoc ({ _id, ...rest }: BookingDoc): Booking {
    return { id: _id, ...rest }
}
