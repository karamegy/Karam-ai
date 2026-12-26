const HF_TOKENS = [
  // لا تضع أي مفاتيح هنا — أضفها في Cloudflare Dashboard -> Variables and Secrets
  // وسيقرأها الكود تلقائياً عبر getHfTokens(env)
];

export default {
  async fetch(request, env) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Content-Type": "application/json; charset=utf-8"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    try {
      let action = "image";
      let prompt = "";
      let title = "";
      let width = 768;
      let height = 768;
      let postData = {};

      if (request.method === "GET") {
        const url = new URL(request.url);
        action = (url.searchParams.get("type") || url.searchParams.get("action") || "image").toLowerCase().trim();
        prompt = (url.searchParams.get("q") || url.searchParams.get("prompt") || "").trim();
        title = (url.searchParams.get("title") || "").trim();
        width = parseInt(url.searchParams.get("width"), 10) || 768;
        height = parseInt(url.searchParams.get("height"), 10) || 768;

        if (!prompt) {
          return new Response(
            JSON.stringify({
              status: "ok",
              version: "2.0",
              service: "Karam AI Media Worker v2 (Cloudflare + HF-Inference/ZeroGPU + Gemini/Fal Optional + AI Horde + Pollinations)",
              cfAiBound: Boolean(env && env.AI),
              hfTokensCount: getHfTokens(env).length,
              geminiKeyBound: Boolean(env && env.GEMINI_API_KEY),
              falKeyBound: Boolean(env && env.FAL_KEY)
            }),
            { headers: corsHeaders }
          );
        }
      } else if (request.method === "POST") {
        postData = await request.json();
        const rawAction = String(postData.action || postData.type || "").toLowerCase().trim();
        prompt = extractPrompt(postData);
        title = String(postData.title || "").trim();
        width = parseInt(postData.width, 10) || 768;
        height = parseInt(postData.height, 10) || 768;

        if (rawAction) {
          action = rawAction;
        } else if (Array.isArray(postData.framesBase64) && postData.framesBase64.length > 0) {
          action = "edit_video";
        } else if (postData.imageBase64) {
          action = "edit";
        } else {
          action = /(فيديو|مقطع|انيميشن|أنيميشن|اعلان|إعلان|ستوري|video|animation|storyboard)/i.test(prompt)
            ? "video"
            : "image";
        }
      }

      if (!prompt && action !== "edit" && action !== "edit_image" && action !== "edit_video") {
        return new Response(
          JSON.stringify({ ok: false, error: { message: "يرجى إدخال وصف الصورة أو الفيديو." } }),
          { status: 400, headers: corsHeaders }
        );
      }

      if (prompt && isUnsafeMediaPrompt(prompt)) {
        return new Response(
          JSON.stringify({ ok: false, error: { message: "عذراً، لا يمكن إنشاء محتوى غير لائق أو مخالف للسياسات." } }),
          { status: 400, headers: corsHeaders }
        );
      }

      if (action === "youtube" || action === "yt") {
        return new Response(
          JSON.stringify({
            ok: false,
            items: [],
            error: { message: "يرجى توجيه طلبات بحث يوتيوب إلى رابط Google Apps Script." }
          }),
          { status: 400, headers: corsHeaders }
        );
      }

      if (action === "edit_video" || action === "video_edit") {
        const frames = Array.isArray(postData.framesBase64) ? postData.framesBase64 : [];
        if (frames.length === 0) {
          return new Response(
            JSON.stringify({ ok: false, error: { message: "لم يتم إرسال إطارات الفيديو." } }),
            { status: 400, headers: corsHeaders }
          );
        }
        const vidRes = await handleVideoEdit(
          frames,
          prompt || "Enhance video quality, lighting and cinematic colors naturally",
          { strength: Number(postData.strength) || 0.62 },
          env
        );
        return new Response(JSON.stringify(vidRes), {
          status: vidRes.ok ? 200 : 502,
          headers: corsHeaders
        });
      }

      if (action === "edit" || action === "edit_image" || action === "img2img") {
        const sourceB64 = String(postData.imageBase64 || "").replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "").trim();
        if (!sourceB64) {
          return new Response(
            JSON.stringify({ ok: false, error: { message: "لم يتم إرسال بيانات الصورة." } }),
            { status: 400, headers: corsHeaders }
          );
        }
        const editRes = await handleImageEdit(
          sourceB64,
          prompt || "Enhance lighting, clarity, and overall quality naturally",
          { strength: Number(postData.strength) || 0.62 },
          env
        );
        return new Response(JSON.stringify(editRes), {
          status: editRes.ok ? 200 : 502,
          headers: corsHeaders
        });
      }

      if (action === "video" || action === "generate_video" || action === "storyboard") {
        const forceStoryboard = action === "storyboard";
        const videoResult = await generateAiVideo(prompt, title, env, {
          forceStoryboard,
          width: postData.width ? width : 576,
          height: postData.height ? height : 1024
        });
        return new Response(JSON.stringify(videoResult), {
          status: videoResult.ok ? 200 : 502,
          headers: corsHeaders
        });
      }

      const imageResult = await generateImage(prompt, { width, height }, env);
      return new Response(JSON.stringify(imageResult), {
        status: imageResult.ok ? 200 : 502,
        headers: corsHeaders
      });
    } catch (err) {
      return new Response(
        JSON.stringify({ ok: false, error: { message: err.message || "حدث خطأ غير متوقع في الخادم." } }),
        { status: 500, headers: corsHeaders }
      );
    }
  }
};

function getHfTokens(env) {
  const found = [];
  if (env && typeof env === "object") {
    for (const val of Object.values(env)) {
      if (typeof val === "string" && val.includes("hf_")) {
        val.split(/[\s,;]+/).forEach((part) => {
          const clean = part.trim();
          if (clean.startsWith("hf_")) found.push(clean);
        });
      }
    }
  }
  return [...new Set([...found, ...HF_TOKENS].map((t) => String(t || "").trim()).filter(Boolean))];
}

