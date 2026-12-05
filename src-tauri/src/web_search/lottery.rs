use std::{sync::LazyLock, time::Duration};

use chrono::{Datelike, NaiveDate};
use regex::Regex;

use super::{fetch_public_page, page_excerpt, SearchAnswer, Source};

const MONTHS: [(&str, &str); 12] = [
    ("มกราคม", "มค"),
    ("กุมภาพันธ์", "กพ"),
    ("มีนาคม", "มีค"),
    ("เมษายน", "เมย"),
    ("พฤษภาคม", "พค"),
    ("มิถุนายน", "มิย"),
    ("กรกฎาคม", "กค"),
    ("สิงหาคม", "สค"),
    ("กันยายน", "กย"),
    ("ตุลาคม", "ตค"),
    ("พฤศจิกายน", "พย"),
    ("ธันวาคม", "ธค"),
];

pub(super) fn draw_date(text: &str) -> Option<NaiveDate> {
    static THAI_DATE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"\b([0-9]{1,2})\s*([ก-๙.]+)\s*(?:[พค]\.\s*ศ\.\s*)?([0-9]{4})\b").unwrap()
    });
    static ISO_DATE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\b[0-9]{4}-[0-9]{2}-[0-9]{2}\b").unwrap());
    if let Some(date) = ISO_DATE.find(text) {
        return NaiveDate::parse_from_str(date.as_str(), "%Y-%m-%d").ok();
    }

    let date = THAI_DATE.captures(text)?;
    let day = date[1].parse().ok()?;
    let month = date[2].replace('.', "");
    let month = MONTHS
        .iter()
        .position(|&(full, short)| month == full || month == short)? as u32
        + 1;
    let year: i32 = date[3].parse().ok()?;
    NaiveDate::from_ymd_opt(if year >= 2400 { year - 543 } else { year }, month, day)
}

fn numbers_after_heading<'a>(
    lines: &[&'a str],
    heading: &str,
    digits: usize,
    count: usize,
) -> Option<Vec<String>> {
    let start = lines.iter().position(|line| *line == heading)?;
    let mut numbers = Vec::with_capacity(count);
    for line in lines.iter().skip(start + 1) {
        if line.starts_with("รางวัล") || line.starts_with("เลข") || line.starts_with("งวด")
        {
            break;
        }
        let number: String = line.split_whitespace().collect();
        if number.len() == digits
            && number.bytes().all(|byte| byte.is_ascii_digit())
            && !numbers.contains(&number)
        {
            numbers.push(number);
            if numbers.len() == count {
                return Some(numbers);
            }
        }
    }
    None
}

fn draw_answer(date: NaiveDate, text: &str) -> Option<String> {
    let lines: Vec<_> = text.lines().map(str::trim).collect();
    let displayed_date = lines
        .iter()
        .find_map(|line| line.strip_prefix("งวดประจำวันที่").and_then(draw_date))?;
    if displayed_date != date {
        return None;
    }

    let first = numbers_after_heading(&lines, "รางวัลที่ 1", 6, 1)?.join(", ");
    let front = numbers_after_heading(&lines, "เลขหน้า 3 ตัว", 3, 2)?.join(", ");
    let back = numbers_after_heading(&lines, "เลขท้าย 3 ตัว", 3, 2)?.join(", ");
    let last = numbers_after_heading(&lines, "เลขท้าย 2 ตัว", 2, 1)?.join(", ");
    let month = MONTHS[date.month0() as usize].0;
    let mut answer = format!(
        "สลากกินแบ่งรัฐบาล งวด {} {month} {}\n\nรางวัลที่ 1 {first}\nเลขหน้า 3 ตัว {front}\nเลขท้าย 3 ตัว {back}\nเลขท้าย 2 ตัว {last}",
        date.day(),
        date.year() + 543,
    );
    if let Some(near) = numbers_after_heading(&lines, "รางวัลข้างเคียงรางวัลที่ 1", 6, 2)
    {
        answer.push_str(&format!("\nรางวัลข้างเคียงรางวัลที่ 1 {}", near.join(", ")));
    }
    Some(answer)
}

pub(super) async fn search_draw(question: &str) -> Option<SearchAnswer> {
    let date = draw_date(question)?;
    let url = format!("https://www.pptvhd36.com/lotto/check?date={date}");
    let (url, html) = tokio::time::timeout(Duration::from_secs(8), fetch_public_page(&url))
        .await
        .ok()??;
    if url.domain() != Some("www.pptvhd36.com") {
        return None;
    }
    let answer = draw_answer(date, &page_excerpt(&html))?;
    Some(SearchAnswer {
        answer,
        sources: vec![Source {
            title: "ผลสลากกินแบ่งรัฐบาล · PPTVHD36".into(),
            url: url.to_string(),
        }],
        needs_clarification: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_draw_dates_in_both_calendar_eras() {
        let date = NaiveDate::from_ymd_opt(2026, 12, 1);
        assert_eq!(draw_date("สลากกินแบ่งรัฐบาลงวด 1 ธ.ค. 2026\\"), date);
        assert_eq!(draw_date("1 ธันวาคม 2569"), date);
        assert_eq!(draw_date("2026-12-01"), date);
        assert_eq!(draw_date("31 ก.พ. 2026"), None);
    }

    #[test]
    fn shows_results_only_if_the_page_matches_the_draw() {
        let text = "งวดประจำวันที่ 1 ธันวาคม 2569\nรางวัลที่ 1\nมี 1 รางวัลๆละ 6,000,000 บาท\n0 1 2 3 4 5\nเลขหน้า 3 ตัว\n001\n456\nเลขท้าย 3 ตัว\n789\n032\nเลขท้าย 2 ตัว\n07";
        let date = draw_date("2026-12-01").unwrap();
        let answer = draw_answer(date, text).unwrap();
        assert!(answer.contains("รางวัลที่ 1 012345"));
        assert!(answer.contains("เลขท้าย 2 ตัว 07"));
        assert!(draw_answer(draw_date("2026-11-16").unwrap(), text).is_none());
        assert!(draw_answer(date, "งวดประจำวันที่ 1 ธันวาคม 2569").is_none());
    }
}
