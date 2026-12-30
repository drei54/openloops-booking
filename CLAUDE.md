# openloops-booking

An npm package that adds appointment booking to [Openloops](https://www.npmjs.com/package/openloops) agents. It is a library, not an app: no server, no UI. See `README.md` for the public API.

## Commands

Use Node 24 (`.nvmrc`).

- `npm run typecheck`: checks `src`, `test` and `examples`
- `npm test`: runs all tests; the MongoDB test is skipped unless `MONGODB_URI` is set
- `npx tsx --test test/scheduler.test.ts`: runs one test file
- `npm run build`: compiles `src` to `dist` (CommonJS plus types)

Run the type-check and the tests before calling a change done. After changing a store, also run the tests with `MONGODB_URI=mongodb://localhost:27017`.

## Structure

- `src/scheduler.ts`: all booking rules. Must not import Openloops.
- `src/tools.ts`: the six Openloops tools, a thin layer over the scheduler
- `src/agent.ts`: `createBookingAgent()`, which wires the tools, the loop and the guard
- `src/stores/`: `BookingStore` implementations
- `src/time.ts`: date and time helpers
- `src/index.ts`: the public API

## Rules

- **The customer id comes from the run's actor**, through `customerOf(params)`. Never add it as a tool parameter: the model could then reach another customer's bookings.
- **Someone else's booking gives the same "not found" error as a missing one.** Don't reveal that it exists.
- **Tools that change data are `destructive: true`**, so the customer confirms first.
- **Booking rules go in the scheduler, not in the tools**, so they also apply to code that uses the scheduler directly.
- **Checking a slot and saving it happen inside `withLock`.** Otherwise two customers can take the last place.
- **Throw `BookingError` when a booking rule is broken**, with a message a customer can read. Throw `TypeError` for a wrong configuration.
- **Dates and times are strings in the business time zone** (`YYYY-MM-DD`, `HH:mm`). Get the current time from the injected `clock`, never from `new Date()` directly.
- **`mongodb` is an optional peer dependency.** Import it only in `src/stores/mongo.ts`, and don't export that file from `src/index.ts`.
- Changing `BookingStore` breaks other people's stores. Treat it as a breaking change.

## Code style

- 4 spaces, single quotes, no semicolons, a space before method parentheses
- Relative imports end in `.js`
- Comments explain why, not what

## Tests

- Use `setup()` from `test/helpers.ts`. It gives a fixed clock (Monday 2026-12-14, 10:00 in Jakarta) and a memory store.
- Every new rule needs a test for the allowed case and the refused case.
- Tests never call a real model.

## Release

1. Raise the version: `npm version <x.y.z> --no-git-tag-version`, then commit and push.
2. Publish a GitHub release whose tag matches that version, e.g. `v0.1.3`.
3. `publish.yml` tests, builds and publishes with provenance through npm Trusted Publishing. No npm token is used.
4. If the run is green but npm doesn't show the version, it may be staged and waiting for approval on npmjs.com.

A version can't be published twice. Don't publish from a local machine: that version would have no provenance.
