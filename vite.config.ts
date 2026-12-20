import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  // relative base: works on any GitHub Pages path (user.github.io/<repo>/) and on a custom domain
  base: './',
  plugins: [react(), tailwindcss()],
  build: { chunkSizeWarningLimit: 3000 },
});
