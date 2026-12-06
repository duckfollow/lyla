use chrono::{Datelike, Days, Local, NaiveDate, NaiveTime, Timelike};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::memory;

#[derive(Deserialize, Serialize)]
pub struct Draft {
    kind: String,
    title: String,
    day: String,
    time: Option<String>,
    end_day: Option<String>,
}

#[derive(Serialize)]
pub struct Item {
    id: i64,
    #[serde(flatten)]
    draft: Draft,
    done: bool,
}

#[derive(Serialize)]
pub struct Reply {
    reply: String,
    drafts: Vec<Draft>,
}

fn db_error(error: rusqlite::Error) -> String {
    eprintln!("LYLA agenda: {error}");
    "อ่านหรือบันทึกตารางงานไม่ได้".into()
}

fn date(value: &str) -> Result<NaiveDate, String> {
    NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| "เลือกวันที่ให้ถูกต้อง".into())
}

fn query_items(
    db: &Connection,
    sql: &str,
    values: impl rusqlite::Params,
) -> Result<Vec<Item>, String> {
    let mut statement = db.prepare(sql).map_err(db_error)?;
    let rows = statement
        .query_map(values, |row| {
            Ok(Item {
                id: row.get(0)?,
                draft: Draft {
                    kind: row.get(1)?,
                    title: row.get(2)?,
                    day: row.get(3)?,
                    time: row.get(4)?,
                    end_day: row.get(6)?,
                },
                done: row.get(5)?,
            })
        })
        .map_err(db_error)?;
    rows.collect::<rusqlite::Result<_>>().map_err(db_error)
}

fn list(db: &Connection, day: NaiveDate) -> Result<Vec<Item>, String> {
    query_items(
        db,
        "SELECT id, kind, title, day, time, done, end_day FROM agenda LEFT JOIN agenda_spans ON agenda_id = id
         WHERE day = ?1 OR (kind = 'event' AND day < ?1 AND end_day >= ?1) OR (kind = 'task' AND done = 0 AND day < ?1 AND ?1 = ?2)
         ORDER BY day, kind, time, id",
        params![day.to_string(), Local::now().date_naive().to_string()],
    )
}

fn calendar_items(db: &Connection, start: NaiveDate, end: NaiveDate) -> Result<Vec<Item>, String> {
    if !(0..42).contains(&(end - start).num_days()) {
        return Err("ช่วงวันที่ของปฏิทินไม่ถูกต้อง".into());
    }
    query_items(
        db,
        "SELECT id, kind, title, day, time, done, end_day FROM agenda LEFT JOIN agenda_spans ON agenda_id = id
         WHERE day <= ?2 AND COALESCE(end_day, day) >= ?1
         ORDER BY day, kind, time, id",
        params![start.to_string(), end.to_string()],
    )
}

#[tauri::command]
pub fn agenda_calendar(app: AppHandle, start: String, end: String) -> Result<Vec<Item>, String> {
    calendar_items(&memory::open(&app)?, date(&start)?, date(&end)?)
}

fn save(db: &rusqlite::Transaction<'_>, draft: Draft) -> Result<(), String> {
    let day = date(&draft.day)?;
    let title = draft.title.trim();
    if title.is_empty() || title.chars().count() > 240 {
        return Err("ใส่ชื่องานหรือนัดหมายความยาว 1 ถึง 240 ตัวอักษร".into());
    }
    let time = match draft.kind.as_str() {
        "event" => draft
            .time
            .as_deref()
            .filter(|time| !time.is_empty())
            .map(|time| {
                NaiveTime::parse_from_str(time, "%H:%M")
                    .map(|time| time.format("%H:%M").to_string())
                    .map_err(|_| "เลือกเวลานัดหมายให้ถูกต้อง")
            })
            .transpose()?,
        "task" => None,
        _ => return Err("ประเภทของรายการไม่ถูกต้อง".into()),
    };
    let end = draft.end_day.as_deref().map(date).transpose()?;
    if end.is_some_and(|end| draft.kind != "event" || end < day || (end - day).num_days() > 365) {
        return Err("ช่วงวันที่นัดหมายไม่ถูกต้อง".into());
    }
    db.execute(
        "INSERT INTO agenda(kind, title, day, time) VALUES (?1, ?2, ?3, ?4)",
        params![draft.kind, title, day.to_string(), time],
    )
    .map_err(db_error)?;
    if let Some(end) = end.filter(|end| *end > day) {
        db.execute(
            "INSERT INTO agenda_spans VALUES (?1, ?2)",
            params![db.last_insert_rowid(), end.to_string()],
        )
        .map_err(db_error)?;
    }
    Ok(())
}

