use std::{
    sync::OnceLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use regex::Regex;
use tokio::{process::Command, time::timeout};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Request {
    cpu: bool,
    ram: bool,
    disk: bool,
    battery: bool,
    uptime: bool,
}

pub fn request(question: &str) -> Option<Request> {
    static METRICS: OnceLock<[Regex; 5]> = OnceLock::new();
    let patterns = METRICS.get_or_init(|| {
        [
            r"(?i)(?-u:\b)(?:cpu|cup)(?-u:\b)|ซีพียู",
            r"(?i)(?-u:\b)ram(?-u:\b)|แรม",
            r"(?i)(?-u:\b)(?:disk|ssd)(?-u:\b)|ดิสก์|พื้นที่(?:ว่าง|เก็บข้อมูล)",
            r"(?i)(?-u:\b)battery(?-u:\b)|แบต",
            r"(?i)(?-u:\b)uptime(?-u:\b)|เปิดเครื่องมานาน|เครื่องเปิดมานาน",
        ]
        .map(|pattern| Regex::new(pattern).expect("valid system status pattern"))
    });
    let overview = ["สถานะเครื่อง", "สถานะของเครื่อง", "สถานะระบบ", "สถานะ mac"]
        .iter()
        .any(|phrase| question.to_lowercase().contains(phrase));
    let [cpu, ram, disk, battery, uptime] = patterns
        .each_ref()
        .map(|pattern| pattern.is_match(question));
    let intent = [
        "เช็ก",
        "เช็ค",
        "ตรวจ",
        "อ่าน",
        "ดู",
        "เท่าไหร่",
        "เท่าไร",
        "ตอนนี้",
        "เหลือ",
        "ใช้ไป",
        "กี่",
        "มากี่",
        "ว่าง",
        "ของเครื่อง",
    ]
    .iter()
    .any(|phrase| question.contains(phrase));
    let bare = patterns.iter().any(|pattern| {
        pattern
            .find(question.trim_end_matches(['?', '？']).trim())
            .is_some_and(|hit| hit.as_str() == question.trim_end_matches(['?', '？']).trim())
    });
    if !(overview || ((intent || bare) && (cpu || ram || disk || battery || uptime))) {
        return None;
    }
    let all = overview && !(cpu || ram || disk || battery || uptime);
    Some(Request {
        cpu: all || cpu,
        ram: all || ram,
        disk: all || disk,
        battery: all || battery,
        uptime: all || uptime,
    })
}

async fn read(program: &str, args: &[&str]) -> Option<String> {
    let result = timeout(
        Duration::from_secs(5),
        Command::new(program)
            .args(args)
            .env("LC_ALL", "C")
            .kill_on_drop(true)
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    result
        .status
        .success()
        .then(|| String::from_utf8_lossy(&result.stdout).into_owned())
}

fn cpu_usage(top: &str) -> Option<f64> {
    let usage = top
        .lines()
        .rev()
        .find_map(|line| line.strip_prefix("CPU usage: "))?;
    let idle: f64 = usage
        .split(',')
        .next_back()?
        .trim()
        .strip_suffix("% idle")?
        .parse()
        .ok()?;
    Some((100.0 - idle).clamp(0.0, 100.0))
}

fn ram_usage(top: &str) -> Option<f64> {
    let used = top
        .lines()
        .rev()
        .find_map(|line| line.strip_prefix("PhysMem: "))?
        .split_whitespace()
        .next()?;
    let (number, unit) = used.split_at(used.len().checked_sub(1)?);
    let value: f64 = number.parse().ok()?;
    match unit {
        "K" => Some(value / (1024.0 * 1024.0)),
        "M" => Some(value / 1024.0),
        "G" => Some(value),
        "T" => Some(value * 1024.0),
        _ => None,
    }
}

fn disk_capacity(df: &str) -> Option<(f64, f64)> {
    let mut fields = df.lines().nth(1)?.split_whitespace();
    let total: f64 = fields.nth(1)?.parse().ok()?;
    let free: f64 = fields.nth(1)?.parse().ok()?;
    Some((free / 1048576.0, total / 1048576.0))
}

fn battery_status(pmset: &str) -> Option<(Option<u8>, bool, bool)> {
    let mut lines = pmset.lines();
    let source = lines.next()?;
    let battery = lines.find_map(|line| {
        let (before_percent, after_percent) = line.split_once('%')?;
        let percent = before_percent
            .split_whitespace()
            .last()?
            .parse::<u8>()
            .ok()?;
        let charging = after_percent
            .split(';')
            .any(|part| matches!(part.trim(), "charging" | "finishing charge"));
        Some((percent, charging))
    });
    Some((
        battery.map(|value| value.0),
        source.contains("AC Power"),
        battery.is_some_and(|value| value.1),
    ))
}

fn uptime_line(boot: &str) -> Option<String> {
    let seconds: u64 = boot
        .split_once("sec = ")?
        .1
        .split_once(',')?
        .0
        .trim()
        .parse()
        .ok()?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs();
    let minutes = now.saturating_sub(seconds) / 60;
    let days = minutes / 1440;
    let hours = minutes / 60 % 24;
    let minutes = minutes % 60;
    Some(if days > 0 {
        format!("เปิดเครื่องมา {days} วัน {hours} ชั่วโมง {minutes} นาที")
    } else {
        format!("เปิดเครื่องมา {hours} ชั่วโมง {minutes} นาที")
    })
}

#[derive(serde::Serialize)]
pub struct Snapshot {
    cpu: Option<f64>,
    ram: Option<(f64, f64)>,
    disk: Option<(f64, f64)>,
    battery: Option<(Option<u8>, bool, bool)>,
    uptime: Option<String>,
}

#[tauri::command]
pub async fn system_snapshot(load_only: Option<bool>) -> Snapshot {
    let full = !load_only.unwrap_or(false);
    collect(Request {
        cpu: true,
        ram: true,
        disk: full,
        battery: true,
        uptime: full,
    })
    .await
}

async fn collect(request: Request) -> Snapshot {
    let (top, total_ram, disk, battery, uptime) = tokio::join!(
        async {
            if request.cpu || request.ram {
                read("/usr/bin/top", &["-l", "2", "-s", "1", "-n", "0"]).await
            } else {
                None
            }
        },
        async {
            if request.ram {
                read("/usr/sbin/sysctl", &["-n", "hw.memsize"]).await
            } else {
                None
            }
        },
        async {
            if request.disk {
                read("/bin/df", &["-kP", "/System/Volumes/Data"]).await
            } else {
                None
            }
        },
        async {
            if request.battery {
                read("/usr/bin/pmset", &["-g", "batt"]).await
            } else {
                None
            }
        },
        async {
            if request.uptime {
                read("/usr/sbin/sysctl", &["-n", "kern.boottime"]).await
            } else {
                None
            }
        },
    );
    Snapshot {
        cpu: top.as_deref().and_then(cpu_usage),
        ram: top.as_deref().and_then(ram_usage).zip(
            total_ram
                .as_deref()
                .and_then(|v| v.trim().parse::<f64>().ok())
                .map(|bytes| bytes / 1073741824.0),
        ),
        disk: disk.as_deref().and_then(disk_capacity),
        battery: battery.as_deref().and_then(battery_status),
        uptime: uptime.as_deref().and_then(uptime_line),
    }
}

pub async fn report(request: Request) -> String {
    let snapshot = collect(request).await;
    [
        (
            snapshot
                .cpu
                .map(|usage| format!("ซีพียูใช้ {usage:.1} เปอร์เซ็นต์")),
            "อ่านการใช้งานซีพียูไม่ได้",
        ),
        (
            snapshot
                .ram
                .map(|(used, total)| format!("แรมใช้ {used:.1} จาก {total:.1} กิบิไบต์")),
            "อ่านการใช้งานแรมไม่ได้",
        ),
        (
            snapshot
                .disk
                .map(|(free, total)| format!("ดิสก์เหลือ {free:.1} จาก {total:.1} กิบิไบต์")),
            "อ่านพื้นที่ดิสก์ไม่ได้",
        ),
        (
            snapshot.battery.map(|(percent, plugged_in, charging)| {
                let source = if charging {
                    "กำลังชาร์จ"
                } else if plugged_in {
                    "เสียบไฟอยู่"
                } else {
                    "ใช้ไฟจากแบตเตอรี่"
                };
                match percent {
                    Some(percent) => format!("แบตเตอรี่เหลือ {percent} เปอร์เซ็นต์ ตอนนี้{source}"),
                    None => format!("{source} และไม่พบข้อมูลแบตเตอรี่"),
                }
            }),
            "อ่านสถานะแบตเตอรี่ไม่ได้",
        ),
        (snapshot.uptime, "อ่านเวลาเปิดเครื่องไม่ได้"),
    ]
    .into_iter()
    .zip([
        request.cpu,
        request.ram,
        request.disk,
        request.battery,
        request.uptime,
    ])
    .filter(|(_, enabled)| *enabled)
    .map(|((line, unavailable), _)| line.unwrap_or_else(|| unavailable.into()))
    .collect::<Vec<_>>()
    .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_device_status_requests() {
        assert_eq!(
            request("ช่วยเช็กสถานะเครื่อง"),
            Some(Request {
                cpu: true,
                ram: true,
                disk: true,
                battery: true,
                uptime: true
            })
        );
        assert_eq!(
            request("ตอนนี้ CUP กับ RAM ใช้เท่าไหร่?"),
            Some(Request {
                cpu: true,
                ram: true,
                ..Request::default()
            })
        );
        assert!(request("ตอนนี้CPUเท่าไหร่").is_some());
        assert!(request("CPU คืออะไร").is_none());
    }

    #[test]
    fn parses_macos_metrics() {
        let top = "CPU usage: 1% user, 2% sys, 97% idle\nCPU usage: 12% user, 8% sys, 80% idle\nPhysMem: 1024M used (512M wired), 1024M unused.";
        assert_eq!(cpu_usage(top), Some(20.0));
        assert_eq!(ram_usage(top), Some(1.0));
        assert_eq!(
            disk_capacity("Header\n/dev/disk3s5 4194304 3145728 1048576 75% /System/Volumes/Data"),
            Some((1.0, 4.0))
        );
        assert_eq!(battery_status("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=23658595)\t41%; discharging"), Some((Some(41), false, false)));
        assert_eq!(
            battery_status(
                "Now drawing from 'AC Power'\n -InternalBattery-0\t20%; charging; 1:20 remaining"
            ),
            Some((Some(20), true, true))
        );
        assert_eq!(
            battery_status(
                "Now drawing from 'AC Power'\n -InternalBattery-0\t100%; charged; 0:00 remaining"
            ),
            Some((Some(100), true, false))
        );
    }
}