function extractPrompt(data) {
  if (data.prompt) return String(data.prompt).trim();
  if (Array.isArray(data.contents) && data.contents.length > 0) {
    const last = data.contents[data.contents.length - 1];
    if (last && Array.isArray(last.parts)) {
      return last.parts.map((p) => p.text || "").join(" ").trim();
    }
  }
  return "";
}

function arrayBufferToBase64(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8Array(base64Str) {
  const clean = String(base64Str || "").replace(/^data:[^;]+;base64,/, "").trim();
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function detectImageMime(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 2 && bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x49) return "image/webp";
  return "image/jpeg";
}

function detectMimeFromBase64(b64) {
  const head = String(b64 || "").slice(0, 8);
  if (head.startsWith("/9j/")) return "image/jpeg";
  if (head.startsWith("iVBOR")) return "image/png";
  if (head.startsWith("UklGR")) return "image/webp";
  return "image/jpeg";
}

function snapDimension64(val, fallback) {
  const clamped = Math.min(1024, Math.max(512, parseInt(val, 10) || fallback));
  return Math.round(clamped / 64) * 64;
}

function cleanErrorText(raw) {
  return String(raw || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractArabicOverlay(rawPrompt) {
  const str = String(rawPrompt || "").trim();
  const quoted = str.match(/['"«]([\u0600-\u06FF\s\d]{2,45})['"»]/);
  if (quoted?.[1]) return quoted[1].trim();

  const match = str.match(
    /(?:مكتوب\s+(?:عليها|عليه|فيها|فيه)|اكتب\s+(?:عليها|عليه|فيها|فيه)?|باسم|بعنوان|عبارة|كلمة)\s*[:«"']?\s*([^\n،.؟!«»"']+)/i
  );
  if (match?.[1]) {
    return match[1]
      .replace(/^(?:اسم|كلمة|عبارة)\s+/i, "")
      .replace(/\s*(?:بالعربي|بالعربية|بلعربي|بخط\s+\S+)\s*$/i, "")
      .trim();
  }
  return "";
}

function promptRequestsHuman(raw, translated) {
  const combined = `${raw || ""} ${translated || ""}`.toLowerCase();
  return /(رجل|امرأة|امراة|بنت|فتاة|شاب|ولد|طفل|أطفال|اطفال|شخص|أشخاص|اشخاص|انسان|إنسان|وجه|وجوه|عائلة|اسرة|أسرة|طبيب|مهندس|طاهي|شيف|مذيع|ممثل|لاعب|عروس|سيدة|شخصية|بورتريه|سيلفي|معلم|طالب|\b(?:man|woman|girl|boy|person|people|human|face|portrait|selfie|child|kid|family|chef|doctor|model|actor|character|athlete|crowd|businessman|businesswoman|creator|presenter|lady|guy)\b)/i.test(
    combined
  );
}

async function translateArabicPrompt(text, env) {
  const clean = String(text || "").trim();
  if (!clean || !/[\u0600-\u06FF]/.test(clean)) return clean;

  const coreTopic =
    clean
      .replace(/^(?:يا\s*)?(?:صديقي|صاحبي|اخي|أخي|كرم|معلم|باشا)\s*[،,]?\s*/i, "")
      .replace(
        /^(?:من فضلك|لو سمحت|ممكن|عايز|عاوز|أريد|اريد|ابغى)?\s*(?:تعديل|عدل|عدّل|غير|غيّر|بدل|بدّل|حول|حوّل|تصميم|صمم|انشئ|أنشئ|اعمل|ارسم|اصنع|ولد|ولّد)\s*(?:لي|لنا|لـ)?\s*(?:الصورة|الصوره|صورة|صوره|الفيديو|فيديو|مقطع|لوجو|شعار|اعلان|إعلان|ستوري)?\s*(?:طبيعية|طبيعيه|احترافية|احترافيه|جميلة|جميله)?\s*(?:عن|لـ|ل|باسم|الى|إلى)?\s*/i,
        ""
      )
      .trim() || clean;

  if (!/[\u0600-\u06FF]/.test(coreTopic)) return coreTopic;

  // 1) Google Translate
  try {
    const gtRes = await fetch(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=ar&tl=en&dt=t&q=${encodeURIComponent(coreTopic)}`,
      {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(4000)
      }
    );
    if (gtRes.ok) {
      const gtJson = await gtRes.json();
      if (Array.isArray(gtJson?.[0])) {
        const joined = gtJson[0].map((seg) => (Array.isArray(seg) ? seg[0] || "" : "")).join("").trim();
        if (joined.length > 1 && !/[\u0600-\u06FF]/.test(joined)) {
          return joined;
        }
      }
    }
  } catch {}

  // 2) Cloudflare Workers AI (m2m100)
  if (env && env.AI) {
    try {
      const tr = await env.AI.run("@cf/meta/m2m100-1.2b", {
        text: coreTopic,
        source_lang: "arabic",
        target_lang: "english"
      });
      const out = tr?.translated_text?.trim() || "";
      if (out.length > 1 && !/[\u0600-\u06FF]/.test(out)) {
        return out;
      }
    } catch {}
  }

  // 3) MyMemory
  try {
    const mmRes = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(coreTopic)}&langpair=ar|en`,
      { signal: AbortSignal.timeout(4000) }
    );
    if (mmRes.ok) {
      const mmJson = await mmRes.json();
      const translated = (mmJson?.responseData?.translatedText || "").trim();
      if (
        translated.length > 1 &&
        !/MYMEMORY WARNING/i.test(translated) &&
        !/[\u0600-\u06FF]/.test(translated)
      ) {
        return translated;
      }
    }
  } catch {}

  return coreTopic;
}

const SAFE_NEGATIVE_PROMPT =
  "nsfw, nude, nudity, naked, sexual, explicit, erotica, porn, lingerie, bikini, revealing clothes, gore, violence, blood, worst quality, low quality, inconsistent motion, blurry, jittery, distorted, deformed, bad anatomy, mutated, glitch, artifacts, text, watermark, logo";

const NO_PEOPLE_NEGATIVE =
  "person, people, human, humans, man, woman, face, faces, portrait, selfie, crowd, silhouette";

function isUnsafeMediaPrompt(text) {
  const s = String(text || "").toLowerCase();
  return /(?:\b(?:nsfw|porn|porno|xxx|nude|nudity|naked|hentai|erotic|erotica|sex|sexual|boobs|breasts|nipples|genitals|lingerie|bikini|stripper|fetish|gore|beheading)\b|(?:إباحي|اباحي|إباحية|اباحية|سكس|عاري|عارية|عاريه|تعري|تعرّي|مخل\s+بالآداب|مخلة\s+بالآداب|جنسي|جنسية|جنسيه|بورنو|شاذ))/i.test(
    s
  );
}

/**
 * Clean subject-first prompt builder:
 * - Removed the word "modest" (which previously tricked FLUX.1 & LTX-Video into drawing random people!)
 * - Automatically enforces no-people when the prompt describes objects, food, products, cars, nature, or places.
 */
async function buildCleanPrompt(rawPrompt, env) {
  const arabicText = extractArabicOverlay(rawPrompt);
  const stripped = String(rawPrompt || "").replace(/['"«»][^'"«»]*['"«»]/g, "").trim();
  const translated = await translateArabicPrompt(stripped || rawPrompt, env);
  const wantsHuman = promptRequestsHuman(stripped || rawPrompt, translated);
  const cleanTranslated = translated.replace(/\bportrait\b/gi, wantsHuman ? "portrait" : "vertical frame").trim();
  const hasNoPeople = /no\s+people|no\s+humans|no\s+faces/i.test(cleanTranslated);
  const guard = !wantsHuman && !hasNoPeople ? ", empty scene, strictly no people, no humans, no faces" : "";
  const scenePrompt = `${cleanTranslated}${guard}, ultra sharp, rich lighting, safe for work, clean visual scene, no text, no watermark`;
  const negativePrompt = wantsHuman ? SAFE_NEGATIVE_PROMPT : `${SAFE_NEGATIVE_PROMPT}, ${NO_PEOPLE_NEGATIVE}`;
  return { scenePrompt, negativePrompt, arabicText, translatedTopic: cleanTranslated, wantsHuman };
}

// 0. [اختياري للحل الدائم] fal.ai FLUX Pro / Schnell (يعمل تلقائياً لو أضفت FAL_KEY في Cloudflare Secrets)
async function tryFalAiImage(scenePrompt, w, h, env, errors) {
  const falKey = String(env?.FAL_KEY || "").trim();
  if (!falKey) return null;
  try {
    const res = await fetch("https://fal.run/fal-ai/flux/schnell", {
      method: "POST",
      headers: {
        Authorization: `Key ${falKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prompt: scenePrompt,
        image_size: { width: w, height: h },
        num_inference_steps: 4,
        num_images: 1,
        enable_safety_checker: true
      }),
      signal: AbortSignal.timeout(18000)
    });
    if (res.ok) {
      const json = await res.json();
      const imgUrl = json?.images?.[0]?.url;
      if (imgUrl) {
        const imgRes = await fetch(imgUrl, { signal: AbortSignal.timeout(10000) });
        if (imgRes.ok) {
          const buf = await imgRes.arrayBuffer();
          if (buf && buf.byteLength > 500) {
            return {
              b64: arrayBufferToBase64(buf),
              mime: imgRes.headers.get("content-type") || detectImageMime(buf),
              provider: "fal.ai (FLUX.1-Schnell)"
            };
          }
        }
      }
    } else {
      errors.push(`fal.ai (${res.status}): ${cleanErrorText(await res.text().catch(() => ""))}`);
    }
  } catch (e) {
    errors.push(`fal.ai: ${cleanErrorText(e.message || e)}`);
  }
  return null;
}

// 0b. [اختياري للحل الدائم] Gemini Native Image (يعمل تلقائياً لو أضفت GEMINI_API_KEY مفوّتر في Cloudflare Secrets)
async function tryGeminiImage(scenePrompt, env, errors) {
  const apiKey = String(env?.GEMINI_API_KEY || "").trim();
  if (!apiKey) return null;
  const models = ["gemini-3.1-flash-image", "gemini-2.5-flash-image"];
  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: scenePrompt }] }],
            generationConfig: { responseModalities: ["IMAGE"] }
          }),
          signal: AbortSignal.timeout(20000)
        }
      );
      if (res.ok) {
        const json = await res.json();
        const parts = json?.candidates?.[0]?.content?.parts || [];
        const imgPart = parts.find((p) => p?.inlineData?.data);
        if (imgPart?.inlineData?.data) {
          return {
            b64: imgPart.inlineData.data,
            mime: imgPart.inlineData.mimeType || detectMimeFromBase64(imgPart.inlineData.data),
            provider: `Gemini (${model})`
          };
        }
      } else {
        const txt = await res.text().catch(() => "");
        if (res.status === 429) {
          errors.push("Gemini Image: يحتاج تفعيل الفوترة");
          break;
        }
        errors.push(`Gemini (${res.status}): ${cleanErrorText(txt)}`);
      }
    } catch (e) {
      errors.push(`Gemini: ${cleanErrorText(e.message || e)}`);
    }
  }
  return null;
}

// 1. المحرك الأول: Cloudflare Workers AI (مع دعم الأبعاد الحقيقية width/height!)
async function tryCloudflareAI(scenePrompt, w, h, env, errors) {
  if (!env || !env.AI) return null;

  const cfModels = [
    { id: "@cf/black-forest-labs/flux-1-schnell", params: { prompt: scenePrompt, steps: 4, width: w, height: h } },
    { id: "@cf/leonardo/lucid-origin", params: { prompt: scenePrompt, width: w, height: h } }
  ];

  for (const m of cfModels) {
    try {
      const aiRes = await env.AI.run(m.id, m.params);
      let base64Img = "";
      let mime = "image/jpeg";

      if (aiRes && typeof aiRes === "object" && aiRes.image) {
        base64Img = aiRes.image;
        mime = detectMimeFromBase64(base64Img);
      } else if (aiRes instanceof ReadableStream || aiRes instanceof ArrayBuffer || ArrayBuffer.isView(aiRes)) {
        const buf = aiRes instanceof ReadableStream ? await new Response(aiRes).arrayBuffer() : aiRes;
        base64Img = arrayBufferToBase64(buf);
        mime = detectImageMime(buf);
      }

      if (base64Img && base64Img.length > 200) {
        return {
          b64: base64Img,
          mime,
          provider: `Cloudflare AI (${m.id.split("/").pop()})`
        };
      }
    } catch (e) {
      const msg = e.message || String(e);
      if (msg.includes("4006") || msg.toLowerCase().includes("quota")) {
        errors.push("Cloudflare AI: انتهت الحصة اليومية");
        break;
      }
      errors.push(`Cloudflare: ${cleanErrorText(msg)}`);
    }
  }

  return null;
}

// 2. المحرك الثاني: المسار الرسمي الجديد العامل لـ Hugging Face (hf-inference + ZeroGPU Space)
async function tryHuggingFace(scenePrompt, negativePrompt, w, h, tokens, keyOffset, errors) {
  if (!tokens || tokens.length === 0) return null;

  // أ) المسار الرسمي العامل لـ Hugging Face Inference Providers (بدلاً من /together و /nebius و /nscale المعطلة!)
  const hfModels = [
    {
      name: "HF-FLUX.1-Schnell",
      url: "https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell",
      body: { inputs: scenePrompt, parameters: { width: w, height: h, num_inference_steps: 4 } }
    },
    {
      name: "HF-SDXL-1.0",
      url: "https://router.huggingface.co/hf-inference/models/stabilityai/stable-diffusion-xl-base-1.0",
      body: { inputs: scenePrompt, parameters: { width: w, height: h, negative_prompt: negativePrompt } }
    }
  ];

  for (let i = 0; i < Math.min(2, tokens.length); i++) {
    const idx = (i + (keyOffset || 0)) % tokens.length;
    const token = tokens[idx];

    for (const m of hfModels) {
      try {
        const res = await fetch(m.url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "image/jpeg"
          },
          body: JSON.stringify(m.body),
          signal: AbortSignal.timeout(15000)
        });

        const cType = (res.headers.get("content-type") || "").toLowerCase();
        if (res.ok && cType.startsWith("image/")) {
          const buf = await res.arrayBuffer();
          if (buf && buf.byteLength > 500) {
            return {
              b64: arrayBufferToBase64(buf),
              mime: cType.split(";")[0] || detectImageMime(buf),
              provider: `${m.name} #${idx + 1}`
            };
          }
        } else {
          const errTxt = await res.text().catch(() => "");
          errors.push(`${m.name} #${idx + 1} (${res.status}): ${cleanErrorText(errTxt)}`);
          if (res.status === 401 || res.status === 402) break; // مفتاح غير صالح أو رصيده انتهى، انتقل للمفتاح التالي
        }
      } catch (e) {
        errors.push(`${m.name} #${idx + 1}: ${cleanErrorText(e.message || e)}`);
      }
    }
  }

  // ب) مسار Hugging Face ZeroGPU Space المجاني (مع تمرير الأبعاد الفعلية w, h!)
  const spaceBase = "https://black-forest-labs-flux-1-schnell.hf.space";
  for (let i = 0; i < Math.min(2, tokens.length); i++) {
    const idx = (i + (keyOffset || 0)) % tokens.length;
    const token = tokens[idx];

    try {
      const callRes = await fetch(`${spaceBase}/gradio_api/call/infer`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          data: [scenePrompt, 0, true, w, h, 4]
        }),
        signal: AbortSignal.timeout(8000)
      });

      if (!callRes.ok) continue;
      const callJson = await callRes.json();
      const eventId = callJson?.event_id;
      if (!eventId) continue;

      const sseRes = await fetch(`${spaceBase}/gradio_api/call/infer/${eventId}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(16000)
      });

      if (sseRes.ok) {
        const sseText = await sseRes.text();
        const lines = sseText.split("\n");
        let isComplete = false;
        for (const line of lines) {
          if (line.startsWith("event: complete")) isComplete = true;
          if (isComplete && line.startsWith("data:")) {
            const parsed = JSON.parse(line.slice(5).trim());
            const fileObj = Array.isArray(parsed) ? parsed[0] : null;
            const fileUrl =
              fileObj?.url ||
              (fileObj?.path ? `${spaceBase}/gradio_api/file=${fileObj.path}` : "");

            if (fileUrl) {
              const imgRes = await fetch(fileUrl, {
                headers: { Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(8000)
              });
              if (imgRes.ok) {
                const buf = await imgRes.arrayBuffer();
                if (buf && buf.byteLength > 500) {
                  return {
                    b64: arrayBufferToBase64(buf),
                    mime: imgRes.headers.get("content-type") || detectImageMime(buf),
                    provider: `HF ZeroGPU Space #${idx + 1}`
                  };
                }
              }
            }
          }
        }
      }
    } catch (e) {
      errors.push(`HF-Space #${idx + 1}: ${cleanErrorText(e.message || e)}`);
    }
  }

  return null;
}

