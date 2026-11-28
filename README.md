# Ibrahim Plus Voice Server

خادم خاص بالدردشة الصوتية الجماعية.

## الخدمات
- إدارة غرف الدردشة الصوتية.
- استقبال اتصالات الأعضاء.
- تمرير إشارات WebRTC.
- إدارة دخول وخروج الأعضاء.
- دعم حتى 100 عضو في الغرفة كحد برمجي أولي.

## الملفات
- server.js
- package.json
- README.md

## التثبيت

```bash
npm install
```

## التشغيل

```bash
npm start
```

## Render

Build Command:
```bash
npm install
```

Start Command:
```bash
npm start
```

## اختبار الخادم

```text
/api/health
```

## ملاحظة
هذا خادم إشارات واتصال WebRTC فقط.
لا ينقل الصوت بنفسه ولا يوفر TURN أو SFU.
يلزم ربط تطبيق الدردشة به، وإعداد TURN أو خادم وسائط
لتحسين الاتصال الصوتي الجماعي.
