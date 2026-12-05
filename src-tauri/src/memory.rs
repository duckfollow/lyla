use std::{fs, time::Duration};

use rusqlite::{params, Connection};
use serde::Serialize;
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
pub struct Memory {
    id: i64,
    pub text: String,
}

#[derive(Serialize)]
pub struct Turn {
    pub question: String,
    pub answer: String,
}

fn database_error(error: rusqlite::Error) -> String {
    eprintln!("LYLA SQLite: {error}");
    "เปิดหรือบันทึกความจำของไลล่าไม่ได้".into()
}

pub fn open(app: &AppHandle) -> Result<Connection, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|_| "หาโฟลเดอร์ข้อมูลแอปไม่ได้")?;
    fs::create_dir_all(&directory).map_err(|_| "สร้างโฟลเดอร์ความจำไม่ได้")?;
    open_database(&directory.join("memory.sqlite3"))
}

fn open_database(path: &std::path::Path) -> Result<Connection, String> {
    let connection = Connection::open(path).map_err(database_error)?;
    connection
        .busy_timeout(Duration::from_secs(2))
        .map_err(database_error)?;
    connection
        .execute_batch(
            "PRAGMA secure_delete = ON;
         CREATE TABLE IF NOT EXISTS memories (
           id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL UNIQUE
         );
         CREATE TABLE IF NOT EXISTS turns (
           id INTEGER PRIMARY KEY, question TEXT NOT NULL, answer TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS memory_state (
           id INTEGER PRIMARY KEY CHECK(id = 1), history_revision INTEGER NOT NULL
         );
         INSERT OR IGNORE INTO memory_state VALUES (1, 0);",
        )
        .map_err(database_error)?;
    Ok(connection)
}

pub fn memories(connection: &Connection) -> Result<Vec<Memory>, String> {
    let mut statement = connection
        .prepare("SELECT id, text FROM memories ORDER BY id DESC")
        .map_err(database_error)?;
    let rows = statement
        .query_map([], |row| {
            Ok(Memory {
                id: row.get(0)?,
                text: row.get(1)?,
            })
        })
        .map_err(database_error)?;
    rows.collect::<rusqlite::Result<_>>()
        .map_err(database_error)
}

pub fn recent(connection: &Connection) -> Result<Vec<Turn>, String> {
    let mut statement = connection.prepare(
        "SELECT question, answer FROM (SELECT id, question, answer FROM turns ORDER BY id DESC LIMIT 6) ORDER BY id"
    ).map_err(database_error)?;
    let rows = statement
        .query_map([], |row| {
            Ok(Turn {
                question: row.get(0)?,
                answer: row.get(1)?,
            })
        })
        .map_err(database_error)?;
    rows.collect::<rusqlite::Result<_>>()
        .map_err(database_error)
}

pub fn relevant_older_turns(connection: &Connection, question: &str) -> Result<Vec<Turn>, String> {
    let query: Vec<_> = question
        .to_lowercase()
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    let fragments: std::collections::HashSet<String> = query
        .windows(4)
        .map(|chars| chars.iter().collect())
        .collect();
    if fragments.is_empty() {
        return Ok(Vec::new());
    }

    let mut statement = connection
        .prepare("SELECT question, answer FROM turns ORDER BY id DESC LIMIT -1 OFFSET 6")
        .map_err(database_error)?;
    let rows = statement
        .query_map([], |row| {
            Ok(Turn {
                question: row.get(0)?,
                answer: row.get(1)?,
            })
        })
        .map_err(database_error)?;
    let mut matches = Vec::new();
    for row in rows {
        let turn = row.map_err(database_error)?;
        let text = format!("{} {}", turn.question, turn.answer)
            .to_lowercase()
            .replace(char::is_whitespace, "");
        let score = fragments
            .iter()
            .filter(|part| text.contains(part.as_str()))
            .count();
        if score == 0 {
            continue;
        }
        let position = matches.partition_point(|(existing, _)| *existing >= score);
        if position < 3 {
            matches.insert(position, (score, turn));
            matches.truncate(3);
        }
    }
    Ok(matches.into_iter().map(|(_, turn)| turn).collect())
}

pub fn history_revision(connection: &Connection) -> Result<i64, String> {
    connection
        .query_row(
            "SELECT history_revision FROM memory_state WHERE id = 1",
            [],
            |row| row.get(0),
        )
        .map_err(database_error)
}

pub fn save_turn(
    connection: &mut Connection,
    revision: i64,
    question: &str,
    answer: &str,
) -> Result<(), String> {
    let tx = connection
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(database_error)?;
    if history_revision(&tx)? != revision {
        return Ok(());
    }
    tx.execute(
        "INSERT INTO turns(question, answer) VALUES (?1, ?2)",
        params![question, answer],
    )
    .map_err(database_error)?;
    tx.commit().map_err(database_error)
}

pub fn remember(connection: &Connection, text: &str) -> Result<bool, String> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > 300 {
        return Err("ใส่ข้อความที่อยากให้จำ ความยาวไม่เกิน 300 ตัวอักษร".into());
    }
    let changed = connection
        .execute(
            "INSERT OR IGNORE INTO memories(text)
         SELECT ?1 WHERE (SELECT COUNT(*) FROM memories) < 100",
            [text],
        )
        .map_err(database_error)?;
    if changed == 0
        && !connection
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM memories WHERE text = ?1)",
                [text],
                |row| row.get::<_, bool>(0),
            )
            .map_err(database_error)?
    {
        return Err("ความจำเต็มแล้ว ลบรายการเดิมก่อนเพิ่มใหม่".into());
    }
    Ok(changed > 0)
}

