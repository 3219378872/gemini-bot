export function createTeamTools({ bot, channelType, channelId, store, memory, orchestrator, routines, browser }) {
  const tools = [
    {
      name: 'list_team',
      description: 'List all bots and group chats in the Gemini Bot team.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'send_to_bot',
      description: 'Send a message or delegate a task to another bot in the team. Returns immediately after queuing.',
      inputSchema: {
        type: 'object',
        properties: {
          bot_id: { type: 'string', description: 'Target bot ID or name' },
          message: { type: 'string', description: 'Message or task instructions' },
        },
        required: ['bot_id', 'message'],
      },
    },
    {
      name: 'post_to_group',
      description: 'Post a message into a group chat, optionally @mentioning teammate bots.',
      inputSchema: {
        type: 'object',
        properties: {
          group_id: { type: 'string', description: 'Target group ID' },
          message: { type: 'string', description: 'Message content' },
        },
        required: ['group_id', 'message'],
      },
    },
    {
      name: 'read_memory',
      description: 'Read persistent long-term memory entries (shared or bot-private).',
      inputSchema: {
        type: 'object',
        properties: {
          scope: { type: 'string', description: 'Optional scope: "shared" or "own"' },
        },
      },
    },
    {
      name: 'write_memory',
      description: 'Save or update a persistent long-term memory entry.',
      inputSchema: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['shared', 'own'], description: 'shared (team-wide) or own (this bot only)' },
          title: { type: 'string', description: 'Short memory title' },
          content: { type: 'string', description: 'Factual memory content' },
          tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags' },
        },
        required: ['title', 'content'],
      },
    },
    {
      name: 'create_routine',
      description: 'Create a recurring cron routine that wakes a bot or group on schedule.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Routine name' },
          cron_expr: { type: 'string', description: '5-field cron expression, e.g. "0 9 * * *"' },
          prompt: { type: 'string', description: 'Prompt executed when routine fires' },
          target_type: { type: 'string', enum: ['dm', 'group'] },
          target_id: { type: 'string', description: 'Target bot ID or group ID' },
        },
        required: ['name', 'cron_expr', 'prompt'],
      },
    },
  ]

  if (bot.isMain) {
    tools.push(
      {
        name: 'create_bot',
        description: 'Create a new persistent specialist teammate bot with its own persona, workspace, and browser profile.',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            role: { type: 'string' },
            avatar: { type: 'string' },
            persona: { type: 'string' },
            model: { type: 'string' },
            effort: { type: 'string', enum: ['low', 'medium', 'high', 'max'] },
          },
          required: ['name', 'persona'],
        },
      },
      {
        name: 'create_group',
        description: 'Create a new group chat with selected bots.',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            description: { type: 'string' },
            member_ids: { type: 'array', items: { type: 'string' } },
          },
          required: ['name', 'member_ids'],
        },
      },
    )
  }

  if (bot.browserEnabled && browser) {
    tools.push(
      {
        name: 'browser_open',
        description: "Open or navigate this bot's persistent VPS Chromium browser to a URL and return the page title and visible text.",
        inputSchema: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Full URL to open (https://...)' },
          },
          required: ['url'],
        },
      },
      {
        name: 'browser_snapshot',
        description: "Inspect the current page in this bot's persistent browser (URL, title, visible text, and clickable elements).",
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'browser_action',
        description: "Perform an action in this bot's persistent browser: click, type, press, scroll, back, or reload.",
        inputSchema: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['click', 'type', 'press', 'scroll', 'back', 'reload'] },
            selector: { type: 'string', description: 'CSS selector or text=... locator' },
            text: { type: 'string', description: 'Text to type or key to press' },
          },
          required: ['action'],
        },
      },
      {
        name: 'browser_handoff',
        description: 'Pause automation and ask the human user to take over the live browser (e.g. login, 2FA, CAPTCHA, or payment).',
        inputSchema: {
          type: 'object',
          properties: {
            reason: { type: 'string', description: 'Why human takeover is needed' },
          },
          required: ['reason'],
        },
      },
    )
  }

  async function execute(name, args = {}) {
    switch (name) {
      case 'list_team': {
        const allBots = await store.listBots()
        const groups = await store.listGroups()
        return {
          bots: allBots.filter(b => !b.isPrivate || b.id === bot.id).map(b => ({
            id: b.id, name: b.name, role: b.role, isMain: b.isMain, model: b.model,
          })),
          groups,
        }
      }
      case 'send_to_bot': {
        const target = (await store.getBot(args.bot_id)) || (await store.getBotByName(args.bot_id))
        if (!target) return { isError: true, text: `Bot not found: ${args.bot_id}` }
        if (target.isPrivate && target.id !== bot.id) {
          return { isError: true, text: `Bot "${target.name}" is private and cannot be messaged by other bots.` }
        }
        await orchestrator.enqueueBotHandoff({
          fromBot: bot,
          targetType: 'dm',
          targetId: target.id,
          content: String(args.message || ''),
        })
        return { ok: true, queued: true, targetBot: target.id }
      }
      case 'post_to_group': {
        const group = await store.getGroup(args.group_id)
        if (!group) return { isError: true, text: `Group not found: ${args.group_id}` }
        await orchestrator.enqueueBotHandoff({
          fromBot: bot,
          targetType: 'group',
          targetId: group.id,
          content: String(args.message || ''),
        })
        return { ok: true, posted: true, groupId: group.id }
      }
      case 'read_memory': {
        if (args.scope === 'shared') return bot.isPrivate ? [] : memory.list('shared')
        if (args.scope === 'own') return memory.list(`bot:${bot.id}`)
        const [shared, own] = await Promise.all([
          bot.isPrivate ? Promise.resolve([]) : memory.list('shared'),
          memory.list(`bot:${bot.id}`),
        ])
        return [...shared, ...own]
      }
      case 'write_memory': {
        const scope = args.scope === 'own' || bot.isPrivate ? `bot:${bot.id}` : 'shared'
        return memory.save({
          scope,
          title: args.title,
          content: args.content,
          tags: Array.isArray(args.tags) ? args.tags : [],
        })
      }
      case 'create_routine': {
        return routines.create({
          name: args.name,
          cronExpr: args.cron_expr,
          prompt: args.prompt,
          targetType: args.target_type || channelType,
          targetId: args.target_id || channelId,
        })
      }
      case 'create_bot': {
        if (!bot.isMain) return { isError: true, text: 'Only Chief (Main Bot) can create bots.' }
        return orchestrator.createBot({
          name: args.name,
          role: args.role || '',
          avatar: args.avatar || '🤖',
          persona: args.persona || '',
          model: args.model || undefined,
          effort: args.effort || undefined,
        })
      }
      case 'create_group': {
        if (!bot.isMain) return { isError: true, text: 'Only Chief (Main Bot) can create groups.' }
        return orchestrator.createGroup({
          name: args.name,
          description: args.description || '',
          memberIds: Array.isArray(args.member_ids) ? args.member_ids : [],
        })
      }
      case 'browser_open':
        return browser.navigate(bot.id, String(args.url || ''))
      case 'browser_snapshot':
        return browser.snapshot(bot.id)
      case 'browser_action':
        return browser.act(bot.id, args)
      case 'browser_handoff':
        return orchestrator.requestBrowserHandoff({
          bot,
          channelType,
          channelId,
          reason: String(args.reason || 'Human intervention needed in browser'),
        })
      default:
        return { isError: true, text: `Unknown tool: ${name}` }
    }
  }

  return { tools, execute }
}
