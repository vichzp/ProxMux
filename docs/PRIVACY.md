# ProxMux privacy policy

ProxMux does not collect, transmit or sell any personal data. It has no analytics, telemetry or accounts, and the developer runs no servers that receive your data.

Data stays in your browser's extension storage, except where you configure otherwise:

- **Browser sync:** if you enable it, your settings are stored in your browser's own sync storage (Chrome sync, Edge sync or Firefox Sync).
- **WebDAV / S3 sync:** if you configure it, your settings are uploaded to the server or bucket you specify, optionally encrypted on your device with your passphrase first. Credentials for that server are stored locally in extension storage.
- **Remote rule sets and PAC scripts:** if you add one by URL, ProxMux downloads it from that URL.
- **Health checks:** for proxy groups with health checks enabled, ProxMux periodically requests `http://connectivitycheck.gstatic.com/generate_204` through each group member to test whether it is reachable. No browsing data is included in these requests.
- **Request monitor:** request URLs shown in the monitor are kept only in session storage on your device and are cleared when the browser closes.

Questions: https://github.com/vichzp/ProxMux/issues
