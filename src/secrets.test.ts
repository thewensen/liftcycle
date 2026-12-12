import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SCRIPT = 'scripts/check-secrets.mjs'
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
// Built at runtime so this file itself never contains a key-shaped string.
const jwt = (role: string) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: 'supabase', ref: 'abcdefghijklmnop', role })}.c2lnbmF0dXJlLXNpZ25hdHVyZQ`

function scan(content: string) {
  const file = join(mkdtempSync(join(tmpdir(), 'secrets-')), 'sample.txt')
  writeFileSync(file, content)
  return spawnSync('node', [SCRIPT, file], { encoding: 'utf8' })
}

describe('secret check', () => {
  it('passes on the repository', () => {
    expect(() => execFileSync('node', [SCRIPT], { encoding: 'utf8' })).not.toThrow()
  })
  it('fails on a service_role JWT', () => {
    const r = scan(`const key = "${jwt('service_role')}"`)
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('service_role')
  })
  it('allows the public anon JWT', () => {
    expect(scan(`VITE_SUPABASE_ANON_KEY=${jwt('anon')}`).status).toBe(0)
  })
  it('fails on an sb_secret_ key', () => {
    expect(scan('key: ' + 'sb_secret_' + 'abcdefghijklmnopqrstuvwx').status).toBe(1)
  })
  it('fails on a database URL with a password', () => {
    expect(scan(['postgresql:', '', 'postgres:hunter2pass@db.abcdefghijklmnop.supabase.co:5432/postgres'].join('/')).status).toBe(1)
  })
  it('allows a publishable key and project URL', () => {
    expect(scan('url=https://abcdefghijklmnop.supabase.co key=' + 'sb_publishable_' + 'abcdefghijklmnopqrstuvwx').status).toBe(0)
  })
})
