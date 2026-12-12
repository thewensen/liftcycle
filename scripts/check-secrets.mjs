#!/usr/bin/env node
// Fails (exit 1) if the repo contains a Supabase service_role JWT or another obvious secret.
// The project URL and the anon / publishable key are public by design and are allowed.
// Usage: node scripts/check-secrets.mjs [file ...]   (no args: every tracked and unignored file)
//        node scripts/check-secrets.mjs --dist [dir]  (scan the built site, default dist/, as a release check)
// Optional pre-commit hook: printf '#!/bin/sh\nnode scripts/check-secrets.mjs\n' > .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const SKIP = /(^|\/)(package-lock\.json|node_modules|dist|test-results|playwright-report|coverage)(\/|$)|\.(png|jpe?g|gif|webp|ico|woff2?|ttf|pdf|zip)$/i
const JWT = /eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g

export function scanText(text) {
  const hits = []
  for (const m of text.matchAll(JWT)) {
    try {
      const role = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')).role
      if (role === 'service_role') hits.push('Supabase service_role JWT')
    } catch { /* not a decodable JWT: ignore */ }
  }
  if (/sb_secret_[A-Za-z0-9_-]{16,}/.test(text)) hits.push('Supabase secret key (sb_secret_...)')
  if (/postgres(?:ql)?:\/\/[^\s:@/]+:[^\s@]{3,}@[^\s'"]*(?:supabase\.(?:co|com)|pooler)/i.test(text)) {
    hits.push('Supabase database URL with a password')
  }
  if (/SERVICE_ROLE(?:_KEY)?\s*[=:]\s*['"]?[A-Za-z0-9._-]{30,}/i.test(text)) hits.push('SERVICE_ROLE key assignment')
  return [...new Set(hits)]
}

export function scanFiles(files) {
  const found = []
  for (const f of files) {
    if (SKIP.test(f)) continue
    let text
    try {
      if (!statSync(f).isFile()) continue
      text = readFileSync(f, 'utf8')
    } catch { continue }
    for (const what of scanText(text)) found.push(`${f}: ${what}`)
  }
  return found
}

export function listDir(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listDir(join(dir, e.name)) : [join(dir, e.name)]))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const distMode = args[0] === '--dist'
  // A built site is scanned file by file with scanText, because scanFiles deliberately skips dist/.
  const files = distMode ? listDir(args[1] ?? 'dist') : args.length
    ? args
    : execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter(Boolean)
  const found = distMode
    ? files.flatMap((f) => scanText(readFileSync(f, 'latin1')).map((what) => `${f}: ${what}`))
    : scanFiles(files)
  if (found.length) {
    console.error('Secret check failed. Remove these and rotate the key if it was ever pushed:\n  ' + found.join('\n  '))
    process.exit(1)
  }
  console.log(`Secret check passed (${files.length} files).`)
}
