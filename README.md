<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/proxmux-logo-dark.svg">
    <img src="docs/brand/proxmux-logo-light.svg" alt="ProxMux" height="96">
  </picture>
</p>

# ProxMux

A rule-based proxy router for Chromium browsers and Firefox, on desktop and mobile.

ProxMux sends each request through the right proxy based on your rules. It is gaining proxy groups that skip members you can't reach right now, such as a SOCKS proxy that only answers while you're on WireGuard, Tailscale or a VPN. It is a fork of [Oasis](https://github.com/oasis-proxy/oasis) and is licensed under GPL-3.0, like the original.

## Roadmap

| Area | What it adds | Status |
| --- | --- | --- |
| Firefox | Firefox desktop and Android builds, routing through `proxy.onRequest` and sharing one rule compiler with the Chromium PAC output | Done ([#2](https://github.com/vichzp/ProxMux/pull/2)) |
| Health-checked groups | Probes each group member and drops unreachable ones from the failover chain until they recover | Done ([#4](https://github.com/vichzp/ProxMux/pull/4)) |
| WebDAV and S3 sync | Syncs settings to your own WebDAV server or S3 bucket, encrypted client-side | In progress |
| Mobile-friendly settings | Layouts for the settings and popup that work on phones (Firefox, Edge and Vivaldi for Android) | Planned |

## Browsers

| Browser | Status |
| --- | --- |
| Chrome, Edge and other Chromium browsers (desktop) | Supported |
| Firefox (desktop) | In progress |
| Firefox for Android | In progress, not yet tested on a device |
| Edge and Vivaldi for Android | Untested; depends on their support for `chrome.proxy` |

## Building

```sh
npm ci
npm test -- --run          # unit tests
npm run build              # Chromium build in dist/
npm run build:firefox      # Firefox build in dist-firefox/ (the package submitted to AMO)
```

---

## Features (from Oasis)

- **Protocol Support**: HTTP, HTTPS, SOCKS4, and SOCKS5.
- **Failover Chains**: Automated fallback logic for high availability.
- **Smart Rule Merging**: Intelligent optimization and contraction of routing rules.
- **Unsaved Changes Protection**: Strict navigation guards to prevent data loss during editing.
- **Context-Aware**: Add rules directly from the page, downloads, or monitoring logs.
- **Cross-Device Sync**: Synchronize your entire environment through browser sync storage, your own WebDAV server or an S3 bucket, optionally encrypted with a passphrase.

---

## Documentation

These guides come from upstream Oasis and still describe the shared features:

- [**Proxy Node & PAC Configuration**](docs/guides/PROXY_TYPES.md) - Learn about Proxy Hosts, Groups (Failover), and PAC scripts.
- [**Auto Policy & Routing**](docs/guides/AUTO_POLICY.md) - How to use Wildcards, Regex, and RuleSets to route traffic.
- [**Temporary Rules**](docs/guides/TEMPORARY_RULES.md) - Managing session-based rules and promoting them to permanent ones.
- [**Monitoring & Analytics**](docs/guides/MONITORING.md) - Real-time request monitoring, match debugging, and IP Tags.
- [**Interactive Features**](docs/guides/INTERACTIVE.md) - Using the Popup, Sidepanel, Quick Add, and Context Menus.
- [**Extension Configuration**](docs/guides/EXTENSION_CONFIG.md) - Theme customization, browser behavior, and global rules.
- [**Data Management & Sync**](docs/guides/DATA_SYNC.md) - Browser, WebDAV and S3 sync, encryption, backups, and conflict resolution.

## Upstream

ProxMux is a fork of [Oasis](https://github.com/oasis-proxy/oasis) by the oasis-proxy authors. Its [wiki](https://github.com/oasis-proxy/oasis/wiki) documents the features both share.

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