fn save_batch(db: &Connection, drafts: Vec<Draft>) -> Result<(), String> {
    if drafts.is_empty() || drafts.len() > 30 {
        return Err("บันทึกได้ครั้งละ 1 ถึง 30 รายการ".into());
    }
    let transaction = db.unchecked_transaction().map_err(db_error)?;
    for draft in drafts {
        save(&transaction, draft)?;
    }
    transaction.commit().map_err(db_error)
}

#[tauri::command]
pub fn agenda_items(app: AppHandle, day: String) -> Result<Vec<Item>, String> {
    list(&memory::open(&app)?, date(&day)?)
}

#[tauri::command]
pub fn save_agenda_item(app: AppHandle, draft: Draft) -> Result<(), String> {
    save_batch(&memory::open(&app)?, vec![draft])
}

#[tauri::command]
pub fn save_agenda_batch(app: AppHandle, drafts: Vec<Draft>) -> Result<(), String> {
    save_batch(&memory::open(&app)?, drafts)
}

#[tauri::command]
pub fn set_agenda_done(app: AppHandle, id: i64, done: bool) -> Result<(), String> {
    let changed = memory::open(&app)?
        .execute(
            "UPDATE agenda SET done = ?1 WHERE id = ?2 AND kind = 'task'",
            params![done, id],
        )
        .map_err(db_error)?;
    if changed == 0 {
        return Err("ไม่พบงานนี้".into());
    }
    Ok(())
}

const WEEKDAYS: [&str; 7] = [
    "วันจันทร์",
    "วันอังคาร",
    "วันพุธ",
    "วันพฤหัสบดี",
    "วันศุกร์",
    "วันเสาร์",
    "วันอาทิตย์",
];

fn split_day(text: &str, today: NaiveDate) -> (&str, NaiveDate, &str) {
    if let Some((title, rest)) = text.split_once("พรุ่งนี้") {
        return (title.trim(), today.succ_opt().unwrap_or(today), rest.trim());
    }
    if let Some((title, rest)) = text.split_once("วันนี้") {
        return (title.trim(), today, rest.trim());
    }
    for (index, weekday) in WEEKDAYS.iter().enumerate() {
        if let Some((title, rest)) = text.split_once(weekday) {
            let offset = (7 + index as u64 - u64::from(today.weekday().num_days_from_monday())) % 7;
            return (
                title.trim(),
                today.checked_add_days(Days::new(offset)).unwrap_or(today),
                rest.trim(),
            );
        }
    }
    (text.trim(), today, "")
}

fn appointment_time(text: &str) -> Option<String> {
    let text = text.trim().trim_end_matches("น.").trim();
    let time = NaiveTime::parse_from_str(text, "%H:%M").ok().or_else(|| {
        let hour_word = text.strip_prefix("บ่าย")?.trim();
        let half = hour_word.ends_with("ครึ่ง");
        let hour_word = hour_word.trim_end_matches("ครึ่ง").trim();
        let hour_word = hour_word.trim_end_matches("โมง").trim();
        let hour = match hour_word {
            "โมง" | "หนึ่ง" | "1" => 13,
            "สอง" | "2" => 14,
            "สาม" | "3" => 15,
            "" if text.contains("โมง") => 13,
            _ => return None,
        };
        NaiveTime::from_hms_opt(hour, if half { 30 } else { 0 }, 0)
    })?;
    Some(time.format("%H:%M").to_string())
}

fn spoken_time(text: &str) -> String {
    match NaiveTime::parse_from_str(text, "%H:%M") {
        Ok(time) => format!("{} นาฬิกา {} นาที", time.hour(), time.minute()),
        Err(_) => text.into(),
    }
}

