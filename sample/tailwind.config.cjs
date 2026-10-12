module.exports = {
  content: ['./*.html', './templates/**/*.html', './static/js/**/*.js', '../src/main/resources/static/js/**/*.js'],
  theme: {
    extend: {
      colors: { mafia: { ink: '#1a1e28', muted: '#7b8290', line: '#e6e8ed', coral: '#f45d4d', navy: '#252b3c', mint: '#31b596', canvas: '#f6f7f9' } },
      fontFamily: { sans: ['Noto Sans KR', 'sans-serif'], mono: ['DM Mono', 'monospace'] },
      boxShadow: { panel: '0 1px 2px rgba(26,30,40,.03)', card: '0 2px 6px rgba(26,30,40,.03)', dialog: '0 20px 60px rgba(15,23,42,.28)' }
    }
  }
};
