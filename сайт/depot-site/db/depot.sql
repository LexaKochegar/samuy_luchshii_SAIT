CREATE DATABASE IF NOT EXISTS wagon_depot CHARACTER SET utf8mb4;
USE wagon_depot;
-- 1. Депо
CREATE TABLE depots (
 depot_id INT AUTO_INCREMENT PRIMARY KEY,
 name VARCHAR(100) NOT NULL,
 city VARCHAR(100) NOT NULL
);
-- 2. Должности
CREATE TABLE positions (
 position_id INT AUTO_INCREMENT PRIMARY KEY,
 title VARCHAR(100) NOT NULL UNIQUE
);
-- 3. Сотрудники
CREATE TABLE employees (
 employee_id INT AUTO_INCREMENT PRIMARY KEY,
 last_name VARCHAR(50) NOT NULL,
 first_name VARCHAR(50) NOT NULL,
 middle_name VARCHAR(50),
 hire_date DATE NOT NULL,
 depot_id INT NOT NULL,
 position_id INT NOT NULL,
 FOREIGN KEY (depot_id) REFERENCES depots(depot_id),
 FOREIGN KEY (position_id) REFERENCES positions(position_id)
);
-- 4. Типы вагонов
CREATE TABLE wagon_types (
 type_id INT AUTO_INCREMENT PRIMARY KEY,
 name VARCHAR(50) NOT NULL UNIQUE
);
-- 5. Вагоны
CREATE TABLE wagons (
 wagon_id INT AUTO_INCREMENT PRIMARY KEY,
 number CHAR(8) NOT NULL UNIQUE,
 build_year YEAR NOT NULL,
 type_id INT NOT NULL,
 FOREIGN KEY (type_id) REFERENCES wagon_types(type_id)
);
-- 6. Виды ремонта
CREATE TABLE repair_types (
 repair_type_id INT AUTO_INCREMENT PRIMARY KEY,
 name VARCHAR(50) NOT NULL UNIQUE
);
-- 7. Ремонты
CREATE TABLE repairs (
 repair_id INT AUTO_INCREMENT PRIMARY KEY,
 wagon_id INT NOT NULL,
 repair_type_id INT NOT NULL,
 depot_id INT NOT NULL,
 start_date DATE NOT NULL,
 end_date DATE,
 FOREIGN KEY (wagon_id) REFERENCES wagons(wagon_id),
 FOREIGN KEY (repair_type_id) REFERENCES repair_types(repair_type_id),
 FOREIGN KEY (depot_id) REFERENCES depots(depot_id)
);
-- 8. Бригада ремонта (многие ко многим)
CREATE TABLE repair_employees (
 repair_id INT NOT NULL,
 employee_id INT NOT NULL,
 PRIMARY KEY (repair_id, employee_id),
 FOREIGN KEY (repair_id) REFERENCES repairs(repair_id),
 FOREIGN KEY (employee_id) REFERENCES employees(employee_id)
);


-- Тестовые данные для базы wagon_depot
-- Запускать после 01_create_tables.sql
SET NAMES utf8mb4;
USE wagon_depot;
INSERT INTO depots (name, city) VALUES
 ('Вагонное депо Москва-Сортировочная', 'Москва'),
 ('Вагонное депо Санкт-Петербург-Сортировочный', 'Санкт-Петербург'),
 ('Вагонное депо Екатеринбург', 'Екатеринбург');
INSERT INTO positions (title) VALUES
 ('Слесарь по ремонту подвижного состава'),
 ('Осмотрщик-ремонтник вагонов'),
 ('Мастер'),
 ('Начальник депо');
INSERT INTO employees (last_name, first_name, middle_name, hire_date, depot_id, position_id) VALUES
('Иванов', 'Алексей', 'Петрович', '2015-03-12', 1, 1),
 ('Петров', 'Сергей', 'Иванович', '2017-06-01', 1, 2),
 ('Сидоров', 'Михаил', 'Николаевич', '2012-09-15', 1, 3),
 ('Кузнецов', 'Дмитрий', 'Александрович', '2019-02-20', 2, 1),
 ('Смирнова', 'Ольга', 'Викторовна', '2018-11-05', 2, 2),
 ('Попов', 'Андрей', 'Сергеевич', '2010-01-25', 2, 3),
 ('Васильев', 'Игорь', 'Олегович', '2021-04-10', 3, 1),
 ('Морозов', 'Николай', 'Павлович', '2016-08-30', 3, 3);
INSERT INTO wagon_types (name) VALUES
 ('Полувагон'),
 ('Крытый вагон'),
 ('Платформа'),
 ('Цистерна'),
 ('Пассажирский вагон');