// 3. المحرك الثالث: AI Horde (توليد وتعديل صور مجاني مع Negative Prompt صارم لمنع البشر العشوائيين)
async function tryAiHorde(scenePrompt, negativePrompt, sourceB64, w, h, errors) {
  const hordeHeaders = {
    "Content-Type": "application/json",
    apikey: "0000000000",
    "Client-Agent": "KaramAI:2.0:karamegy.github.io"
  };

  const hordeW = w < h ? 512 : 512;
  const hordeH = w < h ? 768 : 512;

  try {
    const payload = {
      prompt: `${scenePrompt} ### ${negativePrompt || SAFE_NEGATIVE_PROMPT}`,
      params: {
        width: hordeW,
        height: hordeH,
        steps: 20,
        n: 1,
        sampler_name: "k_euler_a",
        ...(sourceB64 ? { denoising_strength: 0.62 } : {})
      },
      nsfw: false,
      censor_nsfw: true,
      r2: true,
      shared: false,
      ...(sourceB64 ? { source_image: sourceB64, source_processing: "img2img" } : {})
    };

    const submitRes = await fetch("https://aihorde.net/api/v2/generate/async", {
      method: "POST",
      headers: hordeHeaders,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(7000)
    });

    if (!submitRes.ok) {
      errors.push(`AI Horde: HTTP ${submitRes.status}`);
      return null;
    }

    const submitJson = await submitRes.json();
    const jobId = submitJson?.id;
    if (!jobId) return null;

    for (let attempt = 0; attempt < 7; attempt++) {
      await sleep(2000);
      const checkRes = await fetch(`https://aihorde.net/api/v2/generate/check/${jobId}`, {
        headers: { "Client-Agent": "KaramAI:2.0:karamegy.github.io" },
        signal: AbortSignal.timeout(4000)
      });
      if (!checkRes.ok) continue;

      const checkJson = await checkRes.json();
      if (checkJson?.faulted) return null;
      if (checkJson?.done) {
        const statusRes = await fetch(`https://aihorde.net/api/v2/generate/status/${jobId}`, {
          headers: { "Client-Agent": "KaramAI:2.0:karamegy.github.io" },
          signal: AbortSignal.timeout(6000)
        });
        if (statusRes.ok) {
          const statusJson = await statusRes.json();
          const gen = statusJson?.generations?.[0];
          const imgVal = gen?.img;
          if (imgVal) {
            if (imgVal.startsWith("http")) {
              const fileRes = await fetch(imgVal, { signal: AbortSignal.timeout(7000) });
              if (fileRes.ok) {
                const buf = await fileRes.arrayBuffer();
                if (buf && buf.byteLength > 500) {
                  return {
                    b64: arrayBufferToBase64(buf),
                    mime: fileRes.headers.get("content-type") || detectImageMime(buf),
                    provider: `AI Horde (${gen.model || "Stable Diffusion"})`
                  };
                }
              }
            } else if (imgVal.length > 200) {
              return {
                b64: imgVal,
                mime: detectMimeFromBase64(imgVal),
                provider: `AI Horde (${gen.model || "Stable Diffusion"})`
              };
            }
          }
        }
        break;
      }
    }
    errors.push("AI Horde: انتهت مهلة الانتظار");
  } catch (e) {
    errors.push(`AI Horde: ${cleanErrorText(e.message || e)}`);
  }

  return null;
}