fn summarized(items: Vec<Item>, question: &str, day_label: &str) -> String {
    let appointments = question.contains("นัด");
    let tasks = question.contains("งาน") && !appointments;
    let lines: Vec<_> = items
        .into_iter()
        .filter_map(|item| {
            let draft = item.draft;
            match (draft.kind.as_str(), draft.time) {
                ("event", Some(time)) if !tasks => {
                    Some(format!("{} นัด {}", spoken_time(&time), draft.title))
                }
                ("event", None) if !tasks => Some(format!("นัด {} ตลอดวัน", draft.title)),
                ("task", _) if !appointments && !item.done => {
                    Some(format!("งานที่ต้องทำ {}", draft.title))
                }
                _ => None,
            }
        })
        .collect();
    if lines.is_empty() {
        format!("{day_label}ยังไม่มีรายการค่ะ")
    } else {
        format!(
            "{day_label}มี {} รายการค่ะ\n{}",
            lines.len(),
            lines.join("\n")
        )
    }
}

const MONTHS: [[&str; 3]; 12] = [
    ["มกราคม", "มกรา", "ม.ค."],
    ["กุมภาพันธ์", "กุมภา", "ก.พ."],
    ["มีนาคม", "มีนา", "มี.ค."],
    ["เมษายน", "เมษา", "เม.ย."],
    ["พฤษภาคม", "พฤษภา", "พ.ค."],
    ["มิถุนายน", "มิถุนา", "มิ.ย."],
    ["กรกฎาคม", "กรกฎา", "ก.ค."],
    ["สิงหาคม", "สิงหา", "ส.ค."],
    ["กันยายน", "กันยา", "ก.ย."],
    ["ตุลาคม", "ตุลา", "ต.ค."],
    ["พฤศจิกายน", "พฤศจิกา", "พ.ย."],
    ["ธันวาคม", "ธันวา", "ธ.ค."],
];
fn month_number(alias: &str) -> Option<u32> {
    MONTHS
        .iter()
        .position(|aliases| {
            aliases
                .iter()
                .any(|name| name.trim_end_matches('.') == alias.trim_end_matches('.'))
        })
        .map(|index| index as u32 + 1)
}

fn calendar_question(text: &str, today: NaiveDate) -> Option<Result<NaiveDate, &'static str>> {
    const INTENTS: [&str; 10] = [
        "ต้องทำอะไร",
        "ทำอะไรบ้าง",
        "มีอะไร",
        "มีงาน",
        "มีนัด",
        "นัดอะไร",
        "งานอะไร",
        "ตาราง",
        "ปฏิทิน",
        "สรุป",
    ];
    if !INTENTS.iter().any(|intent| text.contains(intent))
        || ["เพิ่มนัด", "เพิ่มงาน"]
            .iter()
            .any(|prefix| text.starts_with(prefix))
    {
        return None;
    }

    calendar_date(text, today).map(|(date, _)| date)
}

fn calendar_date(
    text: &str,
    today: NaiveDate,
) -> Option<(Result<NaiveDate, &'static str>, std::ops::Range<usize>)> {
    static DATE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let pattern = DATE.get_or_init(|| {
        let mut names: Vec<_> = MONTHS.iter().flatten().copied().collect();
        names.sort_by_key(|name| std::cmp::Reverse(name.len()));
        let names = names.into_iter().map(|name| {
            if let Some(abbreviated) = name.strip_suffix('.') {
                format!(r"{}\.?", regex::escape(abbreviated))
            } else {
                regex::escape(name)
            }
        }).collect::<Vec<_>>().join("|");
        regex::Regex::new(&format!(
            r"(?:^|[^0-9๐-๙])(?:วันที่\s*)?([0-9๐-๙]{{1,2}})\s*({names})(?:\s*(?:พ\.?\s*ศ\.?\s*|ค\.?\s*ศ\.?\s*)?([0-9๐-๙]{{4}}))?"
        )).expect("valid Thai calendar date pattern")
    });
    fn number(value: &str) -> Option<u32> {
        value.chars().try_fold(0_u32, |number, character| {
            let digit = match character {
                '๐'..='๙' => character as u32 - '๐' as u32,
                other => other.to_digit(10)?,
            };
            Some(number * 10 + digit)
        })
    }

    let found = pattern.captures(text)?;
    let day = number(&found[1])?;
    let month = month_number(&found[2])?;
    let year = found
        .get(3)
        .and_then(|value| number(value.as_str()))
        .map(|year| {
            if year >= 2400 {
                year as i32 - 543
            } else {
                year as i32
            }
        })
        .unwrap_or_else(|| today.year());
    Some((
        NaiveDate::from_ymd_opt(year, month, day).ok_or("วันที่นี้ไม่มีในปฏิทินค่ะ ลองตรวจวันกับเดือนอีกครั้ง"),
        found.get(0)?.range(),
    ))
}

