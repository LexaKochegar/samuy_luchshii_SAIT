'use strict';
const express = require('express');
const mysql = require('mysql2/promise');
const crypto = require('crypto');
const path = require('path');
const config = require('./config');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

/* ---------- Сессии: у каждого вошедшего свой пул соединений с его логином MySQL ---------- */
const sessions = new Map(); // token -> { pool, user, caps }

/* ---------- Понятные сообщения об ошибках ---------- */
function friendly(e) {
  switch (e.errno) {
    case 1644: return e.sqlMessage;                       // SIGNAL из триггеров и процедур
    case 1045: return 'Неверное имя пользователя или пароль.';
    case 1049: return `База данных «${config.db.database}» не найдена. Сначала выполните SQL-скрипт db/depot.sql.`;
    case 1142: case 1143: case 1044: case 1370: case 1227:
      return `Недостаточно прав для этого действия. (${e.sqlMessage})`;
    case 1062: return 'Такая запись уже существует (значение должно быть уникальным).';
    case 1451: return 'Нельзя удалить: на эту запись ссылаются другие данные (например, ремонты или сотрудники).';
    case 1452: return 'Указана несуществующая связанная запись.';
    case 1048: return 'Не заполнено обязательное поле. (' + e.sqlMessage + ')';
    case 1406: return 'Слишком длинное значение в одном из полей.';
    case 1292: case 1265: case 1366: return 'Некорректное значение в одном из полей.';
  }
  if (e.code === 'ECONNREFUSED') return 'Не удаётся подключиться к MySQL. Проверьте, что сервер MySQL запущен (host/port в config.js).';
  return e.sqlMessage || e.message || 'Неизвестная ошибка сервера.';
}
const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    console.error('[ошибка]', e.errno || e.code || '', e.message);
    res.status(e.status || (e.errno === 1045 ? 401 : 400)).json({ error: friendly(e) });
  });

