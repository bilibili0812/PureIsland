import type { Config } from 'tailwindcss'

const config: Config = {
  content: ['./src/renderer/index.html', './src/renderer/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Segoe UI Variable Display"',
          '"Segoe UI Variable Text"',
          '"Segoe UI"',
          '"Noto Sans TC"',
          '"Microsoft JhengHei UI"',
          '"Microsoft JhengHei"',
          'sans-serif'
        ],
        mono: [
          '"Cascadia Mono"',
          '"JetBrains Mono"',
          'Consolas',
          'monospace'
        ]
      },
      colors: {
        ink: {
          primary: '#0F172A',
          secondary: '#64748B',
          muted: '#94A3B8'
        },
        surface: {
          subtle: '#F1F5F9',
          hover: '#E2E8F0'
        }
      },
      boxShadow: {
        island:
          '0 12px 36px -8px rgba(15, 23, 42, 0.14), 0 4px 12px -2px rgba(15, 23, 42, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.92)',
        'island-sm':
          '0 8px 24px -6px rgba(15, 23, 42, 0.14), 0 2px 6px -1px rgba(15, 23, 42, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.92)'
      }
    }
  },
  plugins: []
}

export default config