fn conversational_appointment(text: &str, today: NaiveDate) -> Option<Result<Draft, &'static str>> {
    let starts_with_dated_entry = text
        .strip_prefix("เพิ่มนัด")
        .or_else(|| text.strip_prefix("นัด"))
        .is_some_and(|details| {
            details
                .trim_start()
                .starts_with(|c: char| c.is_ascii_digit())
        });
    if starts_with_dated_entry
        || text.contains(['\n', '\\'])
        || ["หรือยัง", "รึยัง", "ไหม", "หรือเปล่า"]
            .iter()
            .any(|word| text.contains(word))
    {
        return None;
    }

    static ACTION: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let action = ACTION
        .get_or_init(|| {
            regex::Regex::new(
        r"(?:ช่วย\s*|รวมถึง\s*|แล้วก็\s*)?(?:เพิ่มนัด(?:หมาย)?(?:\s*(?:ไป)?\s*(?:ใน|ลง)?\s*ปฏิทิน)?|ลงปฏิทิน)"
    ).expect("valid appointment action pattern")
        })
        .find(text)?;
    let before_action = text[..action.start()].trim_end();
    if ["ไม่", "ไม่ได้", "ห้าม", "อย่า"]
        .iter()
        .any(|word| before_action.ends_with(word))
    {
        return None;
    }

    let (day, date_range) = calendar_date(text, today)?;
    let day = match day {
        Ok(day) => day,
        Err(error) => return Some(Err(error)),
    };
    let date_first = date_range.end <= action.start();
    let candidate = if date_first {
        let detail = &text[date_range.end..action.start()];
        if detail.trim().is_empty() {
            &text[..date_range.start]
        } else {
            detail
        }
    } else {
        let detail = &text[action.end()..date_range.start];
        if detail.trim().is_empty() {
            &text[date_range.end..]
        } else {
            detail
        }
    };
    static POLITE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let title = POLITE.get_or_init(|| regex::Regex::new(
        r"^(?:(?:นะ|เธอเลยต้อง|เธอต้อง|เลยต้อง|ต้อง|ขอให้)\s*)+|(?:\s|ด้วยนะ|ด้วยค่ะ|ด้วยครับ|นะคะ|นะครับ|ค่ะ|ครับ|นะ)+$"
    ).expect("valid appointment filler pattern")).replace_all(candidate.trim(), "");
    if title.is_empty() || title.chars().count() > 240 {
        return Some(Err(
            "บอกชื่อนัดด้วยนะคะ เช่น เพิ่มนัดวันที่ 11 ธันวาคม เตรียมตัวสำหรับงานมอเตอร์โชว์",
        ));
    }
    Some(Ok(Draft {
        kind: "event".into(),
        title: title.into_owned(),
        day: day.to_string(),
        time: None,
        end_day: None,
    }))
}