// 4. المحرك الرابع: Pollinations AI (بطول وصف كامل 140 حرفاً + منع البشر العشوائيين)
async function tryPollinationsFree(translatedTopic, wantsHuman, width, height, keyOffset, errors) {
  const shortClean = cleanSearchKeywords(translatedTopic, 140);
  const seed = Math.floor(Math.random() * 999999) + (keyOffset || 0);
  const guard = wantsHuman ? "" : ", no people, no humans, no faces";

  try {
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(shortClean + guard + ", photorealistic 8k")}?width=${width}&height=${height}&seed=${seed}&nologo=true&model=flux`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/127.0.0.0 Safari/537.36",
        Accept: "image/*"
      },
      signal: AbortSignal.timeout(12000)
    });

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (res.ok && contentType.startsWith("image/")) {
      const buf = await res.arrayBuffer();
      if (buf && buf.byteLength > 500) {
        return {
          b64: arrayBufferToBase64(buf),
          mime: contentType.split(";")[0] || detectImageMime(buf),
          provider: "Pollinations AI (FLUX)"
        };
      }
    } else {
      errors.push(`Pollinations: HTTP ${res.status}`);
    }
  } catch (e) {
    errors.push(`Pollinations: ${cleanErrorText(e.message || e)}`);
  }

  return null;
}

// 5. المحرك الخامس: Wikimedia Commons HD (احتياطي طوارئ أخير بالكلمات المفتاحية الدقيقة)
async function tryWikimediaFallback(searchTopic, keyOffset, errors) {
  const words = cleanSearchKeywords(searchTopic, 80)
    .split(/\s+/)
    .filter((w) => w.length > 2 && !/^(the|and|with|for|from|into|over|under|in|on|at|of|a|an|no|people|humans|faces|empty|scene|strictly|vertical|frame|shot|wide|close)$/i.test(w));

  const queries = [];
  if (words.length >= 2) queries.push(words.slice(0, 2).join(" "));
  if (words.length >= 1) queries.push(words[0]);
  queries.push("nature landscape");

  const wmHeaders = {
    "User-Agent": "KaramAI/2.0 (https://karamegy.github.io/; dev@karamegy.github.io)",
    Accept: "application/json"
  };

  for (const q of [...new Set(queries)]) {
    try {
      const wmUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrnamespace=6&gsrlimit=8&prop=imageinfo&iiprop=url|mime&iiurlwidth=800&format=json&origin=*`;
      const wmRes = await fetch(wmUrl, {
        headers: wmHeaders,
        signal: AbortSignal.timeout(6000)
      });

      if (wmRes.ok) {
        const wmJson = await wmRes.json();
        const pages = Object.values(wmJson?.query?.pages || {}).filter((p) => {
          const info = p?.imageinfo?.[0];
          const mime = String(info?.mime || "").toLowerCase();
          return info && (mime === "image/jpeg" || mime === "image/png" || mime === "image/webp");
        });

        if (pages.length > 0) {
          for (let attempt = 0; attempt < Math.min(2, pages.length); attempt++) {
            const pick = pages[((keyOffset || 0) + attempt) % pages.length];
            const info = pick.imageinfo[0];
            const imgUrl = info.thumburl || info.url;
            if (!imgUrl) continue;

            const imgRes = await fetch(imgUrl, {
              headers: { "User-Agent": wmHeaders["User-Agent"] },
              signal: AbortSignal.timeout(7000)
            });
            const cType = (imgRes.headers.get("content-type") || "").toLowerCase();
            if (imgRes.ok && cType.startsWith("image/")) {
              const buf = await imgRes.arrayBuffer();
              if (buf && buf.byteLength > 500) {
                return {
                  b64: arrayBufferToBase64(buf),
                  mime: cType.split(";")[0] || detectImageMime(buf),
                  provider: "Karam Visual HD"
                };
              }
            }
          }
        }
      }
    } catch (e) {
      errors.push(`VisualHD: ${cleanErrorText(e.message || e)}`);
    }
  }

  return null;
}

