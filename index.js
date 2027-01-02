const HF_TOKENS = [
  // أضف مفاتيح Hugging Face من لوحة تحكم Cloudflare داخل Variables and Secrets
  // وسيقرأها الكود تلقائياً عبر الدالة getHfTokens(env)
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
              service: "Karam AI Media & Voice Worker (Cloudflare + Gemini Studio TTS + HF + AI Horde + Pollinations)",
              cfAiBound: Boolean(env && env.AI),
              hfTokensCount: getHfTokens(env).length,
              geminiTtsReady: getGeminiKeys(env).length > 0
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
      } else {
        return new Response(
          JSON.stringify({ ok: false, error: { message: "طريقة الطلب غير مدعومة." } }),
          { status: 405, headers: corsHeaders }
        );
      }

      if (action === "tts" || action === "speak" || action === "voice") {
        const ttsText = String(postData.text || prompt || "").trim();
        const ttsGender = String(postData.gender || "male").toLowerCase().trim() === "female" ? "female" : "male";
        const ttsVoice = String(postData.voiceName || "").trim();
        const ttsRes = await handleGeminiStudioTts(ttsText, ttsGender, ttsVoice, env);
        return new Response(JSON.stringify(ttsRes), {
          status: ttsRes.ok || ttsRes.fallbackToLocal ? 200 : 400,
          headers: corsHeaders
        });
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
        const videoResult = await generateAiVideo(prompt, title, env, { forceStoryboard });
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
  return "image/webp";
}

function snapDimension64(val, fallback) {
  const clamped = Math.min(1024, Math.max(512, parseInt(val, 10) || fallback));
  return Math.round(clamped / 64) * 64;
}

