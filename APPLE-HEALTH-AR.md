# ربط Apple Health ببلاش (Shortcut على الآيفون)

Apple Health مالوش أي API على النت، البيانات على الآيفون بس. فهنعمل Shortcut على الآيفون
يقرا أرقام النهارده من Health ويبعتها للكونيكتور بتاعك (My Whoop)، وClaude يقراها من هناك.
كل ده مجاني وبيتعمل مرة واحدة بس (حوالي 15 دقيقة).

## 1) اعمل باسورد للـ Shortcut وحطه في Cloudflare

1. اختار باسورد طويل من دماغك (20 حرف ورقم على الأقل، إنجليزي من غير مسافات)، مثلًا حاجة زي `k7Pq2xLm9Rt4Vb8Nz3Wy` بس متستخدمش المثال ده نفسه.
   اكتبه في Notes مؤقتًا. **متبعتهوش في الشات لحد.**
2. Cloudflare: **Workers & Pages** ← `whoop-mcp` ← **Settings** ← **Variables and Secrets** ← **Add**.
3. النوع **Secret**، الاسم `HEALTH_INGEST_TOKEN`، والقيمة الباسورد ← **Deploy**.
4. افتح https://whoop-mcp.m7md-mostafa-saber.workers.dev/health لازم تلاقي ✓ خضرا.

## 2) اعمل الـ Shortcut

افتح تطبيق **Shortcuts (الاختصارات)** ← علامة **+** ← سمّيه `Health to Claude`.
(لو الآيفون عربي، اسم كل أكشن بالعربي مكتوب جنبه.)

### أ) الخطوات (Steps)
1. ضيف **Find Health Samples** (العثور على عينات الصحة).
   - اضغط على النوع واختار **Steps** (الخطوات).
   - تأكد إن الفلتر **Start Date** (تاريخ البدء) = **is today** (اليوم).
2. ضيف **Calculate Statistics** (حساب الإحصائيات) واختار **Sum** (المجموع).
3. ضيف **Set Variable** (تعيين متغير) واكتب الاسم `steps`.

### ب) باقي الأرقام: كرّر نفس الـ 3 أكشنز لكل سطر

| النوع في Find Health Samples | Calculate Statistics | اسم المتغير |
| --- | --- | --- |
| Active Energy (الطاقة النشطة) | Sum (المجموع) | `active_kcal` |
| Exercise Minutes (دقائق التمرين) | Sum (المجموع) | `exercise_min` |
| Walking + Running Distance (مسافة المشي والجري) | Sum (المجموع) | `distance_km` |
| Resting Heart Rate (نبض القلب أثناء الراحة) | Average (المتوسط) | `resting_hr` |
| Heart Rate Variability (تقلب نبض القلب) | Average (المتوسط) | `hrv_ms` |
| Resting Energy (طاقة الراحة) | Sum (المجموع) | `resting_kcal` |
| Stand Hours (ساعات الوقوف) | Sum (المجموع) | `stand_hours` |
| Flights Climbed (الطوابق) | Sum (المجموع) | `flights` |
| Walking Heart Rate Average (متوسط نبض المشي) | Average (المتوسط) | `walking_hr` |
| Blood Oxygen (أكسجين الدم) | Average (المتوسط) | `spo2_pct` |
| Respiratory Rate (معدل التنفس) | Average (المتوسط) | `respiratory_rate` |

### ج) الوزن (آخر قياس، مش لازم يكون النهارده)
1. **Find Health Samples** ← النوع **Weight** (الوزن).
   - امسح فلتر التاريخ.
   - **Sort by** (فرز حسب) = **Start Date**، و **Order** (الترتيب) = **Latest First** (الأحدث أولًا)، و **Limit** (حد) = **1**.
2. **Set Variable** ← الاسم `weight_kg`. (من غير Calculate Statistics.)
3. كرّر نفس الكلام لـ **VO2 Max** (اسم `vo2max`) و **Body Fat Percentage** (اسم `body_fat_pct`).

### د) الإرسال
1. ضيف **Get Contents of URL** (الحصول على محتويات URL).
2. الرابط: `https://whoop-mcp.m7md-mostafa-saber.workers.dev/health/ingest`
3. اضغط السهم (Show More / إظهار المزيد):
   - **Method** (الطريقة) = **POST**
   - **Headers** (الرؤوس) ← **Add new header**: المفتاح `Authorization` والقيمة `Bearer ` وبعدها الباسورد
     (كلمة Bearer وبعدها مسافة وبعدها الباسورد).
   - **Request Body** (نص الطلب) = **JSON** ← **Add new field** ← **Number** (رقم) لكل واحد من دول:
     كل أسماء المتغيرات اللي عملتها فوق (`steps`، `active_kcal`، `exercise_min`، `distance_km`، `resting_hr`، `hrv_ms`، `resting_kcal`، `stand_hours`، `flights`، `walking_hr`، `spo2_pct`، `respiratory_rate`، `weight_kg`، `vo2max`، `body_fat_pct`).
     في خانة القيمة اختار المتغير اللي بنفس الاسم (من الشريط اللي فوق الكيبورد).
4. (للتجربة بس) ضيف **Show Result** (إظهار النتيجة) في الآخر.

### هـ) جرّب
اضغط ▶️. أول مرة هيسألك تسمح بقراءة Health ← **Allow** (اسمح) لكل الأنواع.
لازم يظهرلك `"ok":true`. افتح صفحة `/health` اللي فوق هتلاقي وقت "آخر إرسال" اتحدّث.
بعد ما يشتغل تقدر تشيل **Show Result**.

## 3) خليه يشتغل لوحده

الآيفون مش بيسمح بقراءة Health وهو مقفول، فأحسن طريقة: يشتغل لما تفتح تطبيق بتفتحه كتير.

1. Shortcuts ← تبويب **Automation** (الأتمتة) ← **+** ← **App** (تطبيق).
2. اختار تطبيق بتفتحه كذا مرة في اليوم (مثلًا WhatsApp، وممكن كمان WHOOP)، و **Is Opened** (مفتوح).
3. اختار **Run Immediately** (التشغيل فورًا) واقفل **Notify When Run** (الإشعار عند التشغيل).
4. **Next** ← اختار `Health to Claude` ← **Done**.

كل مرة تفتح التطبيق، أرقام النهارده بتتحدث. آخر مرة تفتحه بالليل هي اللي بتتحسب لليوم ده،
فالتقرير اليومي الصبح هيلاقي أرقام امبارح كاملة تقريبًا.

## ملاحظات
- النوم بييجي من WHOOP (أدق)، فمش محتاجينه من Apple.
- الـ HRV بتاع Apple (SDNN) مختلف عن بتاع WHOOP (RMSSD)، فمينفعش نقارن الرقمين ببعض مباشرة، بس نقارن كل واحد بنفسه مع الوقت.
- لو عايز تضيف حاجة زيادة (مثلًا VO2 Max أو Stand Hours)، كرّر نفس الطريقة وسمّي الحقل `vo2max` أو `stand_hours`.
- بيانات Apple Health بتتخزن في حساب Cloudflare بتاعك أنت بس.

## كل التاريخ القديم (مرة واحدة)
تطبيق Health ← صورتك فوق ← **Export All Health Data** ← ابعت الملف لـ Claude في المشروع.
