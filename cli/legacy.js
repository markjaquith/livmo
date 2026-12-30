// Installed as build/index.js. Preserve explicitly configured adapter-node launches.
if (!process.env.SOCKET_PATH && !process.env.LISTEN_FDS) {
  process.env.HOST ||= '127.0.0.1';
  process.env.PORT ||= '9595';
}
await import(new URL('./adapter.js', import.meta.url).href);
