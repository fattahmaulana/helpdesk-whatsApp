// Pakai: npm run add-user -- 08123456789 "Budi" tech|admin
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createUsers, normalizePhone } from '../src/core/users.js';

const [phoneArg, name, role = 'tech'] = process.argv.slice(2);
if (!phoneArg || !name || !['tech', 'admin'].includes(role)) {
  console.error('Pakai: npm run add-user -- <nomor> "<nama>" [tech|admin]');
  process.exit(1);
}
const db = openDb(loadConfig().dbPath);
const users = createUsers(db);
const phone = normalizePhone(phoneArg);
users.setRole(phone, role, name);
db.prepare('UPDATE users SET name = ? WHERE phone = ?').run(name, phone);
console.log(`${name} (${phone}) sekarang ${role}.`);
