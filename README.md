# ProxMux - Proxy Router for Chromium and Firefox

ProxMux is a fork of [Oasis](https://github.com/oasis-proxy/oasis) by the oasis-proxy authors, licensed under GPL-3.0 like the original. It adds work towards:

- Firefox support (desktop and Android) through `proxy.onRequest`
- A mobile-friendly configuration screen
- Health-checked proxy groups that skip unreachable members (e.g. a SOCKS proxy only reachable over a VPN)
- WebDAV and S3 sync

Upstream documentation below still applies to the shared features.

---

## Features

- **Protocol Support**: HTTP, HTTPS, SOCKS4, and SOCKS5.
- **Failover Chains**: Automated fallback logic for high availability.
- **Smart Rule Merging**: Intelligent optimization and contraction of routing rules.
- **Unsaved Changes Protection**: Strict navigation guards to prevent data loss during editing.
- **Context-Aware**: Add rules directly from the page, downloads, or monitoring logs.
- **Cross-Device Sync**: Synchronize your entire environment effortlessly via Chrome Cloud.

---

## Documentation

Explore the features and configuration options of Oasis through our comprehensive guides:

- [**Proxy Node & PAC Configuration**](docs/guides/PROXY_TYPES.md) - Learn about Proxy Hosts, Groups (Failover), and PAC scripts.
- [**Auto Policy & Routing**](docs/guides/AUTO_POLICY.md) - How to use Wildcards, Regex, and RuleSets to route traffic.
- [**Temporary Rules**](docs/guides/TEMPORARY_RULES.md) - Managing session-based rules and promoting them to permanent ones.
- [**Monitoring & Analytics**](docs/guides/MONITORING.md) - Real-time request monitoring, match debugging, and IP Tags.
- [**Interactive Features**](docs/guides/INTERACTIVE.md) - Using the Popup, Sidepanel, Quick Add, and Context Menus.
- [**Extension Configuration**](docs/guides/EXTENSION_CONFIG.md) - Theme customization, browser behavior, and global rules.
- [**Data Management & Sync**](docs/guides/DATA_SYNC.md) - Chrome Cloud Sync, backups, and conflict resolution.

## Wiki

[Wiki](https://github.com/oasis-proxy/oasis/wiki)

---

## Project Reference

We stand on the shoulders of giants. This project utilizes the following open-source technologies:

- **[Vue.js](https://vuejs.org/)**: The Progressive JavaScript Framework.
- **[Bootstrap 5](https://getbootstrap.com/)**: Powerful, extensible, and feature-packed frontend toolkit.
- **[Bootstrap Icons](https://icons.getbootstrap.com/)**: Official open source SVG icon library for Bootstrap.
- **[Vite](https://vitejs.dev/)**: Next Generation Frontend Tooling.
- **[CRXJS](https://crxjs.dev/)**: Vite Plugin for Chrome Extensions.
- **[Popper](https://popper.js.org/)**: Tooltip & Popover Positioning Engine.

---

## Privacy Policy

We value your privacy. Please read our [Privacy Policy](docs/PRIVACY.md) for details on how we handle your data.
