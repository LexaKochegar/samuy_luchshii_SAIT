// Настройки подключения. Логин и пароль вводятся на странице входа
// (например depot_admin / Admin_2026!), поэтому здесь их нет.
module.exports = {
  port: 3000,          // сайт откроется на http://localhost:3000
  db: {
    host: process.env.DB_HOST || 'localhost', // если MySQL на другом порту — поменяйте port
    port: Number(process.env.DB_PORT) || 3306,
    database: 'wagon_depot',
  },
};
