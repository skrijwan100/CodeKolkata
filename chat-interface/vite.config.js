import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const { MCP_API_TARGET } = loadEnv(mode, import.meta.dirname, 'MCP_API_')
  const localOptions = {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: MCP_API_TARGET || 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
    },
  }

  return {
    plugins: [react()],
    server: localOptions,
    preview: localOptions,
  }
})
