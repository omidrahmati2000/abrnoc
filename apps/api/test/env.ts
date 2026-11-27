// the public-menu micro-cache would hide changes that other suites assert immediately; its own suite turns it back on
process.env.MENU_CACHE_TTL_MS = '0';
// photos are files now: every test run writes them to its own throw-away directory
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.MEDIA_DIR ??= mkdtempSync(join(tmpdir(), 'narenj-media-'));
// the outgoing-alert sender is driven by hand in tests (and may reach a local receiver)
process.env.NOTIFY_WORKER = 'off';
process.env.NOTIFY_ALLOW_PRIVATE = 'true';