fn dated_drafts(text: &str, today: NaiveDate) -> Result<Vec<Draft>, String> {
    static DAY_PREFIX: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let pattern = DAY_PREFIX.get_or_init(|| {
        regex::Regex::new(r"^([0-9]{1,2})(?:\s*[-–—]\s*([0-9]{1,2}))?\s+(.+)$").unwrap()
    });
    let mut month = today.month();
    let mut year = today.year();
    let mut drafts = Vec::new();
    let text = text.replace("&#x20;", " ");
    for line in text
        .split(['\n', '\\'])
        .map(str::trim)
        .filter(|line| !line.is_empty())
    {
        let invalid = || format!("อ่านวันที่หรือชื่อนัดจากบรรทัดนี้ไม่ได้ค่ะ: {line}");
        let captures = pattern.captures(line).ok_or_else(invalid)?;
        let start: u32 = captures[1].parse().map_err(|_| invalid())?;
        let rest = captures[3].trim();
        let (first, remaining) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
        let title = if let Some(selected) = month_number(first) {
            if selected < month {
                year += 1;
            }
            month = selected;
            remaining.trim()
        } else {
            rest
        };
        if title.is_empty() || title.chars().count() > 240 || drafts.len() == 30 {
            return Err(invalid());
        }
        let day = NaiveDate::from_ymd_opt(year, month, start).ok_or_else(invalid)?;
        let end_day = captures
            .get(2)
            .map(|end| {
                let number = end.as_str().parse::<u32>().map_err(|_| invalid())?;
                NaiveDate::from_ymd_opt(year, month, number)
                    .filter(|end_day| *end_day >= day)
                    .map(|end_day| end_day.to_string())
                    .ok_or_else(invalid)
            })
            .transpose()?;
        drafts.push(Draft {
            kind: "event".into(),
            title: title.into(),
            day: day.to_string(),
            time: None,
            end_day,
        });
    }
    if drafts.is_empty() {
        return Err("ระบุวันและชื่อนัด เช่น 11 ธันวา ทำใบขับขี่".into());
    }
    Ok(drafts)
}

fn command(db: &Connection, text: &str, today: NaiveDate) -> Result<Option<Reply>, String> {
    let text = text.trim().trim_end_matches(['?', '？']).trim();
    let reply = |reply: String| {
        Some(Reply {
            reply,
            drafts: Vec::new(),
        })
    };

    if let Some(requested) = conversational_appointment(text, today) {
        return Ok(match requested {
            Ok(draft) => Some(Reply {
                reply: format!(
                    "เตรียมร่างนัด {} ไว้แล้วค่ะ ตรวจวันที่และกดบันทึกในปฏิทินได้เลย",
                    draft.title
                ),
                drafts: vec![draft],
            }),
            Err(message) => reply(message.into()),
        });
    }

    if let Some(requested) = calendar_question(text, today) {
        let day = match requested {
            Ok(day) => day,
            Err(message) => return Ok(reply(message.into())),
        };
        let month = MONTHS[day.month0() as usize][0];
        let label = format!("วันที่ {} {} {} ", day.day(), month, day.year() + 543);
        return Ok(reply(summarized(
            calendar_items(db, day, day)?,
            text,
            &label,
        )));
    }

    if matches!(
        text,
        "วันนี้"
            | "สรุปวันนี้"
            | "ตารางวันนี้"
            | "วันนี้มีนัดอะไรบ้าง"
            | "วันนี้มีงานอะไรบ้าง"
            | "วันนี้ต้องทำอะไรบ้าง"
            | "พรุ่งนี้มีนัดอะไรบ้าง"
            | "พรุ่งนี้มีงานอะไรบ้าง"
    ) {
        let tomorrow = text.starts_with("พรุ่งนี้");
        let day = if tomorrow {
            today.succ_opt().unwrap_or(today)
        } else {
            today
        };
        let day_label = if tomorrow {
            "พรุ่งนี้"
        } else {
            "วันนี้"
        };
        return Ok(reply(summarized(list(db, day)?, text, day_label)));
    }
    if let Some(title) = text.strip_prefix("เพิ่มงาน") {
        let (title, day, remainder) = split_day(title, today);
        if title.is_empty() || !remainder.is_empty() {
            return Ok(reply(
                "ระบุชื่องานแล้วตามด้วยวัน เช่น เพิ่มงานส่งใบเสนอราคาพรุ่งนี้".into(),
            ));
        }
        save_batch(
            db,
            vec![Draft {
                kind: "task".into(),
                title: title.into(),
                day: day.to_string(),
                time: None,
                end_day: None,
            }],
        )?;
        return Ok(reply(format!(
            "เพิ่มงาน {title} แล้วค่ะ กำหนดส่งวันที่ {}",
            day.format("%d/%m/%Y")
        )));
    }
    if let Some(details) = text
        .strip_prefix("เพิ่มนัด")
        .or_else(|| text.strip_prefix("นัด"))
    {
        if details
            .trim_start()
            .starts_with(|c: char| c.is_ascii_digit())
            || details.trim_start().starts_with('\\')
        {
            return Ok(match dated_drafts(details, today) {
                Ok(drafts) => Some(Reply {
                    reply: format!("เตรียมนัด {} รายการแล้วค่ะ ตรวจวันที่แล้วกดบันทึกได้เลย", drafts.len()),
                    drafts,
                }),
                Err(message) => reply(message),
            });
        }
        let (title, day, rest) = split_day(details, today);
        if title.is_empty()
            || rest.is_empty()
                && !details.contains("วันนี้")
                && !details.contains("พรุ่งนี้")
                && !WEEKDAYS.iter().any(|weekday| details.contains(weekday))
        {
            return Ok(None);
        }
        return Ok(Some(Reply {
            reply: "ตรวจวันและเวลานัดในหน้า วันนี้ แล้วกดบันทึกได้เลยค่ะ".into(),
            drafts: vec![Draft {
                kind: "event".into(),
                title: title.into(),
                day: day.to_string(),
                time: appointment_time(rest),
                end_day: None,
            }],
        }));
    }
    if let Some(title) = text
        .strip_prefix("งาน")
        .and_then(|text| text.strip_suffix("เสร็จแล้ว"))
    {
        let title = title.trim();
        let changed = db
            .execute(
                "UPDATE agenda SET done = 1 WHERE kind = 'task' AND done = 0 AND title = ?1
             AND (SELECT count(*) FROM agenda WHERE kind = 'task' AND done = 0 AND title = ?1) = 1",
                [title],
            )
            .map_err(db_error)?;
        let message = if changed == 1 {
            format!("ทำเครื่องหมายว่างาน {title} เสร็จแล้วค่ะ")
        } else {
            "หางานที่ตรงกันเพียงรายการเดียวไม่ได้ค่ะ เลือกงานจากหน้า วันนี้ ได้เลย".into()
        };
        return Ok(reply(message));
    }
    Ok(None)
}

