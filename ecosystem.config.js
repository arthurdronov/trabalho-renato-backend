// PM2 ecosystem — rode com: pm2 start ecosystem.config.js
module.exports = {
  apps: [
    {
      name: 'chainwallet-api',
      script: './src/server.js',
      cwd: '/var/www/chainwallet-backend', // ajuste para o caminho real no VPS
      instances: 1,
      autorestart: true,
      watch: false,
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
