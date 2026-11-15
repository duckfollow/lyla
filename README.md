# LYLA Music

A personal iPhone music-video library with a paper-and-ink interface, a hand-drawn LYLA mascot, and vinyl or cassette artwork that moves while the video plays.

| Screen | What you can do |
| --- | --- |
| Home | Open Search. |
| Search | Search music videos in LYLA with a connected Google account. |
| Library | Reopen favorites and playlists. Tap + to create a playlist or swipe left to remove an item. |
| Now Playing | Use YouTube’s video controls, pick Vinyl or Cassette, favorite a video, or add it to a playlist. |

## Run on an iPhone or Simulator

1. Open [LYLA-Music.xcodeproj](LYLA-Music.xcodeproj) in Xcode 16 or later.
2. Select the **LYLA Music** scheme and an iPhone running iOS 17 or later.
3. For a physical iPhone, select your team under **Signing & Capabilities**. Change the bundle identifier if your team needs a unique one.
4. Press **Run**, then connect a YouTube account using the steps below.

## Find and open a video

After connecting your Google account, enter a song or artist and tap **Search in LYLA**. Tap a result to start a queue from that position. In-app search uses the YouTube Data API and the Google project's search quota.

SwiftData keeps favorites and playlist order locally using video IDs.

## Connect a YouTube account

Search and YouTube playlists use Google Sign-In with an iOS OAuth client ID. Each user signs in and grants read access. No Google API key is required.

1. Create a Google Cloud project and enable [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com).
2. Configure [Google Auth Platform](https://console.cloud.google.com/auth/overview). If your OAuth app is in testing, add your Google account under **Audience → Test users**. Configure the read-only YouTube scope, `https://www.googleapis.com/auth/youtube.readonly`, under **Data Access**.
3. Under **Clients**, create an **iOS** OAuth client with the bundle identifier from the **LYLA Music** target. The default is `com.tankps.lylamusic`.
4. In [LYLA-Music-Info.plist](LYLA-Music-Info.plist), set `GIDClientID` to the client ID. Replace the placeholder under `CFBundleURLSchemes` with the reversed client ID. For example, `123-example.apps.googleusercontent.com` becomes `com.googleusercontent.apps.123-example`.
5. Build and run, then open **Library → YouTube playlists → Sign in with Google**. Choose a playlist and tap a video to open Now Playing.

This integration lists playlists available through YouTube Data API. [Google Sign-In iOS setup](https://developers.google.com/identity/sign-in/ios/start-integrating)

## YouTube playback

Open a local or YouTube playlist and tap **Open playlist queue**, or tap a track to start the queue at that position. You can also open a queue by tapping a favorite. In Now Playing, use **Previous**, **Next**, or **Queue** to select a video. Use **Shuffle** to reorder the queue and **Repeat** to loop one video or the whole queue. Now Playing pins the full-width YouTube player at the top. Below it, switch between **Vinyl** and **Cassette** artwork without interrupting playback. Use the large **Play / Pause** button under the track title or the controls in the YouTube player. The first video waits for you to tap Play. Queue transitions try to start the next video once the player is visible. If the web player blocks autoplay, tap its Play button.

The official [YouTube IFrame Player](https://developers.google.com/youtube/iframe_api_reference) is visible in Now Playing, with native YouTube controls. LYLA unloads the player when you close Now Playing or leave the active app. Playback availability depends on the video and YouTube. Use **Open in YouTube** if a video cannot be embedded. The app has no audio extraction, background playback, downloads, or hidden video mode.

See the [MVP implementation prompt and acceptance checks](MUSIC-MVP.md).

---

## LYLA Assistant

โปรเจกต์ผู้ช่วย AI ส่วนตัวที่ได้แรงบันดาลใจจาก LYLA ใน Spider-Verse

ต้นแบบแอป iPhone ที่สร้างด้วย SwiftUI สำหรับคุยกับผู้ช่วยผ่านเสียงภาษาไทย เมื่อพูดจบ LYLA จะส่งข้อความที่ถอดจากเสียงไปยัง Ollama บน Mac แล้วอ่านคำตอบด้วยเสียงของ iOS

## สิ่งที่ลองได้ตอนนี้

- แตะเพื่อพูด ดูข้อความที่ถอดระหว่างพูด และดูวงแสงที่ขยับตามความดังของไมค์
- ฟังคำตอบพร้อมข้อความที่ไฮไลต์ตามจังหวะที่อ่าน
- เลือกโทนเสียง **ธรรมชาติ**, **สดใส** หรือ **สุขุม** และกด **ลองฟังเสียง** ในหน้าตั้งค่า
- ตั้งค่า URL และโมเดล Ollama หรือปิด **ใช้ Ollama** เพื่อให้ LYLA ทวนคำพูดสำหรับทดสอบระบบเสียง

## เริ่มใช้งาน

1. เปิด [LYLA.xcodeproj](LYLA.xcodeproj) ด้วย Xcode บน Mac
2. เลือกแผนการรัน **LYLA** และเลือก iPhone ที่ใช้ iOS 17 ขึ้นไป หรือ iPhone Simulator แล้วกด **Run** สำหรับเครื่องจริง ให้เลือก **Personal Team** ใน **Signing & Capabilities** หาก Xcode ขอให้ตั้งค่า Team
3. แตะ **แตะเพื่อพูด** แล้วอนุญาตให้ใช้ไมโครโฟนและการรู้จำเสียง เมื่อพูดจบให้แตะ **พูดเสร็จแล้ว**

## ตั้งค่า Ollama

บน Mac ที่ติดตั้ง Ollama ให้เปิดแอป Ollama แล้วดาวน์โหลดโมเดลหากยังไม่มี

```sh
ollama pull llama3.2:latest
```

บน LYLA แตะไอคอนตั้งค่ามุมขวาบน แล้วเปิด **AI → ใช้ Ollama**

- **Simulator บน Mac เครื่องเดียวกัน** ใช้ URL `http://localhost:11434`
- **iPhone เครื่องจริง** ให้ Mac และ iPhone อยู่บน Wi-Fi เดียวกัน ตั้งให้ Ollama รับการเชื่อมต่อผ่านเครือข่ายภายใน แล้วใช้ URL เช่น `http://ชื่อเครื่อง.local:11434` แทน `localhost` ดูวิธีตั้งค่า `OLLAMA_HOST` บน macOS ใน [คู่มือ Ollama](https://docs.ollama.com/faq#how-do-i-configure-ollama-server) และอนุญาตการเข้าถึงเครือข่ายภายในเมื่อ iPhone ถาม

ใส่ชื่อโมเดล `llama3.2:latest` แล้วกด **ทดสอบการเชื่อมต่อ** แอปจะตรวจว่าติดต่อ Ollama ได้และพบโมเดลที่เลือก หากเคยบันทึกชื่อโมเดลอื่นไว้ ให้แก้ชื่อในหน้านี้ได้เลย การตอบครั้งแรกอาจใช้เวลาระหว่างโหลดโมเดล

โมเดลรันบน Mac โดยไม่มีค่า AI API ส่วนการถอดเสียงใช้ระบบของ iOS และอาจต้องใช้อินเทอร์เน็ตเมื่อเครื่องถอดเสียงภาษาไทยบนอุปกรณ์ไม่ได้

## ขอบเขตต้นแบบ

LYLA ตอบทีละคำถามผ่าน Ollama ตอนนี้ยังไม่เก็บบริบทจากรอบก่อน และยังไม่มีการเชื่อม Apple Reminders หรือผู้ให้บริการ AI รายอื่น
