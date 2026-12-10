// A private checkpoint only: never persist message text, user/chat IDs or tokens.
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, realpathSync, rmSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { BotError } from './client.mjs'
const ROOT = realpathSync(fileURLToPath(new URL('../../', import.meta.url)))
export function openBotState(directory) {
  if (!isAbsolute(directory)) throw new BotError('bot_data_directory_must_be_absolute')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const real = realpathSync(directory), within = relative(ROOT, real)
  if (!within || (!within.startsWith(`..${sep}`) && within !== '..' && !isAbsolute(within))) throw new BotError('bot_data_directory_must_be_outside_repository')
  const info = statSync(real)
  if (process.platform !== 'win32' && ((info.mode & 0o077) || info.uid !== process.getuid())) throw new BotError('bot_data_directory_must_be_private')
  const lock = join(real, '.telegram-bot.lock'), path = join(real, 'checkpoint.sqlite')
  let locked = false, db
  try {
    const fd = openSync(lock, 'wx', 0o600); closeSync(fd); locked = true
    if (existsSync(path)) {
      const file = lstatSync(path)
      if (!file.isFile() || file.isSymbolicLink() || (process.platform !== 'win32' && ((file.mode & 0o077) || file.uid !== process.getuid()))) throw new BotError('bot_checkpoint_must_be_private_regular_file')
    } else { const fd = openSync(path, 'wx', 0o600); closeSync(fd) }
    db = new DatabaseSync(path)
    db.exec('CREATE TABLE IF NOT EXISTS progress (id INTEGER PRIMARY KEY CHECK(id=1), bot_id INTEGER NOT NULL, next_update INTEGER NOT NULL CHECK(next_update>=0));')
    const current = () => db.prepare('SELECT bot_id AS botId, next_update AS nextUpdate FROM progress WHERE id=1').get() ?? null
    return {
      current,
      initialize(botId, nextUpdate) {
        if (current() || !Number.isSafeInteger(botId) || botId <= 0 || !Number.isSafeInteger(nextUpdate) || nextUpdate < 0) throw new BotError('invalid_bot_checkpoint')
        db.prepare('INSERT INTO progress VALUES(1,?,?)').run(botId, nextUpdate)
      },
      claim(updateId) {
        if (!Number.isSafeInteger(updateId) || updateId < 0 || updateId >= Number.MAX_SAFE_INTEGER) throw new BotError('invalid_telegram_update')
        // Claim before send: crash/ambiguous network failure must not auto-resend.
        return db.prepare('UPDATE progress SET next_update=? WHERE id=1 AND next_update<=?').run(updateId + 1, updateId).changes === 1
      },
      close() { try { db.close() } finally { rmSync(lock, { force: true }) } },
    }
  } catch (error) {
    try { db?.close() } finally { if (locked) rmSync(lock, { force: true }) }
    throw error instanceof BotError ? error : new BotError('bot_state_unavailable_or_locked')
  }
}