function cleanSearchKeywords(text, maxLen = 120) {
  return (
    String(text || "nature sun sky")
      .replace(
        /photorealistic|high quality|detailed|clean visual scene|no text|no watermark|8k|cinematic|wide establishing shot of|detailed close up shot highlighting textures of|inspiring final wide angle scene of|dramatic volumetric lighting|golden hour rim lighting|high resolution|safe for work|ultra sharp|rich lighting/gi,
        ""
      )
      .replace(/[^\w\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen) || "nature sunset"
  );
}

// تعديل الصور المرفقة (Img2Img)
async function handleImageEdit(sourceB64, rawPrompt, opts, env) {
  const arabicText = extractArabicOverlay(rawPrompt);
  const stripped = String(rawPrompt || "").replace(/['"«»][^'"«»]*['"«»]/g, "").trim();
  const translated = await translateArabicPrompt(stripped || rawPrompt, env);
  const editPrompt = `${translated}, high quality, natural lighting, preserve main subject`;
  const errors = [];

  if (env && env.AI) {
    try {
      const imgBytes = base64ToUint8Array(sourceB64);
      const img2img = await env.AI.run("@cf/runwayml/stable-diffusion-v1-5-img2img", {
        prompt: editPrompt,
        image: Array.from(imgBytes),
        strength: Math.min(0.85, Math.max(0.35, Number(opts.strength) || 0.62))
      });
      if (img2img instanceof ReadableStream || img2img instanceof ArrayBuffer || ArrayBuffer.isView(img2img)) {
        const buf = img2img instanceof ReadableStream ? await new Response(img2img).arrayBuffer() : img2img;
        const b64 = arrayBufferToBase64(buf);
        const mime = detectImageMime(buf);
        const dataUrl = `data:${mime};base64,${b64}`;
        return { ok: true, provider: "Cloudflare img2img", arabicText, overlayText: arabicText, mimeType: mime, imageBase64: b64, imageUrl: dataUrl, dataUrl };
      }
    } catch (e) {
      errors.push(`CF-Edit: ${cleanErrorText(e.message || e)}`);
    }
  }

  const hordeEdit = await tryAiHorde(editPrompt, SAFE_NEGATIVE_PROMPT, sourceB64, 512, 768, errors);
  if (hordeEdit && hordeEdit.b64) {
    const dataUrl = `data:${hordeEdit.mime};base64,${hordeEdit.b64}`;
    return {
      ok: true,
      provider: hordeEdit.provider,
      arabicText,
      overlayText: arabicText,
      mimeType: hordeEdit.mime,
      imageBase64: hordeEdit.b64,
      imageUrl: dataUrl,
      dataUrl
    };
  }

  const fallbackGen = await generateImage(translated, { skipTranslate: true, searchTopic: translated }, env);
  if (fallbackGen.ok) {
    return { ...fallbackGen, arabicText, overlayText: arabicText };
  }

  return {
    ok: false,
    error: { message: fallbackGen.error?.message || `تعذر تعديل الصورة | ${errors.join(" | ")}` }
  };
}

async function handleVideoEdit(framesBase64, rawPrompt, opts, env) {
  const arabicText = extractArabicOverlay(rawPrompt);
  const limited = framesBase64.slice(0, 3);
  const results = await Promise.all(
    limited.map((f) => {
      const clean = String(f || "").replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "").trim();
      return clean ? handleImageEdit(clean, rawPrompt, opts, env) : null;
    })
  );

  const valid = results.filter((r) => r && r.ok && r.dataUrl);
  if (valid.length === 0) {
    const firstErr = results.find((r) => r?.error)?.error?.message || "تعذر تعديل إطارات الفيديو حالياً.";
    return { ok: false, error: { message: firstErr } };
  }

  return {
    ok: true,
    type: "edited_video_frames",
    provider: valid[0].provider,
    arabicText,
    overlayText: arabicText,
    editedFrames: valid.map((r) => r.dataUrl)
  };
}

