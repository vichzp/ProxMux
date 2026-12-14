# Data Management & Backup

ProxMux syncs your configuration through one of three stores, chosen under **Data Synchronization → Sync Storage**:

| Store | Where the data goes | Notes |
| --- | --- | --- |
| Browser account sync | `chrome.storage.sync` (Chrome, Edge, Firefox account) | Default. Chunked to the browser's 8 KB per-item limit. Changes arrive on other devices automatically. |
| WebDAV | One file at a URL you give, HTTP Basic auth | Nextcloud, Apache `mod_dav`, nginx, rclone, and similar. The parent folder is created if missing. |
| S3-compatible | One object in a bucket, SigV4 signed | AWS, RustFS, MinIO, Garage, R2. Path-style addressing by default. |

WebDAV and S3 are checked every 15 minutes and at browser start; every save pushes.

### Encryption

Set an **encryption passphrase** to encrypt the synced data before it leaves the browser (AES-256-GCM, key from PBKDF2-SHA256 with 600,000 iterations). Use the same passphrase on every device. The version, time and device name stay readable so devices can compare versions without the passphrase, and they are bound to the ciphertext so they can't be altered. A device without the right passphrase shows the cloud copy as locked and never overwrites your local settings with it.

The passphrase and the WebDAV/S3 credentials are stored only in this browser's local storage. They are never synced and never included in exports.

### Host access

The extension talks to WebDAV and S3 servers directly, so their CORS settings don't matter. On Firefox, saving the settings asks for access to the server's host if ProxMux doesn't have it yet.

### Conflict Resolution

> [!IMPORTANT]
> The "Sync Conflict" modal appears when local and cloud versions diverge.

A push is refused when another device has pushed since this device last synced (version check, plus `If-Match` on the stored file's ETag), and the modal opens instead.

- **Pull from Cloud**: Overwrites local settings with the cloud version.
- **Push to Cloud**: Overwrites the cloud version with current local settings.
- **Compare**: Provides a breakdown of modification timestamps, rule counts, and profile counts to assist in selection.

---

## 2. Backup & Recovery

JSON-based import and export tools are available for manual migrations and offline backups.

### Full Configuration Export

- Generation of a single `.json` file containing the entire Oasis environment.
- This includes Proxy Hosts, Groups, PACs, Auto Policies, and General Settings.

### JSON Import

- **Validation**: Automated verification of incoming JSON files for compatibility and security.
- **Safe Import**: The import process replaces the current configuration; an export of current settings is recommended prior to importing.

### Data Maintenance

- **Clear Local**: Resetting Oasis to its default state on the current device.
- **Clear Sync**: Deletion of Oasis data stored in Chrome Cloud storage.
- _Manual confirmation is required for these actions._

---

## Technical Reference

- [Proxy Node Configuration](PROXY_TYPES.md)
- [Auto Policy Routing](AUTO_POLICY.md)
- [Extension Configuration](EXTENSION_CONFIG.md)
