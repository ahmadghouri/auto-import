import react from '@vitejs/plugin-react'
import AutoImport from '@ahmadghouri/auto-import/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    AutoImport({
      imports: ['react', 'react-dom'],
      dirs: ['src/components', 'src/hooks'],
    }),
    react(),
  ],
})
