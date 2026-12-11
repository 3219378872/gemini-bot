import { loadConfig } from './config.js'
import { BotStore } from './store/db.js'
import { EventBus } from './engine/event-bus.js'
import { AgyRuntime } from './agy/runtime.js'
import { MemoryManager } from './engine/memory.js'
import { TeamOrchestrator } from './engine/orchestrator.js'
import { RoutineScheduler } from './engine/routines.js'
import { BrowserManager } from './browser/manager.js'
import { ImManager } from './im/manager.js'
import { AuthManager } from './server/auth.js'
import { createHttpServer } from './server/http.js'

export async function createApp(overrides = {}) {
  const config = loadConfig(overrides)
  const log = overrides.log || console.log

  const store = new BotStore({
    databaseUrl: config.databaseUrl,
    pgClient: config.pgClient,
    workspacesDir: config.workspacesDir,
    defaultModel: config.defaultModel,
    defaultEffort: config.defaultEffort,
    defaultMode: config.defaultMode,
  })
  await store.init()

  const bus = new EventBus()
  const auth = new AuthManager({ store, config })
  await auth.init()

  const agyRuntime = new AgyRuntime({ config, log })
  const memory = new MemoryManager({ store, dataDir: config.dataDir, bus, agyRuntime })
  const browserManager = new BrowserManager({
    profilesDir: config.browserProfilesDir,
    chromiumBin: config.chromiumBin,
    enabled: config.browserEnabled,
    bus,
    log,
  })
  const orchestrator = new TeamOrchestrator({
    store,
    bus,
    agyRuntime,
    memory,
    browser: browserManager,
    log,
  })
  const routines = new RoutineScheduler({ store, bus, orchestrator, log })
  orchestrator.attachRoutines(routines)

  const imManager = new ImManager({
    store,
    bus,
    orchestrator,
    uploadsDir: config.uploadsDir,
    adapters: overrides.imAdapters,
    fetchImpl: overrides.fetchImpl || globalThis.fetch,
    log,
  })
  orchestrator.attachImManager(imManager)

  const httpServer = createHttpServer({
    config,
    store,
    bus,
    auth,
    agyRuntime,
    orchestrator,
    memory,
    routines,
    browserManager,
    imManager,
    log,
  })

  return {
    config,
    store,
    bus,
    auth,
    agyRuntime,
    memory,
    browserManager,
    orchestrator,
    routines,
    imManager,
    httpServer,
    async start() {
      const addr = await httpServer.listen()
      routines.start()
      await imManager.startAll()
      if (!overrides.skipInitialProbe) {
        Promise.allSettled([agyRuntime.refreshModels(), agyRuntime.refreshQuota()]).catch(() => {})
      }
      return addr
    },
    async stop() {
      routines.stop()
      await imManager.stopAll()
      await browserManager.shutdown()
      await agyRuntime.shutdown()
      await httpServer.close()
      await store.close()
    },
  }
}

const isMain = import.meta.url === `file://${process.argv[1]}`
if (isMain) {
  const app = await createApp()
  const { host, port } = await app.start()
  const baseUrl = app.config.publicUrl || `http://${host}:${port}`
  const loginToken = app.auth.getLoginToken()

  console.log(`\n✨ Gemini Bot running at ${baseUrl}`)
  console.log(`   One-click login URL: ${baseUrl}/?token=${loginToken}`)
  console.log(`   Database:            ${app.config.databaseUrl.replace(/:[^:@/]+@/, ':***@')}`)
  console.log(`   Data directory:      ${app.config.dataDir}`)
  console.log(`   Antigravity binary:  ${app.config.agyBin}\n`)

  const shutdown = async () => {
    console.log('\nShutting down Gemini Bot...')
    await app.stop()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