function cleanErrorText(raw) {
  return String(raw || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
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

  // 1) Google Translate (أدق ترجمة للجمل العربية الكاملة والعامية المصرية دون تقطيع)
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

  // 2) Cloudflare Workers AI (m2m100) كبديل ثانٍ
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

  // 3) MyMemory كبديل ثالث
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
  "nsfw, nude, nudity, naked, sexual, explicit, erotica, porn, lingerie, bikini, revealing clothes, gore, violence, blood, worst quality, low quality, inconsistent motion, blurry, jittery, distorted, deformed, bad anatomy, mutated, glitch, artifacts";

function isUnsafeMediaPrompt(text) {
  const s = String(text || "").toLowerCase();
  return /(?:\b(?:nsfw|porn|porno|xxx|nude|nudity|naked|hentai|erotic|erotica|sex|sexual|boobs|breasts|nipples|genitals|lingerie|bikini|stripper|fetish|gore|beheading)\b|(?:إباحي|اباحي|إباحية|اباحية|سكس|عاري|عارية|عاريه|تعري|تعرّي|مخل\s+بالآداب|مخلة\s+بالآداب|جنسي|جنسية|جنسيه|بورنو|شاذ))/i.test(
    s
  );
}

async function buildCleanPrompt(rawPrompt, env) {
  const arabicText = extractArabicOverlay(rawPrompt);
  const stripped = String(rawPrompt || "").replace(/['"«»][^'"«»]*['"«»]/g, "").trim();
  const translated = await translateArabicPrompt(stripped || rawPrompt, env);
  const scenePrompt = `${translated}, photorealistic, high quality, detailed, safe for work, modest, clean visual scene, no text, no watermark`;
  return { scenePrompt, arabicText, translatedTopic: translated };
}

// 1. المحرك الأول: Cloudflare Workers AI
async function tryCloudflareAI(scenePrompt, env, errors) {
  if (!env || !env.AI) return null;

  const cfModels = [
    { id: "@cf/black-forest-labs/flux-1-schnell", params: { prompt: scenePrompt, steps: 4 } },
    { id: "@cf/leonardo/lucid-origin", params: { prompt: scenePrompt } }
  ];

  for (const m of cfModels) {
    try {
      const aiRes = await env.AI.run(m.id, m.params);
      let base64Img = "";
      let mime = "image/png";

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

// 2. المحرك الثاني: المسار الصحيح لـ Hugging Face (Inference Providers + ZeroGPU Space)
async function tryHuggingFace(scenePrompt, tokens, keyOffset, errors) {
  if (!tokens || tokens.length === 0) return null;

  const providers = [
    {
      name: "HF-Together",
      url: "https://router.huggingface.co/together/v1/images/generations",
      model: "black-forest-labs/FLUX.1-schnell-Free"
    },
    {
      name: "HF-Nebius",
      url: "https://router.huggingface.co/nebius/v1/images/generations",
      model: "black-forest-labs/flux-schnell"
    },
    {
      name: "HF-Nscale",
      url: "https://router.huggingface.co/nscale/v1/images/generations",
      model: "black-forest-labs/FLUX.1-schnell"
    }
  ];

  // أ) مسار Inference Providers الموحد
  for (let i = 0; i < tokens.length; i++) {
    const idx = (i + (keyOffset || 0)) % tokens.length;
    const token = tokens[idx];

    for (const p of providers) {
      try {
        const res = await fetch(p.url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model: p.model,
            prompt: scenePrompt,
            response_format: "b64_json"
          }),
          signal: AbortSignal.timeout(12000)
        });

        if (res.ok) {
          const json = await res.json();
          const b64 = json?.data?.[0]?.b64_json;
          if (b64 && b64.length > 200) {
            return {
              b64,
              mime: detectMimeFromBase64(b64),
              provider: `${p.name} #${idx + 1}`
            };
          }
          const imgUrl = json?.data?.[0]?.url;
          if (imgUrl) {
            const imgRes = await fetch(imgUrl, { signal: AbortSignal.timeout(8000) });
            if (imgRes.ok) {
              const buf = await imgRes.arrayBuffer();
              if (buf && buf.byteLength > 500) {
                return {
                  b64: arrayBufferToBase64(buf),
                  mime: imgRes.headers.get("content-type") || detectImageMime(buf),
                  provider: `${p.name} #${idx + 1}`
                };
              }
            }
          }
        } else {
          const errTxt = await res.text().catch(() => "");
          errors.push(`${p.name} #${idx + 1} (${res.status}): ${cleanErrorText(errTxt)}`);
        }
      } catch (e) {
        errors.push(`${p.name} #${idx + 1}: ${cleanErrorText(e.message || e)}`);
      }
    }
  }

  // ب) مسار Hugging Face ZeroGPU Space المجاني (5 دقائق يومياً بدون رصيد Credits)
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
          data: [scenePrompt, 0, true, 768, 768, 4]
        }),
        signal: AbortSignal.timeout(7000)
      });

      if (!callRes.ok) continue;
      const callJson = await callRes.json();
      const eventId = callJson?.event_id;
      if (!eventId) continue;

      const sseRes = await fetch(`${spaceBase}/gradio_api/call/infer/${eventId}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000)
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

// 3. المحرك الثالث: AI Horde (توليد وتعديل صور مجاني 100% بدون مفتاح أو رصيد)
async function tryAiHorde(scenePrompt, sourceB64, errors) {
  const hordeHeaders = {
    "Content-Type": "application/json",
    apikey: "0000000000",
    "Client-Agent": "KaramAI:1.0:karamegy.github.io"
  };

  try {
    const payload = {
      prompt: `${scenePrompt} ### ${SAFE_NEGATIVE_PROMPT}, text, watermark, signature`,
      params: {
        width: 512,
        height: 512,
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

    for (let attempt = 0; attempt < 8; attempt++) {
      await sleep(2000);
      const checkRes = await fetch(`https://aihorde.net/api/v2/generate/check/${jobId}`, {
        headers: { "Client-Agent": "KaramAI:1.0:karamegy.github.io" },
        signal: AbortSignal.timeout(4000)
      });
      if (!checkRes.ok) continue;

      const checkJson = await checkRes.json();
      if (checkJson?.faulted) return null;
      if (checkJson?.done) {
        const statusRes = await fetch(`https://aihorde.net/api/v2/generate/status/${jobId}`, {
          headers: { "Client-Agent": "KaramAI:1.0:karamegy.github.io" },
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

// 4. المحرك الرابع: Pollinations AI
async function tryPollinationsFree(translatedTopic, width, height, keyOffset, errors) {
  const shortClean = cleanSearchKeywords(translatedTopic);
  const seed = Math.floor(Math.random() * 999999) + (keyOffset || 0);

  try {
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(shortClean + ", photorealistic, high quality")}?width=${width}&height=${height}&seed=${seed}&nologo=true`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/127.0.0.0 Safari/537.36",
        Accept: "image/*"
      },
      signal: AbortSignal.timeout(10000)
    });

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (res.ok && contentType.startsWith("image/")) {
      const buf = await res.arrayBuffer();
      if (buf && buf.byteLength > 500) {
        return {
          b64: arrayBufferToBase64(buf),
          mime: contentType || detectImageMime(buf),
          provider: "Pollinations AI"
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

// 5. المحرك الخامس: Wikimedia Commons HD (احتياطي مضمون 100%)
async function tryWikimediaFallback(searchTopic, keyOffset, errors) {
  const words = cleanSearchKeywords(searchTopic)
    .split(/\s+/)
    .filter((w) => w.length > 2 && !/^(the|and|with|for|from|into|over|under|in|on|at|of|a|an)$/i.test(w));

  const queries = [];
  if (words.length >= 2) queries.push(words.slice(0, 2).join(" "));
  if (words.length >= 1) queries.push(words[0]);
  queries.push("nature landscape");

  const wmHeaders = {
    "User-Agent": "KaramAI/1.0 (https://karamegy.github.io/; dev@karamegy.github.io)",
    Accept: "application/json"
  };

  for (const q of [...new Set(queries)]) {
    try {
      const wmUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrnamespace=6&gsrlimit=10&prop=imageinfo&iiprop=url|mime&iiurlwidth=800&format=json&origin=*`;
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
          for (let attempt = 0; attempt < Math.min(3, pages.length); attempt++) {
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
                  mime: cType || detectImageMime(buf),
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

function cleanSearchKeywords(text) {
  return (
    String(text || "nature sun sky")
      .replace(
        /photorealistic|high quality|detailed|clean visual scene|no text|no watermark|8k|cinematic|wide establishing shot of|detailed close up shot highlighting textures of|inspiring final wide angle scene of|dramatic volumetric lighting|golden hour rim lighting|high resolution/gi,
        ""
      )
      .replace(/[^\w\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60) || "nature sunset"
  );
}

// تعديل الصور المرفقة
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

  const hordeEdit = await tryAiHorde(editPrompt, sourceB64, errors);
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
  let arabicText = "";
  let translatedTopic = rawPrompt;

  if (!opts.skipTranslate) {
    const built = await buildCleanPrompt(rawPrompt, env);
    scenePrompt = built.scenePrompt;
    arabicText = built.arabicText;
    translatedTopic = built.translatedTopic;
  } else {
    translatedTopic = opts.searchTopic || rawPrompt;
  }

  const hfTokens = getHfTokens(env);
  const keyOffset = opts.keyOffset || 0;
  const w = snapDimension64(opts.width, 768);
  const h = snapDimension64(opts.height, 768);
  const errors = [];

  const engines = [
    () => tryCloudflareAI(scenePrompt, env, errors),
    () => tryHuggingFace(scenePrompt, hfTokens, keyOffset, errors),
    () => tryAiHorde(scenePrompt, null, errors),
    () => tryPollinationsFree(translatedTopic, w, h, keyOffset, errors),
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

async function generateStoryboardVideo(topic, customTitle, env) {
  const hasArabic = /[\u0600-\u06FF]/.test(topic) || /[\u0600-\u06FF]/.test(customTitle);
  const displayTitle = customTitle || (/[\u0600-\u06FF]/.test(topic) ? topic : "فيديو إعلاني بالذكاء الاصطناعي");
  const englishTopic = await translateArabicPrompt(topic, env);

  const scenes = [
    {
      narration: hasArabic ? `${displayTitle} - رؤية متكاملة` : topic,
      imagePrompt: `Cinematic wide establishing shot of ${englishTopic}, 8k, photorealistic, clean visual scene, no text`
    },
    {
      narration: hasArabic ? "تفاصيل دقيقة وجودة عالية" : "Closer look at fine details",
      imagePrompt: `Detailed close up shot highlighting textures of ${englishTopic}, dramatic volumetric lighting, no text`
    },
    {
      narration: hasArabic ? "إبداع يصنع الفارق" : "Epic final showcase",
      imagePrompt: `Inspiring final wide angle scene of ${englishTopic}, golden hour rim lighting, high resolution, no text`
    }
  ];

  const generatedScenes = await Promise.all(
    scenes.map(async (sc, idx) => {
      const img = await generateImage(
        sc.imagePrompt,
        {
          width: 768,
          height: 448,
          keyOffset: idx,
          skipTranslate: true,
          searchTopic: englishTopic
        },
        env
      );
      return {
        sceneNumber: idx + 1,
        narration: sc.narration,
        cameraMotion: idx === 0 ? "zoom-in" : idx === 1 ? "pan-right" : "zoom-out",
        durationSec: 4,
        provider: img.provider || "",
        imageDataUrl: img.ok ? img.dataUrl : "",
        error: img.ok ? null : img.error
      };
    })
  );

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

async function tryHuggingFaceZeroGpuVideo(englishTopic, tokens) {
  if (!tokens || tokens.length === 0) return null;

  const MAX_TOTAL_MS = 95000;
  const startedAt = Date.now();
  const videoPrompt = `${englishTopic}, safe for work, family friendly, modest clean scene, cinematic smooth camera motion, realistic lighting, high quality, detailed`;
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
        SAFE_NEGATIVE_PROMPT,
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

  if (isUnsafeMediaPrompt(topic) || isUnsafeMediaPrompt(englishTopic)) {
    return {
      ok: false,
      error: { message: "عذراً، لا يمكن إنشاء محتوى غير لائق أو مخالف للسياسات." }
    };
  }

  if (!opts.forceStoryboard) {
    const hfTokens = getHfTokens(env);
    const realVid = await tryHuggingFaceZeroGpuVideo(englishTopic, hfTokens);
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

  return await generateStoryboardVideo(topic, customTitle, env);
}


// =========================================================================
// Gemini Studio TTS (صوت عربي مصري نقي مثل جميناي: Algieba للرجل و Aoede للبنت + تحويل PCM إلى WAV)
// =========================================================================
const KARAM_TTS_ALLOWED_VOICES = [
  "Algieba",
  "Achird",
  "Puck",
  "Iapetus",
  "Orus",
  "Fenrir",
  "Charon",
  "Schedar",
  "Umbriel",
  "Aoede",
  "Sulafat",
  "Despina",
  "Kore",
  "Leda",
  "Zephyr",
  "Achernar"
];
const KARAM_TTS_MODELS = [
  "gemini-2.5-flash-preview-tts",
  "gemini-3.8-flash-lite-tts",
  "gemini-3.1-flash-tts-preview",
  "gemini-3.8-flash-tts"
];

function getGeminiKeys(env) {
  const found = [];
  if (env && typeof env === "object") {
    for (const [k, val] of Object.entries(env)) {
      if (typeof val !== "string") continue;
      if (/(gemini|google|vertex)/i.test(k) || val.includes("AIza") || val.includes("AQ.")) {
        val.split(/[\s,;]+/).forEach((part) => {
          const clean = part.trim();
          if (clean.length > 20 && (clean.startsWith("AIza") || clean.startsWith("AQ."))) {
            found.push(clean);
          }
        });
      }
    }
  }
  return [...new Set(found)];
}

function resolveStudioVoiceName(requestedVoice, gender) {
  const clean = String(requestedVoice || "").trim();
  const matched = KARAM_TTS_ALLOWED_VOICES.find((v) => v.toLowerCase() === clean.toLowerCase());
  if (matched) return matched;
  return gender === "female" ? "Aoede" : "Algieba";
}

function wrapPcmBytesToWavBase64(pcmBytes, sampleRate = 24000, numChannels = 1, bitsPerSample = 16) {
  const dataSize = pcmBytes.byteLength;
  const wav = new Uint8Array(44 + dataSize);
  const view = new DataView(wav.buffer);

  const writeAscii = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      wav[offset + i] = str.charCodeAt(i);
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * (bitsPerSample / 8), true);
  view.setUint16(32, numChannels * (bitsPerSample / 8), true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);
  wav.set(pcmBytes, 44);

  return arrayBufferToBase64(wav.buffer);
}

function buildStudioTtsPayload(model, cleanText, normalizedGender, voiceName) {
  const isV38 = String(model || "").includes("3.8");
  if (isV38) {
    const style =
      normalizedGender === "female"
        ? "Natural, warm, crystal-clear Egyptian Arabic female conversational voice, studio microphone clarity, zero echo or reverb, friendly like Gemini Live"
        : "Natural, smooth, crystal-clear Egyptian Arabic male conversational voice, studio microphone clarity, warm and calm with zero echo or reverb, friendly like Gemini Live";
    return JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [{ text: cleanText, speechMetadata: { style } }]
        }
      ],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          languageCode: "ar-EG",
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName }
          }
        }
      }
    });
  }

  const toneHint =
    normalizedGender === "female"
      ? "اقرئي النص التالي فقط بلهجة مصرية عربية طبيعية صافية وبصوت أنثوي نقي وهادئ وقريب جداً كمحادثة حقيقية مع صديقة بدون أي صدى أو مقدمات:"
      : "اقرأ النص التالي فقط بلهجة مصرية عربية طبيعية صافية وبصوت رجالي نقي وناعم وواضح جداً كمحادثة حقيقية قريبة مثل جميناي بدون أي صدى أو تقطيع أو مقدمات:";

  return JSON.stringify({
    contents: [
      {
        role: "user",
        parts: [{ text: `${toneHint}\n${cleanText}` }]
      }
    ],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName
          }
        }
      }
    }
  });
}

