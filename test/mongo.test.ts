import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { MongoClient } from 'mongodb'
import { MongoBookingStore } from '../src/stores/mongo.js'
import { TUESDAY, booking, setup } from './helpers.js'

// Runs only when a MongoDB is available, e.g. MONGODB_URI=mongodb://localhost:27017 (CI starts one).
const uri = process.env.MONGODB_URI

describe('MongoBookingStore', { skip: !uri && 'set MONGODB_URI to run' }, () => {
    let client: MongoClient
    const dbName = `openloops_booking_test_${process.pid}`

    before(async () => { client = await new MongoClient(uri!).connect() })
    after(async () => {
        await client.db(dbName).dropDatabase()
        await client.close()
    })

    it('behaves like the memory store', async () => {
        const store = new MongoBookingStore(client.db(dbName))
        await store.ensureIndexes()
        const { scheduler } = setup({ store })

        const a = await scheduler.create(booking('ana', '09:00'))
        await scheduler.create(booking('budi', '10:00'))
        assert.deepEqual((await store.get(a.id))?.customerName, 'ana')
        assert.deepEqual((await scheduler.listForCustomer('ana')).map(b => b.id), [a.id])

        await scheduler.reschedule('ana', a.id, TUESDAY, '11:00')
        await scheduler.cancel('ana', a.id)
        const all = await scheduler.listBetween(TUESDAY, TUESDAY)
        assert.deepEqual(all.map(b => `${b.start} ${b.customerId} ${b.status}`), ['10:00 budi confirmed', '11:00 ana cancelled'])
        assert.ok((await store.get(a.id))?.updatedAt instanceof Date)
        assert.equal(await store.get('missing'), null)
    })
})
