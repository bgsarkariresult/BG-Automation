# Cloudflare Worker लगाने के कदम

keys और password सिर्फ़ Cloudflare / GitHub के Secret वाले बक्से में डालें, किसी फ़ाइल या chat में नहीं।

## 1. पुराना Worker (bg-runf) — password
1. Cloudflare → Workers & Pages → `bg-runf` → Settings → Variables and Secrets → **Add** → Secret `DASH_PIN` (लंबा password, कम से कम 16 अक्षर)।
2. **इसके बाद** Edit code में `cloudflare/bg-runf-worker.js` का पूरा code डालकर Deploy करें। पुराना code पहले कहीं copy कर लें।
3. Dashboard → Actions Control → कोई bot चलाएँ। PIN पूछेगा; एक बार डालने पर phone में याद रहेगा।

Cron Trigger और `GH_TOKEN`, `GH_TOKENOK` वैसे ही रहेंगे।

## 2. नया Worker (bg-ai) — AI backup
1. Create Worker, नाम `bg-ai` → Edit code में `cloudflare/bg-ai-worker.js` डालें → Deploy।
2. Settings → Bindings → **Workers AI**, नाम `AI`।
3. Secrets: `AI_SHARED_SECRET` (एक अलग लंबा password), `GEMINI_API_KEY_1`, `GEMINI_API_KEY_2`, `GEMINI_API_KEY_3`, `GROQ_API_KEY`। जो key न हो, उसे छोड़ दें।

## 3. News-Blog को जोड़ना
`News-Blog-Auto-Publisher` → Settings → Secrets and variables → Actions:
- `AI_WORKER_URL` = bg-ai का पता
- `AI_WORKER_SECRET` = वही जो `AI_SHARED_SECRET` में डाला

ये secrets न हों तो बॉट पहले जैसा ही चलता है।
