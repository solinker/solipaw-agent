import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { APIError } from 'payload'
import { browserLeaseGrant, browserLeaseResponse, type BrowserLeaseRequest } from '@solipaw/api'

export const leaseSeconds = 90
const productionKid = 'so-prod-2026-11'
const productionPublicKey = '7fb44c6c2780ef6b5fc376277ca585ff026a05dcf800ddee2249bc8518841776'
const devKid = 'so-dev-lease-v2'
const unavailable = () => new APIError('浏览器租约签名服务不可用', 503)
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

// Next can load separate copies of the module in the issuer and lease routes.
// Only the development server shares an in-process ephemeral signing identity.
const devKey = Symbol.for('solipaw.browser.lease.v2.devKey')
const devState = globalThis as unknown as Record<symbol, KeyObject | undefined>

function signingIdentity(request: Request) {
  const local = (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(request.url).hostname)
  const raw = process.env.BROWSER_LEASE_SIGNING_KEY?.trim()
  const kid = process.env.BROWSER_LEASE_SIGNING_KID?.trim()
  let key: KeyObject
  if (local && !raw && !kid) {
    key = devState[devKey] ??= generateKeyPairSync('ed25519').privateKey
  } else {
    if (!raw || kid !== (local ? devKid : productionKid)) throw unavailable()
    try {
      const bytes = raw.startsWith('-----BEGIN') ? Buffer.from(raw) : Buffer.from(raw, 'base64')
      key = createPrivateKey({ key: bytes, format: bytes[0] === 0x2d ? 'pem' : 'der', type: 'pkcs8' })
    } catch {
      throw unavailable()
    }
  }
  if (key.asymmetricKeyType !== 'ed25519') throw unavailable()
  const publicKey = createPublicKey(key).export({ format: 'jwk' }).x
  if (!publicKey) throw unavailable()
  const hex = Buffer.from(publicKey, 'base64url').toString('hex')
  if (local) {
    if (hex === productionPublicKey) throw unavailable()
    return { key, kid: devKid, devPublicKey: hex }
  }
  if (hex !== productionPublicKey) throw unavailable()
  return { key, kid: productionKid }
}

export function browserLeaseSigner(request: Request) {
  const { key, kid, devPublicKey } = signingIdentity(request)
  const header = encode({ alg: 'EdDSA', typ: 'solibrowser-lease-v2', kid })
  return {
    devPublicKey,
    signGrant(action: 'acquire' | 'renew', request: BrowserLeaseRequest, bearer: string,
      lease: { key_id: string; expires_at: Date }, leaseToken: string) {
      const exp = Math.floor(lease.expires_at.getTime() / 1000)
      const body = browserLeaseGrant.parse({
        ...request, action, keyId: lease.key_id, leaseToken, iat: exp - leaseSeconds, exp,
        credentialHash: createHash('sha256').update(bearer).digest('hex'),
      })
      const signingInput = header + '.' + encode(body)
      const signature = sign(null, Buffer.from(signingInput), key).toString('base64url')
      return browserLeaseResponse.parse({ grant: signingInput + '.' + signature })
    },
  }
}
