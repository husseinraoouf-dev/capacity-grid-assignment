// Routes /api/* to the Go API container; everything else is the static app
// (served by Workers assets before this code runs). No npm dependencies: it
// uses the Durable Object container API directly.
import { DurableObject } from 'cloudflare:workers'

const PORT = 8080
const SLEEP_AFTER_MS = 10 * 60 * 1000 // stop the container after 10 idle minutes

export class Api extends DurableObject {
  async fetch(request) {
    const container = this.ctx.container
    if (!container.running) {
      container.start({ env: { DATABASE_URL: this.env.DATABASE_URL }, enableInternet: true })
    }
    await this.ctx.storage.setAlarm(Date.now() + SLEEP_AFTER_MS)

    // A cold start takes a few seconds: retry until the API listens.
    const port = container.getTcpPort(PORT)
    // The hop to the container is plain HTTP (it is already private).
    const url = new URL(request.url)
    url.protocol = 'http:'
    const body = request.body ? await request.arrayBuffer() : undefined
    let lastError
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        return await port.fetch(url, { method: request.method, headers: request.headers, body })
      } catch (err) {
        lastError = err
        await new Promise((r) => setTimeout(r, 500))
      }
    }
    return new Response(`API unavailable: ${lastError}`, { status: 503 })
  }

  async alarm() {
    if (this.ctx.container.running) await this.ctx.container.destroy()
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith('/api/')) {
      return env.API.get(env.API.idFromName('api')).fetch(request)
    }
    return env.ASSETS.fetch(request)
  },
}