INSERT INTO wagons (number, build_year, type_id) VALUES
 ('52134567', 2012, 1),
 ('61234890', 2015, 2),
 ('55678123', 2008, 3),
 ('73012456', 2019, 4),
 ('62874310', 2010, 1),
 ('20456789', 2005, 5);
INSERT INTO repair_types (name) VALUES
 ('ТР-1'),
 ('ТР-2'),
 ('Деповской ремонт (ДР)'),
 ('Капитальный ремонт (КР)');
-- Ремонты 6 и 7 не завершены (end_date = NULL)
INSERT INTO repairs (wagon_id, repair_type_id, depot_id, start_date, end_date) VALUES
 (1, 1, 1, '2026-09-10', '2026-09-12'),
 (1, 2, 1, '2026-11-02', '2026-11-08'),
 (2, 3, 2, '2026-10-05', '2026-10-20'),
 (3, 1, 1, '2026-11-15', '2026-11-16'),
 (4, 2, 3, '2026-11-20', '2026-11-27'),
 (5, 4, 2, '2026-11-25', NULL),
 (6, 3, 3, '2026-12-01', NULL);
INSERT INTO repair_employees (repair_id, employee_id) VALUES
 (1, 1), (1, 2), (1, 3),
 (2, 1), (2, 3),
 (3, 4), (3, 5), (3, 6),
 (4, 1), (4, 2),
 (5, 7), (5, 8),
 (6, 4), (6, 6),
 (7, 7), (7, 8);
 
 DROP USER IF EXISTS 'depot_admin'@'localhost';
DROP USER IF EXISTS 'depot_master'@'localhost';
DROP USER IF EXISTS 'depot_inspector'@'localhost';


CREATE USER 'depot_admin'@'localhost' IDENTIFIED BY 'Admin_2026!';
CREATE USER 'depot_master'@'localhost' IDENTIFIED BY 'Master_2026!';
CREATE USER 'depot_inspector'@'localhost' IDENTIFIED BY 'Inspector_2026!';



GRANT ALL PRIVILEGES ON wagon_depot.* TO 'depot_admin'@'localhost';

GRANT SELECT ON wagon_depot.* TO 'depot_master'@'localhost';
GRANT INSERT, UPDATE ON wagon_depot.wagons TO 'depot_master'@'localhost';
GRANT INSERT, UPDATE, DELETE ON wagon_depot.repairs TO 'depot_master'@'localhost';
GRANT INSERT, UPDATE, DELETE ON wagon_depot.repair_employees TO 'depot_master'@'localhost';
GRANT EXECUTE ON wagon_depot.* TO 'depot_master'@'localhost';

GRANT SELECT ON wagon_depot.wagons TO 'depot_inspector'@'localhost';
GRANT SELECT ON wagon_depot.wagon_types TO 'depot_inspector'@'localhost';
GRANT SELECT ON wagon_depot.repairs TO 'depot_inspector'@'localhost';
GRANT SELECT ON wagon_depot.repair_types TO 'depot_inspector'@'localhost';
GRANT SELECT ON wagon_depot.depots TO 'depot_inspector'@'localhost';


DELIMITER //


DROP TRIGGER IF EXISTS before_insert_wagon_check//
CREATE TRIGGER before_insert_wagon_check
BEFORE INSERT ON wagons
FOR EACH ROW
BEGIN
 IF NEW.number NOT REGEXP '^[0-9]{8}$' THEN
 SIGNAL SQLSTATE '45000'
 SET MESSAGE_TEXT = 'Номер вагона должен состоять из 8 цифр';
 END IF;
 IF NEW.build_year > YEAR(CURDATE()) THEN
 SIGNAL SQLSTATE '45000'
 SET MESSAGE_TEXT = 'Год постройки вагона не может быть в будущем';
 END IF;
END//
DELIMITER //
DROP TRIGGER IF EXISTS before_insert_repair_check//
CREATE TRIGGER before_insert_repair_check
BEFORE INSERT ON repairs
FOR EACH ROW
BEGIN
 IF NEW.end_date IS NOT NULL AND NEW.end_date < NEW.start_date THEN
 SIGNAL SQLSTATE '45000'
 SET MESSAGE_TEXT = 'Дата окончания ремонта не может быть раньше даты начала';
 END IF;
 IF NEW.end_date IS NULL AND EXISTS (
 SELECT 1 FROM repairs
 WHERE wagon_id = NEW.wagon_id AND end_date IS NULL
 ) THEN
 SIGNAL SQLSTATE '45000'
 SET MESSAGE_TEXT = 'Для этого вагона уже есть незавершённый ремонт';
 END IF;
