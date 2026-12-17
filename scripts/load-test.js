// Simulasi banyak staf melapor di detik yang sama. Tidak memakai WhatsApp.
// Pakai: npm run load-test -- [jumlah staf] [jumlah petugas]
// Waktu dipercepat 10 kali lalu dikonversi balik ke waktu nyata.
import { openDb } from '../src/db.js';
import { loadConfig } from '../src/config.js';
import { createBot } from '../src/core/bot.js';
import { createOutbox } from '../src/core/outbox.js';

const SPEED = 10;
const N = Number(process.argv[2] || 10);
const TECHS = Number(process.argv[3] || 4);
const GROUP = 'grup-it@g.us';
const real = (ms) => `${((ms * SPEED) / 1000).toFixed(0)} detik`;

async function run({ useGroup, batchSeconds }) {
  const base = loadConfig();
  const config = {
    ...base,
    dbPath: ':memory:',
    adminPhones: ['628999000001'],
    maxMsgPerMinute: 100,
    batchSeconds: batchSeconds / SPEED,
  };
  const delay = base.sendDelayMs / SPEED;
  const db = openDb(':memory:');
  const t0 = Date.now();
  const log = [];
  const gw = { async send(to, text) { log.push({ to, text, at: Date.now() - t0 }); } };
  const outbox = createOutbox(gw, { delayMs: delay, log: { error: console.error } });
  const bot = createBot({ db, outbox, config, log: { info() {}, warn() {}, error: console.error } });
  for (let i = 0; i < TECHS; i++) bot.users.setRole(`62813000000${i}`, 'tech', `Petugas${i}`);
  if (useGroup) bot.settings.set('it_group', GROUP);

  const staff = Array.from({ length: N }, (_, i) => `6281200000${String(i).padStart(2, '0')}`);
  for (const p of staff) {
    bot.users.touch(p);
    bot.users.setProfile(p, `Staf${p.slice(-2)}`, 'Rawat Inap');
  }
  await Promise.all(staff.map((p, i) => bot.handle({ from: p, text: `/trouble printer ruang ${i} rusak` })));
  await bot.notifier.flush();
  await outbox.flush();

  const lastReply = Math.max(...staff.map((p) => log.find((m) => m.to === p)?.at ?? 0));
  const teamMsgs = log.filter((m) => /iket baru/.test(m.text));
  const teamSeen = Math.max(...teamMsgs.map((m) => m.at));
  return { total: log.length, team: teamMsgs.length, lastReply, teamSeen };
}

console.log(`${N} staf melapor bersamaan, ${TECHS} petugas jaga, jeda kirim ${loadConfig().sendDelayMs} ms\n`);
const a = await run({ useGroup: false, batchSeconds: 0 });
const b = await run({ useGroup: true, batchSeconds: loadConfig().batchSeconds });
const row = (name, r) =>
  console.log(`${name.padEnd(30)} pesan keluar: ${String(r.total).padStart(3)} | notifikasi tim: ${String(r.team).padStart(3)} | balasan terakhir ke pelapor: ${real(r.lastReply).padStart(9)} | tim melihat semua tiket: ${real(r.teamSeen)}`);
row('Chat pribadi, tanpa gabung', a);
row('Grup IT + gabung', b);
