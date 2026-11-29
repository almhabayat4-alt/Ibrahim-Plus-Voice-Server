# Ibrahim Plus Voice Server

## Installation
npm install

## Start
npm start

## Environment Variables
- LIVEKIT_URL
- LIVEKIT_API_KEY
- LIVEKIT_API_SECRET
- TOKEN_API_KEY
- ALLOWED_ORIGINS

## Health Check
GET /api/health

## Voice Token
POST /api/token

## ملاحظة
هذا خادم إشارات واتصال WebRTC فقط.
لا ينقل الصوت بنفسه ولا يوفر TURN أو SFU.
يلزم ربط تطبيق الدردشة به، وإعداد TURN أو خادم وسائط
لتحسين الاتصال الصوتي الجماعي.
