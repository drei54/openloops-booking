/**
 * Chat with a booking agent in the terminal.
 *
 *   docker run -d -p 27017:27017 mongo:7
 *   GEMINI_API_KEY=... LLM_FALLBACK_PROVIDER=google LLM_FALLBACK_MODEL=gemini-3.5-flash-lite \
 *   OPENLOOPS_DB_URI=mongodb://localhost:27017/ npx tsx examples/terminal-chat.ts
 *
 * Openloops keeps chats in MongoDB; bookings stay in memory here (swap in MongoBookingStore to keep them).
 */
import { createInterface } from 'node:readline/promises'
import { randomBytes } from 'node:crypto'
import { Actor, configure, getDatabaseName } from 'nanosaas/common'
import { MongoClient } from 'nanosaas/db'
import { register, verifySessionToken } from 'nanosaas/authentication'
import { ensureIndexes } from 'openloops/db'
import { BookingScheduler, MemoryBookingStore, createBookingAgent } from '../src/index.js'

// Signs the demo session. A real app sets its own secret.
process.env.JWT_SECRET ||= randomBytes(32).toString('hex')

configure({ appName: 'openloops', dbUri: process.env.OPENLOOPS_DB_URI, personalOrganization: false })

const scheduler = new BookingScheduler({
    store: new MemoryBookingStore(),
    business: {
        name: 'Corner Barbershop',
        address: 'Main Street 10',
        timezone: 'Asia/Jakarta',
        currency: 'IDR',
        hours: {
            1: { open: '09:00', close: '18:00' }, 2: { open: '09:00', close: '18:00' },
            3: { open: '09:00', close: '18:00' }, 4: { open: '09:00', close: '18:00' },
            5: { open: '09:00', close: '18:00' }, 6: { open: '09:00', close: '15:00' },
        },
        services: [
            { code: 'haircut', name: 'Haircut', durationMin: 30, price: 50_000 },
            { code: 'beard', name: 'Beard trim', durationMin: 20, price: 30_000 },
        ],
        capacity: 2,
    },
})

const model = process.env.LLM_FALLBACK_PROVIDER && process.env.LLM_FALLBACK_MODEL
    ? { modelProvider: process.env.LLM_FALLBACK_PROVIDER, modelName: process.env.LLM_FALLBACK_MODEL }
    : undefined

async function main () {
    const client = new MongoClient(process.env.OPENLOOPS_DB_URI ?? 'mongodb://localhost:27017/')
    await client.connect()
    await ensureIndexes(await client.db(getDatabaseName()))

    // In a real app the actor comes from your sign-in. Openloops needs a real user,
    // so every run of this script registers a throwaway demo customer.
    const session = await register({
        payload: {
            email: `demo-${randomBytes(6).toString('hex')}@example.test`,
            password: randomBytes(16).toString('hex'),
            firstName: 'Demo',
        },
    })
    const claims = verifySessionToken(session.accessToken)
    const actor = Actor.fromClaims({ userId: claims.userId, sessionId: claims.sessionId })
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    console.log('Ask about services, or book a time. Type "exit" to quit.\n')

    let chatId: string | undefined
    let seen = 0
    let open = true
    rl.on('close', () => { open = false })
    const prompt = () => { if (open) rl.prompt() }
    rl.setPrompt('you> ')
    prompt()
    // Reading line by line also works with piped input, which ends without "exit".
    for await (const line of rl) {
        const message = line.trim()
        if (message === 'exit') break
        if (!message) { prompt(); continue }
        // One Agent per run: an instance holds the state of the run it executes.
        const { data: chat, error } = await createBookingAgent({ scheduler, assistantName: 'Rina' })
            .run({ input: { message, chatId }, options: model, actor })
        if (!chat) {
            console.log(`(the run failed: ${typeof error === 'string' ? error : JSON.stringify(error)})`)
        } else {
            chatId = String(chat._id)
            const messages = (chat.messages ?? []) as Array<{ role: string; content: string }>
            for (const m of messages.slice(seen)) if (m.role === 'assistant' && m.content) console.log(`\nRina> ${m.content}\n`)
            seen = messages.length
            if (chat.state?.status === 'awaiting_user_confirmation') console.log('(reply "yes" to confirm)')
            if (chat.state?.status === 'failed') console.log(`(failed: ${chat.state.lastError?.message})`)
        }
        prompt()
    }
    if (open) rl.close()
    await client.close()
    process.exit(0)
}

main()
