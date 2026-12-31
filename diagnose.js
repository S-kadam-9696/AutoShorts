// Usage: npm run diagnose. Read-only: uploads nothing, writes nothing.
require('dotenv').config({ quiet: true });
const { google } = require('googleapis');
const { loadConfig } = require('./lib/config');
const { runDiagnostics } = require('./lib/diagnose');

const api = {
  makeClient(clientId, clientSecret, refreshToken) {
    const c = new google.auth.OAuth2(clientId, clientSecret);
    c.setCredentials({ refresh_token: refreshToken });
    return c;
  },
  async tokeninfo(client, accessToken) {
    const res = await google.oauth2({ version: 'v2', auth: client }).tokeninfo({ access_token: accessToken });
    return res.data;
  },
  drive: (auth) => google.drive({ version: 'v3', auth }),
  sheets: (auth) => google.sheets({ version: 'v4', auth }),
  youtube: (auth) => google.youtube({ version: 'v3', auth }),
};

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(`FAIL configuration - ${err.message}`);
    process.exitCode = 1;
    return;
  }
  for (const w of config.warnings) console.warn(`WARN ${w}`);
  const result = await runDiagnostics(config, api);
  console.log(result.lines.join('\n'));
  console.log(result.ok ? '\nAll required checks passed.' : '\nSome checks failed. Fix the FAIL lines above.');
  if (!result.ok) process.exitCode = 1;
}

main().catch((err) => {
  console.error('Unexpected error:', err.message);
  process.exitCode = 1;
});
