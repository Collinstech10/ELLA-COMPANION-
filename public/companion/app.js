(() => {
  const $ = (id) => document.getElementById(id);
  const status = $('status'), statusText = $('statusText'), endpoint = $('endpoint'), token = $('token');
  const messages = $('messages'), input = $('messageInput'), send = $('sendBtn'), subtitle = $('chatSubtitle');
  let socket = null, recognition = null, requestId = 0, online = false;
  const saved = (() => { try { return JSON.parse(localStorage.getItem('ella-companion-settings') || '{}'); } catch { return {}; } })();
  endpoint.value = saved.endpoint || '';
  token.value = saved.token || '';

  function navigate(page) {
    const valid = ['home', 'chat', 'connection', 'settings'].includes(page) ? page : 'home';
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
  function forgetSaved() {
    disconnect(); localStorage.removeItem('ella-companion-settings');
    endpoint.value = ''; token.value = '';
    addMessage('Saved connection details removed from this browser.', 'system');
  }
  $('connectForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const url = endpoint.value.trim(), secret = token.value.trim();
    if (!/^wss:\/\//i.test(url)) { addMessage('For safety, use a secure wss:// bridge address.', 'system'); return; }
    if (!secret) { addMessage('Enter the pairing or device token from Ella Desktop.', 'system'); return; }
    disconnect();
    try {
      const ws = new WebSocket(url); socket = ws;
      setStatus('Connecting…');
      ws.addEventListener('open', () => {
        if (socket !== ws) return;
        ws.send(JSON.stringify({ type: 'auth', token: secret, client: 'ella-companion-web', version: 1 }));
      });
      ws.addEventListener('message', (event) => {
        if (socket !== ws) return;
        let data; try { data = JSON.parse(event.data); } catch { addMessage('Received an unreadable response from the desktop bridge.', 'system'); return; }
        if (data.type === 'auth:ok' || data.type === 'authenticated') {
          localStorage.setItem('ella-companion-settings', JSON.stringify({ endpoint: url, token: secret }));
          setStatus('Connected', true); addMessage('Connected. I’m here—what shall we work on?', 'ella'); navigate('chat'); return;
        }
        if (data.type === 'auth:error' || data.type === 'error') { addMessage(data.message || 'The desktop bridge rejected this connection.', 'system'); setStatus('Authentication failed'); return; }
        if (data.type === 'status') { addMessage('Desktop status: ' + (data.status || data.message || 'Received'), 'system'); return; }
        if (data.type === 'message' || data.type === 'chat:response' || data.type === 'assistant') { addMessage(data.text || data.message || '', 'ella'); return; }
        if (data.type === 'event') { addMessage(data.message || data.name || 'Desktop event received.', 'system'); return; }
        addMessage(data.text || data.message || 'Desktop update received.', 'ella');
      });
      ws.addEventListener('close', () => { if (socket === ws) { socket = null; setStatus('Disconnected'); } });
      ws.addEventListener('error', () => { if (socket === ws) { setStatus('Connection error'); addMessage('Could not reach the desktop bridge. Check that Ella Desktop bridge is running and the address is correct.', 'system'); } });
    } catch (error) { setStatus('Connection failed'); addMessage(error.message, 'system'); }
  });
  $('disconnectBtn').addEventListener('click', disconnect);
  $('forgetBtn').addEventListener('click', forgetSaved);
  $('settingsForget').addEventListener('click', forgetSaved);
  $('homeStatus').addEventListener('click', () => {
    if (online) transmit({ type: 'status:request', id: 'status-' + Date.now() });
    else navigate('connection');
  });
  $('chatForm').addEventListener('submit', (event) => {
    event.preventDefault(); const text = input.value.trim(); if (!text) return;
    const id = 'web-' + (++requestId) + '-' + Date.now();
    if (transmit({ type: 'chat:message', id, text })) { addMessage(text, 'me'); input.value = ''; }
  });
  $('clearBtn').addEventListener('click', () => { messages.innerHTML = '<div class="empty">Conversation cleared on this screen. Your desktop history is unchanged.</div>'; });
  $('voiceBtn').addEventListener('click', () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) { addMessage('Voice input is not supported by this browser. You can still type to Ella.', 'system'); return; }
    if (recognition) { recognition.stop(); recognition = null; $('voiceBtn').textContent = '🎙 Voice'; return; }
    recognition = new SpeechRecognition(); recognition.lang = 'en-US'; recognition.interimResults = false; recognition.maxAlternatives = 1;
    recognition.onresult = (event) => { input.value = event.results[0][0].transcript; if (!input.disabled) $('chatForm').requestSubmit(); };
    recognition.onend = () => { recognition = null; $('voiceBtn').textContent = '🎙 Voice'; };
    recognition.onerror = () => { addMessage('Microphone input could not start. Check browser permission.', 'system'); recognition = null; $('voiceBtn').textContent = '🎙 Voice'; };
    recognition.start(); $('voiceBtn').textContent = 'Stop listening';
  });
  window.addEventListener('beforeunload', () => { if (socket) socket.close(); });
  setStatus('Not connected');
})();