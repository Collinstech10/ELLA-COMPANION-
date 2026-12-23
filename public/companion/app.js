(() => {
  const $ = (id) => document.getElementById(id);
  const status = $('status'), statusText = $('statusText'), endpoint = $('endpoint'), token = $('token');
  const messages = $('messages'), input = $('messageInput'), send = $('sendBtn'), subtitle = $('chatSubtitle');
  let socket = null, recognition = null, requestId = 0;
  const saved = (() => { try { return JSON.parse(localStorage.getItem('ella-companion-settings') || '{}'); } catch { return {}; } })();
  endpoint.value = saved.endpoint || '';
  token.value = saved.token || '';

  function setStatus(value, online = false) {
    statusText.textContent = value;
    status.classList.toggle('online', online);
    subtitle.textContent = online ? 'Connected to your desktop' : value;
    input.disabled = !online;
    send.disabled = !online;
    input.placeholder = online ? 'Message Ella…' : 'Connect to Ella to start chatting…';
  }
  function addMessage(text, kind = 'ella') {
    const empty = messages.querySelector('.empty'); if (empty) empty.remove();
    const node = document.createElement('div');
    node.className = 'bubble ' + kind;
    node.textContent = String(text);
    messages.appendChild(node); messages.scrollTop = messages.scrollHeight;
  }
  function transmit(payload) {
    if (!socket || socket.readyState !== WebSocket.OPEN) { addMessage('Not connected to Ella Desktop.', 'system'); return false; }
    socket.send(JSON.stringify(payload)); return true;
  }
  function disconnect() {
    if (socket) { const old = socket; socket = null; old.close(1000, 'User disconnected'); }
    setStatus('Not connected');
  }
  $('connectForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const url = endpoint.value.trim(), secret = token.value.trim();
    if (!/^wss:\/\//i.test(url)) { addMessage('For safety, use a secure wss:// bridge address.', 'system'); return; }
    if (!secret) { addMessage('Enter the pairing token from Ella Desktop.', 'system'); return; }
    disconnect();
    try {
      socket = new WebSocket(url);
      setStatus('Connecting…');
      socket.addEventListener('open', () => {
        if (!socket) return;
        socket.send(JSON.stringify({ type: 'auth', token: secret, client: 'ella-companion-web', version: 1 }));
      });
      socket.addEventListener('message', (event) => {
        let data; try { data = JSON.parse(event.data); } catch { addMessage('Received an unreadable response from the desktop bridge.', 'system'); return; }
        if (data.type === 'auth:ok' || data.type === 'authenticated') {
          localStorage.setItem('ella-companion-settings', JSON.stringify({ endpoint: url, token: secret }));
          setStatus('Connected', true); addMessage('Connected. I’m here—what shall we work on?', 'ella'); return;
        }
        if (data.type === 'auth:error' || data.type === 'error') { addMessage(data.message || 'The desktop bridge rejected this connection.', 'system'); setStatus('Authentication failed'); return; }
        if (data.type === 'status') { addMessage('Desktop status: ' + (data.status || data.message || 'Received'), 'system'); return; }
        if (data.type === 'message' || data.type === 'chat:response' || data.type === 'assistant') { addMessage(data.text || data.message || '', 'ella'); return; }
        if (data.type === 'event') { addMessage(data.message || data.name || 'Desktop event received.', 'system'); return; }
        addMessage(data.text || data.message || 'Desktop update received.', 'ella');
      });
      socket.addEventListener('close', () => { socket = null; setStatus('Disconnected'); });
      socket.addEventListener('error', () => { setStatus('Connection error'); addMessage('Could not reach the desktop bridge. Check that Ella Desktop bridge is running and the address is correct.', 'system'); });
    } catch (error) { setStatus('Connection failed'); addMessage(error.message, 'system'); }
  });
  $('disconnectBtn').addEventListener('click', disconnect);
  $('forgetBtn').addEventListener('click', () => { disconnect(); localStorage.removeItem('ella-companion-settings'); endpoint.value = ''; token.value = ''; addMessage('Saved connection details removed from this browser.', 'system'); });
  $('chatForm').addEventListener('submit', (event) => {
    event.preventDefault(); const text = input.value.trim(); if (!text) return;
    const id = 'web-' + (++requestId) + '-' + Date.now();
    if (transmit({ type: 'chat:message', id, text })) { addMessage(text, 'me'); input.value = ''; }
  });
  $('statusBtn').addEventListener('click', () => transmit({ type: 'status:request', id: 'status-' + Date.now() }));
  $('clearBtn').addEventListener('click', () => { messages.innerHTML = '<div class="empty">Conversation cleared on this screen. Your desktop history is unchanged.</div>'; });
  $('voiceBtn').addEventListener('click', () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) { addMessage('Voice input is not supported by this browser. You can still type to Ella.', 'system'); return; }
    if (recognition) { recognition.stop(); recognition = null; $('voiceBtn').textContent = 'Use voice'; return; }
    recognition = new SpeechRecognition(); recognition.lang = 'en-US'; recognition.interimResults = false; recognition.maxAlternatives = 1;
    recognition.onresult = (event) => { input.value = event.results[0][0].transcript; if (!input.disabled) $('chatForm').requestSubmit(); };
    recognition.onend = () => { recognition = null; $('voiceBtn').textContent = 'Use voice'; };
    recognition.onerror = () => { addMessage('Microphone input could not start. Check browser permission.', 'system'); recognition = null; $('voiceBtn').textContent = 'Use voice'; };
    recognition.start(); $('voiceBtn').textContent = 'Stop listening';
  });
  window.addEventListener('beforeunload', () => { if (socket) socket.close(); });
  setStatus('Not connected');
})();