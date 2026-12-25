[CmdletBinding()]
param(
  [ValidateRange(1,65535)]
  [int]$Port = 8765
)

$ErrorActionPreference = 'Stop'

$tailscale = Get-Command tailscale -ErrorAction SilentlyContinue
if (-not $tailscale) {
  throw 'Tailscale CLI was not found. Install Tailscale and sign this PC into your tailnet first.'
}

$listener = Test-NetConnection -ComputerName 127.0.0.1 -Port $Port -WarningAction SilentlyContinue
if (-not $listener.TcpTestSucceeded) {
  throw "Ella Desktop bridge is not listening on 127.0.0.1:$Port. Start the bridge first."
}

Write-Host "Configuring private Tailscale Serve -> http://127.0.0.1:$Port" -ForegroundColor Cyan
& $tailscale.Source serve --bg $Port
if ($LASTEXITCODE -ne 0) {
  throw 'Tailscale Serve configuration failed. Check that this PC is signed into the intended tailnet and HTTPS certificates are enabled.'
}

Write-Host "`nCurrent Serve configuration:" -ForegroundColor Green
& $tailscale.Source serve status

Write-Host "`nUse the HTTPS MagicDNS hostname shown above as the QR endpoint:" -ForegroundColor Cyan
Write-Host 'wss://<pc-magicdns-name>/ella'
Write-Host 'Keep the Android Tailscale app connected. Do not enable Funnel.'