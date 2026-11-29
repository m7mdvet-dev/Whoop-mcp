# تشغيل كونيكتور WHOOP المجاني (خطوة بخطوة)

كل الخطوات مجانية. هتاخد حوالي 15 دقيقة مرة واحدة بس.

## 1) ارفع الكود على GitHub

1. لو معندكش حساب، اعمل حساب مجاني على github.com.
2. اعمل Repository جديد اسمه `whoop-mcp` واختار **Public**.
3. اضغط **uploading an existing file** واسحب كل الملفات اللي في فولدر الكونيكتور (من غير فولدر `node_modules`) واضغط **Commit changes**.

(أو قولي وأنا أرفعه بنفسي لو وصّلت GitHub.)

## 2) انشره على Cloudflare (مجاني)

1. افتح الرابط ده:
   https://deploy.workers.cloudflare.com/?url=https://github.com/m7mdvet-dev/whoop-mcp
2. اعمل حساب Cloudflare مجاني لو مطلوب.
3. هيطلب منك `WHOOP_CLIENT_ID` و `WHOOP_CLIENT_SECRET`. لسه معندكش، فاكتب `x` في الاتنين مؤقتًا واضغط **Deploy**.
4. بعد ما يخلص هيديك رابط شكله: `https://whoop-mcp.اسمك.workers.dev`. افتحه.
   الصفحة هتوريك 3 روابط: **Redirect URL** و **Privacy policy URL** و **Connector URL**. سيبها مفتوحة.

## 3) اعمل تطبيق WHOOP للمطورين

1. ادخل على developer-dashboard.whoop.com وسجّل دخول بحساب WHOOP بتاعك.
2. لو طلب، اعمل Team بأي اسم.
3. اضغط **Create App**:
   - الاسم: `My Claude`
   - **Redirect URLs**: الصق الـ Redirect URL من الصفحة (آخره `/callback`).
   - **Privacy Policy** لو طلبها: الصق الـ Privacy policy URL.
   - **Scopes**: علّم على كل اللي فيها `read` (profile, body measurement, cycles, recovery, sleep, workout).
4. احفظ. هيظهرلك **Client ID** و **Client Secret**. متبعتهمش لحد ولا في الشات.

## 4) حط المفاتيح في Cloudflare

1. في Cloudflare: **Workers & Pages** ← `whoop-mcp` ← **Settings** ← **Variables and Secrets**.
2. عدّل (أو ضيف لو مش موجودين) `WHOOP_CLIENT_ID` وحط فيه الـ Client ID، و `WHOOP_CLIENT_SECRET` وحط فيه الـ Client Secret، واختار النوع **Secret**.
3. احفظ (Deploy). افتح رابط الـ Worker تاني، المفروض تلاقي ✓ خضرا.

## 5) ضيفه في Claude

1. في Claude: **Settings** ← **Connectors** ← **Add custom connector**.
2. الاسم: `WHOOP`، والرابط: الـ Connector URL (آخره `/mcp`).
3. اضغط **Connect** ← هتظهر صفحة "Connect your WHOOP data?" ← **Allow** ← سجّل دخول WHOOP ووافق.
4. خلاص! جرّب تسأل: "حلّلي نومي والريكفري آخر 30 يوم".

## ملاحظات

- الاتصال بيفضل شغال طول ما بتستخدمه مرة على الأقل كل 30 يوم. لو وقف، اعمل Disconnect و Connect تاني.
- بياناتك مش بتتخزن في أي مكان، الكونيكتور بيقراها من WHOOP وقت ما Claude يطلبها بس.