async function generateImage(rawPrompt, opts, env) {
  let scenePrompt = rawPrompt;
  let negativePrompt = SAFE_NEGATIVE_PROMPT;
  let arabicText = "";
  let translatedTopic = rawPrompt;
  let wantsHuman = promptRequestsHuman(rawPrompt, rawPrompt);

  if (!opts.skipTranslate) {
    const built = await buildCleanPrompt(rawPrompt, env);
    scenePrompt = built.scenePrompt;
    negativePrompt = built.negativePrompt;
    arabicText = built.arabicText;
    translatedTopic = built.translatedTopic;
    wantsHuman = built.wantsHuman;
  } else {
    translatedTopic = opts.searchTopic || rawPrompt;
    if (!wantsHuman) negativePrompt = `${SAFE_NEGATIVE_PROMPT}, ${NO_PEOPLE_NEGATIVE}`;
  }

  const hfTokens = getHfTokens(env);
  const keyOffset = opts.keyOffset || 0;
  const w = snapDimension64(opts.width, 768);
  const h = snapDimension64(opts.height, 768);
  const errors = [];

  const engines = [
    () => tryFalAiImage(scenePrompt, w, h, env, errors),
    () => tryGeminiImage(scenePrompt, env, errors),
    () => tryCloudflareAI(scenePrompt, w, h, env, errors),
    () => tryHuggingFace(scenePrompt, negativePrompt, w, h, hfTokens, keyOffset, errors),
    () => tryAiHorde(scenePrompt, negativePrompt, null, w, h, errors),
    () => tryPollinationsFree(translatedTopic, wantsHuman, w, h, keyOffset, errors),
    () => tryWikimediaFallback(translatedTopic, keyOffset, errors)
  ];

  for (const runEngine of engines) {
    const res = await runEngine();
    if (res && res.b64) {
      const dataUrl = `data:${res.mime};base64,${res.b64}`;
      return {
        ok: true,
        provider: res.provider,
        promptUsed: scenePrompt,
        arabicText,
        overlayText: arabicText,
        mimeType: res.mime,
        imageBase64: res.b64,
        imageUrl: dataUrl,
        dataUrl
      };
    }
  }

  return {
    ok: false,
    error: {
      message: `تعذر التوليد حالياً | ${errors.join(" | ")}`
    }
  };
}

