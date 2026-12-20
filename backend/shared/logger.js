const out = (level, service, msg, extra) =>
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, service, msg, ...extra }));

module.exports = (service) => ({
  info: (msg, extra) => out('info', service, msg, extra),
  warn: (msg, extra) => out('warn', service, msg, extra),
  error: (msg, extra) => out('error', service, msg, extra),
});
