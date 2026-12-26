(() => {
  const $ = (id) => document.getElementById(id);
  const status = $('status'), statusText = $('statusText'), endpoint = $('endpoint'), token = $('token');
  const messages = $('messages'), input = $('messageInput'), send = $('sendBtn'), subtitle = $('chatSubtitle');
  let socket = null, recognition = null, requestId = 0, online = false, pairing = null, pendingPairRequestId = null;
  let voiceReplies = localStorage.getItem('ella-voice-replies') !== 'false';
  let voiceActive = false, nativeVoicePending = false;
  const saved = (() => { try { return JSON.parse(localStorage.getItem('ella-companion-settings') || '{}'); } catch { return {}; } })();
  endpoint.value = saved.endpoint || '';
  token.value = saved.credential || saved.token || '';
  let savedDeviceId = saved.deviceId || '';

  function navigate(page) {
    const valid = ['home', 'chat', 'voice', 'connection', 'camera', 'settings'].includes(page) ? page : 'voice';
    document.querySelectorAll('.page').forEach(node => node.classList.toggle('active', node.id === valid + 'Page'));
    document.querySelectorAll('.nav-btn').forEach(node => node.classList.toggle('active', node.dataset.page === valid));
    if (valid === 'settings') $('settingsConnection').textContent = online ? 'Connected to your Ella Desktop.' : 'No desktop connected.';
    if (valid === 'voice') updateVoiceUi('Tap Ella to talk', 'idle');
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
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let userDisconnected = false;
  let connectionInProgress = false;
  const reconnectDelays = [1000, 2000, 4000, 8000, 15000, 30000];

  function clearReconnectTimer() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  }
  function canReconnect() {
    return !userDisconnected && navigator.onLine && !!endpoint.value.trim() &&
      /^wss:\/\//i.test(endpoint.value.trim()) && !!token.value.trim() && !!savedDeviceId;
  }
  function scheduleReconnect(reason = 'Connection lost') {
    if (!canReconnect() || reconnectTimer || connectionInProgress) return;
    const delay = reconnectDelays[Math.min(reconnectAttempts, reconnectDelays.length - 1)];
    reconnectAttempts += 1;
    setStatus(reason + ' · retrying in ' + Math.ceil(delay / 1000) + 's');
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (canReconnect()) openConnection();
    }, delay);
  }
  function disconnect() {
    userDisconnected = true;
    clearReconnectTimer();
    connectionInProgress = false;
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
      reconnectAttempts = 0;
      clearReconnectTimer();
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
      if (data.done) { delete bubble.dataset.streamId; updateVoiceUi('Ella replied. Tap whenever you want to talk again.', 'idle'); speakElla(bubble.textContent); }
      return;
    }
    if (data.type === 'chat:complete') {
      updateVoiceUi('Ella replied. Tap whenever you want to talk again.', 'idle');
      if (data.text) { addMessage(data.text, 'ella'); speakElla(data.text); }
      return;
    }
    if (data.type === 'status:update' || data.type === 'status') {
      const state = data.status?.state || data.status || data.message || 'Received';
      addMessage('Desktop status: ' + (typeof state === 'string' ? state : JSON.stringify(state)), 'system');
      return;
    }
    if (data.type === 'chat:response' || data.type === 'message' || data.type === 'assistant') {
      const reply = data.text || data.message || ''; updateVoiceUi('Ella replied. Tap whenever you want to talk again.', 'idle'); addMessage(reply, 'ella'); speakElla(reply);
      return;
    }
    if (data.type === 'connection:close') {
      addMessage(data.message || 'Ella Desktop closed this connection. Reconnecting…', 'system');
      // Treat a remote close as a transport loss, not a user-requested disconnect.
      // The close handler below will preserve credentials and schedule a retry.
      if (socket === ws) {
        try { ws.close(4000, 'Desktop requested reconnect'); } catch {
          socket = null;
          connectionInProgress = false;
          scheduleReconnect('Desktop connection closed');
        }
      }
      return;
    }
    if (data.type === 'pong' || data.type === 'ping') return;
    if (data.message || data.text) { const reply = data.text || data.message; updateVoiceUi('Ella replied. Tap whenever you want to talk again.', 'idle'); addMessage(reply, 'ella'); speakElla(reply); }
  }

  function openConnection() {
    const url = endpoint.value.trim(), secret = token.value.trim();
    if (!/^wss:\/\//i.test(url)) { setStatus('Enter a secure bridge address'); return; }
    if (!window.ellaPairing && (!secret || !savedDeviceId)) { setStatus('Pair this phone first'); return; }
    if (connectionInProgress || (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING))) return;
    clearReconnectTimer();
    connectionInProgress = true;
    try {
      const ws = new WebSocket(url); socket = ws;
      setStatus('Connecting…');
      ws.addEventListener('open', () => {
        if (socket !== ws) return;
        connectionInProgress = false;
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
          connectionInProgress = false;
          pairing = null;
          resetLaptopCameraUi('Desktop connection lost. Camera is off.');
          if (canReconnect()) scheduleReconnect('Connection lost');
          else setStatus('Disconnected');
        }
      });
      ws.addEventListener('error', () => {
        if (socket === ws) {
          connectionInProgress = false;
          setStatus('Connection error');
          addMessage('Connection interrupted. Ella will retry automatically when the bridge is reachable.', 'system');
        }
      });
    } catch (error) {
      connectionInProgress = false;
      setStatus('Connection failed');
      addMessage(error.message, 'system');
      scheduleReconnect('Connection failed');
    }
  }

  $('connectForm').addEventListener('submit', (event) => {
    event.preventDefault();
    userDisconnected = false;
    reconnectAttempts = 0;
    clearReconnectTimer();
    if (!/^wss:\/\//i.test(endpoint.value.trim())) { addMessage('For safety, use a secure wss:// bridge address.', 'system'); return; }
    if (!window.ellaPairing && (!token.value.trim() || !savedDeviceId)) { addMessage('To connect this phone for the first time, scan a fresh pairing QR code from Ella Desktop.', 'system'); return; }
    openConnection();
  });

  window.addEventListener('online', () => {
    if (canReconnect() && (!socket || socket.readyState === WebSocket.CLOSED)) {
      reconnectAttempts = 0;
      scheduleReconnect('Network restored');
    }
  });
  window.addEventListener('offline', () => {
    if (socket && socket.readyState === WebSocket.OPEN) {
      setStatus('Phone is offline · waiting for network');
    }
  });
  let hiddenAt = 0;
  function refreshConnectionAfterResume(reason) {
    if (!canReconnect()) return;
    reconnectAttempts = 0;
    clearReconnectTimer();
    // Android may suspend networking while the app is backgrounded. A socket can
    // still report OPEN after resume even though its underlying route is stale.
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      const stale = socket;
      socket = null;
      connectionInProgress = false;
      try { stale.close(4001, 'Companion resumed; refreshing connection'); } catch {}
    }
    scheduleReconnect(reason);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      return;
    }
    if (document.visibilityState === 'visible' && hiddenAt && Date.now() - hiddenAt > 8000) {
      hiddenAt = 0;
      refreshConnectionAfterResume('Restoring desktop connection');
    }
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) refreshConnectionAfterResume('Restoring desktop connection');
  });
  window.addEventListener('focus', () => {
    if (canReconnect() && (!socket || socket.readyState === WebSocket.CLOSED)) {
      scheduleReconnect('Checking desktop connection');
    }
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
    if (!result || result.cancelled) { updateVoiceUi('Call cancelled. Tap Ella to talk again.', 'idle'); addMessage('Contact selection cancelled.', 'system'); return; }
    if (result.error) { updateVoiceUi(result.error, 'idle'); addMessage(result.error, 'system'); return; }
    const card = document.createElement('div');
    card.className = 'bubble ella';
    const label = document.createElement('div');
    label.textContent = 'Ella found ' + result.name + ' · ' + result.number;
    card.append(label);
    messages.appendChild(card);
    messages.scrollTop = messages.scrollHeight;
    updateVoiceUi('Contact found: ' + result.name, 'idle');
    if (window.confirm('Call ' + result.name + ' now? Your phone dialer will open with the number ready.')) {
      window.EllaPhone.dial(result.number);
      addMessage('Opening your phone dialer for ' + result.name + '…', 'system');
    } else {
      addMessage('Call cancelled.', 'system');
    }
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

  function sendChatText(text, fromVoice = false) {
    const clean = String(text || '').trim();
    if (!clean) return false;
    if (tryNativeCallRequest(clean)) { if (fromVoice) $('voiceTranscript').textContent = '“' + clean + '”'; return true; }
    if (transmit({ v: 1, type: 'chat:send', requestId: newRequestId(), text: clean })) {
      addMessage(clean, 'me');
      if (fromVoice) {
        $('voiceTranscript').textContent = '“' + clean + '”';
        updateVoiceUi('Ella is thinking…', 'thinking');
      }
      return true;
    }
    return false;
  }
  $('chatForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (sendChatText(text, false)) input.value = '';
  });
  $('clearBtn').addEventListener('click', () => { messages.innerHTML = '<div class="empty">Conversation cleared on this screen. Your desktop history is unchanged.</div>'; });
  function updateVoiceUi(label, state = 'idle') {
    const page = $('voicePage');
    if (!page) return;
    page.classList.toggle('listening', state === 'listening');
    page.classList.toggle('speaking', state === 'speaking');
    $('voiceState').textContent = label;
    $('voiceStartBtn').textContent = state === 'listening' ? 'Stop listening' : state === 'thinking' ? 'Ella is thinking…' : 'Talk to Ella';
    $('voiceOrb').setAttribute('aria-label', state === 'listening' ? 'Stop listening' : 'Start talking to Ella');
  }
  function speakElla(text) {
    if (!voiceReplies || !('speechSynthesis' in window) || !String(text || '').trim()) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(String(text).trim());
    utterance.lang = 'en-US';
    utterance.rate = 1;
    utterance.pitch = 1.02;
    utterance.onstart = () => updateVoiceUi('Ella is speaking…', 'speaking');
    utterance.onend = () => updateVoiceUi('Tap Ella whenever you want to talk', 'idle');
    utterance.onerror = () => updateVoiceUi('Tap Ella to talk', 'idle');
    window.speechSynthesis.speak(utterance);
  }
  function handleVoiceText(text) {
    const clean = String(text || '').trim();
    if (!clean) { updateVoiceUi('I didn’t catch that. Tap to try again.', 'idle'); return; }
    $('voiceTranscript').textContent = '“' + clean + '”';
    if (tryNativeCallRequest(clean)) { updateVoiceUi('Finding that contact…', 'thinking'); return; }
    if (!online) {
      updateVoiceUi('Connect your PC to chat with Ella', 'idle');
      addMessage('Your phone can handle “call [contact]” directly. Connect Ella Desktop for other voice requests.', 'system');
      return;
    }
    sendChatText(clean, true);
  }
  window.onEllaNativeVoiceResult = (result) => {
    nativeVoicePending = false;
    if (result && result.text) handleVoiceText(result.text);
    else updateVoiceUi(result?.error || 'Voice input was cancelled. Tap to try again.', 'idle');
  };
  function stopVoiceCapture() {
    if (recognition) { try { recognition.stop(); } catch {} recognition = null; }
    voiceActive = false;
    nativeVoicePending = false;
    updateVoiceUi('Tap Ella to talk', 'idle');
    $('voiceBtn').textContent = '🎙 Voice';
  }
  function startVoiceCapture() {
    if (recognition || nativeVoicePending || voiceActive) { stopVoiceCapture(); return; }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRecognition) {
      try {
        recognition = new SpeechRecognition();
        recognition.lang = 'en-US';
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;
        voiceActive = true;
        updateVoiceUi('Listening… speak naturally', 'listening');
        $('voiceBtn').textContent = 'Stop listening';
        recognition.onresult = (event) => {
          let transcript = '';
          for (let i = event.resultIndex; i < event.results.length; i++) transcript += event.results[i][0].transcript;
          if (transcript) $('voiceTranscript').textContent = '“' + transcript + '”';
          const finalResult = Array.from(event.results).some(result => result.isFinal);
          if (finalResult) {
            const finalText = Array.from(event.results).filter(result => result.isFinal).map(result => result[0].transcript).join(' ').trim();
            handleVoiceText(finalText);
            try { recognition?.stop(); } catch {}
          }
        };
        recognition.onend = () => { recognition = null; voiceActive = false; $('voiceBtn').textContent = '🎙 Voice'; if ($('voiceState').textContent !== 'Ella is thinking…') updateVoiceUi('Tap Ella to talk', 'idle'); };
        recognition.onerror = (event) => {
          recognition = null; voiceActive = false; $('voiceBtn').textContent = '🎙 Voice';
          updateVoiceUi(event.error === 'not-allowed' ? 'Allow microphone access in your browser settings' : 'Microphone unavailable. Tap to try again.', 'idle');
        };
        recognition.start();
        return;
      } catch (error) {
        recognition = null; voiceActive = false;
      }
    }
    if (window.EllaPhone && typeof window.EllaPhone.startVoiceRecognition === 'function') {
      nativeVoicePending = true;
      updateVoiceUi('Opening your phone microphone…', 'listening');
      window.EllaPhone.startVoiceRecognition('onEllaNativeVoiceResult');
      return;
    }
    updateVoiceUi('Voice recognition is not supported here. Try Chrome or the Ella Android app.', 'idle');
    addMessage('This browser does not provide speech recognition. Open Ella Companion in Chrome or update the Android app.', 'system');
  }
  $('voiceOrb').addEventListener('click', startVoiceCapture);
  $('voiceStartBtn').addEventListener('click', startVoiceCapture);
  $('voiceBtn').addEventListener('click', startVoiceCapture);
  $('voiceReplyToggle').addEventListener('click', () => {
    voiceReplies = !voiceReplies;
    localStorage.setItem('ella-voice-replies', String(voiceReplies));
    $('voiceReplyToggle').textContent = voiceReplies ? '🔊 Voice replies on' : '🔇 Voice replies off';
    $('voiceReplyToggle').setAttribute('aria-pressed', String(voiceReplies));
    if (!voiceReplies && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  });
  $('voiceReplyToggle').textContent = voiceReplies ? '🔊 Voice replies on' : '🔇 Voice replies off';
  $('voiceReplyToggle').setAttribute('aria-pressed', String(voiceReplies));
  document.querySelectorAll('[data-voice-prompt]').forEach(button => button.addEventListener('click', () => {
    if (!online) { navigate('connection'); return; }
    sendChatText(button.dataset.voicePrompt, true);
  }));
  window.addEventListener('beforeunload', () => {
    if (socket && socket.readyState === WebSocket.OPEN && (laptopCameraActive || laptopCameraStarting)) {
      try { socket.send(JSON.stringify({ v: 1, type: 'event', event: 'STOP_CAMERA_STREAM', payload: {} })); } catch {}
    }
    if (socket) socket.close();
  });
  setStatus('Not connected');
  navigate('voice');
})();