#[tauri::command]
pub fn agenda_command(app: AppHandle, text: String) -> Result<Option<Reply>, String> {
    command(&memory::open(&app)?, &text, Local::now().date_naive())
}

#[tauri::command]
pub fn agenda_startup_summary(app: AppHandle) -> Result<Option<String>, String> {
    let items = list(&memory::open(&app)?, Local::now().date_naive())?;
    Ok(items
        .iter()
        .any(|item| !item.done)
        .then(|| summarized(items, "", "วันนี้")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prepares_conversational_appointments_before_calendar_lookup() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 6).unwrap();
        let directory = tempfile::tempdir().unwrap();
        let db = memory::open_database(&directory.path().join("test.sqlite3")).unwrap();
        let phrase =
            "วันที่ 11 ธันวาคม นะ เธอเลยต้องเตรียมตัวสำหรับงานมอเตอร์โชว์ด้วยนะ รวมถึงเพิ่มนัดไปในปฏิทินแล้วนะ";
        let draft = command(&db, phrase, today)
            .unwrap()
            .unwrap()
            .drafts
            .pop()
            .unwrap();
        assert_eq!(draft.title, "เตรียมตัวสำหรับงานมอเตอร์โชว์");
        assert_eq!(draft.day, "2026-12-11");
        let day = date(&draft.day).unwrap();
        assert!(list(&db, day).unwrap().is_empty());
        save_batch(&db, vec![draft]).unwrap();
        assert!(command(&db, "วันที่ 11 ธ.ค ต้องทำอะไร", today)
            .unwrap()
            .unwrap()
            .reply
            .contains("มอเตอร์โชว์"));
        assert!(conversational_appointment("ช่วยเพิ่มนัดประชุม วันที่ ๑๑ ธันวาคม", today).is_some());
        assert!(conversational_appointment("วันที่ 11 ธันวาคม อย่าเพิ่มนัดประชุม", today).is_none());
    }

    #[test]
    fn answers_from_the_calendar_for_thai_dates() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 6).unwrap();
        let temporary = tempfile::tempdir().unwrap();
        let db = memory::open_database(&temporary.path().join("test.sqlite3")).unwrap();
        save_batch(
            &db,
            dated_drafts("11 ธันวา ทำใบขับขี่\n12 ธันวา นัดดูพลุ", today).unwrap(),
        )
        .unwrap();
        for question in [
            "วันที่ 11 ธ.ค  ต้องทำอะไร",
            "วันที่ ๑๑ ธันวาคม พ.ศ. ๒๕๖๙ มีนัดอะไรบ้าง?",
            "มีอะไรในปฏิทินวันที่ 11 ธ.ค. 2026",
        ] {
            let answer = command(&db, question, today).unwrap().unwrap().reply;
            assert!(answer.contains("ทำใบขับขี่"), "{answer}");
            assert!(!answer.contains("ดูพลุ"), "{answer}");
        }
        let empty = command(&db, "วันที่ 13 ธันวา ต้องทำอะไร", today)
            .unwrap()
            .unwrap()
            .reply;
        assert!(empty.contains("ยังไม่มีรายการ"));
        let invalid = command(&db, "วันที่ 31 พ.ย. มีนัดอะไร", today)
            .unwrap()
            .unwrap()
            .reply;
        assert!(invalid.contains("วันที่นี้ไม่มีในปฏิทิน"));
    }

    #[test]
    fn batches_thai_dates_and_keeps_a_range_as_one_appointment() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 6).unwrap();
        let drafts = dated_drafts(
            "\n11 ธันวา ทำใบขับขี่\n12 ธันวา นัดดูพลุ\n19-20 แคมป์\n31 เคาน์ดาวน์ ปีใหม่",
            today,
        )
        .unwrap();
        assert_eq!(drafts.len(), 4);
        assert_eq!(drafts[2].end_day.as_deref(), Some("2026-12-20"));
        assert_eq!(drafts[3].day, "2026-12-31");
        assert!(dated_drafts("32 ธันวา ผิดวัน", today).is_err());
        let temporary = tempfile::tempdir().unwrap();
        let db = memory::open_database(&temporary.path().join("test.sqlite3")).unwrap();
        save_batch(&db, drafts).unwrap();
        let start = date("2026-12-19").unwrap();
        let end = date("2026-12-20").unwrap();
        assert_eq!(
            list(&db, start).unwrap()[0].id,
            list(&db, end).unwrap()[0].id
        );
        assert_eq!(calendar_items(&db, end, end).unwrap().len(), 1);
        assert!(summarized(list(&db, end).unwrap(), "นัด", "วันนี้").contains("แคมป์"));
    }

    #[test]
    fn saves_tasks_and_requires_confirmation_for_appointments() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("test.sqlite3");
        let today = NaiveDate::from_ymd_opt(2026, 12, 6).unwrap();
        let tomorrow = today.succ_opt().unwrap();
        let db = memory::open_database(&path).unwrap();

        assert!(command(&db, "วันนี้มีนัดอะไรบ้าง?", today)
            .unwrap()
            .unwrap()
            .reply
            .contains("ยังไม่มี"));
        command(&db, "เพิ่มงานส่งใบเสนอราคาพรุ่งนี้", today).unwrap();
        assert_eq!(list(&db, tomorrow).unwrap().len(), 1);
        command(&db, "งานส่งใบเสนอราคาเสร็จแล้ว", today).unwrap();
        assert!(list(&db, tomorrow).unwrap()[0].done);

        let draft = command(&db, "นัดคุยงานวันศุกร์บ่ายสองครึ่ง", today)
            .unwrap()
            .unwrap()
            .drafts
            .pop()
            .unwrap();
        let friday = NaiveDate::from_ymd_opt(2026, 12, 11).unwrap();
        assert_eq!(draft.day, friday.to_string());
        assert_eq!(draft.time.as_deref(), Some("14:30"));
        assert!(list(&db, friday).unwrap().is_empty());
        save_batch(&db, vec![draft]).unwrap();
        drop(db);

        let reopened = memory::open_database(&path).unwrap();
        assert_eq!(list(&reopened, friday).unwrap()[0].draft.title, "คุยงาน");
        assert!(list(&reopened, tomorrow).unwrap()[0].done);
        let calendar = calendar_items(&reopened, tomorrow, friday).unwrap();
        assert_eq!(calendar.len(), 2);
        assert_eq!(calendar[1].draft.day, friday.to_string());
    }
}
