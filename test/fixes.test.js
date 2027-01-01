const test = require('node:test');
const assert = require('node:assert');
const { loadConfig } = require('../lib/config');
const { runDiagnostics } = require('../lib/diagnose');
const { runChannel } = require('../lib/run');

const base = {
  GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'csec', GOOGLE_REFRESH_TOKEN: 'DRIVE_TOKEN_VALUE',
  GROQ_API_KEY: 'g', SHEET_ID: 's', DRIVE_FOLDER_ID: 'f',
};

test('multi-channel: a channel without its own token is rejected, not given another account token', () => {
  const env = {
    ...base,
    YOUTUBE_REFRESH_TOKEN: 'SHOULD_NOT_BE_USED',
    CHANNELS_JSON: JSON.stringify([
      { name: 'yoga', refreshToken: 'T1' },
      { name: 'tech', sheetTab: 'tech' },
    ]),
  };
  assert.throws(() => loadConfig(env), /refreshToken \(tech\)/);
});

test('multi-channel: each channel keeps its own token and folder', () => {
  const env = {
    ...base,
    CHANNELS_JSON: JSON.stringify([
      { name: 'yoga', refreshToken: 'T1', sheetTab: 'yoga' },
      { name: 'tech', refreshToken: 'T2', sheetTab: 'tech', folderId: 'F2' },
    ]),
  };
  const c = loadConfig(env);
  assert.deepEqual(c.channels.map((x) => x.refreshToken), ['T1', 'T2']);
  assert.deepEqual(c.channels[1].folderIds, ['F2']);
  assert.deepEqual(c.warnings, []);
});

test('multi-channel: entries must be objects', () => {
  assert.throws(() => loadConfig({ ...base, CHANNELS_JSON: '[null]' }), /must be objects/);
});

test('single channel: warns when YouTube falls back to the Drive token, without printing it', () => {
  const c = loadConfig(base);
  assert.equal(c.channels[0].refreshToken, 'DRIVE_TOKEN_VALUE');
  assert.equal(c.warnings.length, 1);
  assert.doesNotMatch(c.warnings[0], /DRIVE_TOKEN_VALUE/);
});

test('single channel with its own YouTube token: no warning', () => {
  const c = loadConfig({ ...base, YOUTUBE_REFRESH_TOKEN: 'YT' });
  assert.equal(c.channels[0].refreshToken, 'YT');
  assert.deepEqual(c.warnings, []);
});

// ---- diagnostics: mocked Google API, no network ----
const ALL_SCOPES = 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/youtube.upload';
function fakeApi(overrides = {}) {
  return {
    makeClient: (id, secret, refresh) => ({ refresh, getAccessToken: async () => ({ token: `ACCESS_FOR_${refresh}` }) }),
    tokeninfo: async () => ({ aud: 'cid', scope: ALL_SCOPES }),
    drive: () => ({ files: { get: async () => ({ data: { name: 'yoga' } }) } }),
    sheets: () => ({ spreadsheets: { get: async () => ({ data: { properties: { title: 'AutoShorts Tracker' }, sheets: [{ properties: { title: 'Sheet1' } }] } }) } }),
    youtube: () => ({ channels: { list: async () => ({ data: { items: [{ snippet: { title: 'My Channel' } }] } }) } }),
    ...overrides,
  };
}

test('diagnostics: consistent setup passes and prints no token values', async () => {
  const r = await runDiagnostics(loadConfig(base), fakeApi());
  const text = r.lines.join('\n');
  assert.equal(r.ok, true);
  assert.match(text, /YouTube channel for "main" - "My Channel"/);
  assert.doesNotMatch(text, /DRIVE_TOKEN_VALUE|ACCESS_FOR_|csec/);
});

test('diagnostics: unauthorized_client is explained and the token is not shown', async () => {
  const err = Object.assign(new Error('unauthorized_client'), {
    response: { data: { error: 'unauthorized_client', error_description: 'Unauthorized' } },
  });
  const api = fakeApi({ makeClient: () => ({ getAccessToken: async () => { throw err; } }) });
  const r = await runDiagnostics(loadConfig(base), api);
  const text = r.lines.join('\n');
  assert.equal(r.ok, false);
  assert.match(text, /unauthorized_client/);
  assert.match(text, /different OAuth client/);
  assert.doesNotMatch(text, /DRIVE_TOKEN_VALUE/);
});

test('diagnostics: token from another OAuth client is a failure', async () => {
  const r = await runDiagnostics(loadConfig(base), fakeApi({ tokeninfo: async () => ({ aud: 'OTHER', scope: ALL_SCOPES }) }));
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /wrong OAuth client/);
});

test('diagnostics: missing youtube.upload permission is a failure', async () => {
  const scope = 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/spreadsheets';
  const r = await runDiagnostics(loadConfig(base), fakeApi({ tokeninfo: async () => ({ aud: 'cid', scope }) }));
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /youtube\.upload/);
});

test('diagnostics: an unreadable YouTube channel name is a warning, not a failure', async () => {
  const api = fakeApi({
    youtube: () => ({ channels: { list: async () => { throw Object.assign(new Error('Insufficient Permission'), { code: 403 }); } } }),
  });
  const r = await runDiagnostics(loadConfig(base), api);
  assert.equal(r.ok, true);
  assert.match(r.lines.join('\n'), /^WARN YouTube channel name/m);
});

test('diagnostics: an unreadable Drive folder is a failure with a sharing hint', async () => {
  const api = fakeApi({
    drive: () => ({ files: { get: async () => { throw Object.assign(new Error('File not found'), { code: 404 }); } } }),
  });
  const r = await runDiagnostics(loadConfig(base), api);
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /Share the folder/);
});

// ---- upload safety: the upload succeeded but the sheet write failed ----
function fakes(state) {
  const table = [[]];
  let calls = 0;
  let uploaded = false;
  const sheets = { spreadsheets: {
    get: async () => ({ data: { sheets: [{ properties: { title: 'Sheet1' } }] } }),
    values: {
      get: async () => ({ data: { values: table } }),
      update: async ({ range, requestBody }) => {
        if (uploaded && state.failSheet) throw new Error('Sheets 500 backendError');
        table[Number(range.match(/!A(\d+)/)[1]) - 1] = requestBody.values[0];
      },
      append: async ({ requestBody }) => { table.push(...requestBody.values); },
    },
  } };
  const drive = { files: {
    get: async (p) => ({ data: p.alt ? 'stream' : { name: 'yoga' } }),
    list: async () => ({ data: { files: [{ id: '1', name: '1.mp4', videoMediaMetadata: { durationMillis: '30000', width: 1080, height: 1920 } }] } }),
  } };
  const youtube = { videos: { insert: async () => { calls++; uploaded = true; return { data: { id: 'vid' } }; } } };
  return {
    deps: { sheets, drive, youtube, metadata: async () => ({ title: 'T', description: 'D', tags: ['a'] }) },
    uploadCalls: () => calls,
  };
}

test('sheet write fails after a real upload: link is reported and the video is never uploaded twice', async () => {
  const state = { failSheet: true };
  const f = fakes(state);
  const config = loadConfig(base);
  const r1 = await runChannel(config.channels[0], config, f.deps);
  assert.equal(f.uploadCalls(), 1);
  assert.match(r1.failed[0].error, /Uploaded to https:\/\/youtube\.com\/shorts\/vid/);

  state.failSheet = false;
  await runChannel(config.channels[0], config, f.deps);
  assert.equal(f.uploadCalls(), 1);
});
