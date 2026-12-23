# Ella Desktop Bridge starter

This is an integration starter for the existing Ella Desktop Electron application. It is deliberately separate from the static Vercel companion because a browser page cannot host a service that runs on your laptop.

## Install in the Ella Desktop project

```bash
npm install ws qrcode
```

Copy `bridge.js` into the desktop application's main-process code and attach it to an HTTPS server whose TLS certificate is trusted by the phone. Example:

```js
const https = require('node:https');
const fs = require('node:fs');
const { createEllaBridge } = require('./bridge');

const tlsServer = https.createServer({
  key: fs.readFileSync(process.env.ELLA_TLS_KEY),
  cert: fs.readFileSync(process.env.ELLA_TLS_CERT)
});

const bridge = createEllaBridge({
  server: tlsServer,
  endpoint: 'wss://your-trusted-hostname/ella',
  onChat: (text, context) => ellaAssistant.handleMessage(text, context),
  getStatus: () => ({ state: 'ready' }),
  approveDevice: async device => showPairingApprovalDialog(device)
});

tlsServer.listen(8765);
const qrDataUrl = await bridge.issuePairingCode();
// Display qrDataUrl in an Electron pairing window.
```

Adapt `ellaAssistant.handleMessage`, `showPairingApprovalDialog`, and the TLS setup to the existing Ella Desktop APIs. Do not copy these placeholder names literally unless those functions exist.

## Required production hardening before release

- Keep the HTTPS server bound to the intended interface and protected by a trusted TLS certificate.
- For remote access, prefer a private VPN hostname with TLS. If using a relay, implement authenticated outbound tunnels and end-to-end message encryption; do not persist prompts or responses.
- Persist approved device credentials securely using the OS keychain, hash credentials at rest, and implement real per-device session revocation. The starter intentionally uses in-memory pairing state and is not a production credential store.
- Add origin allowlisting, rate limiting, audit events without secrets, and strict input/output validation.
- Bind socket sessions to device IDs for precise revocation. The starter exposes a minimal example only.
- Wire onChat to the existing local Ella conversation service. Do not expose shell execution, arbitrary file access, or unrestricted Electron IPC.
- Test local and remote connectivity on the actual phone and laptop before relying on it.

## Current scope

The companion scans/parses the v1 QR payload and sends the documented auth/chat/status messages. This starter supplies the matching desktop-side WebSocket protocol and one-time QR issuance. It does not modify the existing Ella Desktop project automatically because that source repository and its Electron integration points are not part of this companion repository.
