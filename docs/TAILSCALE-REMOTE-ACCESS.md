# Ella remote access with Tailscale

## Goal
Connect Ella Companion to Ella Desktop across unrelated Wi-Fi/mobile networks without a public desktop port, Supabase, or moving private data off the PC.

## Architecture
- **Ella Desktop (Windows):** owns files, models, conversation history, and the local assistant runtime.
- **Desktop bridge:** listens on `127.0.0.1:8765` only. It must authenticate each paired device and expose only explicit capabilities.
- **Tailscale:** joins the PC and Android phone to the same tailnet.
- **Tailscale Serve:** terminates HTTPS for the PC's MagicDNS hostname and reverse-proxies to `http://127.0.0.1:8765`. WebSocket clients use `wss://<pc-magicdns-name>/ella`.
- **Ella Companion:** connects to that private WSS endpoint. The Android Tailscale client must be connected before Ella can reach the PC.
- **Vercel:** continues to host the Companion web assets and update metadata; it is not the transport path for PC commands.

No Supabase is required. Do not put file contents, chat history, model data, or secrets in a cloud database for this design.

## Setup
1. Install Tailscale on the Windows PC and Android phone.
2. Sign both devices into the same tailnet and approve them in the Tailscale admin console.
3. Enable MagicDNS and HTTPS certificates for the tailnet.
4. Start the Ella Desktop bridge on loopback only, for example `http://127.0.0.1:8765`.
5. Run `tailscale serve --bg 8765` in Windows Terminal. Port forwarding with Serve does not require an elevated terminal.
6. Run `tailscale serve status`. Tailscale prints a private HTTPS hostname such as `https://pc-name.tailnet-name.ts.net`.
7. Set the desktop QR payload endpoint to `wss://pc-name.tailnet-name.ts.net/ella`.
8. Connect Tailscale on Android, scan the desktop QR code, and approve the phone on the PC.

Tailscale Serve is private to the tailnet. Do **not** use `tailscale funnel`, router port forwarding, or a public reverse proxy for the desktop bridge.

## Windows helper
Run `scripts/enable-tailscale-serve.ps1` after the bridge is listening on port 8765. It verifies the local listener and configures Serve in background mode.

## Security requirements
- Bind the bridge to `127.0.0.1`, never `0.0.0.0` or a LAN interface.
- Keep Tailscale Serve in private Serve mode; never switch this port to Funnel.
- Keep pairing codes single-use, short-lived, and approved on the desktop.
- Persist device credentials in Windows Credential Manager/DPAPI (not in plaintext JSON); store only credential hashes on the desktop.
- Bind authenticated WebSocket sessions to device IDs; revocation must close that device's active sockets.
- Validate every message against a schema, cap payload size, rate-limit requests, and log metadata only (never message bodies or credentials).
- Keep commands allowlisted. Do not add arbitrary shell execution or unrestricted filesystem access.
- Require explicit desktop approval for sensitive operations such as camera, microphone, file transfer, and remote control.
- Tailscale membership is the network access boundary, not a substitute for Ella's per-device authentication.

## Important implementation boundary
The Companion repository contains a web client and a desktop-bridge starter, not the full Ella Desktop Electron source. The actual desktop app must integrate the bridge with its existing MobileCompanionProtocol and local assistant APIs. Do not replace those handlers with placeholder APIs or assume this repository alone completes end-to-end pairing.

Before release, verify:
- PC and phone on different networks (PC Wi-Fi, phone mobile data).
- WSS upgrade through Tailscale Serve.
- QR expiry, replay rejection, approval and revocation.
- PC sleep/wake and Tailscale reconnect behavior.
- No listener reachable from the public internet or ordinary LAN.