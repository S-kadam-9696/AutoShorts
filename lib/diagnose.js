// Read-only checks of the saved Google access. Uploads nothing and writes nothing.
// Output never contains a token value.
const SCOPE = {
  drive: 'https://www.googleapis.com/auth/drive.readonly',
  sheets: 'https://www.googleapis.com/auth/spreadsheets',
  youtube: 'https://www.googleapis.com/auth/youtube.upload',
};

const HINTS = [
  [/unauthorized_client/, 'This refresh token was created with a different OAuth client than GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. Create the token again with those exact credentials (README step 2).'],
  [/invalid_grant/, 'The token was revoked or expired. Apps in Testing mode expire tokens after 7 days: publish the consent screen, then create the token again.'],
  [/invalid_client/, 'GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is wrong.'],
  [/access_denied/, 'Consent was refused, or this Google account is not allowed to use the app.'],
];
const CLIENT_HINT = 'This token was issued to a different OAuth client than GOOGLE_CLIENT_ID. Create the token again with the matching client.';

function describeError(err) {
  const code = String(err?.response?.data?.error || err?.code || 'error');
  const desc = String(err?.response?.data?.error_description || err?.message || '').slice(0, 200);
  const hint = HINTS.find(([re]) => re.test(`${code} ${desc}`))?.[1] || '';
  const text = desc && desc !== code ? `${code}: ${desc}` : code;
  return { text, hint };
}

const line = (status, label, detail = '') => `${status} ${label}${detail ? ' - ' + detail : ''}`;

async function checkToken(label, refreshToken, needed, config, api) {
  const client = api.makeClient(config.clientId, config.clientSecret, refreshToken);
  let access;
  let info;
  try {
    access = (await client.getAccessToken()).token;
    info = await api.tokeninfo(client, access);
  } catch (err) {
    const { text, hint } = describeError(err);
    return { ok: false, lines: [line('FAIL', label, `could not use token (${text})`), ...(hint ? [`      ${hint}`] : [])] };
  }
  if ((info.aud || info.azp) !== config.clientId) {
    return { ok: false, lines: [line('FAIL', label, 'wrong OAuth client'), `      ${CLIENT_HINT}`] };
  }
  const granted = String(info.scope || '').split(/\s+/);
  const missing = needed.filter((k) => !granted.includes(SCOPE[k]));
  if (missing.length) {
    return { ok: false, lines: [line('FAIL', label, `missing permission: ${missing.map((k) => SCOPE[k]).join(', ')}`)] };
  }
  return { ok: true, client, lines: [line('OK', label, 'token works, client matches, permissions present')] };
}

async function runDiagnostics(config, api) {
  const lines = [];
  let ok = true;
  const add = (...items) => { for (const i of items) lines.push(i); };
  const fail = (text) => { ok = false; return text; };

  const drive = await checkToken('Drive/Sheets token (GOOGLE_REFRESH_TOKEN)', config.driveToken, ['drive', 'sheets'], config, api);
  add(...drive.lines);
  if (!drive.ok) ok = false;

  for (const ch of config.channels) {
    const yt = await checkToken(`YouTube token (channel "${ch.name}")`, ch.refreshToken, ['youtube'], config, api);
    add(...yt.lines);
    if (!yt.ok) ok = false;

    if (drive.ok) {
      for (const folderId of ch.folderIds) {
        try {
          const r = await api.drive(drive.client).files.get({ fileId: folderId, fields: 'name', supportsAllDrives: true });
          add(line('OK', `Drive folder for "${ch.name}"`, `"${r.data.name}"`));
        } catch (err) {
          add(fail(line('FAIL', `Drive folder for "${ch.name}"`, `${describeError(err).text}. Share the folder with the GOOGLE_REFRESH_TOKEN account.`)));
        }
      }
      try {
        const r = await api.sheets(drive.client).spreadsheets.get({
          spreadsheetId: ch.sheetId, fields: 'properties.title,sheets.properties.title',
        });
        const tabs = (r.data.sheets || []).map((s) => s.properties.title);
        const tabNote = tabs.includes(ch.sheetTab) ? 'tab exists' : 'tab will be created on the first real run';
        add(line('OK', `Sheet for "${ch.name}"`, `"${r.data.properties.title}", ${tabNote}`));
      } catch (err) {
        add(fail(line('FAIL', `Sheet for "${ch.name}"`, describeError(err).text)));
      }
    }

    if (yt.ok) {
      try {
        const r = await api.youtube(yt.client).channels.list({ part: ['snippet'], mine: true });
        const items = r.data.items || [];
        if (items.length) add(line('OK', `YouTube channel for "${ch.name}"`, `"${items[0].snippet?.title || 'untitled'}"`));
        else add(fail(line('FAIL', `YouTube channel for "${ch.name}"`, 'this token has no YouTube channel')));
      } catch (err) {
        add(line('WARN', `YouTube channel name for "${ch.name}"`, `could not read (${describeError(err).text}); uploads may still work`));
      }
    }
  }
  return { ok, lines };
}

module.exports = { runDiagnostics, describeError };
