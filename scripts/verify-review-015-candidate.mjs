#!/usr/bin/env node
/** Bind an acceptance run to one committed candidate.
 *
 * `lib/` is gitignored, so a clean source tree can still carry stale build
 * outputs. Before measuring anything, verify the committed tree and rebuild it
 * from scratch; the fresh outputs are then the only artifacts a run may load.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'

export const CANDIDATE_FILES = ['lib/client.js', 'lib/index.js', 'lib/host-api.js', 'lib/word-engine/index.js', 'lib/word-engine/docx_wasm_bg.wasm']
export const sha = value => createHash('sha256').update(value).digest('hex')

function git(target, args) {
  const result = spawnSync('git', ['-C', target, ...args], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr.trim()}`)
  return result.stdout.trim()
}

/** Mirrors `pnpm run build` without relying on the caller's PATH. */
export function rebuild(target) {
  const require = createRequire(join(target, 'package.json'))
  const tsc = require.resolve('typescript/bin/tsc')
  const tsdownPackage = require.resolve('tsdown/package.json')
  const tsdown = join(dirname(tsdownPackage), JSON.parse(readFileSync(tsdownPackage, 'utf8')).bin.tsdown)
  const steps = [
    [join(target, 'scripts/sync-ui-kit.mjs')],
    [join(target, 'scripts/clean-build.mjs')],
    [join(target, 'scripts/build-word-engine.mjs')],
    [tsc, '-p', 'tsconfig.json'],
    [tsc, '-p', 'tsconfig.client.json'],
    [tsdown, '-c', 'tsdown.client.config.ts'],
  ]
  for (const [bin, ...args] of steps) {
    const result = spawnSync(process.execPath, [bin, ...args], { cwd: target, encoding: 'utf8' })
    if (result.status !== 0) throw new Error(`build step failed: ${bin} ${args.join(' ')}\n${result.stderr}`)
  }
}

export function prepareCandidate(target, oid) {
  if (!/^[a-f0-9]{40}$/u.test(oid ?? '')) throw new Error('candidate OID must be the full commit')
  const identity = gitIdentity(target)
  if (identity.commit !== oid) throw new Error(`HEAD ${identity.commit} is not candidate ${oid}`)
  if (identity.status.length) throw new Error(`plugin tree is dirty:\n${identity.status.join('\n')}`)
  rebuild(target)
  const disk = Object.fromEntries(CANDIDATE_FILES.map(file => [file, sha(readFileSync(join(target, file)))]))
  return { ...identity, disk, builtAt: new Date().toISOString() }
}

/** Committed source identity of a plugin tree, whether or not it is the acceptance candidate. */
export function gitIdentity(target) {
  const top = git(target, ['rev-parse', '--show-toplevel'])
  return {
    commit: git(target, ['rev-parse', 'HEAD']),
    tree: git(target, ['rev-parse', `HEAD:${relative(top, target)}`]),
    status: git(target, ['status', '--porcelain', '--', '.']).split('\n').filter(Boolean),
  }
}

export function diskDigests(target) {
  return Object.fromEntries(CANDIDATE_FILES.map(file => [file, sha(readFileSync(join(target, file)))]))
}
