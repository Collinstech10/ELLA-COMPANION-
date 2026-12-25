(() => {
  const $ = (id) => document.getElementById(id);
  const status = $('status'), statusText = $('statusText'), endpoint = $('endpoint'), token = $('token');
  const messages = $('messages'), input = $('messageInput'), send = $('sendBtn'), subtitle = $('chatSubtitle');
  let socket = null, recognition = null, requestId = 0, online = false, pairing = null, pendingPairRequestId = null;
  const saved = (() => { try { return JSON.parse(localStorage.getItem('ella-companion-settings') || '{}'); } catch { return {}; } })();
  endpoint.value = saved.endpoint || '';
  token.value = saved.credential || saved.token || '';
  let savedDeviceId = saved.deviceId || '';

  function navigate(page) {
    const valid = ['home', 'chat', 'connection', 'camera', 'settings'].includes(page) ? page : 'home';
    document.querySelectorAll('.page').forEach(node => node.classList.toggle('active', node.id === valid + 'Page'));
    document.querySelectorAll('.nav-btn').forEach(node => node.classList.toggle('active', node.dataset.page === valid));
    if (valid === 'settings') $('settingsConnection').textContent = online ? 'Connected to your Ella Desktop.' : 'No desktop connected.';
    window.scrollTo({top: 0, behavior: 'smooth'});
  }
  document.querySelectorAll('[data-page]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.page)));
  document.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.go)));

  function setStatus(value, isOnline = false) {
    online = isOnline;
    statusText.textContent = value;
    status.classList.toggle('online', isOnline);
    subtitle.textContent = isOnline ? 'Connected to your desktop' : value;
    input.disabled = !isOnline;
    send.disabled = !isOnline;
    input.placeholder = isOnline ? 'Message Ella…' : 'Connect to Ella to start chatting…';
    $('homeStatusText').textContent = isOnline ? 'Your PC is connected' : 'Check your PC connection';
    $('settingsConnection').textContent = isOnline ? 'Connected to your Ella Desktop.' : 'No desktop connected.';
    if (typeof laptopCameraActive !== 'undefined') setCameraStatus(isOnline ? (laptopCameraActive ? 'Laptop camera is active.' : 'Camera is off.') : 'Connect to Ella Desktop first.', laptopCameraActive);
  }
  function addMessage(text, kind = 'ella') {
    const empty = messages.querySelector('.empty'); if (empty) empty.remove();
    const node = document.createElement('div');
    node.className = 'bubble ' + kind;
    node.textContent = String(text ?? '');
    messages.appendChild(node); messages.scrollTop = messages.scrollHeight;
    return node;
  }
  function transmit(payload) {
    if (!socket || socket.readyState !== WebSocket.OPEN) { addMessage('Not connected to Ella Desktop.', 'system'); return false; }
    socket.send(JSON.stringify(payload)); return true;
  }
  function disconnect() {
    // Stop a remote webcam session before closing the authenticated socket.
    if (socket && socket.readyState === WebSocket.OPEN && (laptopCameraActive || laptopCameraStarting)) {
      try { socket.send(JSON.stringify({ v: 1, type: 'event', event: 'STOP_CAMERA_STREAM', payload: {} })); } catch {}
    }
    resetLaptopCameraUi('Camera is off.');
    pairing = null;
    pendingPairRequestId = null;
    if (socket) { const old = socket; socket = null; old.close(1000, 'User disconnected'); }
    setStatus('Not connected');
  }
  function forgetSaved() {
    disconnect(); localStorage.removeItem('ella-companion-settings');
    endpoint.value = ''; token.value = ''; savedDeviceId = '';
    addMessage('Saved connection details removed from this browser.', 'system');
  }
  function deviceName() {
    const ua = navigator.userAgent || '';
    const platform = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone' : /Windows/i.test(ua) ? 'Windows' : 'Mobile';
    return 'Ella Companion · ' + platform;
  }
  function newRequestId() { return crypto.randomUUID(); }
  function authenticate(ws, deviceId, credential) {
    if (!deviceId || !credential) { setStatus('Pair this phone first'); addMessage('This browser has no saved device ID and credential. Scan a fresh QR code from Ella Desktop to pair it.', 'system'); return; }
    ws.send(JSON.stringify({ v: 1, type: 'auth', requestId: newRequestId(), deviceId, credential, capabilities: { actions: [], callTypes: [] } }));
  }
  function handleMessage(ws, data) {
    if (socket !== ws) return;
    if (data.type === 'pair:pending') {
      setStatus('Waiting for desktop approval');
      addMessage('Pairing request sent. Approve this phone in Ella Desktop.', 'system');
      return;
    }
    if (data.type === 'pair:rejected') {
      pairing = null; setStatus('Pairing rejected');
      addMessage(data.message || 'Ella Desktop rejected this pairing request.', 'system');
      return;
    }
    if (data.type === 'pair:approve') {
      if (pendingPairRequestId && data.requestId !== pendingPairRequestId) return;
      const credential = data.credential;
      const deviceId = data.deviceId;
      if (!credential || !deviceId) { setStatus('Pairing response incomplete'); addMessage('Desktop approval did not include the device ID and credential.', 'system'); return; }
      token.value = credential; savedDeviceId = deviceId; pairing = null; pendingPairRequestId = null;
      addMessage('Phone approved. Authenticating this device…', 'system');
      authenticate(ws, deviceId, credential);
      return;
    }
    if (data.type === 'auth:ok' || data.type === 'authenticated') {
      const credential = token.value.trim();
      const deviceId = data.deviceId || savedDeviceId;
      if (!deviceId || !credential) { setStatus('Authentication incomplete'); addMessage('Desktop authenticated without returning reusable device credentials.', 'system'); return; }
      savedDeviceId = deviceId;
      localStorage.setItem('ella-companion-settings', JSON.stringify({ endpoint: endpoint.value.trim(), deviceId, credential }));
      token.value = credential;
      setStatus('Connected', true);
      addMessage('Connected. I’m here—what shall we work on?', 'ella');
      navigate('chat');
      return;
    }
    if (data.type === 'auth:error' || data.type === 'error') {
      addMessage(data.message || 'The desktop bridge rejected this connection.', 'system');
      setStatus('Authentication failed');
      return;
    }

    const cameraPayload = data.payload || data.data || data;
    if (data.type === 'camera:started' || data.type === 'CAMERA_STARTED') {
      laptopCameraStarting = false;
      laptopCameraActive = true;
      setCameraStatus('Laptop webcam is active. Waiting for video frames…', true);
      return;
    }
    if (data.type === 'camera:frame' || data.type === 'CAMERA_FRAME') {
      const frame = cameraPayload.dataUrl || cameraPayload.jpegBase64 || cameraPayload.frame || cameraPayload.base64;
      if (typeof frame === 'string' && frame.length) {
        $('laptopCameraImage').src = frame.startsWith('data:') ? frame : 'data:' + (cameraPayload.mimeType || 'image/jpeg') + ';base64,' + frame;
        $('laptopCameraImage').hidden = false;
        $('cameraPlaceholder').hidden = true;
        laptopCameraStarting = false;
        laptopCameraActive = true;
        setCameraStatus('Receiving live video from Ella Desktop.', true);
      }
      return;
    }
    if (data.type === 'camera:stopped' || data.type === 'CAMERA_STOPPED') {
      resetLaptopCameraUi('Camera feed stopped by Ella Desktop.');
      $('cameraPlaceholder').textContent = 'Camera feed stopped by Ella Desktop.';
      return;
    }
    if (data.type === 'camera:error' || data.type === 'CAMERA_ERROR') {
      laptopCameraActive = false;
      laptopCameraStarting = false;
      $('laptopCameraImage').hidden = true;
      $('cameraPlaceholder').hidden = false;
      $('cameraPlaceholder').textContent = cameraPayload.message || cameraPayload.error || 'Ella Desktop could not access the webcam.';
      setCameraStatus(cameraPayload.message || cameraPayload.error || 'Camera access failed.', false);
      return;
    }
    if (data.type === 'chat:chunk') {
      const id = String(data.id || 'stream');
      let bubble = messages.querySelector('[data-stream-id="' + CSS.escape(id) + '"]');
      if (!bubble) { bubble = addMessage('', 'ella'); bubble.dataset.streamId = id; }
      bubble.textContent += String(data.text || data.chunk || '');
      messages.scrollTop = messages.scrollHeight;
      if (data.done) delete bubble.dataset.streamId;
      return;
    }
    if (data.type === 'chat:complete') {
      if (data.text) addMessage(data.text, 'ella');
      return;
    }
    if (data.type === 'status:update' || data.type === 'status') {
      const state = data.status?.state || data.status || data.message || 'Received';
      addMessage('Desktop status: ' + (typeof state === 'string' ? state : JSON.stringify(state)), 'system');
      return;
    }
    if (data.type === 'chat:response' || data.type === 'message' || data.type === 'assistant') {
      addMessage(data.text || data.message || '', 'ella');
      return;
    }
    if (data.type === 'connection:close') {
      addMessage(data.message || 'Ella Desktop closed this connection.', 'system');
      disconnect();
      return;
    }
    if (data.type === 'pong' || data.type === 'ping') return;
    if (data.message || data.text) addMessage(data.text || data.message, 'ella');
  }

  $('connectForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const url = endpoint.value.trim(), secret = token.value.trim();
    if (!/^wss:\/\//i.test(url)) { addMessage('For safety, use a secure wss:// bridge address.', 'system'); return; }
    if (!window.ellaPairing && (!secret || !savedDeviceId)) { addMessage('To connect this phone for the first time, scan a fresh pairing QR code from Ella Desktop. Reconnection requires the saved device ID and credential.', 'system'); return; }
    disconnect();
    try {
      const ws = new WebSocket(url); socket = ws;
      setStatus('Connecting…');
      ws.addEventListener('open', () => {
        if (socket !== ws) return;
        if (window.ellaPairing?.pairingToken) {
          pairing = window.ellaPairing;
          pendingPairRequestId = newRequestId();
          ws.send(JSON.stringify({ v: 1, type: 'pair', requestId: pendingPairRequestId, token: pairing.pairingToken, deviceName: deviceName() }));
          window.ellaPairing = null;
          token.value = '';
        } else {
          authenticate(ws, savedDeviceId, secret);
        }
      });
      ws.addEventListener('message', (event) => {
        if (socket !== ws) return;
        let data; try { data = JSON.parse(event.data); } catch { addMessage('Received an unreadable response from the desktop bridge.', 'system'); return; }
        handleMessage(ws, data);
      });
      ws.addEventListener('close', () => {
        if (socket === ws) {
          socket = null;
          pairing = null;
          resetLaptopCameraUi('Desktop connection lost. Camera is off.');
          setStatus('Disconnected');
        }
      });
      ws.addEventListener('error', () => { if (socket === ws) { setStatus('Connection error'); addMessage('Could not reach the desktop bridge. Check that Ella Desktop bridge is running and its trusted TLS address is correct.', 'system'); } });
    } catch (error) { setStatus('Connection failed'); addMessage(error.message, 'system'); }
  });


  let laptopCameraActive = false;
  let laptopCameraStarting = false;

  function setCameraStatus(message) {
    $('cameraStatus').textContent = message;
    $('startLaptopCamera').disabled = !online || laptopCameraActive || laptopCameraStarting;
    $('stopLaptopCamera').disabled = !online || (!laptopCameraActive && !laptopCameraStarting);
  }

  function resetLaptopCameraUi(message = 'Camera is off.') {
    laptopCameraActive = false;
    laptopCameraStarting = false;
    $('laptopCameraImage').hidden = true;
    $('laptopCameraImage').removeAttribute('src');
    $('cameraPlaceholder').hidden = false;
    $('cameraPlaceholder').textContent = message;
    setCameraStatus(message);
  }

  function stopLaptopCamera(sendStop = true) {
    if (sendStop && online) transmit({ v: 1, type: 'event', event: 'STOP_CAMERA_STREAM', payload: {} });
    resetLaptopCameraUi('Camera is off.');
  }

  $('startLaptopCamera').addEventListener('click', () => {
    if (!online) { setCameraStatus('Connect to Ella Desktop first.'); return; }
    $('cameraPlaceholder').hidden = false;
    $('cameraPlaceholder').textContent = 'Waiting for Ella Desktop to activate the webcam…';
    laptopCameraStarting = true;
    setCameraStatus('Camera start requested. Approve camera access on your laptop if prompted.');
    const sent = transmit({ v: 1, type: 'event', event: 'START_CAMERA_STREAM', payload: {} });
    if (!sent) resetLaptopCameraUi('Could not send camera request. Reconnect to Ella Desktop.');
  });

  $('stopLaptopCamera').addEventListener('click', () => stopLaptopCamera(true));
  $('disconnectBtn').addEventListener('click', disconnect);
  $('forgetBtn').addEventListener('click', forgetSaved);
  $('settingsForget').addEventListener('click', forgetSaved);
  $('homeStatus').addEventListener('click', () => {
    if (online) transmit({ v: 1, type: 'status:get', requestId: newRequestId() });
    else navigate('connection');
  });
  window.onEllaContactPicked = (result) => {
    if (!result || result.cancelled) { addMessage('Contact selection cancelled.', 'system'); return; }
    if (result.error) { addMessage(result.error, 'system'); return; }
    const card = document.createElement('div');
    card.className = 'bubble ella';
    const label = document.createElement('div');
    label.textContent = 'Contact found: ' + result.name + ' · ' + result.number;
    const call = document.createElement('button');
    call.type = 'button';
    call.className = 'btn primary';
    call.style.marginTop = '9px';
    call.textContent = 'Review and call';
    call.addEventListener('click', () => {
      if (window.confirm('Open your phone dialer for ' + result.name + ' (' + result.number + ')?')) {
        window.EllaPhone.dial(result.number);
      }
    });
    card.append(label, call);
    messages.appendChild(card);
    messages.scrollTop = messages.scrollHeight;
  };

  function tryNativeCallRequest(text) {
    if (!window.EllaPhone || typeof window.EllaPhone.chooseContact !== 'function') return false;
    const match = text.match(/^\s*(?:ella[, ]+)?(?:please\s+)?(?:call|phone|ring|dial)\s+(.+?)\s*[.!?]*\s*$/i);
    if (!match) return false;
    const contactName = match[1].replace(/^(?:my contact named|the contact|my)\s+/i, '').trim();
    if (!contactName) return false;
    addMessage(text, 'me');
    addMessage('Looking for ' + contactName + ' in your phone contacts…', 'system');
    window.EllaPhone.chooseContact(contactName, 'onEllaContactPicked');
    return true;
  }

  $('chatForm').addEventListener('submit', (event) => {
    event.preventDefault(); const text = input.value.trim(); if (!text) return;
    if (tryNativeCallRequest(text)) { input.value = ''; return; }
    const id = 'web-' + (++requestId) + '-' + Date.now();
    if (transmit({ v: 1, type: 'chat:send', requestId: newRequestId(), text })) { addMessage(text, 'me'); input.value = ''; }
  });
  $('clearBtn').addEventListener('click', () => { messages.innerHTML = '<div class="empty">Conversation cleared on this screen. Your desktop history is unchanged.</div>'; });
  // Keep voice input in an explicit state so browsers/WebViews that end
  // SpeechRecognition after silence can recover without toggling the mic.
  let voiceActive = false;
  let voiceRestartTimer = null;
  let voiceRestartAttempts = 0;
  let voiceFatalError = false;
  const voiceButton = $('voiceBtn');

  function setVoiceButton(label, disabled = false) {
    voiceButton.textContent = label;
    voiceButton.disabled = disabled;
    voiceButton.setAttribute('aria-pressed', voiceActive ? 'true' : 'false');
  }

  function clearVoiceRestart() {
    if (voiceRestartTimer) {
      clearTimeout(voiceRestartTimer);
      voiceRestartTimer = null;
    }
  }

  function stopVoiceInput(message = '') {
    voiceActive = false;
    voiceFatalError = false;
    clearVoiceRestart();
    const current = recognition;
    recognition = null;
    if (current) {
      current.onend = null;
      try { current.stop(); } catch {}
      try { current.abort(); } catch {}
    }
    setVoiceButton('🎙 Voice');
    if (message) addMessage(message, 'system');
  }

  function scheduleVoiceRestart(delay = 350) {
    if (!voiceActive || voiceFatalError || voiceRestartTimer) return;
    voiceRestartTimer = setTimeout(() => {
      voiceRestartTimer = null;
      startRecognitionSession();
    }, delay);
  }

  function startRecognitionSession() {
    if (!voiceActive || !navigator.onLine) {
      if (!navigator.onLine) setVoiceButton('Waiting for internet…');
      return;
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      stopVoiceInput('Voice input is not supported by this browser. You can still type to Ella.');
      return;
    }

    const instance = new SpeechRecognition();
    recognition = instance;
    instance.lang = 'en-US';
    instance.continuous = true;
    instance.interimResults = true;
    instance.maxAlternatives = 1;

    instance.onstart = () => {
      if (recognition !== instance || !voiceActive) return;
      voiceRestartAttempts = 0;
      setVoiceButton('Listening… tap to stop');
    };

    instance.onresult = (event) => {
      if (recognition !== instance || !voiceActive) return;
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (result.isFinal && result[0]?.transcript) finalText += result[0].transcript;
      }
      const spoken = finalText.trim();
      if (!spoken) return;
      input.value = [input.value.trim(), spoken].filter(Boolean).join(' ').slice(0, 4000);
      if (!input.disabled) $('chatForm').requestSubmit();
    };

    instance.onerror = (event) => {
      if (recognition !== instance || !voiceActive) return;
      const code = event.error || 'unknown';
      if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'language-not-supported') {
        voiceFatalError = true;
        stopVoiceInput('Microphone access was denied or speech recognition is unavailable. Allow microphone access for this site, then tap Voice again.');
        return;
      }
      if (code === 'audio-capture') {
        addMessage('The microphone became unavailable. Ella is retrying voice input; if it continues, check that no other app is using the microphone.', 'system');
      } else if (code === 'network') {
        addMessage('Speech service connection interrupted. Retrying voice input…', 'system');
      } else if (code !== 'no-speech' && code !== 'aborted') {
        addMessage('Voice input encountered an issue (' + code + '). Retrying…', 'system');
      }
    };

    instance.onend = () => {
      if (recognition !== instance) return;
      recognition = null;
      if (!voiceActive || voiceFatalError) {
        setVoiceButton('🎙 Voice');
        return;
      }
      voiceRestartAttempts += 1;
      setVoiceButton('Reconnecting mic…');
      scheduleVoiceRestart(Math.min(250 * Math.max(1, voiceRestartAttempts), 1800));
    };

    try {
      instance.start();
      setVoiceButton('Starting microphone…');
    } catch (error) {
      if (recognition === instance) recognition = null;
      voiceRestartAttempts += 1;
      if (voiceRestartAttempts > 5) {
        stopVoiceInput('Could not restart the microphone. Check site microphone permission and try again.');
        return;
      }
      setVoiceButton('Reconnecting mic…');
      scheduleVoiceRestart(Math.min(300 * voiceRestartAttempts, 1800));
    }
  }

  voiceButton.addEventListener('click', () => {
    if (voiceActive) {
      stopVoiceInput('Voice input stopped.');
      return;
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      addMessage('Voice input is not supported by this browser. You can still type to Ella.', 'system');
      return;
    }
    if (!window.isSecureContext) {
      addMessage('Voice input requires a secure HTTPS connection.', 'system');
      return;
    }
    voiceActive = true;
    voiceRestartAttempts = 0;
    voiceFatalError = false;
    setVoiceButton('Starting microphone…');
    startRecognitionSession();
  });

  window.addEventListener('online', () => {
    if (voiceActive && !recognition) scheduleVoiceRestart(250);
  });
  window.addEventListener('offline', () => {
    if (voiceActive) setVoiceButton('Waiting for internet…');
  });
  document.addEventListener('visibilitychange', () => {
    if (!voiceActive) return;
    if (document.hidden) {
      clearVoiceRestart();
      const current = recognition;
      recognition = null;
      if (current) {
        current.onend = null;
        try { current.stop(); } catch {}
      }
      return;
    }
    if (!recognition) scheduleVoiceRestart(300);
  });
  window.addEventListener('beforeunload', () => {
    if (socket && socket.readyState === WebSocket.OPEN && (laptopCameraActive || laptopCameraStarting)) {
      try { socket.send(JSON.stringify({ v: 1, type: 'event', event: 'STOP_CAMERA_STREAM', payload: {} })); } catch {}
    }
    if (socket) socket.close();
  });
  setStatus('Not connected');
})();