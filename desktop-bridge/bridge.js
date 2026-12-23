'use strict';

// Ella Desktop bridge adapter. Attach this to an HTTPS server owned by Ella Desktop.
// Dependencies: npm install ws qrcode
const crypto = require('node:crypto');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');

function createEllaBridge({ server, endpoint, onChat, getStatus, approveDevice, onDeviceRevoked }) {
  if (!server) throw new Error('An HTTPS server is required; do not expose plaintext WebSockets.');
  if (!endpoint || !endpoint.startsWith('wss://')) throw new Error('endpoint must be a trusted wss:// URL.');
  if (typeof onChat !== 'function' || typeof getStatus !== 'function') throw new Error('onChat and getStatus handlers are required.');
  const wss = new WebSocketServer({ server, path: '/ella', maxPayload: 16 * 1024 });
  const pending = new Map();
  const devices = new Map();
  const sessions = new Set();

  function issuePairingCode() {
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + 90_000;
    const sessionId = crypto.randomUUID();
    pending.set(token, { expiresAt, sessionId });
    const payload = JSON.stringify({ v: 1, endpoint, token, expiresAt, sessionId });
    return QRCode.toDataURL(payload, { errorCorrectionLevel: 'M', margin: 2, width: 360 });
  }

  wss.on('connection', (socket, request) => {
    let deviceId = null;
    let authenticated = false;
    const authTimeout = setTimeout(() => { if (!authenticated) socket.close(4001, 'Authentication timeout'); }, 8000);
    socket.on('message', async raw => {
      let message;
      try { message = JSON.parse(raw.toString()); } catch { socket.close(4002, 'Invalid JSON'); return; }
      if (!authenticated) {
        if (message.type !== 'auth' || typeof message.token !== 'string') { socket.close(4003, 'Authentication required'); return; }
        const pair = pending.get(message.token);
        if (!pair || pair.expiresAt < Date.now()) { pending.delete(message.token); socket.send(JSON.stringify({ type: 'auth:error', message: 'Pairing expired. Generate a new QR code.' })); socket.close(4004, 'Pairing expired'); return; }
        pending.delete(message.token); // single-use even if approval is denied
        const candidate = { id: crypto.randomUUID(), client: String(message.client || 'unknown').slice(0, 80), pairedAt: Date.now() };
        let approved = false;
        try { approved = typeof approveDevice === 'function' ? await approveDevice(candidate) : false; } catch {}
        if (!approved) { socket.send(JSON.stringify({ type: 'auth:error', message: 'Device approval was denied or unavailable.' })); socket.close(4005, 'Approval required'); return; }
        deviceId = candidate.id; devices.set(deviceId, candidate); authenticated = true; clearTimeout(authTimeout); sessions.add(socket);
        socket.send(JSON.stringify({ type: 'auth:ok', deviceId, capabilities: ['chat', 'status'] }));
        return;
      }
      if (!message || typeof message.type !== 'string') return;
      if (message.type === 'chat:message') {
        if (typeof message.text !== 'string' || !message.text.trim() || message.text.length > 4000) return;
        try {
          const result = await onChat(message.text, { device: devices.get(deviceId), requestId: String(message.id || '').slice(0, 100) });
          if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'chat:response', id: message.id, text: String(result ?? '') }));
        } catch { if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'error', message: 'Ella could not complete that request.' })); }
      } else if (message.type === 'status:request') {
        try { const status = await getStatus(); if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'status', id: message.id, status })); } catch {}
      }
      // All other message types are intentionally ignored. No shell or arbitrary IPC.
    });
    socket.on('close', () => { clearTimeout(authTimeout); sessions.delete(socket); });
  });

  return {
    issuePairingCode,
    listDevices: () => [...devices.values()],
    revokeDevice(id) {
      devices.delete(id);
      for (const socket of sessions) {
        // Device-to-socket mapping is intentionally handled by the host app in production.
        if (onDeviceRevoked) onDeviceRevoked(id);
      }
    },
    close: () => new Promise(resolve => wss.close(resolve))
  };
}

module.exports = { createEllaBridge };
