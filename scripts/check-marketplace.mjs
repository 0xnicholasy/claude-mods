#!/usr/bin/env node
// Checks .claude-plugin/marketplace.json against the catalog rules, then (unless --offline) compares every entry
// with the plugin.json on its mod repo's main branch. Run: npm run check:marketplace
//
// Rules: each entry is a git-subdir source whose url is https://github.com/0xnicholasy/claude-mod-<x>.git (one entry
// per repo, so no duplicate clones) and whose path is .claude/skills/<name>; no relative "./" sources; names are
// unique; name, version and description equal the mod's own plugin.json.

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const URL_RE = /^https:\/\/github\.com\/0xnicholasy\/(claude-mod-[a-z0-9-]+)\.git$/

// Structural rules; returns a list of problems.
export function checkCatalog(catalog) {
  const problems = []
  if (!Array.isArray(catalog?.plugins)) return ['"plugins" must be an array']
  const names = new Set()
  const urls = new Set()
  for (const [i, p] of catalog.plugins.entries()) {
    const at = `plugins[${i}] (${p?.name ?? 'unnamed'})`
    if (!p?.name) problems.push(`${at}: name is required`)
    else if (names.has(p.name)) problems.push(`${at}: duplicate name`)
    names.add(p?.name)
    const src = p?.source
    if (typeof src === 'string') {
      problems.push(`${at}: source "${src}" is a relative path; mods live in their own repos, use a git-subdir source`)
      continue
    }
    if (src?.source !== 'git-subdir') problems.push(`${at}: source.source must be "git-subdir" (the plugin is not at the repo root)`)
    if (!URL_RE.test(src?.url ?? '')) problems.push(`${at}: source.url must be https://github.com/0xnicholasy/claude-mod-<name>.git`)
    else if (urls.has(src.url)) problems.push(`${at}: ${src.url} is listed twice (duplicate clone)`)
    urls.add(src?.url)
    if (src?.path !== `.claude/skills/${p?.name}`) problems.push(`${at}: source.path must be ".claude/skills/${p?.name}"`)
    if (!p?.version) problems.push(`${at}: version is required (copy it from plugin.json)`)
    if (!p?.description) problems.push(`${at}: description is required (copy it from plugin.json)`)
  }
  return problems
}

// Entry versus the mod's plugin.json; returns a list of problems.
export function compareWithManifest(entry, manifest) {
  const problems = []
  for (const key of ['name', 'version', 'description']) {
    if (entry[key] !== manifest[key]) {
      problems.push(`${entry.name}: ${key} is ${JSON.stringify(entry[key])} here but ${JSON.stringify(manifest[key])} in plugin.json on main; copy it from plugin.json`)
    }
  }
  return problems
}

async function fetchManifest(entry) {
  const repo = entry.source.url.match(URL_RE)[1]
  const file = `${entry.source.path}/.claude-plugin/plugin.json`
  const headers = { Accept: 'application/vnd.github.raw+json', 'User-Agent': 'claude-mods-catalog-check' }
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  const res = await fetch(`https://api.github.com/repos/0xnicholasy/${repo}/contents/${file}?ref=main`, { headers, signal: AbortSignal.timeout(20000) })
  if (!res.ok) {
    // In CI the token is the workflow's own, which can read only this repo, so a private mod repo also answers 404.
    const hint = res.status === 404 ? ': the repo or file is missing, or the repo is private and this token cannot read it' : ''
    throw new Error(`${entry.name}: could not read ${repo}/${file} on main (HTTP ${res.status})${hint}`)
  }
  try {
    return JSON.parse(await res.text())
  } catch (e) {
    throw new Error(`${entry.name}: ${repo}/${file} on main is not JSON (${e.message})`)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const catalog = JSON.parse(readFileSync(path.join(repoRoot, '.claude-plugin/marketplace.json'), 'utf8'))
  const problems = checkCatalog(catalog)
  if (!problems.length && !process.argv.includes('--offline')) {
    for (const entry of catalog.plugins) {
      try {
        problems.push(...compareWithManifest(entry, await fetchManifest(entry)))
      } catch (e) {
        problems.push(e.message)
      }
    }
  }
  if (problems.length) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
  console.log(`marketplace: ${catalog.plugins.length} entries pass${process.argv.includes('--offline') ? ' (offline: plugin.json not compared)' : ''}`)
}