pub fn forget(connection: &Connection, text: &str) -> Result<bool, String> {
    connection
        .execute("DELETE FROM memories WHERE text = ?1", [text.trim()])
        .map(|changed| changed > 0)
        .map_err(database_error)
}

#[tauri::command]
pub fn list_memories(app: AppHandle) -> Result<Vec<Memory>, String> {
    memories(&open(&app)?)
}

#[tauri::command]
pub fn remember_memory(app: AppHandle, text: String) -> Result<bool, String> {
    remember(&open(&app)?, &text)
}

#[tauri::command]
pub fn delete_memory(app: AppHandle, id: i64) -> Result<(), String> {
    open(&app)?
        .execute("DELETE FROM memories WHERE id = ?1", [id])
        .map_err(database_error)?;
    Ok(())
}

#[tauri::command]
pub fn chat_history(app: AppHandle) -> Result<Vec<Turn>, String> {
    let connection = open(&app)?;
    read_history(&connection)
}

fn read_history(connection: &Connection) -> Result<Vec<Turn>, String> {
    let mut statement = connection
        .prepare("SELECT question, answer FROM turns ORDER BY id")
        .map_err(database_error)?;
    let rows = statement
        .query_map([], |row| {
            Ok(Turn {
                question: row.get(0)?,
                answer: row.get(1)?,
            })
        })
        .map_err(database_error)?;
    rows.collect::<rusqlite::Result<_>>()
        .map_err(database_error)
}

#[tauri::command]
pub fn clear_recent(app: AppHandle) -> Result<(), String> {
    clear_turns(&mut open(&app)?)
}

fn clear_turns(connection: &mut Connection) -> Result<(), String> {
    let tx = connection.transaction().map_err(database_error)?;
    tx.execute("DELETE FROM turns", [])
        .map_err(database_error)?;
    tx.execute(
        "UPDATE memory_state SET history_revision = history_revision + 1 WHERE id = 1",
        [],
    )
    .map_err(database_error)?;
    tx.commit().map_err(database_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn persisted_chat_context_and_saved_memory_are_independent() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("memory.sqlite3");
        let mut db = open_database(&path).unwrap();
        assert!(remember(&db, "ฉันชอบคำตอบสั้น ๆ").unwrap());
        assert!(!remember(&db, " ฉันชอบคำตอบสั้น ๆ ").unwrap());
        let revision = history_revision(&db).unwrap();
        for turn in 1..=8 {
            save_turn(&mut db, revision, &format!("คำถาม {turn}"), "คำตอบ").unwrap();
        }
        drop(db);

        let mut db = open_database(&path).unwrap();
        let history = read_history(&db).unwrap();
        assert_eq!(history.len(), 8);
        assert_eq!(history[0].question, "คำถาม 1");
        assert_eq!(history[7].question, "คำถาม 8");
        let turns = recent(&db).unwrap();
        assert_eq!(turns.len(), 6);
        assert_eq!(turns[0].question, "คำถาม 3");
        assert_eq!(turns[5].question, "คำถาม 8");
        let older = relevant_older_turns(&db, "คำถาม 1").unwrap();
        assert_eq!(older[0].question, "คำถาม 1");
        assert_eq!(memories(&db).unwrap().len(), 1);
        clear_turns(&mut db).unwrap();
        save_turn(&mut db, revision, "คำถามเดิม", "คำตอบที่มาช้า").unwrap();
        assert!(read_history(&db).unwrap().is_empty());
        assert!(relevant_older_turns(&db, "คำถาม 1").unwrap().is_empty());
        assert!(forget(&db, "ฉันชอบคำตอบสั้น ๆ").unwrap());
        assert!(memories(&db).unwrap().is_empty());
    }
}