async function handleGeminiStudioTts(rawText, gender = "male", requestedVoice = "", env = null) {
  const cleanText = String(rawText || "").trim().slice(0, 1400);
  if (!cleanText) {
    return { ok: false, error: { message: "يرجى إرسال نص لتحويله إلى صوت." } };
  }

  const normalizedGender = gender === "female" ? "female" : "male";
  const voiceName = resolveStudioVoiceName(requestedVoice, normalizedGender);
  const keys = getGeminiKeys(env);
  if (!keys.length) {
    return {
      ok: false,
      fallbackToLocal: true,
      voiceName,
      gender: normalizedGender,
      reason: "no_gemini_key"
    };
  }

  let lastErr = "تعذر توليد الصوت عبر Gemini TTS.";

  for (const model of KARAM_TTS_MODELS) {
    const payload = buildStudioTtsPayload(model, cleanText, normalizedGender, voiceName);
    let modelUnsupported = false;

    for (let kIdx = 0; kIdx < keys.length; kIdx++) {
      const apiKey = keys[kIdx];
      const encModel = encodeURIComponent(model);
      const isVertex = apiKey.startsWith("AQ.");
      const urls = isVertex
        ? [
            `https://aiplatform.googleapis.com/v1beta1/publishers/google/models/${encModel}:generateContent`,
            `https://generativelanguage.googleapis.com/v1beta/models/${encModel}:generateContent`
          ]
        : [
            `https://generativelanguage.googleapis.com/v1beta/models/${encModel}:generateContent`,
            `https://aiplatform.googleapis.com/v1beta1/publishers/google/models/${encModel}:generateContent`
          ];

      let allNotFound = true;
      for (const endpoint of urls) {
        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey
            },
            body: payload,
            signal: AbortSignal.timeout(14000)
          });

          if (!res.ok) {
            const errTxt = await res.text().catch(() => "");
            lastErr = `HTTP ${res.status}`;
            if (res.status !== 404 && res.status !== 400) {
              allNotFound = false;
            }
            if (res.status === 404 || (res.status === 400 && errTxt.includes("API_KEY_INVALID"))) {
              continue;
            }
            break;
          }

          const parsed = await res.json();
          const parts = parsed?.candidates?.[0]?.content?.parts || [];
          const inlinePart = parts.find((p) => p?.inlineData?.data || p?.inline_data?.data);
          const inlineData = inlinePart?.inlineData || inlinePart?.inline_data;
          if (!inlineData?.data) continue;

          let outMime = String(inlineData.mimeType || inlineData.mime_type || "audio/L16;rate=24000");
          let outB64 = String(inlineData.data);
          const alreadyWav = outB64.startsWith("UklGR");

          if (!alreadyWav && /audio\/(?:l16|pcm)/i.test(outMime)) {
            const srMatch = outMime.match(/rate=(\d+)/i);
            const sampleRate = srMatch ? parseInt(srMatch[1], 10) : 24000;
            const pcmBytes = base64ToUint8Array(outB64);
            outB64 = wrapPcmBytesToWavBase64(pcmBytes, sampleRate || 24000, 1, 16);
            outMime = "audio/wav";
          } else if (alreadyWav) {
            outMime = "audio/wav";
          }

          return {
            ok: true,
            audioBase64: outB64,
            mimeType: outMime,
            voiceName,
            gender: normalizedGender,
            model
          };
        } catch (err) {
          allNotFound = false;
          lastErr = err?.message || "tts_fetch_error";
        }
      }
      if (allNotFound && kIdx === 0) {
        modelUnsupported = true;
        break;
      }
    }
    if (modelUnsupported) continue;
  }

  return {
    ok: false,
    fallbackToLocal: true,
    voiceName,
    gender: normalizedGender,
    error: { message: lastErr }
  };
}
