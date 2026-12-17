/** Gateway palsu untuk tes otomatis. Mencatat semua pesan keluar. */
export function createMemoryGateway() {
  const sent = [];
  return {
    name: 'memory',
    isConnected: () => true,
    sent,
    async start() {},
    async send(phone, text) {
      sent.push({ to: phone, text });
    },
    async sendImage(phone, buffer, caption) {
      sent.push({ to: phone, text: caption, image: true });
    },
    to(phone) {
      return sent.filter((m) => m.to === phone);
    },
    last(phone) {
      return this.to(phone).at(-1)?.text;
    },
  };
}
