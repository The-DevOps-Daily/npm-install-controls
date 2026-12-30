// An environment for npm and pnpm that ignores the machine's own config and
// caches: a throwaway HOME and XDG dirs, empty user and global npmrc, a
// throwaway npm cache, no update checks, no audit or funding calls. Only
// PATH, LANG and TERM come from the caller.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function isolatedEnv(tmp, registry, extra = {}) {
  for (const d of ['home', 'xdg/config', 'xdg/cache', 'xdg/data', 'xdg/state']) mkdirSync(join(tmp, d), { recursive: true });
  writeFileSync(join(tmp, 'empty-user-npmrc'), '');
  writeFileSync(join(tmp, 'empty-global-npmrc'), '');
  const keep = ['PATH', 'LANG', 'TERM'];
  const env = Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  return {
    ...env,
    HOME: join(tmp, 'home'),
    XDG_CONFIG_HOME: join(tmp, 'xdg', 'config'),
    XDG_CACHE_HOME: join(tmp, 'xdg', 'cache'),
    XDG_DATA_HOME: join(tmp, 'xdg', 'data'),
    XDG_STATE_HOME: join(tmp, 'xdg', 'state'),
    npm_config_userconfig: join(tmp, 'empty-user-npmrc'),
    npm_config_globalconfig: join(tmp, 'empty-global-npmrc'),
    npm_config_cache: join(tmp, 'npm-cache'),
    npm_config_registry: registry,
    npm_config_update_notifier: 'false',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    ...extra,
  };
}
