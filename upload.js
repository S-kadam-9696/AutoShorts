require('dotenv').config({ quiet: true });
const fs = require('fs');
const { loadConfig } = require('./lib/config');
const { clients } = require('./lib/auth');
const { runChannel } = require('./lib/run');
const { toMarkdown, updateDashboard } = require('./lib/report');

async function main() {
  const config = loadConfig();
  for (const w of config.warnings) console.warn(`WARN ${w}`);
  const report = { date: new Date().toISOString(), privacy: config.privacy, dryRun: config.dryRun, channels: [] };

  for (const channel of config.channels) {
    console.log(`\n=== Channel: ${channel.name} ===`);
    try {
      report.channels.push(await runChannel(channel, config, clients(config, channel.refreshToken)));
    } catch (err) {
      report.channels.push({ channel: channel.name, error: err.message });
    }
  }

  const markdown = toMarkdown(report);
  console.log(markdown);
  fs.writeFileSync('last_report.json', JSON.stringify(report, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);

  if (!config.dryRun) {
    const first = config.channels[0];
    await updateDashboard(clients(config, first.refreshToken).sheets, first.sheetId, report)
      .catch((e) => console.error('Dashboard update failed:', e.message));
  }
  if (report.channels.some((c) => c.error || c.failed?.length)) process.exitCode = 1;
}

main().catch((err) => {
  console.error('Fatal error:', err.message);
  fs.writeFileSync('last_report.json', JSON.stringify({ fatal: err.message }, null, 2));
  process.exitCode = 1;
});