async function generateStoryboardVideo(topic, customTitle, env, opts = {}) {
  const hasArabic = /[\u0600-\u06FF]/.test(topic) || /[\u0600-\u06FF]/.test(customTitle);
  const displayTitle = customTitle || (/[\u0600-\u06FF]/.test(topic) ? topic : "فيديو إعلاني بالذكاء الاصطناعي");
  const englishTopic = await translateArabicPrompt(topic, env);
  const wantsHuman = promptRequestsHuman(topic, englishTopic);
  const guard = wantsHuman ? "" : ", empty uninhabited scene, strictly no people, no humans, no faces";
  const w = snapDimension64(opts.width, 576);
  const h = snapDimension64(opts.height, 1024);

  const scenes = [
    {
      narration: hasArabic ? `${displayTitle} - رؤية متكاملة` : topic,
      imagePrompt: `${englishTopic}, cinematic wide establishing shot, 8k sharp focus${guard}, no text`
    },
    {
      narration: hasArabic ? "تفاصيل دقيقة وجودة عالية" : "Closer look at fine details",
      imagePrompt: `${englishTopic}, macro close-up highlighting crisp textures, dramatic studio lighting${guard}, no text`
    },
    {
      narration: hasArabic ? "إبداع يصنع الفارق" : "Epic final showcase",
      imagePrompt: `${englishTopic}, dramatic golden hour rim lighting finale angle, high resolution${guard}, no text`
    }
  ];

  // تنفيذ متسلسل ذكي يتفادى حد الـ 50 subrequest في Cloudflare عند امتلاء الحصة اليومية
  const generatedScenes = [];
  for (let idx = 0; idx < scenes.length; idx++) {
    const sc = scenes[idx];
    const img = await generateImage(
      sc.imagePrompt,
      {
        width: w,
        height: h,
        keyOffset: idx,
        skipTranslate: true,
        searchTopic: englishTopic
      },
      env
    );
    generatedScenes.push({
      sceneNumber: idx + 1,
      narration: sc.narration,
      cameraMotion: idx === 0 ? "zoom-in" : idx === 1 ? "pan-right" : "zoom-out",
      durationSec: 4,
      provider: img.provider || "",
      imageDataUrl: img.ok ? img.dataUrl : "",
      error: img.ok ? null : img.error
    });
  }

  const anySuccess = generatedScenes.some((s) => Boolean(s.imageDataUrl));
  const firstError = generatedScenes.find((s) => s.error)?.error?.message || "تعذر توليد مشاهد الفيديو حالياً.";

  return {
    ok: anySuccess,
    type: "storyboard_video",
    title: displayTitle,
    scenes: generatedScenes,
    ...(anySuccess ? {} : { error: { message: firstError } })
  };
}

function findGradioVideoUrl(node, spaceBase) {
  if (!node) return "";
  if (typeof node === "string") {
    if (/^https?:\/\/.+\.(?:mp4|webm|mov)(?:\?|$)/i.test(node)) return node;
    if (/\.(?:mp4|webm|mov)$/i.test(node) && node.startsWith("/")) {
      return `${spaceBase}/gradio_api/file=${node}`;
    }
    return "";
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findGradioVideoUrl(item, spaceBase);
      if (found) return found;
    }
    return "";
  }
  if (typeof node === "object") {
    if (typeof node.url === "string" && (node.url.includes(".mp4") || node.url.includes("gradio_api/file="))) {
      return node.url;
    }
    if (typeof node.path === "string" && /\.(?:mp4|webm|mov)$/i.test(node.path)) {
      return `${spaceBase}/gradio_api/file=${node.path}`;
    }
    for (const val of Object.values(node)) {
      const found = findGradioVideoUrl(val, spaceBase);
      if (found) return found;
    }
  }
  return "";
}

