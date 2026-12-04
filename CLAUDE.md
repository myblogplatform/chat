# Orbit — backendsiz brauzer chat

Vite (vanilla JS) ilova. Server yo'q: hammasi brauzerda. Cloudflare Pages'ga statik deploy qilinadi.

## Imkoniyatlar
- Matn, rasm (siqiladi), ovozli xabar (MediaRecorder)
- Audio / video qo'ng'iroq, ekran ulashish (WebRTC mesh)
- Tarix IndexedDB'da, profil localStorage'da saqlanadi
- Bir brauzerdagi tablar: BroadcastChannel orqali avtomatik
- Boshqa qurilma: WebRTC, 8 belgili kod (A-Z, 2-9) bilan; kod Cloudflare Pages Function + KV (`PAIRS`) orqali 3 daqiqaga saqlanadi
- Onlayn ro'yxat va shaxsiy xabar (`msg.to`): faqat tanlangan odamga boradi
- Chat ruletka (`#roulette`): tasodifiy suhbatdosh, qiz/yigit filtri; suhbat saqlanmaydi. 18 yoshgacha va katta yoshdagilar hech qachon juftlanmaydi
- Xavfsizlik: boshqa qurilma ikki tomon tasdiqlamaguncha faol emas (8 xonali tekshiruv kodi); kelgan hamma narsa `src/lib/validate.js` orqali qayta quriladi

## Buyruqlar
- `npm run dev` — dev server
- `npm run build` — `dist/` ga build
- `npm run preview` — buildni ko'rish
- `npm run pages:deploy` — Cloudflare Pages'ga deploy (wrangler)

## Struktura
- `src/main.js` — kirish nuqtasi
- `src/app.js` — UI (sidebar, chat, composer, dialoglar)
- `src/callui.js` — qo'ng'iroq oynasi
- `src/call.js` — qo'ng'iroq holati (media, mute, share)
- `src/net.js` — roster, BroadcastChannel, xabar relay, qo'lda ulanish
- `src/peer.js` — bitta RTCPeerConnection (perfect negotiation, datachannel)
- `src/db.js` — IndexedDB (xabarlar)
- `src/i18n.js` — tarjimalar (en default, ru)
- `shared/pairing.js` — kod mantiqi (funksiya va dev server uchun umumiy)
- `functions/api/pair/` — Cloudflare Pages Functions (kod yaratish/olish/javob)
- `src/lib/` — utils, media (rasm siqish, ovoz yozish), icons
- `src/styles/main.css` — dizayn (dark/light, responsive)
- `public/_headers` — Cloudflare Pages headerlari

## Qoidalar
- Xabarlar serverdan o'tmaydi. Server faqat ulanishni boshlash uchun: `functions/api/pair` (kod) va `functions/api/pair/roulette` (tasodifiy suhbatdosh topish, faqat jins/yosh guruhi saqlanadi). Boshqa server kodi qo'shma. STUN (Google) ishlatiladi.
- Boshqa qurilmadan kelgan ma'lumotga ishonma: kimligi (`uid`) ulanishga bog'langan, xabardagi `from` hisobga olinmaydi; masofaviy qurilma boshqasining nomidan gapira olmaydi va xabar uchinchi qurilmaga uzatilmaydi.
- `wrangler.toml` ga `pages_build_output_dir` qo'shma: u Pages panelidagi KV bog'lashni qulflaydi (KV `PAIRS` panel orqali ulanadi).
- UI matnlarida texnik atamalar (P2P, server, HTTPS...) bo'lmasin; barcha matn `src/i18n.js` da (en + ru).
- Foydalanuvchi matnini hech qachon `innerHTML` ga qo'yma — `h()` helperi yoki `textContent`.
- Batafsil: `.claude/rules/`
