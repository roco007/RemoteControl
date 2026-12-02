const status = document.querySelector('#status');
const indicator = document.querySelector('#indicator');
const message = document.querySelector('#message');
const button = document.querySelector('#reconnect');
let pending = false;
let closed = false;
async function refresh(connect = false) {
  if (pending || closed) return;
  pending = true;
  if (connect) button.disabled = true;
  try {
    const response = await chrome.runtime.sendMessage({ kind: connect ? 'remote-music-connect' : 'remote-music-status' });
    if (closed) return;
    const state = ['connected', 'connecting', 'disconnected'].includes(response?.state) ? response.state : 'disconnected';
    status.textContent = { connected: 'Connected', connecting: 'Connecting…', disconnected: 'Not connected' }[state];
    indicator.dataset.state = state;
    message.textContent = typeof response?.message === 'string' ? response.message : 'Open Remote Mac, then reconnect.';
    button.disabled = state !== 'disconnected';
  } catch {
    if (closed) return;
    status.textContent = 'Not connected'; indicator.dataset.state = 'disconnected';
    message.textContent = 'Open Remote Mac, then reconnect.'; button.disabled = false;
  } finally { pending = false; }
}
button.addEventListener('click', () => { void refresh(true); });
const timer = setInterval(() => { void refresh(); }, 500);
window.addEventListener('pagehide', () => { closed = true; clearInterval(timer); }, { once: true });
// Opening the extension action explicitly reconnects the native transport only.
void refresh(true);
