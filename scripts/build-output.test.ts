import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import { describe, expect, it } from 'vitest'

// Builds the app into a temp folder (accounts OFF, as in a local-only deploy) and checks the output, not the source.
async function buildTo(env: Record<string, string>) {
  const outDir = mkdtempSync(join(tmpdir(), 'lc-build-'))
  for (const [k, v] of Object.entries(env)) process.env[k] = v
  const nodeEnv = process.env.NODE_ENV
  process.env.NODE_ENV = 'production' // vitest sets 'test', which would build React in dev mode
  try { await build({ mode: 'production', logLevel: 'silent', build: { outDir, emptyOutDir: true } }) } finally { process.env.NODE_ENV = nodeEnv; for (const k of Object.keys(env)) delete process.env[k] }
  const assets = readdirSync(join(outDir, 'assets')).filter((f) => f.endsWith('.js'))
  const html = readFileSync(join(outDir, 'index.html'), 'utf8')
  const sw = readFileSync(join(outDir, 'sw.js'), 'utf8')
  const read = (f: string) => readFileSync(join(outDir, 'assets', f), 'utf8')
  return { outDir, assets, html, sw, read }
}

describe('build output: the Supabase SDK is lazy', () => {
  it('stays out of the main chunk, the HTML and the precache, and is its own chunk', async () => {
    const b = await buildTo({})
    const main = /src="[^"]*\/assets\/(index-[^"]+\.js)"/.exec(b.html)![1]
    const sdk = b.assets.filter((f) => f.startsWith('sdk-'))
    expect(sdk).toHaveLength(1)
    // The SDK code is in its own chunk...
    expect(b.read(sdk[0])).toMatch(/GoTrueClient/)
    // ...and nothing from it is in the main chunk. The main chunk only names the chunk file, to import it on demand.
    const mainSrc = b.read(main)
    expect(/GoTrueClient|PostgrestClient|RealtimeClient/.test(mainSrc)).toBe(false)
    expect(mainSrc).toContain(sdk[0])
    // Not loaded up front by the page, and not precached (cached on first use instead).
    expect(b.html).not.toContain(sdk[0])
    expect(b.html).not.toMatch(/modulepreload[^>]*sdk-/)
    expect(b.sw).not.toMatch(/url:\s*"assets\/sdk-/)
    expect(b.sw).toContain('account-sdk')
    // With accounts off, the CSP is untouched.
    expect(b.html).toContain("connect-src 'self'\"")
  }, 120_000)

  it('with accounts configured the CSP allows only that one Supabase origin', async () => {
    const key = 'sb_publishable_' + 'abcdefghijklmnopqrstuvwx'
    const b = await buildTo({ VITE_SUPABASE_URL: 'https://abcdefghij.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: key })
    expect(b.html).toContain("connect-src 'self' https://abcdefghij.supabase.co\"")
  }, 120_000)
})
