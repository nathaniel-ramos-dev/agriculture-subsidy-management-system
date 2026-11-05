import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: rootDir,
  plugins: [
    tailwindcss(),
    {
      name: 'ejs-view-reload',
      configureServer(server) {
        const viewsDir = path.join(rootDir, 'views');
        server.watcher.add(viewsDir);
        server.watcher.on('change', (file) => {
          if (file.endsWith('.ejs')) {
            server.ws.send({ type: 'full-reload' });
          }
        });
      },
    },
  ],
  build: {
    manifest: true,
    outDir: path.join(rootDir, 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: path.join(rootDir, 'src/main.js'),
    },
  },
});
