import readline from 'node:readline';

/**
 * Gateway demo untuk terminal. Tidak butuh WhatsApp.
 * Ketik: <nomor> <pesan>   contoh:  08123456789 /trouble
 */
export function createConsoleGateway({ log = console } = {}) {
  return {
    name: 'console',
    isConnected: () => true,
    async start(onMessage) {
      log.info('Mode demo. Ketik: <nomor> <pesan>, contoh: 08123456789 /trouble');
      log.info('Pesan dari grup: grup:<nomor> <pesan>, contoh: grup:0811111 /pasanggrup');
      const rl = readline.createInterface({ input: process.stdin });
      rl.on('line', (line) => {
        const m = line.trim().match(/^(\S+)\s+(.*)$/);
        if (!m) return;
        const g = m[1].match(/^grup:(.+)$/);
        if (g) return onMessage({ from: g[1], chat: 'grup-it@g.us', text: m[2] });
        onMessage({ from: m[1], text: m[2] });
      });
    },
    async send(phone, text) {
      console.log(`\n--> ke ${phone}\n${text.replace(/^/gm, '    ')}\n`);
    },
  };
}
