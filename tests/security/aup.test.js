const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const express = require('express')
const createApi = require('../../server/portal/createApi')
const { createAuth } = require('../../server/login/services/auth')
const { createSessions } = require('../../server/login/services/session')

const root = path.resolve(__dirname, '../..')
const pdfBytes = Buffer.from('%PDF-1.4\nunit-test-policy-bytes\n%%EOF\n')

async function fixture(t, { aupFile } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aup-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const pdfPath = path.join(directory, 'policy.pdf')
  fs.writeFileSync(pdfPath, pdfBytes)

  const sessions = createSessions('aup-tests-only-key')
  const token = sessions.issue({
    employeeCode: 'SELF001',
    userAccount: 'self',
    domain: 'alkholi',
  })
  const otherSessions = createSessions('another-signing-key')
  const forgedToken = otherSessions.issue({
    employeeCode: 'SELF001',
    userAccount: 'self',
    domain: 'alkholi',
  })
  let registered = true
  const auth = createAuth({
    sessions,
    repository: { isRegistered: async () => registered },
    adAuth: async () => {},
    cipher: {},
  })
  const app = express()
  app.use(
    '/portal-api',
    createApi({
      authorize: auth.authorize,
      portalIdentity: {},
      uploadDirectory: directory,
      aupFile: aupFile === undefined ? pdfPath : aupFile(directory),
    })
  )
  const server = await new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server))
  })
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(resolve)
      })
  )
  const base = `http://127.0.0.1:${server.address().port}/portal-api`
  async function request(suffix, headers = {}) {
    const response = await fetch(base + suffix, { headers })
    const bytes = Buffer.from(await response.arrayBuffer())
    return { status: response.status, headers: response.headers, bytes }
  }
  return {
    directory,
    pdfPath,
    token,
    forgedToken,
    request,
    setRegistered(value) {
      registered = value
    },
    bearer: (value) => ({ Authorization: `Bearer ${value}` }),
  }
}

function assertNoPdf(response) {
  assert.equal(response.bytes.includes(Buffer.from('%PDF')), false)
  assert.equal(response.bytes.includes(Buffer.from('unit-test-policy')), false)
  assert.notEqual(response.headers.get('content-type'), 'application/pdf')
}

test('policy is refused without a valid registered session', async (t) => {
  const f = await fixture(t)
  const url = '/acceptable-use-policy'

  for (const headers of [
    {},
    { Authorization: 'Bearer' },
    { Authorization: 'Bearer not-a-token' },
    { Authorization: 'Basic abc' },
    f.bearer('a.b.c'),
    f.bearer(f.forgedToken),
    f.bearer(`${f.token}x`),
  ]) {
    const response = await f.request(url, headers)
    assert.equal(response.status, 401)
    assert.deepEqual(JSON.parse(response.bytes.toString()), {
      message: 'authFailed',
    })
    assertNoPdf(response)
  }

  f.setRegistered(false)
  const revoked = await f.request(url, f.bearer(f.token))
  assert.equal(revoked.status, 401)
  assertNoPdf(revoked)
})

test('a valid session receives exactly the policy bytes with safe headers', async (t) => {
  const f = await fixture(t)
  const response = await f.request('/acceptable-use-policy', f.bearer(f.token))
  assert.equal(response.status, 200)
  assert.deepEqual(response.bytes, pdfBytes)
  assert.match(response.headers.get('content-type'), /^application\/pdf/)
  assert.equal(
    response.headers.get('content-disposition'),
    'inline; filename="acceptable-use-policy.pdf"'
  )
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
})

test('missing and unreadable policy files return controlled errors', async (t) => {
  const missing = await fixture(t, {
    aupFile: (directory) => path.join(directory, 'does-not-exist.pdf'),
  })
  const notFound = await missing.request(
    '/acceptable-use-policy',
    missing.bearer(missing.token)
  )
  assert.equal(notFound.status, 404)
  assert.deepEqual(JSON.parse(notFound.bytes.toString()), {
    message: 'documentNotFound',
  })
  assert.doesNotMatch(notFound.bytes.toString(), /ENOENT|does-not-exist/)

  const directoryTarget = await fixture(t, {
    aupFile: (directory) => directory,
  })
  const failed = await directoryTarget.request(
    '/acceptable-use-policy',
    directoryTarget.bearer(directoryTarget.token)
  )
  assert.equal(failed.status, 503)
  assert.deepEqual(JSON.parse(failed.bytes.toString()), {
    message: 'serviceUnavailable',
  })
  assert.doesNotMatch(failed.bytes.toString(), /EISDIR|ENOENT|aup-/)
  assert.notEqual(failed.headers.get('content-type'), 'application/pdf')
})

test('request values cannot choose another file', async (t) => {
  const f = await fixture(t)
  const headers = f.bearer(f.token)

  const traversal = await f.request(
    '/acceptable-use-policy/..%2f..%2fpackage.json',
    headers
  )
  assert.equal(traversal.status, 404)
  assert.deepEqual(JSON.parse(traversal.bytes.toString()), {
    message: 'notFound',
  })

  for (const query of [
    '?file=../../package.json',
    '?path=/etc/passwd&root=/',
    '?file=..%2f..%2fpackage.json',
  ]) {
    const response = await f.request(`/acceptable-use-policy${query}`, headers)
    assert.equal(response.status, 200)
    assert.deepEqual(response.bytes, pdfBytes)
  }
})

test('the policy lives in the server folder and not in public static files', () => {
  const file = path.join(
    root,
    'server/portal/documents/acceptable-use-policy.pdf'
  )
  assert.equal(fs.existsSync(file), true)
  assert.equal(fs.readFileSync(file).subarray(0, 4).toString(), '%PDF')
  assert.equal(fs.existsSync(path.join(root, 'static/aup')), false)

  function walk(directory) {
    return fs
      .readdirSync(directory, { withFileTypes: true })
      .flatMap((entry) => {
        const full = path.join(directory, entry.name)
        return entry.isDirectory() ? walk(full) : [full]
      })
  }
  const staticDir = path.join(root, 'static')
  const offenders = fs.existsSync(staticDir)
    ? walk(staticDir).filter((name) =>
        /(acceptable|aup).*\.pdf$/i.test(path.basename(name))
      )
    : []
  assert.deepEqual(offenders, [])
})
