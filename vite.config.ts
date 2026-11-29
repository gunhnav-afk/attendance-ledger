import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const BUILD_ID = String(Date.now())

export default defineConfig({
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  plugins: [
    react(),
    {
      name: 'emit-version-json',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: BUILD_ID }) })
      },
    },
  ],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/, priority: 4 },
            { name: 'supabase', test: /node_modules[\\/]@supabase[\\/]/, priority: 2 },
            { name: 'xlsx', test: /node_modules[\\/](xlsx|fflate)[\\/]/, priority: 2 },
            { name: 'leaflet', test: /node_modules[\\/]leaflet[\\/]/, priority: 2 },
          ],
        },
      },
    },
  },
})
