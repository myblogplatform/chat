---
paths:
  - "src/net.js"
  - "src/peer.js"
  - "src/call.js"
---
# P2P protokol
- Xabar konverti: `{ id, t: 'msg' | 'call' | 'hello' | 'bye' | 'signal', ... }`. `id` dedupe uchun.
- Bir brauzer: BroadcastChannel `orbit:<room>`. Signaling ham shu orqali.
- Boshqa qurilma: 8 belgili kod (`shared/pairing.js`, alfavit A-Z va 2-9, I/O/0/1 yo'q, kamida bitta harf va raqam). Host offer'ni `POST /api/pair` ga qo'yadi, guest `GET /api/pair/:code` bilan oladi va `POST` bilan answer qaytaradi; host `GET` bilan so'raydi. TTL 180s. DataChannel ochilgach signaling shu kanal orqali ketadi.
- `initiator` = kichik `id` (tab) yoki invite yaratgan tomon. Qayta negotiation: perfect negotiation.
- DataChannel xabarlari 15KB bo'laklarga bo'linadi (`__c`).
- `call` amallari: `join`, `leave`, `state`. Media faqat to'g'ridan-to'g'ri ulangan peerlarga ketadi (mesh).

## Xavfsizlik modeli
- Bir brauzerdagi tablar (`kind: 'tab'`) ishonchli. Boshqa qurilma (`kind: 'p2p'`) ikki tomon ham tasdiqlamaguncha faol emas (`entry.active`); tasdiqdan oldin faqat `hello`, `accept`, `reject` qabul qilinadi.
- Tasdiqlash oynasida ikkala qurilmaning DTLS fingerprintidan SHA-256 bilan chiqarilgan 8 xonali kod ko'rsatiladi (`Peer.securityCode()`); ikki tomon solishtiradi.
- Kimlik ulanishga bog'langan: birinchi `hello` `uid` ni bog'laydi; o'z `uid`imiz yoki band `uid` rad etiladi. `msg.from` va `call.from` hisobga olinmaydi.
- Kelgan hamma narsa `src/lib/validate.js` (`cleanProfile`, `cleanMessage`) orqali qayta quriladi: uzunlik, `data:image/|audio/` bosh qismi, xona, id, vaqt.
- Masofaviy xabar boshqa masofaviy qurilmaga uzatilmaydi; faqat o'zimizning (`from.uid === me.uid`) xabarlar tablar orqali uzatiladi.
- Tezlik cheklovi (token bucket), `Peer.onmessage` da hajm/bo'lak chegaralari.
- Shaxsiy xabar: `msg.to` = qabul qiluvchi `uid`. `toPeers(obj, only)` faqat shu qurilmaga yuboradi; `to` noto'g'ri bo'lsa xabar rad etiladi (ommaviyga aylanmaydi); `to` biz emasmiz va jo'natuvchi biz emasmiz bo'lsa ko'rsatilmaydi. O'z boshqa tabimizga ham yozish mumkin (`to` = o'z `uid`imiz): xabar brauzerdan chiqmaydi, chunki masofaviy qurilma bizning `uid`imizni ololmaydi.

## Chat ruletka
- Xona: `#roulette`. Suhbat IndexedDB ga yozilmaydi. Notanishdan kelgan rasm bosilguncha xira.
- `POST /api/pair/roulette` `{gender, want, adult, skip?}` — mos kutayotgan odamning kodini beradi, yo'q bo'lsa `{none:true}`. Kutayotganlar KV da `rq:<jins>:<istak>:<a|m>:<kod>` kalitlari bilan, 3 daqiqa.
- Mijoz avval qidiradi; topilmasa o'zi kodli taklif qo'yib kutadi (har 60 s yangilanadi, 6 s da qayta qidiradi). Ruletka ulanishlari (`entry.auto`) tasdiqlashsiz faollashadi, lekin mijoz keyin kelgan jins/yoshni tekshiradi (`Roulette.fits`) va mos kelmasa uzadi.
- Voyaga yetmaganlar (<18) faqat o'zaro, kattalar faqat o'zaro juftlanadi (server kalitida `a|m`).
