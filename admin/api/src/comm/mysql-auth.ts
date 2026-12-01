import { readFileSync } from 'node:fs';

// MySQL 8 may request full authentication again after a restart or FLUSH PRIVILEGES.
export function mysqlAuthOptions() {
  const path = process.env.LC_MYSQL_SERVER_PUBLIC_KEY_FILE;
  return path ? { serverPublicKey: readFileSync(path, 'utf8') } : {};
}
