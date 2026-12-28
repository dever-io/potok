import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
export default defineConfig({
  plugins: [react()],
  server: {
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.data/**', '**/workspace.json*'] },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          skills: ['./src/taskSkills.js'],
          translations: ['./src/ru.json', './src/system.json'],
          graph: ['@xyflow/react'],
          archives: ['fflate', 'papaparse'],
        },
      },
    },
  },
})
