# Ella Companion QR Pairing Protocol v1

## Connection modes
- Local mode: phone and laptop use the same Wi-Fi. Since the companion is hosted over HTTPS, browsers may block plain ws:// connections as mixed content. Use a trusted TLS endpoint or VPN hostname.
- Remote mode: Ella Desktop opens an outbound authenticated connection to a private VPN or TLS relay; the phone connects over wss://. Prefer a private VPN. A relay should forward traffic without persisting message bodies.
- Never silently downgrade to plaintext WebSockets.

## QR payload
Generate a QR containing JSON with this shape:
{
  "v": 1,
  "endpoint": "wss://device-or-relay.example/ella",
  "token": "random-single-use-secret",
  "expiresAt": 1790000000000,
  "sessionId": "opaque-session-id"
}

Use at least 256 bits of cryptographically secure randomness. Expire QR codes in 60–120 seconds and invalidate after successful pairing. Require explicit approval on Ella Desktop before issuing a durable device credential. Never encode master API keys, passwords, private keys, or arbitrary command permissions. Rate-limit failed attempts and reject replayed or expired codes.

## WebSocket messages
First client message:
{"type":"auth","token":"<single-use-token-or-device-credential>","client":"ella-companion-web","version":1}

Success:
{"type":"auth:ok","deviceId":"<id>","capabilities":["chat","status"]}

Rejected:
{"type":"auth:error","message":"Pairing expired or approval required"}

Chat request and response:
{"type":"chat:message","id":"<request-id>","text":"Hello Ella"}
{"type":"chat:response","id":"<request-id>","text":"Hello. How can I help?"}

Status:
{"type":"status:request","id":"<request-id>"}
{"type":"status","id":"<request-id>","status":"ready"}

## Security boundary
- TLS only. Validate origin, message schema, payload size, authorization, and request rate.
- Initially allow typed chat and status capabilities only. Do not expose arbitrary shell execution or unrestricted IPC.
- Keep models, chat history, files, and private data on the laptop.
- Relay routes bytes only and must not log message bodies or pairing secrets.
- Support device revocation, session expiry, and explicit desktop approval.
- Browser QR scanning requires HTTPS and camera permission. If BarcodeDetector is unavailable, companion offers manual QR JSON paste.

## Implementation status
The web companion now has a QR camera scanner (where BarcodeDetector is supported), QR JSON validation, expiry checks, and automatic handoff to its existing WebSocket authentication form. The desktop pairing service and remote relay must still implement this contract before end-to-end pairing is functional.
