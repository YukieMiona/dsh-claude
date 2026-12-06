// Ported from oh-my-claude 1.7.2 (MIT, copyright 2026 lcestou).
/** Web Push with node:crypto alone: the VAPID key pair, the ES256 token a
 *  push service checks (RFC 8292), and the aes128gcm body a browser decrypts
 *  (RFC 8291 over RFC 8188). One ECDH, three HKDF reads and one AES-GCM call
 *  do not justify an npm dependency. */
import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  type JsonWebKey,
  randomBytes,
  sign,
} from 'node:crypto'

/** `publicKey` is the 65-byte uncompressed P-256 point, base64url: the form
 *  `pushManager.subscribe` takes as `applicationServerKey`. The private JWK
 *  never leaves the box. */
export interface VapidKeys {
  readonly publicKey: string
  readonly privateJwk: JsonWebKey
}

/** Push services ask for a contact as `mailto:` or `https:`, and Apple refuses
 *  anything else. A reserved name identifies nobody on this box. */
export const VAPID_SUBJECT = 'https://dsh.invalid'

/** Services cap a token at 24 hours; half leaves room for clock skew. */
const VAPID_TTL_S = 12 * 3600

/** A fresh P-256 pair. Made once per box: a new pair orphans every
 *  subscription made with the old public key. */
export function newVapidKeys(): VapidKeys {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const pub = publicKey.export({ format: 'jwk' })
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(String(pub.x), 'base64url'),
    Buffer.from(String(pub.y), 'base64url'),
  ])
  return { publicKey: point.toString('base64url'), privateJwk: privateKey.export({ format: 'jwk' }) }
}

const jwtPart = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')

/** The `Authorization` header for one push to `endpoint`. The JWT's audience
 *  is the endpoint's origin; the signature is raw r||s (JWS), not node's DER.
 *  Throws when `endpoint` is not a URL. */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, now = Date.now(), subject = VAPID_SUBJECT): string {
  const head = jwtPart({ typ: 'JWT', alg: 'ES256' })
  const claims = jwtPart({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + VAPID_TTL_S, sub: subject })
  const key = createPrivateKey({ key: keys.privateJwk, format: 'jwk' })
  const signature = sign('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' })
  return `vapid t=${head}.${claims}.${signature.toString('base64url')}, k=${keys.publicKey}`
}

/** Record size written in the header; one record holds the whole payload. */
const RECORD_SIZE = 4096

/**
 * Encrypt `plain` for one subscription as a single aes128gcm record
 * (RFC 8291 section 3.4). `p256dh` and `auth` are the subscription's keys,
 * base64url. `sender` and `salt` exist for the RFC test vector; a real send
 * leaves both out so each message gets a fresh key and salt.
 */
export function encryptPayload(plain: Buffer, p256dh: string, auth: string, sender?: Buffer, salt: Buffer = randomBytes(16)): Buffer {
  const uaPublic = Buffer.from(p256dh, 'base64url')
  const ecdh = createECDH('prime256v1')
  if (sender === undefined) ecdh.generateKeys()
  else ecdh.setPrivateKey(sender)
  const asPublic = ecdh.getPublicKey()
  const secret = ecdh.computeSecret(uaPublic)
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic])
  const ikm = Buffer.from(hkdfSync('sha256', secret, Buffer.from(auth, 'base64url'), keyInfo, 32))
  const derive = (info: string, length: number): Buffer =>
    Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from(`Content-Encoding: ${info}\0`), length))
  const cipher = createCipheriv('aes-128-gcm', derive('aes128gcm', 16), derive('nonce', 12))
  // 0x02 is the padding delimiter of the last (and only) record.
  const body = Buffer.concat([cipher.update(Buffer.concat([plain, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()])
  const rs = Buffer.alloc(4)
  rs.writeUInt32BE(RECORD_SIZE)
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body])
}