/* ---------- Права текущего пользователя (из SHOW GRANTS) — чтобы скрывать лишние кнопки ---------- */
function parseGrants(rows) {
  const caps = {};
  for (const r of rows) {
    const line = Object.values(r)[0];
    const m = String(line).match(/^GRANT (.+?) ON (.+?) TO /);
    if (!m) continue;
    const obj = m[2].replace(/\\/g, '');
    if (/^(PROCEDURE|FUNCTION)\b/i.test(obj)) continue;
    const [db, tbl] = obj.split('.').map((s) => s.replace(/[`'"]/g, ''));
    if (db !== '*' && db !== config.db.database && !/%/.test(db)) continue;
    const key = !tbl || tbl === '*' ? '*' : tbl;
    let privs = m[1].replace(/\([^)]*\)/g, '').split(',').map((s) => s.trim().toUpperCase());
    if (privs.includes('ALL PRIVILEGES') || privs.includes('ALL')) privs = ['ALL'];
    caps[key] = [...new Set([...(caps[key] || []), ...privs])];
  }
  return caps;
}

/* ---------- Авторизация ---------- */
function auth(req, res, next) {
  const s = sessions.get(req.get('x-token'));
  if (!s) return res.status(401).json({ error: 'Сессия истекла. Войдите снова.' });
  req.s = s;
  req.pool = s.pool;
  next();
}

app.post('/api/login', wrap(async (req, res) => {
  const { user, password } = req.body || {};
  if (!user) return res.status(400).json({ error: 'Введите имя пользователя.' });
  const pool = mysql.createPool({
    host: config.db.host, port: config.db.port, database: config.db.database,
    user, password: password || '',
    dateStrings: true, charset: 'utf8mb4', connectionLimit: 5,
  });
  try {
    const [g] = await pool.query('SHOW GRANTS FOR CURRENT_USER()');
    const token = crypto.randomBytes(24).toString('hex');
    const session = { pool, user, caps: parseGrants(g) };
    sessions.set(token, session);
    res.json({ token, user, caps: session.caps });
  } catch (e) {
    await pool.end().catch(() => {});
    throw e;
  }
}));

app.get('/api/me', auth, (req, res) => res.json({ user: req.s.user, caps: req.s.caps }));

app.post('/api/logout', (req, res) => {
  const t = req.get('x-token');
  const s = sessions.get(t);
  if (s) { s.pool.end().catch(() => {}); sessions.delete(t); }
  res.json({ ok: true });
});

/* ---------- Запрос с запасным вариантом (если у пользователя нет прав на функцию/таблицу) ---------- */
async function withFallback(pool, sql, fallbackSql, params = []) {
  try { return (await pool.query(sql, params))[0]; }
  catch (e) {
    if ([1142, 1143, 1370, 1044].includes(e.errno) && fallbackSql) return (await pool.query(fallbackSql, params))[0];
    throw e;
  }
}

/* ---------- Описание сущностей (белый список таблиц и полей) ---------- */
const ENT = {
  depots:       { table: 'depots', pk: 'depot_id', cols: ['name', 'city'],
                  list: (p) => p.query('SELECT * FROM depots ORDER BY name').then((r) => r[0]) },
  positions:    { table: 'positions', pk: 'position_id', cols: ['title'],
                  list: (p) => p.query('SELECT * FROM positions ORDER BY title').then((r) => r[0]) },
  wagon_types:  { table: 'wagon_types', pk: 'type_id', cols: ['name'],
                  list: (p) => p.query('SELECT * FROM wagon_types ORDER BY name').then((r) => r[0]) },
  repair_types: { table: 'repair_types', pk: 'repair_type_id', cols: ['name'],
                  list: (p) => p.query('SELECT * FROM repair_types ORDER BY repair_type_id').then((r) => r[0]) },
  employees: {
    table: 'employees', pk: 'employee_id',
    cols: ['last_name', 'first_name', 'middle_name', 'hire_date', 'depot_id', 'position_id'],
    list: (p) => p.query(`
      SELECT e.*, TRIM(CONCAT(e.last_name,' ',e.first_name,' ',IFNULL(e.middle_name,''))) AS full_name,
             p.title AS position_title, d.name AS depot_name
        FROM employees e
        JOIN positions p ON p.position_id = e.position_id
        JOIN depots d ON d.depot_id = e.depot_id
       ORDER BY e.last_name, e.first_name`).then((r) => r[0]),
  },
  wagons: {
    table: 'wagons', pk: 'wagon_id', cols: ['number', 'build_year', 'type_id'],
    list: (p) => {
      const base = (cnt) => `
        SELECT w.wagon_id, w.number, w.build_year, w.type_id, t.name AS type_name,
               ${cnt} AS repairs_count,
               EXISTS(SELECT 1 FROM repairs r WHERE r.wagon_id = w.wagon_id AND r.end_date IS NULL) AS in_repair
          FROM wagons w JOIN wagon_types t ON t.type_id = w.type_id
         ORDER BY w.number`;
      return withFallback(p, base('fn_wagon_repairs_count(w.wagon_id)'),
        base('(SELECT COUNT(*) FROM repairs r2 WHERE r2.wagon_id = w.wagon_id)'));
    },
  },
  repairs: {
    table: 'repairs', pk: 'repair_id',
    cols: ['wagon_id', 'repair_type_id', 'depot_id', 'start_date', 'end_date'],
    list: (p) => {
      const base = (days, crew) => `
        SELECT r.repair_id, r.wagon_id, w.number AS wagon_number, r.repair_type_id, rt.name AS repair_type,
               r.depot_id, d.name AS depot_name, r.start_date, r.end_date,
               ${days} AS days, ${crew} AS crew_count
          FROM repairs r
          JOIN wagons w ON w.wagon_id = r.wagon_id
          JOIN repair_types rt ON rt.repair_type_id = r.repair_type_id
          JOIN depots d ON d.depot_id = r.depot_id
         ORDER BY r.start_date DESC, r.repair_id DESC`;
      return withFallback(p,
        base('fn_repair_days(r.repair_id)', '(SELECT COUNT(*) FROM repair_employees re WHERE re.repair_id = r.repair_id)'),
        base('DATEDIFF(IFNULL(r.end_date, CURDATE()), r.start_date) + 1', 'NULL'));
    },
  },
};

const clean = (v) => (v === undefined || v === '' ? null : v);

/* ---------- Сводка для главной страницы ---------- */
app.get('/api/stats', auth, wrap(async (req, res) => {
  const p = req.pool;
  const count = async (sql) => { try { return (await p.query(sql))[0][0].c; } catch { return null; } };
  const safe = async (fn) => { try { return await fn(); } catch { return []; } };
  const counts = {
    wagons: await count('SELECT COUNT(*) c FROM wagons'),
    active: await count('SELECT COUNT(*) c FROM repairs WHERE end_date IS NULL'),
    employees: await count('SELECT COUNT(*) c FROM employees'),
    depots: await count('SELECT COUNT(*) c FROM depots'),
  };
  const active = await safe(async () => (await p.query(`
    SELECT r.repair_id, w.number AS wagon_number, rt.name AS repair_type, d.name AS depot_name, r.start_date,
           DATEDIFF(CURDATE(), r.start_date) + 1 AS days
      FROM repairs r JOIN wagons w ON w.wagon_id = r.wagon_id
      JOIN repair_types rt ON rt.repair_type_id = r.repair_type_id
      JOIN depots d ON d.depot_id = r.depot_id
     WHERE r.end_date IS NULL ORDER BY r.start_date`))[0]);
  const byType = await safe(async () => (await p.query(`
    SELECT t.name, COUNT(w.wagon_id) AS c FROM wagon_types t
      LEFT JOIN wagons w ON w.type_id = t.type_id GROUP BY t.type_id, t.name ORDER BY c DESC, t.name`))[0]);
  res.json({ counts, active, byType });
}));

/* ---------- Ремонты: специальные операции через хранимые процедуры ---------- */
app.post('/api/repairs', auth, wrap(async (req, res) => {
  const b = req.body;
  if (clean(b.end_date)) {
    const [r] = await req.pool.query(
      'INSERT INTO repairs (wagon_id, repair_type_id, depot_id, start_date, end_date) VALUES (?,?,?,?,?)',
      [b.wagon_id, b.repair_type_id, b.depot_id, b.start_date, b.end_date]);
    return res.json({ ok: true, repair_id: r.insertId });
  }
  const [out] = await req.pool.query('CALL sp_add_repair(?,?,?,?)',
    [b.wagon_id, b.repair_type_id, b.depot_id, b.start_date]);
  res.json({ ok: true, repair_id: out[0] && out[0][0] ? out[0][0].repair_id : null });
}));

app.post('/api/repairs/:id/finish', auth, wrap(async (req, res) => {
  await req.pool.query('CALL sp_finish_repair(?,?)', [req.params.id, req.body.end_date]);
  res.json({ ok: true });
}));

app.delete('/api/repairs/:id', auth, wrap(async (req, res) => {
  await req.pool.query('CALL sp_delete_repair(?)', [req.params.id]);
  res.json({ ok: true });
}));

app.get('/api/repairs/:id/crew', auth, wrap(async (req, res) => {
  const [rows] = await req.pool.query(`
    SELECT e.employee_id, TRIM(CONCAT(e.last_name,' ',e.first_name,' ',IFNULL(e.middle_name,''))) AS full_name,
           p.title AS position_title, d.name AS depot_name
      FROM repair_employees re
      JOIN employees e ON e.employee_id = re.employee_id
      JOIN positions p ON p.position_id = e.position_id
      JOIN depots d ON d.depot_id = e.depot_id
     WHERE re.repair_id = ? ORDER BY e.last_name`, [req.params.id]);
  res.json(rows);
}));

app.post('/api/repairs/:id/crew', auth, wrap(async (req, res) => {
  await req.pool.query('CALL sp_assign_employee(?,?)', [req.params.id, req.body.employee_id]);
  res.json({ ok: true });
}));

app.delete('/api/repairs/:id/crew/:emp', auth, wrap(async (req, res) => {
  await req.pool.query('DELETE FROM repair_employees WHERE repair_id = ? AND employee_id = ?',
    [req.params.id, req.params.emp]);
  res.json({ ok: true });
}));

app.get('/api/wagons/:number/history', auth, wrap(async (req, res) => {
  const [out] = await req.pool.query('CALL sp_wagon_history(?)', [req.params.number]);
  res.json(out[0] || []);
}));

/* ---------- Универсальный CRUD для остальных таблиц ---------- */
const entity = (req, res) => {
  const e = ENT[req.params.entity];
  if (!e) { res.status(404).json({ error: 'Неизвестный раздел.' }); return null; }
  return e;
};

app.get('/api/:entity', auth, wrap(async (req, res) => {
  const e = entity(req, res); if (!e) return;
  res.json(await e.list(req.pool));
}));

app.post('/api/:entity', auth, wrap(async (req, res) => {
  const e = entity(req, res); if (!e) return;
  const values = e.cols.map((c) => clean(req.body[c]));
  const [r] = await req.pool.query(
    `INSERT INTO \`${e.table}\` (${e.cols.map((c) => `\`${c}\``).join(', ')}) VALUES (${e.cols.map(() => '?').join(', ')})`, values);
  res.json({ ok: true, id: r.insertId });
}));

app.put('/api/:entity/:id', auth, wrap(async (req, res) => {
  const e = entity(req, res); if (!e) return;
  const values = e.cols.map((c) => clean(req.body[c]));
  const [r] = await req.pool.query(
    `UPDATE \`${e.table}\` SET ${e.cols.map((c) => `\`${c}\` = ?`).join(', ')} WHERE \`${e.pk}\` = ?`,
    [...values, req.params.id]);
  res.json({ ok: true, changed: r.affectedRows });
}));

app.delete('/api/:entity/:id', auth, wrap(async (req, res) => {
  const e = entity(req, res); if (!e) return;
  const [r] = await req.pool.query(`DELETE FROM \`${e.table}\` WHERE \`${e.pk}\` = ?`, [req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Запись не найдена или уже удалена.' });
  res.json({ ok: true });
}));

app.listen(config.port, () => {
  console.log('\n  Вагонное депо — сайт запущен');
  console.log(`  Откройте в браузере: http://localhost:${config.port}\n`);
});
