#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { makeHost, parseArguments, rpc, seed, state } from './verify-review-013-d1.mjs'

const hostSelfTestEnabled = process.env.CC_D1_NODE_HOST_SELFTEST === '1'
const hostTest = hostSelfTestEnabled ? test : test.skip

test('D1 output must be a new private temporary directory', () => {
  assert.throws(() => parseArguments([]), /--output is required/)
  assert.throws(() => parseArguments(['--output', '/tmp/d1']), /private\/tmp/)
  assert.throws(() => parseArguments(['--output', '/private/tmp/']), /private\/tmp/)
  const options = parseArguments(['--output', '/private/tmp/d1-new', '--skip-desktop'])
  assert.equal(options['--skip-desktop'], true)
  assert.equal(options['--output'], '/private/tmp/d1-new')
})

hostTest('D1 Node Host restart reads the same stable session identity', async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'cc013-d1-host-'))
  const root = path.join('/private/tmp', path.basename(temporary))
  await rm(temporary, { recursive: true, force: true })
  const host = await makeHost('host', root)
  let handle = await host.start()
  try {
    const seeded = await seed(host, 'd1-shared-id')
    const own = await rpc(host.url, 'detail', { sessionId: 'd1-shared-id', expectedHostId: seeded.hostId })
    assert.equal(own.result.ok, true)
    assert.equal(own.result.value.session.id, 'd1-shared-id')
    await host.stop(handle)
    handle = await host.start()
    const restarted = await state(host)
    assert.equal(restarted.result.ok, true)
    assert.notEqual(restarted.result.value.hostId, seeded.hostId)
    const afterRestart = await rpc(host.url, 'detail', { sessionId: 'd1-shared-id', expectedHostId: restarted.result.value.hostId })
    assert.equal(afterRestart.result.ok, true)
    assert.equal(afterRestart.result.value.session.id, 'd1-shared-id')
    assert.equal(afterRestart.result.value.session.contractName, own.result.value.session.contractName)
  } finally {
    await host.stop(handle)
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)
