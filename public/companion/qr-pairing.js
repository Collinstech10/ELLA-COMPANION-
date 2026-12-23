(() => {
  const $ = id => document.getElementById(id);
  let stream = null, timer = null;
  function stop() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (stream) stream.getTracks().forEach(track => track.stop());
    stream = null;
    $('camera').srcObject = null;
    $('scanner').style.display = 'none';
  }
  function pair(raw) {
    let data;
    try { data = JSON.parse(raw); } catch { alert('This is not a valid Ella QR payload.'); return; }
    if (!data || data.v !== 1 || typeof data.endpoint !== 'string' || typeof data.token !== 'string') { alert('Unsupported Ella QR format.'); return; }
    if (!data.endpoint.startsWith('wss://')) { alert('Ella pairing requires a secure wss:// address.'); return; }
    if (data.expiresAt && Date.now() > Number(data.expiresAt)) { alert('This QR code has expired. Generate a new one on Ella Desktop.'); return; }
    $('endpoint').value = data.endpoint;
    $('token').value = data.token;
    stop();
    $('connectForm').requestSubmit();
  }
  $('pairCodeBtn').addEventListener('click', () => pair($('qrPayload').value.trim()));
  $('stopScan').addEventListener('click', stop);
  $('scanBtn').addEventListener('click', async () => {
    if (!('BarcodeDetector' in window)) { alert('Native QR scanning is unavailable in this browser. Paste the QR JSON payload instead.'); return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      const video = $('camera');
      video.srcObject = stream;
      await video.play();
      const detector = new BarcodeDetector({formats:['qr_code']});
      $('scanner').style.display = 'block';
      $('scannerNote').textContent = 'Camera active. Hold the QR code from Ella Desktop steady in view.';
      const scan = async () => {
        if (!stream) return;
        try {
          const codes = await detector.detect(video);
          if (codes.length) { pair(codes[0].rawValue); return; }
        } catch {}
        timer = setTimeout(scan, 250);
      };
      scan();
    } catch { alert('Camera permission was denied or the camera is unavailable. You can paste the QR payload instead.'); }
  });
  window.addEventListener('beforeunload', stop);
})();