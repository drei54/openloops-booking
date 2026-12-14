# openloops-booking

[![npm](https://img.shields.io/npm/v/openloops-booking)](https://www.npmjs.com/package/openloops-booking)
[![CI](https://github.com/drei54/openloops-booking/actions/workflows/ci.yml/badge.svg)](https://github.com/drei54/openloops-booking/actions/workflows/ci.yml)

Appointment booking for [Openloops](https://www.npmjs.com/package/openloops) agents.

Give an agent your opening hours, services and capacity, and it can tell customers what's free and book, move or cancel their appointments in chat. Every change waits for the customer to confirm.

```
you>  Can I get a haircut tomorrow after 4?
Rina> Tomorrow (Tuesday) a haircut is free at 16:00, 16:30 or 17:00. Which one suits you, and under what name?
you>  16:30, Ana
Rina> Book a Haircut on Tuesday 2026-12-15 at 16:30 for Ana, IDR 50,000?
you>  yes
Rina> Done! See you on Tuesday at 16:30.
```

## What's inside

- **`BookingScheduler`**: the booking rules, with no AI involved. It handles opening hours per weekday, service length, capacity (chairs, rooms or staff), minimum notice and how far ahead customers can book, all in the business time zone. Bookings made at the same moment can't take the same last place.
- **`createBookingTools()`**: six Openloops tools (`get_business_info`, `check_availability`, `create_booking`, `list_my_bookings`, `cancel_booking`, `reschedule_booking`). The three that change data are `destructive`, so Openloops asks the customer to confirm first.
- **`createBookingAgent()`**: a ready-made agent with `AgiLoop`, the tools and Openloops' card-number guard.
- **Stores**: `MemoryBookingStore`, and `MongoBookingStore` from `openloops-booking/mongo`. To use any other database, implement the four-method `BookingStore` interface.

**Customers only reach their own bookings.** The customer is always the authenticated actor of the run (`actor.userId`), never an argument the model writes. Someone else's booking id behaves exactly like one that doesn't exist.

## Install

```sh
npm install openloops-booking openloops nanosaas
npm install mongodb   # only for MongoBookingStore
```

Requires Node 24 or later, like Openloops itself.

## Usage

```ts
import { BookingScheduler, createBookingAgent } from 'openloops-booking'
import { MongoBookingStore } from 'openloops-booking/mongo'

const store = new MongoBookingStore(db) // a mongodb Db
await store.ensureIndexes()

const scheduler = new BookingScheduler({
  store,
  business: {
    name: 'Corner Barbershop',
    address: 'Main Street 10',
    timezone: 'Asia/Jakarta',
    currency: 'IDR',
    hours: {                                   // 0 = Sunday; missing days are closed
      1: { open: '09:00', close: '18:00' },
      6: { open: '09:00', close: '15:00' },
    },
    services: [
      { code: 'haircut', name: 'Haircut', durationMin: 30, price: 50_000 },
      { code: 'coloring', name: 'Hair coloring', durationMin: 90, price: 200_000 },
    ],
    capacity: 2,          // customers served at the same time (default 1)
    slotStepMinutes: 30,  // default 30
    maxDaysAhead: 30,     // default 30
    minNoticeMinutes: 15, // default 15
  },
})

// One agent per run, as with any Openloops agent.
const result = await createBookingAgent({ scheduler, assistantName: 'Rina' })
  .run({ input: { message, chatId }, actor })
```

### Tools only

Add booking to an agent you already have:

```ts
import { createBookingTools } from 'openloops-booking'

new Agent({
  loop: new AgiLoop(),
  tools: [...myTools, ...createBookingTools(scheduler, { prefix: 'salon_' })],
})
```

If your customers aren't identified by `actor.userId`, pass `customerId: params => ...`.

### Without the agent

`BookingScheduler` works on its own, so your API and admin pages use the same rules as the chat:

```ts
await scheduler.availability('2026-12-15', 'haircut') // { closed: false, slots: ['09:00', '09:30', …] }
await scheduler.listBetween('2026-12-14', '2026-12-20') // the owner's week, cancelled bookings included
```

Broken rules throw a `BookingError` with a message written for the customer, for example `16:00 on 2026-12-15 is not available. Free times: 16:30, 17:00.` The tools pass that message to the model, which explains it to the customer.

### Your own database

```ts
import type { BookingStore } from 'openloops-booking'

class PostgresBookingStore implements BookingStore {
  insert (booking) { … }
  get (id) { … }
  update (id, patch) { … }
  find ({ customerId, status, from, to }) { … } // sorted by date, then start
}
```

## Example

[`examples/terminal-chat.ts`](examples/terminal-chat.ts) lets you chat with the agent in a terminal. It needs MongoDB for Openloops' chats and a model key, for example the Gemini free tier:

```sh
docker run -d -p 27017:27017 mongo:7
GEMINI_API_KEY=… LLM_FALLBACK_PROVIDER=google LLM_FALLBACK_MODEL=gemini-3.5-flash-lite \
OPENLOOPS_DB_URI=mongodb://localhost:27017/ npx tsx examples/terminal-chat.ts
```

## Limits

- The same-slot protection works inside one process. If you run several instances against one database, add a unique index or a transaction in your store.
- One business per scheduler. Create one scheduler per business, and use `prefix` if a single agent serves several of them.
- Reminders aren't included. `listBetween` gives you what you need to send them.

## Development

```sh
npm install
npm test                                        # the MongoDB test is skipped…
MONGODB_URI=mongodb://localhost:27017 npm test  # …unless a MongoDB is available
npm run typecheck
npm run build
```

Releases are published from GitHub Actions with [npm provenance](https://docs.npmjs.com/generating-provenance-statements): publishing a GitHub release tagged `vX.Y.Z` runs the tests, builds and publishes that version.

## License

MIT
