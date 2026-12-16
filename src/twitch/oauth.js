const DEVICE_URL = 'https://id.twitch.tv/oauth2/device';
const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

// Права, которых достаточно для чтения наград и создания/удаления наград тамагочи
const REWARDS_SCOPES = ['channel:read:redemptions', 'channel:manage:redemptions'];

function cleanToken(token) {
  return String(token || '').trim().replace(/^oauth:/i, '');
}

async function startDeviceFlow(clientId, scopes = REWARDS_SCOPES) {
  const id = String(clientId || '').trim();
  if (!id) {
    const err = new Error('Не указан Twitch Client ID');
    err.code = 'no_client_id';
    throw err;
  }

  const res = await fetch(DEVICE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, scopes: scopes.join(' ') })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.device_code) {
    const err = new Error(body.message || `Twitch не выдал код устройства (HTTP ${res.status})`);
    err.code = 'device_start_failed';
    throw err;
  }

  return {
    deviceCode: body.device_code,
    userCode: body.user_code,
    verificationUri: body.verification_uri,
    expiresIn: body.expires_in,
    interval: body.interval || 5
  };
}

// Возвращает { status: 'pending' | 'slow_down' | 'ok', token?, scopes?, message? }
async function pollDeviceToken(clientId, deviceCode) {
  const id = String(clientId || '').trim();
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: id,
      device_code: deviceCode,
      grant_type: DEVICE_GRANT
    })
  });
  const body = await res.json().catch(() => ({}));

  if (res.ok && body.access_token) {
    return {
      status: 'ok',
      token: cleanToken(body.access_token),
      refreshToken: body.refresh_token || '',
      scopes: Array.isArray(body.scope) ? body.scope : []
    };
  }

  const message = String(body.message || '');
  if (/authorization_pending/i.test(message)) return { status: 'pending' };
  if (/slow_down/i.test(message)) return { status: 'slow_down' };
  if (/expired|invalid device code/i.test(message)) {
    return { status: 'expired', message: 'Код активации истёк — нажми кнопку ещё раз.' };
  }
  return { status: 'error', message: message || `Twitch ответил HTTP ${res.status}` };
}

module.exports = {
  REWARDS_SCOPES,
  startDeviceFlow,
  pollDeviceToken
};
