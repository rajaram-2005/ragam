// Internal context-isolation fixture. This is NOT an account HTTP service or deployment mode.
// Product entry points only construct the private, account-free OnlineApp.
import { OnlineApp as PersonalApp } from '../../src/online/app.mjs'
export class OnlineApp extends PersonalApp {
  constructor(options) { super({ localSingleUser: false, registrationEnabled: true, ...options }) }
}
export async function fixtureAccount(app, credentials) {
  let account, status = 201
  const email = credentials.email?.trim().toLowerCase()
  if (app.accounts.list().some((value) => value.email === email)) {
    account = await app.accounts.authenticate(credentials); status = 200
  } else {
    account = await app.accounts.register(credentials)
    app.adoptLegacyContext(account)
  }
  const token = await app.createSession(account)
  const data = { authenticated: true, account }, cookie = app.cookie(token).split(';')[0]
  return { status, data, body: data, cookie, headers: new Headers({ 'set-cookie': app.cookie(token) }) }
}
