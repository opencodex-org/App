# Duo Devices

تطبيق Cloudflare Worker بواجهة عربية متجاوبة لأجهزة الجوال واللابتوب والكمبيوتر والأجهزة المخصصة.

## الميزات

- اختيار نموذج Mistral من `MODEL_IDS`.
- تبديل نوع الجهاز وحجم صغير/كبير وإدخال العرض والطول.
- معاينة صورة كاميرا عبر Upload أو كاميرا الجوال.
- محادثة Mistral عبر Worker مع `MISTRAL_API_KEY` المخزّن كـ Secret.
- إنشاء المجلدات ورفع الملفات والصور وتنزيلها عبر D1 وR2.
- Access key لحماية API، وموافقة قبل المحادثة ورفع الملفات وإنشاء المجلدات.

## الإعداد على Cloudflare

1. أنشئ قاعدة D1:
   ```bash
   npx wrangler d1 create duo-devices
   ```
2. نفّذ `schema.sql` على قاعدة D1:
   ```bash
   npx wrangler d1 execute duo-devices --file=schema.sql --remote
   ```
3. أنشئ bucket في R2:
   ```bash
   npx wrangler r2 buckets create duo-devices-files
   ```
4. حدّث `database_id` في `wrangler.toml` بالقيمة التي أنشأها Wrangler.
5. ضع معرّفات النماذج مفصولة بفواصل في `vars.MODEL_IDS` داخل `wrangler.toml`.
6. أضف Secrets:
   ```bash
   npx wrangler secret put MISTRAL_API_KEY
   npx wrangler secret put APP_ACCESS_KEY
   ```
7. للتشغيل محليًا:
   ```bash
   npx wrangler dev
   ```
8. للنشر من حسابك:
   ```bash
   npx wrangler deploy
   ```

## المتغيرات

- `MISTRAL_API_KEY`: مفتاح Mistral، ويجب تخزينه كـ Secret.
- `APP_ACCESS_KEY`: مفتاح وصول للتطبيق، ويُدخل في الواجهة.
- `MODEL_IDS`: معرّفات نماذج Mistral مفصولة بفواصل.

الحد الأقصى لحجم الملف هو 2MB. لا ترفع `.env` أو أي Secrets إلى المستودع.

## إعداد اسم AI

عدّل `public/ai.config.json` واكتب `aiCompany` و`aiModelName`:

```json
{
  "aiCompany": "",
  "aiModelName": ""
}
```

هذا الملف **غير سري وعام**؛ لا تضع فيه API keys. المفاتيح تبقى في Secrets أو متغيرات البيئة.

## الاختبارات

```bash
npm test
```