// [اختياري للحل الدائم] توليد فيديو MP4 حقيقي عبر fal.ai (لو أضفت FAL_KEY في Cloudflare Secrets)
async function tryFalAiVideo(videoPrompt, env) {
  const falKey = String(env?.FAL_KEY || "").trim();
  if (!falKey) return null;
  try {
    const res = await fetch("https://fal.run/fal-ai/ltx-video", {
      method: "POST",
      headers: {
        Authorization: `Key ${falKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prompt: videoPrompt,
        negative_prompt: SAFE_NEGATIVE_PROMPT
      }),
      signal: AbortSignal.timeout(65000)
    });
    if (res.ok) {
      const json = await res.json();
      const vidUrl = json?.video?.url;
      if (vidUrl) {
        const vidRes = await fetch(vidUrl, { signal: AbortSignal.timeout(20000) });
        if (vidRes.ok) {
          const buf = await vidRes.arrayBuffer();
          if (buf && buf.byteLength > 4000 && buf.byteLength <= 15 * 1024 * 1024) {
            return {
              b64: arrayBufferToBase64(buf),
              mime: "video/mp4",
              promptUsed: videoPrompt,
              provider: "fal.ai (LTX-Video Pro)"
            };
          }
        }
      }
    }
  } catch {}
  return null;
}

async function tryHuggingFaceZeroGpuVideo(englishTopic, wantsHuman, tokens) {
  if (!tokens || tokens.length === 0) return null;

  const MAX_TOTAL_MS = 95000;
  const startedAt = Date.now();
  const guard = wantsHuman ? "" : ", empty uninhabited scene, strictly no people, no humans, no faces";
  const videoPrompt = `${englishTopic}${guard}, smooth cinematic camera motion, realistic lighting, ultra detailed, safe for work, clean scene`;
  const negativePrompt = wantsHuman ? SAFE_NEGATIVE_PROMPT : `${SAFE_NEGATIVE_PROMPT}, ${NO_PEOPLE_NEGATIVE}`;
  const randomSeed = Math.floor(Math.random() * 2147483647);
  const startOffset = Math.floor(Math.random() * tokens.length);

  const spaces = [
    {
      name: "LTX-Video-Distilled",
      base: "https://lightricks-ltx-video-distilled.hf.space",
      endpoint: "text_to_video",
      sseTimeoutMs: 75000,
      maxElapsedBeforeStartMs: 999999,
      buildData: (p) => [
        p,
        negativePrompt,
        null,
        "",
        512,
        704,
        "text-to-video",
        5,
        9,
        randomSeed,
        true,
        1,
        true
      ]
    },
    {
      name: "Wan2.1-T2V",
      base: "https://wan-ai-wan2-1.hf.space",
      endpoint: "t2v_generation_async",
      sseTimeoutMs: 65000,
      maxElapsedBeforeStartMs: 50000,
      buildData: (p) => [p, "720*1280", -1]
    }
  ];

  for (const space of spaces) {
    if (Date.now() - startedAt > space.maxElapsedBeforeStartMs) {
      continue;
    }

    for (let step = 0; step < tokens.length; step++) {
      if (Date.now() - startedAt >= MAX_TOTAL_MS) break;

      const idx = (startOffset + step) % tokens.length;
      const token = tokens[idx];
      try {
        const callTimeoutMs = Math.min(12000, Math.max(3000, MAX_TOTAL_MS - (Date.now() - startedAt)));
        const callRes = await fetch(`${space.base}/gradio_api/call/${space.endpoint}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ data: space.buildData(videoPrompt) }),
          signal: AbortSignal.timeout(callTimeoutMs)
        });

        if (!callRes.ok) continue;

        const callJson = await callRes.json().catch(() => null);
        const eventId = callJson?.event_id;
        if (!eventId) continue;

        const remainingForSse = MAX_TOTAL_MS - (Date.now() - startedAt);
        if (remainingForSse < 5000) break;

        const sseRes = await fetch(`${space.base}/gradio_api/call/${space.endpoint}/${eventId}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(Math.min(space.sseTimeoutMs, remainingForSse))
        });

        if (!sseRes.ok) continue;

        const sseText = await sseRes.text();
        const lines = sseText.split("\n");
        let currentEvent = "";

        for (const line of lines) {
          if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
            if (currentEvent === "error") break;
            continue;
          }
          if (currentEvent === "complete" && line.startsWith("data:")) {
            let parsed = null;
            try {
              parsed = JSON.parse(line.slice(5).trim());
            } catch {}

            const fileUrl = findGradioVideoUrl(parsed, space.base);
            if (fileUrl) {
              const vidRes = await fetch(fileUrl, {
                headers: { Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(20000)
              });
              if (vidRes.ok) {
                const buf = await vidRes.arrayBuffer();
                if (buf && buf.byteLength > 4000 && buf.byteLength <= 15 * 1024 * 1024) {
                  const mime = (vidRes.headers.get("content-type") || "video/mp4").split(";")[0].trim();
                  const b64 = arrayBufferToBase64(buf);
                  return {
                    b64,
                    mime: mime.startsWith("video/") ? mime : "video/mp4",
                    promptUsed: videoPrompt,
                    provider: `HF ZeroGPU (${space.name} #${idx + 1})`
                  };
                }
              }
            }
          }
        }
      } catch {}
    }
  }

  return null;
}

async function generateAiVideo(topic, customTitle, env, opts = {}) {
  const displayTitle = customTitle || (/[\u0600-\u06FF]/.test(topic) ? topic : "فيديو بالذكاء الاصطناعي");
  const englishTopic = await translateArabicPrompt(topic, env);
  const wantsHuman = promptRequestsHuman(topic, englishTopic);

  if (isUnsafeMediaPrompt(topic) || isUnsafeMediaPrompt(englishTopic)) {
    return {
      ok: false,
      error: { message: "عذراً، لا يمكن إنشاء محتوى غير لائق أو مخالف للسياسات." }
    };
  }

  if (!opts.forceStoryboard) {
    const guard = wantsHuman ? "" : ", empty uninhabited scene, strictly no people, no humans, no faces";
    const falVid = await tryFalAiVideo(`${englishTopic}${guard}, smooth cinematic motion, realistic lighting`, env);
    if (falVid && falVid.b64) {
      return {
        ok: true,
        type: "real_video",
        title: displayTitle,
        promptUsed: falVid.promptUsed || englishTopic,
        provider: falVid.provider,
        mimeType: falVid.mime,
        videoBase64: falVid.b64,
        videoUrl: `data:${falVid.mime};base64,${falVid.b64}`
      };
    }

    const hfTokens = getHfTokens(env);
    const realVid = await tryHuggingFaceZeroGpuVideo(englishTopic, wantsHuman, hfTokens);
    if (realVid && realVid.b64) {
      return {
        ok: true,
        type: "real_video",
        title: displayTitle,
        promptUsed: realVid.promptUsed || englishTopic,
        provider: realVid.provider,
        mimeType: realVid.mime,
        videoBase64: realVid.b64,
        videoUrl: `data:${realVid.mime};base64,${realVid.b64}`
      };
    }
  }

  return await generateStoryboardVideo(topic, customTitle, env, opts);
}