END//
-- 3. Проверка дат ремонта при изменении

DELIMITER //
DROP TRIGGER IF EXISTS before_update_repair_check//
CREATE TRIGGER before_update_repair_check
BEFORE UPDATE ON repairs
FOR EACH ROW
BEGIN
 IF NEW.end_date IS NOT NULL AND NEW.end_date < NEW.start_date THEN
 SIGNAL SQLSTATE '45000'
 SET MESSAGE_TEXT = 'Дата окончания ремонта не может быть раньше даты начала';
 END IF;
END//
-- 4. Запрет удаления завершённых ремонтов (история вагона)
DELIMITER //
DROP TRIGGER IF EXISTS before_delete_repair_check//
CREATE TRIGGER before_delete_repair_check
BEFORE DELETE ON repairs
FOR EACH ROW
BEGIN
    IF OLD.end_date IS NOT NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Нельзя удалять завершённые ремонты: они входят в историю вагона';
    END IF;
END//

DELIMITER //
DROP FUNCTION IF EXISTS fn_repair_days//
CREATE FUNCTION fn_repair_days(p_repair_id INT)
RETURNS INT
READS SQL DATA
BEGIN
 DECLARE v_days INT;
 SELECT DATEDIFF(IFNULL(end_date, CURDATE()), start_date) + 1
 INTO v_days
 FROM repairs
 WHERE repair_id = p_repair_id;
 RETURN v_days;
END//

DROP FUNCTION IF EXISTS fn_wagon_repairs_count//
CREATE FUNCTION fn_wagon_repairs_count(p_wagon_id INT)
RETURNS INT
READS SQL DATA
BEGIN
 DECLARE v_count INT;
 SELECT COUNT(*) INTO v_count
 FROM repairs
 WHERE wagon_id = p_wagon_id;
 RETURN v_count;
END//


DELIMITER //
DROP PROCEDURE IF EXISTS sp_add_repair//
CREATE PROCEDURE sp_add_repair(
    IN p_wagon_id INT,
    IN p_repair_type_id INT,
    IN p_depot_id INT,
    IN p_start_date DATE
)
BEGIN
    INSERT INTO repairs (wagon_id, repair_type_id, depot_id, start_date)
    VALUES (p_wagon_id, p_repair_type_id, p_depot_id, p_start_date);
    SELECT LAST_INSERT_ID() AS repair_id;
END//
DROP PROCEDURE IF EXISTS sp_finish_repair//
CREATE PROCEDURE sp_finish_repair(
    IN p_repair_id INT,
    IN p_end_date DATE
)
BEGIN
    IF NOT EXISTS (SELECT 1 FROM repairs WHERE repair_id = p_repair_id) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Ремонт с таким номером не найден';
    END IF;
    UPDATE repairs SET end_date = p_end_date WHERE repair_id = p_repair_id;
END//
DROP PROCEDURE IF EXISTS sp_assign_employee//
CREATE PROCEDURE sp_assign_employee(
    IN p_repair_id INT,
    IN p_employee_id INT
)
BEGIN
    INSERT INTO repair_employees (repair_id, employee_id)
    VALUES (p_repair_id, p_employee_id);
END//
DROP PROCEDURE IF EXISTS sp_delete_repair//
CREATE PROCEDURE sp_delete_repair(IN p_repair_id INT)
BEGIN
    DECLARE v_found INT;
    DECLARE v_end DATE;
    SELECT COUNT(*), MAX(end_date) INTO v_found, v_end
      FROM repairs
     WHERE repair_id = p_repair_id;
    IF v_found = 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Ремонт с таким номером не найден';
    END IF;
    IF v_end IS NOT NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Нельзя удалять завершённые ремонты: они входят в историю вагона';
    END IF;
    DELETE FROM repair_employees WHERE repair_id = p_repair_id;
    DELETE FROM repairs WHERE repair_id = p_repair_id;
END//
DROP PROCEDURE IF EXISTS sp_wagon_history//
CREATE PROCEDURE sp_wagon_history(IN p_number CHAR(8))
BEGIN
    SELECT r.repair_id,
           rt.name AS repair_type,
           d.name  AS depot,
           r.start_date,
           r.end_date,
           fn_repair_days(r.repair_id) AS days
      FROM repairs r
      JOIN wagons w        ON w.wagon_id = r.wagon_id
      JOIN repair_types rt ON rt.repair_type_id = r.repair_type_id
      JOIN depots d        ON d.depot_id = r.depot_id
     WHERE w.number = p_number
     ORDER BY r.start_date;
END//
DELIMITER ;