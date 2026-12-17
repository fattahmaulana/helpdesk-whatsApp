import readline from 'node:readline';

/**
 * Gateway demo untuk terminal. Tidak butuh WhatsApp.
 * Ketik: <nomor> <pesan>   contoh:  08123456789 /trouble
 */
export function createConsoleGateway({ log = console } = {}) {
  return {
    name: 'console',
    async start(onMessage) {
      log.info('Mode demo. Ketik: <nomor> <pesan>, contoh: 08123456789 /trouble');
      const rl = readline.createInterface({ input: process.stdin });
      rl.on('line', (line) => {
        const m = line.trim().match(/^(\S+)\s+(.*)$/);
        if (!m) return;
        onMessage({ from: m[1], text: m[2] });
      });
    },
    async send(phone, text) {
      console.log(`\n--> ke ${phone}\n${text.replace(/^/gm, '    ')}\n`);
    },
  };
}
