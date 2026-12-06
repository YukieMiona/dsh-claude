import { createPublicKey, verify } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { encryptPayload, newVapidKeys, VAPID_SUBJECT, vapidAuthorization } from '../src/notices/web-push.ts'

// RFC 8291 Appendix A.
const RFC = {
  plain: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  message: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
}

describe('web push crypto', () => {
  it('reproduces the RFC 8291 aes128gcm test vector', () => {
    const out = encryptPayload(
      Buffer.from(RFC.plain),
      RFC.uaPublic,
      RFC.auth,
      Buffer.from(RFC.asPrivate, 'base64url'),
      Buffer.from(RFC.salt, 'base64url'),
    )
    expect(out.toString('base64url')).toBe(RFC.message)
  })

  it('uses a fresh key and salt for every real send', () => {
    const a = encryptPayload(Buffer.from('x'), RFC.uaPublic, RFC.auth)
    const b = encryptPayload(Buffer.from('x'), RFC.uaPublic, RFC.auth)
    expect(a.subarray(0, 16).equals(b.subarray(0, 16))).toBe(false)
    expect(a.subarray(21, 86).equals(b.subarray(21, 86))).toBe(false)
  })

  it('signs a VAPID ES256 token for the endpoint origin that the public key verifies', () => {
    const keys = newVapidKeys()
    const now = 1_800_000_000_000
    const header = vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc?x=1', keys, now)
    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)
    expect(match).not.toBeNull()
    const [, head, claims, signature, k] = match!
    expect(k).toBe(keys.publicKey)
    expect(JSON.parse(Buffer.from(head!, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'ES256' })
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: now / 1000 + 12 * 3600,
      sub: VAPID_SUBJECT,
    })
    expect(VAPID_SUBJECT.startsWith('https://')).toBe(true)
    const point = Buffer.from(keys.publicKey, 'base64url')
    expect(point.length).toBe(65)
    const publicKey = createPublicKey({
      key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') },
      format: 'jwk',
    })
    const sig = Buffer.from(signature!, 'base64url')
    expect(sig.length).toBe(64)
    expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig)).toBe(true)
  })
})
